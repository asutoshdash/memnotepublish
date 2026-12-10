import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { digest } from '../../src/contracts/index.js';
import type { EvaluationPlan } from '../../src/evaluation/index.js';

const cli = resolve('dist/cli/main.js');
const directories: string[] = [];
type Envelope = { ok: boolean; value?: any; error?: { code: string; message: string } };
function run(args: string[], expected = 0): Envelope {
  const env = { ...process.env }; delete env.MEMNOTE_CREDENTIAL_FILE;
  const result = spawnSync(process.execPath, [cli, ...args, '--json'], { encoding: 'utf8', timeout: 20000, maxBuffer: 8 * 1024 * 1024, env });
  if (result.status !== expected) throw new Error(`CLI status ${result.status}, expected ${expected}: ${result.stderr || result.error?.message}`);
  return JSON.parse(expected === 0 ? result.stdout : result.stderr) as Envelope;
}
function setup(backend: 'sqlite' | 'git') {
  const directory = mkdtempSync(join(tmpdir(), 'memnote-cli-')); directories.push(directory);
  const workspace = join(directory, 'workspace'); const example = join(directory, 'inputs');
  const init = run(['init', '--workspace', workspace, '--project', 'example', '--backend', backend]).value;
  const files = run(['example', '--workspace', workspace, '--out', example, '--project', 'example']).value.files;
  const agent = ['--workspace', workspace, '--credential-file', init.credentials.agent];
  const reviewer = ['--workspace', workspace, '--credential-file', init.credentials.reviewer];
  return { directory, workspace, init, files, agent, reviewer };
}
afterEach(() => { for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true }); });

describe('built user-facing CLI', () => {
  it('offers help without credentials and rejects unknown flags without leaking their values', () => {
    const help = spawnSync(process.execPath, [cli, '--help'], { encoding: 'utf8', timeout: 10000 });
    expect(help.status).toBe(0); expect(help.stdout).toContain('draft add'); expect(help.stdout).toContain('cannot authorize publication');
    const result = spawnSync(process.execPath, [cli, 'status', '--token', 'never-print-this-secret', '--json'], { encoding: 'utf8', timeout: 10000 });
    expect(result.status).toBe(1); expect(result.stderr).not.toContain('never-print-this-secret');
    expect(JSON.parse(result.stderr)).toMatchObject({ ok: false, error: { code: 'invalid-input' } });
    expect(run(['draft', 'list'], 1).error?.code).toBe('unauthenticated');
  });

  it.each(['sqlite', 'git'] as const)('%s: end-user draft/review flow persists across processes and refuses synthetic publication', backend => {
    const { workspace, init, files, agent, reviewer } = setup(backend);
    expect(init.backend).toBe(backend);
    const token = readFileSync(init.credentials.agent, 'utf8').trim();
    expect(JSON.stringify(init)).not.toContain(token);
    expect(run(['init', '--workspace', workspace, '--project', 'example'], 1).ok).toBe(false);
    expect(readFileSync(init.credentials.agent, 'utf8').trim()).toBe(token);
    const draft = run(['draft', 'add', ...agent, '--file', files.note]).value;
    const id = draft.candidate.candidateId;
    const version = String(draft.candidate.version);
    expect(run(['draft', 'list', ...agent]).value).toHaveLength(1);
    expect(run(['draft', 'show', ...reviewer, '--candidate', id]).value.candidate.candidateId).toBe(id);
    expect(run(['approve', ...agent, '--candidate', id, '--version', version, '--reason', 'Agent must not approve'], 1).error?.code).toBe('forbidden');
    const plan = run(['evaluation', 'plan', ...reviewer, '--candidate', id, '--version', version, '--suite', files.suite, '--runner', files.runner, '--simulated']).value;
    expect(plan.simulated).toBe(true);
    const report = run(['evaluation', 'simulate', ...reviewer, '--candidate', id, '--version', version]).value;
    expect(report.eligibleForApproval).toBe(false);
    expect(report.measurements.every((m: { simulated: boolean }) => m.simulated)).toBe(true);
    expect(run(['approve', ...reviewer, '--candidate', id, '--version', version, '--reason', 'Synthetic example'], 1).error?.code).toBe('evidence-insufficient');
    expect(run(['publish', ...reviewer, '--candidate', id, '--version', version, '--request', 'cannot_publish'], 1).ok).toBe(false);
    const edited = run(['draft', 'edit', ...agent, '--candidate', id, '--version', version, '--file', files.note]).value;
    expect(edited.candidate.version).toBe(Number(version) + 1);
    expect(edited.plan).toBeNull(); expect(edited.report).toBeNull(); expect(edited.approval).toBeNull();
    expect(run(['draft', 'edit', ...agent, '--candidate', id, '--version', version, '--file', files.note], 1).error?.code).toBe('conflict');
    run(['draft', 'reject', ...reviewer, '--candidate', id, '--version', String(edited.candidate.version), '--reason', 'Walkthrough complete']);
    const pin = run(['session', 'start', ...agent, '--session', 'try_session']).value;
    expect(pin.releaseId).toBeNull();
    expect(run(['status', ...agent]).value.head.releaseId).toBeNull();
    expect(run(['retrieve', ...agent, '--session', 'try_session', '--query', 'fixture', '--context', 'repository-tests']).value.notes).toEqual([]);
  }, 60000);

  it('never lets the simulation helper execute a real plan', () => {
    const { files, agent, reviewer } = setup('sqlite');
    const draft = run(['draft', 'add', ...agent, '--file', files.note]).value;
    const args = ['--candidate', draft.candidate.candidateId, '--version', String(draft.candidate.version)];
    run(['evaluation', 'plan', ...reviewer, ...args, '--suite', files.suite, '--runner', files.runner, '--real']);
    expect(run(['evaluation', 'simulate', ...reviewer, ...args], 1).error?.code).toBe('forbidden');
  }, 30000);

  // Artificial numerical measurements exercise the trusted reviewer-intake protocol.
  // This test deliberately supplies non-simulated flags; it is NOT real model evidence.
  it.each(['sqlite', 'git'] as const)('%s: trusted measurement intake, publication, pinned retrieval and rollback work through CLI', backend => {
    const { directory, files, agent, reviewer } = setup(backend);
    const suite = { suiteId: 'artificial_protocol_suite', frozenAt: new Date().toISOString(), tasks: Array.from({ length: 40 }, (_, i) => ({ taskId: `task_${i}`, inputDigest: digest(`artificial_input_${i}`), graderDigest: digest(`artificial_grader_${i}`) })) };
    writeFileSync(files.suite, JSON.stringify(suite));
    function publish(request: string) {
      const draft = run(['draft', 'add', ...agent, '--file', files.note]).value;
      const args = ['--candidate', draft.candidate.candidateId, '--version', String(draft.candidate.version)];
      const plan: EvaluationPlan = run(['evaluation', 'plan', ...reviewer, ...args, '--suite', files.suite, '--runner', files.runner, '--real']).value;
      const measurements = plan.suite.tasks.flatMap(task => Array.from({ length: plan.policy.repeatsPerTask }, (_, repeat) => (plan.candidate.baseReleaseId === null ? ['no-memory', 'candidate'] : ['no-memory', 'current', 'candidate']).map(condition => ({
        taskId: task.taskId, inputDigest: task.inputDigest, repeat, condition,
        releaseId: condition === 'current' ? plan.candidate.baseReleaseId : null,
        candidateDigest: condition === 'candidate' ? digest(plan.candidate) : null,
        runner: plan.runner, simulated: false, quality: condition === 'candidate' ? 1 : 0,
        criticalFailures: 0, tokens: 10, toolCalls: 1, elapsedMs: 1, costUsd: 0.001,
      }))).flat());
      const measurementFile = join(directory, request + '.json'); writeFileSync(measurementFile, JSON.stringify(measurements));
      expect(run(['evaluation', 'record', ...reviewer, ...args, '--plan', plan.planDigest, '--measurements', measurementFile], 1).ok).toBe(false);
      const report = run(['evaluation', 'record', ...reviewer, ...args, '--plan', plan.planDigest, '--measurements', measurementFile, '--attestation', 'Artificial protocol fixture for automated testing only; no real model execution.']).value;
      expect(report.eligibleForApproval).toBe(true);
      run(['approve', ...reviewer, ...args, '--reason', 'Artificial CLI protocol test']);
      const receipt = run(['publish', ...reviewer, ...args, '--request', request]).value;
      expect(run(['publish', ...reviewer, ...args, '--request', request]).value).toEqual(receipt);
      return receipt;
    }
    const first = publish('publish_first');
    const bundle = run(['releases', 'bundle', ...agent, '--release', first.releaseId]).value;
    expect(bundle.release.releaseId).toBe(first.releaseId);
    expect(bundle.revisions.map((r: { revisionId: string }) => r.revisionId)).toEqual(
      bundle.release.manifest.notes.map((n: { revisionId: string }) => n.revisionId));
    expect(bundle.revisions[0].content).toEqual(JSON.parse(readFileSync(files.note, 'utf8')));
    const pin = run(['session', 'start', ...agent, '--session', 'pinned']).value; expect(pin.releaseId).toBe(first.releaseId);
    const original = JSON.parse(readFileSync(files.note, 'utf8')); original.lesson += ' Keep synthetic fixtures isolated.'; writeFileSync(files.note, JSON.stringify(original));
    const second = publish('publish_second'); expect(second.generation).toBe(2);
    const retrieval = run(['retrieve', ...agent, '--session', 'pinned', '--query', 'fixture', '--context', 'repository-tests', '--budget', '8000']).value;
    expect(retrieval.releaseId).toBe(first.releaseId); expect(retrieval.notes).toHaveLength(1);
    expect(run(['session', 'refresh', ...agent, '--session', 'pinned']).value.releaseId).toBe(second.releaseId);
    const rollback = run(['rollback', ...reviewer, '--release', first.releaseId, '--expected-release', second.releaseId, '--generation', '2', '--request', 'rollback', '--reason', 'Artificial rollback acceptance']).value;
    expect(rollback.generation).toBe(3);
    expect(run(['status', ...agent]).value.head.releaseId).toBe(first.releaseId);
    expect(run(['traces', ...agent, '--session', 'pinned']).value.length).toBeGreaterThan(0);
  }, 60000);
});
