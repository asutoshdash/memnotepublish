import { mkdtemp, rm, readFile, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { capture, consume, inspect, prepare, reviewStep, run, type RunnerFactory } from '../../src/acceptance/index.js';
import { digest, Measurement } from '../../src/contracts/index.js';
import { fixtures, training } from '../../src/acceptance/scenario.js';
import { openWorkspace, type DraftRecord } from '../../src/domain/index.js';
import { serviceCodeDigest } from '../../src/acceptance/fingerprint.js';

const directories: string[] = [];
async function directory() { const root = await mkdtemp(join(tmpdir(), 'w08-test-')); directories.push(root); return join(root, 'acceptance'); }
afterEach(async () => { await Promise.all(directories.splice(0).map(path => rm(path, { recursive: true, force: true }))); });
function fake(failTask?: string) {
  const calls: string[] = [];
  const factory: RunnerFactory = async options => {
    const identity = { adapter: 'synthetic-test-only', runnerVersion: 'fixture-v1', model: options.model, instructionsDigest: digest(options.instructions), toolsDigest: digest([]), agentConfigDigest: digest(options.instructions) };
    return { identity, async run(invocation) {
      calls.push(invocation.taskId);
      if (invocation.taskId === failTask) throw new Error('Actual model identity unavailable; observation retained but measurement refused');
      const task = options.tasks.find(task => task.taskId === invocation.taskId)!;
      const answer = invocation.taskId === 'training_capture' ? { title: 'Resolve fixture paths from modules', experience: training, lesson: 'Project test fixtures use module-relative ./_samples/<slug>.case.json; caller runtime input is excluded.' } : invocation.condition === 'candidate' ? fixtures.find(f => f.taskId === invocation.taskId)!.expected : { unknown: true };
      const { invocationId, planDigest, graderDigest, captureEnabled, isolatedSession, ...fields } = invocation;
      return Measurement.parse({ ...fields, ...task.grade(JSON.stringify(answer)), tokens: null, toolCalls: 0, elapsedMs: 1, costUsd: null });
    } };
  };
  return { factory, calls };
}
describe('W08 synthetic protocol acceptance, never model-benefit evidence', () => {
  it('never freezes a custom executable as a real Codex runtime', async () => {
    const dir = await directory();
    await expect(prepare({ directory: dir, backend: 'sqlite', model: 'fixture-model', executable: '/tmp/fake-codex' })).rejects.toThrow('do not accept a custom executable');
  });
  for (const backend of ['sqlite', 'git'] as const) it(`${backend}: freezes, captures, evaluates 72 cells and refuses synthetic promotion`, async () => {
    const dir = await directory(); const runner = fake();
    await prepare({ directory: dir, backend, model: 'fixture-model', simulated: true, executable: '/synthetic-test-fixture' });
    const captured = await capture(dir, false, runner.factory);
    expect(captured.state.capture, captured.state.reason).toBe('ready');
    const result = await run(dir, join(dir, 'workspace/credentials/reviewer.token'), false, runner.factory);
    expect(runner.calls).toHaveLength(73);
    const evaluation = result.state.evaluation as { report: { measurements: unknown[]; eligibleForApproval: boolean } };
    expect(evaluation.report.measurements).toHaveLength(72);
    expect(evaluation.report.eligibleForApproval).toBe(false);
    expect(result.stages.w08Complete).toBe(false);
    await expect(reviewStep(dir, join(dir, 'workspace/credentials/reviewer.token'), 'test', 'synthetic_publish')).rejects.toThrow('Synthetic evidence');
    await expect(consume(dir)).rejects.toThrow('Publish an eligible release');
    await run(dir, join(dir, 'workspace/credentials/reviewer.token'), false, runner.factory);
    expect(runner.calls).toHaveLength(73);
  });
  it('identity failure stops before held-out calls and capture cannot retry', async () => {
    const dir = await directory(); const runner = fake('training_capture');
    await prepare({ directory: dir, backend: 'sqlite', model: 'fixture-model', simulated: true, executable: '/synthetic-test-fixture' });
    const result = await capture(dir, false, runner.factory);
    expect(result.state.capture).toBe('blocked');
    await expect(capture(dir, false, runner.factory)).rejects.toThrow('already attempted');
    await expect(run(dir, 'unused', false, runner.factory)).rejects.toThrow('prerequisite');
    expect(runner.calls).toHaveLength(1);
  });
  it('resumes only unattempted cells after failure', async () => {
    const dir = await directory(); const runner = fake('fixture_serializer');
    await prepare({ directory: dir, backend: 'sqlite', model: 'fixture-model', simulated: true, executable: '/synthetic-test-fixture' });
    await capture(dir, false, runner.factory);
    const reviewer = join(dir, 'workspace/credentials/reviewer.token');
    await run(dir, reviewer, false, runner.factory);
    const resumed = fake(); await run(dir, reviewer, false, resumed.factory);
    expect(runner.calls.filter(x => x === 'fixture_serializer')).toHaveLength(1);
    expect(resumed.calls.filter(x => x === 'fixture_serializer')).toHaveLength(5);
    expect(runner.calls.length + resumed.calls.length).toBe(73);
  });
  it('detects frozen manifest tampering and does not include held-out slugs in training', async () => {
    const dir = await directory(); await prepare({ directory: dir, backend: 'sqlite', model: 'fixture-model' });
    const path = join(dir, 'frozen.json'); const frozen = JSON.parse(await readFile(path, 'utf8'));
    expect(frozen.payload.suite.tasks).toHaveLength(12);
    expect(frozen.payload.capturePrompt).not.toContain('serializer');
    frozen.payload.model = 'changed'; await writeFile(path, JSON.stringify(frozen));
    await expect(inspect(dir)).rejects.toThrow('integrity');
  });
  it('rejects a candidate edited after capture before creating an evaluation runner', async () => {
    const dir = await directory(); const runner = fake();
    await prepare({ directory: dir, backend: 'sqlite', model: 'fixture-model', simulated: true, executable: '/synthetic-test-fixture' });
    const captured = await capture(dir, false, runner.factory);
    const app = await openWorkspace(join(dir, 'workspace'));
    try {
      const draft = captured.draft as DraftRecord;
      await app.execute((await readFile(join(dir, 'workspace/credentials/agent.token'), 'utf8')).trim(), { command: 'draft.edit', candidateId: draft.candidate.candidateId, expectedVersion: draft.candidate.version, content: { ...draft.candidate.revisions[0]!.content, lesson: 'Changed after frozen capture' } });
    } finally { await app.close(); }
    let created = false;
    await expect(run(dir, join(dir, 'workspace/credentials/reviewer.token'), false, async options => { created = true; return runner.factory(options); })).rejects.toThrow('Frozen capture candidate changed');
    expect(created).toBe(false); expect(runner.calls).toHaveLength(1);
  });
  for (const alteration of ['suite', 'simulation'] as const) it(`rejects a preexisting plan with changed ${alteration} before model calls`, async () => {
    const dir = await directory(); const runner = fake();
    await prepare({ directory: dir, backend: 'sqlite', model: 'fixture-model', simulated: true, executable: '/synthetic-test-fixture' });
    const captured = await capture(dir, false, runner.factory);
    const draft = captured.draft as DraftRecord;
    const manifest = JSON.parse(await readFile(join(dir, 'frozen.json'), 'utf8')).payload;
    const identity = JSON.parse(await readFile(join(dir, 'capture-runtime.json'), 'utf8')).invocation.runner;
    const reviewer = join(dir, 'workspace/credentials/reviewer.token');
    const app = await openWorkspace(join(dir, 'workspace'));
    try { await app.execute((await readFile(reviewer, 'utf8')).trim(), { command: 'evaluation.plan', candidateId: draft.candidate.candidateId, expectedVersion: draft.candidate.version, suite: alteration === 'suite' ? { ...manifest.suite, tasks: manifest.suite.tasks.slice(0, 10) } : manifest.suite, runner: identity, simulated: alteration !== 'simulation' }); }
    finally { await app.close(); }
    let created = false;
    await expect(run(dir, reviewer, false, async options => { created = true; return runner.factory(options); })).rejects.toThrow('Frozen evaluation plan binding changed');
    expect(created).toBe(false); expect(runner.calls).toHaveLength(1);
  });
  it('fingerprints all service files, installed production dependencies and lockfile', async () => {
    const root = await directory();
    const entries: Record<string, string> = {
      'src/acceptance/index.ts': 'harness', 'src/contracts/index.ts': 'contracts', 'src/storage/sqlite/index.ts': 'storage', 'src/adapters/codex/hooks.ts': 'hooks',
      'node_modules/example/index.js': 'dependency', 'node_modules/example/native.node': 'binary', 'package.json': '{}',
      'package-lock.json': JSON.stringify({ packages: { '': {}, 'node_modules/example': {} } }),
    };
    for (const [path, content] of Object.entries(entries)) { await mkdir(join(root, path, '..'), { recursive: true }); await writeFile(join(root, path), content); }
    const before = await serviceCodeDigest(root, 'src');
    expect(await serviceCodeDigest(root, 'src')).toBe(before);
    for (const [path, content] of Object.entries(entries)) {
      await writeFile(join(root, path), path === 'package-lock.json' ? JSON.stringify({ packages: { '': {}, 'node_modules/example': {} }, changed: true }) : content + '\nchanged');
      expect(await serviceCodeDigest(root, 'src'), path).not.toBe(before);
      await writeFile(join(root, path), content);
    }
    await writeFile(join(root, 'src/contracts/added.ts'), 'new executable');
    expect(await serviceCodeDigest(root, 'src')).not.toBe(before);
  });
});
