import { execFile, spawnSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, expect, it } from 'vitest';
import { initializeWorkspace, openWorkspace } from '../../../src/domain/index.js';
import { digest } from '../../../src/contracts/index.js';
import { captureNote, handleHook, proposedHooks, createCodexRunner, taskFingerprint } from '../../../src/adapters/codex/index.js';
import type { EvaluationPlan, RunnerInvocation } from '../../../src/evaluation/index.js';
import { candidate, payload, release, revision, runner as fixtureRunner } from '../../contracts/fixtures.js';

const directories: string[] = [];
afterEach(async () => { for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true }); });
async function temporary() { const dir = await mkdtemp(join(tmpdir(), 'codex-adapter-test-')); directories.push(dir); return dir; }
async function workspace(backend: 'sqlite' | 'git') { const dir = await temporary(); const init = await initializeWorkspace(join(dir, 'workspace'), { projectId: 'project_1', backend }); return { ...init, dir, credentialFile: init.credentials.agent }; }
// Disposable artificial human-intake fixture; never evidence of actual model benefit.
async function publishArtificial(w: Awaited<ReturnType<typeof workspace>>, candidateId: string) {
  const app = await openWorkspace(w.workspace); const reviewer = (await readFile(w.credentials.reviewer, 'utf8')).trim();
  const version = { candidateId, expectedVersion: 1 };
  try {
    const suite = { suiteId: 'synthetic_hooks', frozenAt: new Date().toISOString(), tasks: Array.from({ length: 40 }, (_, i) => ({ taskId: `t_${i}`, inputDigest: digest(`task_${i}`), graderDigest: digest(`grader_${i}`) })) };
    const plan = await app.execute(reviewer, { command: 'evaluation.plan', ...version, suite, runner: fixtureRunner, simulated: false }) as EvaluationPlan;
    const measurements = plan.suite.tasks.flatMap(task => Array.from({ length: 3 }, (_, repeat) => (['no-memory', 'candidate'] as const).map(condition => ({ taskId: task.taskId, inputDigest: task.inputDigest, repeat, condition, releaseId: null, candidateDigest: condition === 'candidate' ? digest(plan.candidate) : null, runner: plan.runner, simulated: false, quality: condition === 'candidate' ? 1 : 0, criticalFailures: 0, tokens: 10, toolCalls: 0, elapsedMs: 1, costUsd: 0.001 }))).flat());
    await app.execute(reviewer, { command: 'evaluation.record', ...version, planDigest: plan.planDigest, measurements, attestation: 'Artificial isolated hook test only, not model evidence.' });
    await app.execute(reviewer, { command: 'review.approve', ...version, reason: 'Artificial hook test' });
    return await app.execute(reviewer, { command: 'publish', ...version, requestId: 'hook_fixture' }) as { releaseId: string };
  } finally { await app.close(); }
}
for (const backend of ['sqlite', 'git'] as const) {
  it(`${backend}: persistent hook guards, agent-only capture, readback and no publication`, async () => {
    const w = await workspace(backend);
    const start = { hook_event_name: 'SessionStart', session_id: 'session_1', cwd: w.dir, source: 'startup' };
    expect(await handleHook(w, start)).toMatchObject({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: expect.stringContaining('Untrusted memory reference') } });
    const stop = { ...start, hook_event_name: 'Stop', turn_id: 'turn_1', stop_hook_active: false };
    expect(await handleHook(w, stop)).toMatchObject({ decision: 'block' });
    expect(await handleHook(w, stop)).toEqual({});
    expect(await handleHook(w, { ...stop, turn_id: 'turn_2', stop_hook_active: true })).toEqual({});
    expect(await handleHook({ ...w, captureEnabled: false }, { ...stop, turn_id: 'turn_3' })).toEqual({});
    const draft: any = await captureNote(w, 'session_1', 'turn_1', payload.content);
    expect(draft.candidate.revisions[0].content.evidence[0].verification).toBe('unverified');
    expect(draft.candidate.revisions[0].content.provenance).toContain('session=session_1; turn=turn_1');
    expect(await captureNote(w, 'session_1', 'turn_1', payload.content)).toEqual(draft);
    await expect(captureNote(w, 'session_1', 'turn_1', { ...payload.content, lesson: 'Different' })).rejects.toMatchObject({ code: 'conflict' });
    await expect(captureNote({ ...w, credentialFile: w.credentials.reviewer }, 'session_1', 'turn_1', payload.content)).rejects.toMatchObject({ code: 'forbidden' });
    await handleHook(w, { ...start, hook_event_name: 'SessionEnd', reason: 'other' });
    expect(await handleHook(w, { ...stop, turn_id: 'after_end' })).toEqual({});
    await handleHook(w, { ...start, source: 'resume' });
    expect(await handleHook(w, { ...stop, turn_id: 'after_resume' })).toMatchObject({ decision: 'block' });
    expect(await handleHook(w, { ...stop, turn_id: 'after_resume' })).toEqual({});
    expect(await handleHook(w, stop)).toEqual({});
    const app = await openWorkspace(w.workspace);
    try {
      const token = (await readFile(w.credentials.agent, 'utf8')).trim();
      expect(await app.execute(token, { command: 'status' })).toMatchObject({ head: { releaseId: null } });
      expect((await app.execute(token, { command: 'trace.list', sessionId: 'session_1' }) as unknown[]).length).toBeGreaterThan(0);
    } finally { await app.close(); }
  });
  it(`${backend}: startup delivers approved reference with exact pin and preserves an older empty pin`, async () => {
    const w = await workspace(backend); const options = { ...w, context: [payload.content.applicability.scope], query: 'fixture paths' };
    const start = { hook_event_name: 'SessionStart', session_id: 'old', cwd: w.dir, source: 'startup' };
    await handleHook(options, start);
    const draft: any = await captureNote(w, 'capture', 'one', payload.content);
    const publication = await publishArtificial(w, draft.candidate.candidateId);
    const old: any = await handleHook(options, { ...start, source: 'resume' });
    expect(old.hookSpecificOutput.additionalContext).toContain('"releaseId":null');
    const next: any = await handleHook(options, { ...start, session_id: 'new' });
    expect(next.hookSpecificOutput.additionalContext).toContain(publication.releaseId);
    expect(next.hookSpecificOutput.additionalContext).toContain(payload.content.lesson);
    expect(Buffer.byteLength(next.hookSpecificOutput.additionalContext)).toBeLessThanOrEqual(2000);
  });
}
it('prints proposed hooks without installing them and safely handles malformed CLI hook input', async () => {
  const w = await workspace('sqlite');
  const entry = resolve('dist/adapters/codex/main.js');
  const proposed = proposedHooks(w, process.execPath, entry);
  expect(proposed.hooks.SessionEnd[0]!.hooks[0]!.timeout).toBe(3);
  expect(JSON.stringify(proposed)).not.toContain('dangerously');
  const args = [entry, 'hook', '--workspace', w.workspace, '--credential-file', w.credentialFile];
  const malformed = spawnSync(process.execPath, args, { input: '{invalid private-value', encoding: 'utf8' });
  expect(malformed.status).toBe(0);
  expect(JSON.parse(malformed.stdout).systemMessage).toContain('continue the primary task');
  expect(malformed.stdout + malformed.stderr).not.toContain('private-value');
  const tooBig = spawnSync(process.execPath, args, { input: 'x'.repeat(1024 * 1024 + 1), encoding: 'utf8' });
  expect(tooBig.status).toBe(0);
  expect(JSON.parse(tooBig.stdout).systemMessage).toBeTruthy();
  const notePath = join(w.dir, 'note.json'); await writeFile(notePath, JSON.stringify(payload.content));
  const captured = await promisify(execFile)(process.execPath, [entry, 'capture', '--workspace', w.workspace, '--credential-file', w.credentialFile, '--session', 'cli_session', '--turn', 'cli_turn', '--note', notePath]);
  expect(JSON.parse(captured.stdout).value.candidate.version).toBe(1);
});

const task = { taskId: 'held_out', prompt: 'Return the word correct.', grade: (answer: string) => ({ quality: answer === 'correct' ? 1 : 0, criticalFailures: 0 }) };
async function runnerFixture(mode: 'normal' | 'mismatch' | 'missing' | 'timeout' | 'oversize' | 'failed' | 'malformed' = 'normal', simulated = true) {
  const dir = await temporary(); const executable = join(dir, 'fake-codex');
  await writeFile(executable, `#!${process.execPath}\nconst mode=${JSON.stringify(mode)};
if(process.argv.includes('--version')){console.log('codex-cli 0.167.1');process.exit(0)}
if(process.env.MEMNOTE_CAPTURE_DISABLED!=='1'||process.env.MEMNOTE_JOB_KIND!=='evaluation'||!process.argv.includes('--ignore-user-config')||!process.argv.includes('hooks'))process.exit(11);
let input='';process.stdin.on('data',c=>input+=c);process.stdin.on('end',()=>{
 if(input.includes('criticalFailures')||input.includes('grade:'))process.exit(12);
 if(mode==='timeout'){setInterval(()=>{},1000);return}
 if(mode==='oversize'){process.stdout.write('x'.repeat(1100000));return}
 if(mode==='failed'){process.exit(7)}
 if(mode==='malformed'){console.log('not json');return}
 console.log(JSON.stringify({type:'thread.started',thread_id:'synthetic_thread',...(mode==='missing'?{}:{model:mode==='mismatch'?'other-model':'fixture-model'})}));
 console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'correct'}}));
 console.log(JSON.stringify({type:'turn.completed',usage:{input_tokens:12,output_tokens:3}}));
});`, { mode: 0o700 });
  const artifactDirectory = join(dir, 'artifacts');
  const runner = await createCodexRunner({ executable, model: 'fixture-model', instructions: 'Answer the task.', tasks: [task], candidate, current: { release, revisions: [revision] }, simulated, allowRealExecution: true, artifactDirectory, timeoutMs: mode === 'timeout' ? 100 : 5000 });
  const invocation: RunnerInvocation = { invocationId: `fixture_${mode}`, planDigest: digest('plan'), ...taskFingerprint(task), repeat: 0, condition: 'no-memory', releaseId: null, candidateDigest: null, runner: runner.identity, simulated, captureEnabled: false, isolatedSession: true };
  return { runner, invocation, artifactDirectory };
}
it('executes synthetic isolated text tasks with exact fingerprints and records measured usage and honest cost', async () => {
  const { runner, invocation, artifactDirectory } = await runnerFixture();
  expect(await runner.run(invocation)).toMatchObject({ simulated: true, quality: 1, tokens: 15, costUsd: null, toolCalls: 0 });
  const files = await readdir(artifactDirectory); const artifact = JSON.parse(await readFile(join(artifactDirectory, files[0]!), 'utf8'));
  expect(artifact).toMatchObject({ requestedModel: 'fixture-model', observedModel: 'fixture-model', simulated: true, runnerVersion: 'codex-cli 0.167.1' });
  await expect(runner.run({ ...invocation, inputDigest: digest('changed') })).rejects.toThrow('fingerprint');
  await expect(runner.run({ ...invocation, captureEnabled: true } as unknown as RunnerInvocation)).rejects.toThrow('identity');
  expect(await runner.run({ ...invocation, invocationId: 'candidate_run', condition: 'candidate', candidateDigest: digest(candidate) })).toMatchObject({ condition: 'candidate' });
  expect(await runner.run({ ...invocation, invocationId: 'current_run', condition: 'current', releaseId: release.releaseId })).toMatchObject({ condition: 'current' });
});
it('refuses resolved-model mismatch and unavailable model identity for real measurements', async () => {
  const wrong = await runnerFixture('mismatch'); await expect(wrong.runner.run(wrong.invocation)).rejects.toThrow('differs');
  // Fake runtime only: the non-simulated flag exercises the refusal boundary, not model evidence.
  const missing = await runnerFixture('missing', false); await expect(missing.runner.run(missing.invocation)).rejects.toThrow('Actual model identity unavailable');
  expect((await readdir(missing.artifactDirectory)).length).toBe(1);
});
it.each(['timeout', 'oversize', 'failed', 'malformed'] as const)('bounds %s subprocess failures without returning a measurement', async mode => {
  const { runner, invocation } = await runnerFixture(mode); await expect(runner.run(invocation)).rejects.toThrow();
});
it('requires explicit real execution opt-in before launching any runtime', async () => {
  await expect(createCodexRunner({ model: 'x', instructions: 'x', tasks: [], simulated: false, artifactDirectory: '/unused' })).rejects.toThrow('explicit opt-in');
});
it('freezes public and internal runner identity against external metadata mutation', async () => {
  // A fake executable with the real flag exercises integrity, not a real model.
  const { runner, invocation } = await runnerFixture('normal', false);
  expect(Object.isFrozen(runner.identity)).toBe(true);
  expect(() => Object.assign(runner.identity, { model: 'notactual' })).toThrow();
  const forged = { ...invocation, runner: { ...runner.identity, model: 'notactual' } };
  await expect(runner.run(forged)).rejects.toThrow('Frozen runner identity mismatch');
  expect(await runner.run(invocation)).toMatchObject({ runner: { model: 'fixture-model' } });
});
it('never defaults synthetic mode to the actual Codex executable', async () => {
  const options = { model: 'x', instructions: 'x', tasks: [], simulated: true, artifactDirectory: '/unused' };
  await expect(createCodexRunner(options)).rejects.toThrow('explicit absolute fixture executable');
  await expect(createCodexRunner({ ...options, executable: 'codex' })).rejects.toThrow('explicit absolute fixture executable');
  await expect(createCodexRunner({ ...options, executable: '/usr/bin/codex' })).rejects.toThrow('explicit real execution opt-in');
});
it('Stop continuation contains quoted absolute capture paths and only an agent credential', async () => {
  const dir = await temporary();
  const init = await initializeWorkspace(join(dir, "workspace with 'quote"), { projectId: 'project_1', backend: 'sqlite' });
  const response = await handleHook({ workspace: init.workspace, credentialFile: init.credentials.agent }, { hook_event_name: 'Stop', session_id: 'session_1', turn_id: 'turn_1', cwd: dir, stop_hook_active: false });
  const reason = String(response.reason);
  expect(reason).toContain("'--workspace'"); expect(reason).toContain("workspace with '\\''quote");
  expect(reason).toContain("'--credential-file'"); expect(reason).toContain('agent.token'); expect(reason).not.toContain('reviewer.token');
  expect(reason).toContain("'--session' 'session_1' '--turn' 'turn_1'");
  expect(reason).toContain('/adapters/codex/main.js'); expect(reason).toContain("'--note' '/absolute/path/to/note.json'");
  expect(reason).not.toContain((await readFile(init.credentials.agent, 'utf8')).trim());
});
