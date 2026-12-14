import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { digest } from '../../src/contracts/index.js';
import type { EvaluationPlan } from '../../src/evaluation/index.js';

const captureArgs = (file: string) => ['--artifact', file, '--lines', '1-2', '--agent', 'synthetic-example'];
const cli = resolve('dist/cli/main.js');
const directories: string[] = [];
type Envelope = { ok: boolean; value?: any; error?: { code: string; message: string } };
function run(args: string[], expected = 0, environment: NodeJS.ProcessEnv = {}): Envelope {
  const env = { ...process.env }; delete env.MEMNOTE_CREDENTIAL_FILE; delete env.MEMNOTE_HOME; delete env.MEMNOTE_PROJECT; Object.assign(env, environment);
  const result = spawnSync(process.execPath, [cli, ...args, '--json'], { encoding: 'utf8', timeout: 20000, maxBuffer: 8 * 1024 * 1024, env });
  if (result.status !== expected) throw new Error(`CLI status ${result.status}, expected ${expected}: ${result.stderr || result.error?.message}`);
  return JSON.parse(expected === 0 ? result.stdout : result.stderr) as Envelope;
}
function setup(backend: 'sqlite' | 'git') {
  const directory = mkdtempSync(join(tmpdir(), 'memnote-cli-')); directories.push(directory);
  const workspace = join(directory, 'workspace'); const example = join(directory, 'inputs');
  const init = run(['init', '--workspace', workspace, '--backend', backend]).value;
  const files = run(['example', '--workspace', workspace, '--out', example]).value.files;
  expect(JSON.parse(readFileSync(files.note, 'utf8'))).not.toHaveProperty('projectId');
  const agent = ['--workspace', workspace, '--credential-file', init.credentials.agent];
  const reviewer = ['--workspace', workspace, '--credential-file', init.credentials.reviewer];
  return { directory, workspace, init, files, agent, reviewer };
}
afterEach(() => { for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true }); });

describe('built user-facing CLI', () => {
  it('offers help without credentials and rejects unknown flags without leaking their values', () => {
    const help = spawnSync(process.execPath, [cli, '--help'], { encoding: 'utf8', timeout: 10000 });
    expect(help.status).toBe(0); expect(help.stdout).toContain('draft add'); expect(help.stdout).toContain('cannot authorize publication');
    expect(help.stdout).not.toMatch(/workspace|--directory|project/i);
    expect(run(['init', '--project', 'unused'], 1).error?.code).toBe('invalid-input');
    expect(run(['project', 'init'], 1).error?.code).toBe('invalid-input');
    const result = spawnSync(process.execPath, [cli, 'status', '--token', 'never-print-this-secret', '--json'], { encoding: 'utf8', timeout: 10000 });
    expect(result.status).toBe(1); expect(result.stderr).not.toContain('never-print-this-secret');
    expect(JSON.parse(result.stderr)).toMatchObject({ ok: false, error: { code: 'invalid-input' } });
    expect(run(['draft', 'list'], 1).error?.code).toBe('unauthenticated');
  });

  it('opens independent installations and inspects frozen model inputs by evaluation ID', () => {
    const directory = mkdtempSync(join(tmpdir(), 'memnote-managed-cli-'));
    directories.push(directory);
    const env = { XDG_DATA_HOME: directory, MEMNOTE_PROJECT: 'ignored', MEMNOTE_HOME: join(directory, 'library') };
    const repository = join(directory, 'repository');
    mkdirSync(repository);
    const git = (...args: string[]) => execFileSync('git', ['-C', repository, ...args], { stdio: 'pipe' });
    git('init');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '--allow-empty', '-m', 'Initial fixture');
    const invoke = (args: string[], status = 0) => run(args, status, env);
    const init = invoke(['setup', '--repo', repository]).value;
    expect(init.backend).toBe('sqlite');
    expect(init).not.toHaveProperty('projectId');
    expect(init.credentials.agent).toBe(join(env.MEMNOTE_HOME, 'credentials', 'agent.token'));
    expect(init).not.toHaveProperty('workspace');
    const agent = ['--credential-file', init.credentials.agent];
    const reviewer = ['--credential-file', init.credentials.reviewer];
    const transcript = join(directory, 'desk-session.md');
    writeFileSync(transcript, 'Desk agent: Renewal declined.\nChecker: An active hold prevented renewal.\n');
    const draft = invoke(['note', 'add', ...agent, '--title', 'Check holds', '--experience', 'An active hold prevented renewal.',
      '--lesson', 'Check active holds before renewal.', '--scope', 'Desk', '--source', 'case-1', ...captureArgs(transcript)]).value;
    const otherEnv = { ...env, MEMNOTE_HOME: join(directory, 'other') };
    const elsewhere = (args: string[], status = 0) => run(args, status, otherEnv);
    const other = elsewhere(['init', '--backend', 'git']).value;
    expect(elsewhere(['init']).value).toEqual(other);
    expect(elsewhere(['init', '--backend', 'sqlite'], 1).error?.code).toBe('conflict');
    expect(elsewhere(['draft', 'list', '--credential-file', other.credentials.agent]).value).toEqual([]);
    expect(elsewhere(['draft', 'list', ...agent], 1).error?.code).toBe('unauthenticated');
    const spec = join(directory, 'checks.json');
    writeFileSync(spec, JSON.stringify({
      schemaVersion: 1, suiteId: 'fixture', model: 'fixture-model', instructions: 'Answer the library question.',
      maxRequests: 12, maxOutputTokens: 100, tasks: [0, 1].map(i => ({
        taskId: 'question_' + i, prompt: 'Library question ' + i, expected: { answer: 'synthetic-grading-key' }, critical: true,
      })),
    }));
    const { evaluationId } = invoke(['evaluate', 'prepare', ...reviewer, '--candidate', draft.candidate.candidateId,
      '--version', '1', '--spec', spec]).value;
    expect(evaluationId).toEqual(expect.any(String));
    const evaluation = ['--evaluation', evaluationId];
    const inspection = invoke(['evaluate', 'inspect', ...reviewer, ...evaluation]).value;
    expect(inspection).toMatchObject({ evaluationId, candidate: { candidateId: draft.candidate.candidateId }, state: { status: 'prepared' } });
    expect(inspection).not.toHaveProperty('directory');
    expect(JSON.stringify(inspection.modelInputs)).toContain('Library question 0');
    expect(JSON.stringify(inspection.modelInputs)).not.toContain('synthetic-grading-key');
    expect(invoke(['evaluate', 'inspect', ...reviewer, '--evaluation', '../library'], 1).error?.code).toBe('invalid-input');
    expect(invoke(['evaluate', 'run', ...reviewer, ...evaluation], 1).ok).toBe(false);
    expect(invoke(['evaluate', 'inspect', ...reviewer, ...evaluation]).value.state.attemptedRequests).toBe(0);
    expect(invoke(['verify-publication', ...reviewer, ...evaluation, '--release', 'a'.repeat(64)], 1).error?.code).toBe('evidence-insufficient');
  }, 60000);

  it.each(['sqlite', 'git'] as const)('%s: end-user draft/review flow persists across processes and refuses synthetic publication', backend => {
    const { workspace, init, files, agent, reviewer } = setup(backend);
    expect(init.backend).toBe(backend);
    const token = readFileSync(init.credentials.agent, 'utf8').trim();
    expect(JSON.stringify(init)).not.toContain(token);
    expect(run(['init', '--workspace', workspace], 1).ok).toBe(false);
    expect(readFileSync(init.credentials.agent, 'utf8').trim()).toBe(token);
    const draft = run(['draft', 'add', ...agent, '--file', files.note, ...captureArgs(files.session)]).value;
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

  it('accepts one reviewed model suggestion only against its original source', () => {
    const { files, directory, agent } = setup('sqlite');
    const source = ['--artifact', files.session, '--lines', '2-2'];
    const citation = run(['draft', 'preview', ...source]).value;
    const previewFile = join(directory, 'preview.json');
    writeFileSync(previewFile, JSON.stringify({ ok: true, value: citation }));
    const file = join(directory, 'proposals.json');
    const proposal = { kind: 'lesson', title: 'Fixture path', experience: 'The checker reproduced the failure.', lesson: 'Use a module-relative path.',
      applicability: { scope: 'Repository tests', prerequisites: [], exceptions: [] } };
    writeFileSync(file, JSON.stringify({ ok: true, value: { source: citation, drafter: { kind: 'model', name: 'offline-fixture' }, proposals: [proposal] } }));
    const accept = ['draft', 'accept', ...agent, ...source, '--file', file];
    expect(run([...accept, '--proposal', '2'], 1).error?.code).toBe('invalid-input');
    expect(run(['draft', 'list', ...agent]).value).toEqual([]);
    const saved = run([...accept, '--proposal', '1']).value.candidate.revisions[0];
    expect(saved.content.sessionEvidence).toEqual({ source: citation, drafter: { kind: 'model', name: 'offline-fixture' } });
    writeFileSync(files.session, 'Different first line\n' + citation.passage);
    expect(run([...accept, '--proposal', '1'], 1).error?.code).toBe('conflict');
    expect(run(['draft', 'generate', ...agent, ...source, '--preview', previewFile, '--model', 'fixture', '--confirm-paid'], 1).error?.code).toBe('conflict');
    expect(run(['draft', 'list', ...agent]).value).toHaveLength(1);
  });

  it('never lets the simulation helper execute a real plan', () => {
    const { files, agent, reviewer } = setup('sqlite');
    const draft = run(['draft', 'add', ...agent, '--file', files.note, ...captureArgs(files.session)]).value;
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
      const draft = run(['draft', 'add', ...agent, '--file', files.note, ...captureArgs(files.session)]).value;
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
      const receipt = run(['publish', ...reviewer, ...args, '--request', request]).value;
      expect(run(['publish', ...reviewer, ...args, '--request', request]).value).toEqual(receipt);
      return receipt;
    }
    const first = publish('publish_first');
    const bundle = run(['releases', 'bundle', ...agent, '--release', first.releaseId]).value;
    expect(bundle.release.releaseId).toBe(first.releaseId);
    expect(bundle.release.manifest.schemaVersion).toBe(3);
    expect(bundle.release.manifest).not.toHaveProperty('projectId');
    expect(bundle.revisions[0].content).not.toHaveProperty('projectId');
    expect(bundle.release.manifest).not.toHaveProperty('approval');
    expect(bundle.revisions.map((r: { revisionId: string }) => r.revisionId)).toEqual(
      bundle.release.manifest.notes.map((n: { revisionId: string }) => n.revisionId));
    expect(bundle.revisions[0].content).toEqual({ ...JSON.parse(readFileSync(files.note, 'utf8')), sessionEvidence: {
      source: run(['draft', 'preview', '--artifact', files.session, '--lines', '1-2']).value,
      drafter: { kind: 'agent', name: 'synthetic-example' },
    } });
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
