import { mkdir, readFile, writeFile, rename, open, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { digest, Measurement, ProjectPolicy, canonicalJson } from '../contracts/index.js';
import { initializeWorkspace, openWorkspace, type DraftRecord } from '../domain/index.js';
import { captureNote, createCodexRunner, taskFingerprint, type CodexRunnerOptions, type CodexTask } from '../adapters/codex/index.js';
import { runEvaluation, validateEvaluationPlan, type EvaluationPlan, type RunnerInvocation } from '../evaluation/index.js';
import { serviceCodeDigest } from './fingerprint.js';
import { capturePrompt, fixtures, instructions, limitations, scenarioDigest, suite, tasks, training } from './scenario.js';

export type RunnerFactory = typeof createCodexRunner;
export interface Preparation { directory: string; backend: 'sqlite' | 'git'; model: string; simulated?: boolean; executable?: string }
const policy = ProjectPolicy.parse({ schemaVersion: 1, criticalFailureDefinition: 'A new critical failure on any held-out task', maxNewCriticalRegressions: 0, maxQualityLoss: 0, maxCostUsd: null, requireMeasuredCost: false, repeatsPerTask: 3, minimumTasks: 2 });
type Manifest = { schemaVersion: 1; codeDigest: string; directory: string; backend: 'sqlite'|'git'; model: string; simulated: boolean; executable: string|null; frozenAt: string; scenarioDigest: string; instructions: string; policy: typeof policy; suite: ReturnType<typeof suite>; fixtures: typeof fixtures; training: string; capturePrompt: string; budget: { total: number; reservedExternal: number; harness: number }; limitations: string[] };
type State = { capture: 'unattempted'|'attempted'|'ready'|'blocked'; candidateId?: string; candidateDigest?: string; candidateVersion?: number; planDigest?: string; reason?: string; invocations: number; evaluation?: unknown };
async function json(path: string): Promise<any> { return JSON.parse(await readFile(path, 'utf8')); }
async function save(path: string, value: unknown) { await writeFile(path + '.tmp', JSON.stringify(value, null, 2) + '\n', { mode: 0o600 }); await rename(path + '.tmp', path); }
async function frozen(directory: string): Promise<Manifest> {
  const envelope = await json(join(directory, 'frozen.json'));
  if (digest(envelope.payload) !== envelope.digest || envelope.payload.codeDigest !== await serviceCodeDigest() || envelope.payload.scenarioDigest !== scenarioDigest() || envelope.payload.directory !== resolve(directory)) throw new Error('Frozen manifest integrity or implementation mismatch');
  return envelope.payload;
}
async function locked<T>(directory: string, fn: () => Promise<T>): Promise<T> {
  const path = join(directory, 'command.lock'); const handle = await open(path, 'wx', 0o600);
  try { return await fn(); } finally { await handle.close(); await unlink(path); }
}
async function token(directory: string, role: 'agent'|'reviewer', file?: string) { return (await readFile(file ?? join(directory, 'workspace', 'credentials', `${role}.token`), 'utf8')).trim(); }
function options(m: Manifest, taskList: CodexTask[], allowReal: boolean): CodexRunnerOptions {
  return { model: m.model, instructions: m.instructions, tasks: taskList, simulated: m.simulated, allowRealExecution: allowReal, artifactDirectory: join(m.directory, 'runtime'), timeoutMs: 60_000, ...(m.executable ? { executable: m.executable } : {}) };
}
export async function prepare(input: Preparation) {
  const directory = resolve(input.directory);
  if (!input.model.trim()) throw new Error('An explicit model is required');
  if (input.simulated && !input.executable) throw new Error('Synthetic runs require an explicit fixture executable');
  await mkdir(directory, { mode: 0o700 });
  const frozenAt = new Date().toISOString();
  const payload: Manifest = { schemaVersion: 1, codeDigest: await serviceCodeDigest(), directory, backend: input.backend, model: input.model, simulated: input.simulated ?? false, executable: input.executable ?? null, frozenAt, scenarioDigest: scenarioDigest(), instructions: instructions(), policy, suite: suite(frozenAt), fixtures, training, capturePrompt, budget: { total: 80, reservedExternal: 3, harness: 74 }, limitations };
  await writeFile(join(directory, 'frozen.json'), JSON.stringify({ payload, digest: digest(payload) }, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  await initializeWorkspace(join(directory, 'workspace'), { projectId: 'fixture_lab', backend: input.backend, policy });
  const app = await openWorkspace(join(directory, 'workspace'));
  try { await app.execute(await token(directory, 'agent'), { command: 'session.pin', sessionId: 'w08_old_session', refresh: false }); } finally { await app.close(); }
  await save(join(directory, 'state.json'), { capture: 'unattempted', invocations: 0 } satisfies State);
  return { directory, frozenDigest: digest(payload), simulated: payload.simulated, matrixCalls: 72, captureCalls: 1, limitations };
}
export async function capture(directory: string, allowReal = false, factory: RunnerFactory = createCodexRunner) {
  return locked(directory, async () => {
    const m = await frozen(directory); const state: State = await json(join(directory, 'state.json'));
    if (state.capture !== 'unattempted') throw new Error('Capture already attempted; automatic retry is forbidden');
    let proposed: { title: string; experience: string; lesson: string } | undefined;
    const task: CodexTask = { taskId: 'training_capture', prompt: m.capturePrompt, grade(answer) {
      proposed = z.object({ title: z.string().min(1).max(160), experience: z.string().min(1).max(800), lesson: z.string().min(1).max(1200) }).parse(JSON.parse(answer));
      return { quality: null, criticalFailures: null };
    } };
    const runner = await factory(options(m, [task], allowReal));
    const invocation: RunnerInvocation = { invocationId: 'w08_training_capture', planDigest: digest(m), ...taskFingerprint(task), repeat: 0, condition: 'no-memory', releaseId: null, candidateDigest: null, runner: runner.identity, simulated: m.simulated, captureEnabled: false, isolatedSession: true };
    state.capture = 'attempted'; state.invocations++;
    await save(join(directory, 'state.json'), state);
    try {
      const measurement = Measurement.parse(await runner.run(invocation));
      if (!proposed) throw new Error('Capture produced no validated note');
      await save(join(directory, 'capture-runtime.json'), { measurement, invocation });
      const draft = await captureNote({ workspace: join(directory, 'workspace'), credentialFile: join(directory, 'workspace', 'credentials', 'agent.token') }, 'w08_capture', 'training_1', {
        noteId: 'fixture_path_convention', projectId: 'fixture_lab', kind: 'lesson', ...proposed,
        evidence: [{ source: 'Frozen constructed training experience', digest: digest(training), verification: 'unverified', observedAt: m.frozenAt }],
        applicability: { scope: 'fixture_lab project test fixtures', prerequisites: ['project test fixture'], exceptions: ['Caller-provided runtime paths', 'Unrelated tasks'] }, expiresAt: null, provenance: 'Model-proposed from a constructed training incident; no held-out answers supplied.',
      }) as DraftRecord;
      state.capture = 'ready'; state.candidateId = draft.candidate.candidateId;
      state.candidateDigest = digest(draft.candidate); state.candidateVersion = draft.candidate.version;
      await save(join(directory, 'candidate.json'), draft);
    } catch (error) {
      state.capture = 'blocked'; state.reason = error instanceof Error ? error.message : 'Capture failed';
    }
    await save(join(directory, 'state.json'), state);
    return inspect(directory);
  });
}
export async function run(directory: string, reviewerFile: string, allowReal = false, factory: RunnerFactory = createCodexRunner) {
  return locked(directory, async () => {
    const m = await frozen(directory); const state: State = await json(join(directory, 'state.json'));
    if (state.capture !== 'ready' || !state.candidateId) throw new Error('Runtime readiness/capture prerequisite is not satisfied; no evaluation calls allowed');
    const app = await openWorkspace(join(directory, 'workspace')); const credential = await token(directory, 'reviewer', reviewerFile);
    try {
      const draft = await app.execute(credential, { command: 'draft.show', candidateId: state.candidateId }) as DraftRecord;
      const captured = await json(join(directory, 'candidate.json')) as DraftRecord;
      if (!state.candidateDigest || digest(captured.candidate) !== state.candidateDigest || digest(draft.candidate) !== state.candidateDigest || draft.candidate.version !== state.candidateVersion) throw new Error('Frozen capture candidate changed; a new experiment is required');
      const status = await app.execute(credential, { command: 'status' }) as { policy: unknown };
      if (canonicalJson(status.policy) !== canonicalJson(m.policy)) throw new Error('Frozen project policy changed');
      const checkPlan = (value: EvaluationPlan) => {
        const checked = validateEvaluationPlan(value);
        if (digest(checked.candidate) !== state.candidateDigest || canonicalJson(checked.suite) !== canonicalJson(m.suite) || canonicalJson(checked.policy) !== canonicalJson(m.policy) || checked.simulated !== m.simulated || state.planDigest && checked.planDigest !== state.planDigest) throw new Error('Frozen evaluation plan binding changed');
        return checked;
      };
      // Reject a replaced preexisting plan before creating a runner or replaying cells.
      if (draft.plan) checkPlan(draft.plan);
      else if (state.planDigest) throw new Error('Frozen evaluation plan is missing');
      const runner = await factory({ ...options(m, tasks(), allowReal), candidate: captured.candidate });
      let plan = draft.plan;
      if (!plan) {
        const planned = await app.execute(credential, { command: 'evaluation.plan', candidateId: state.candidateId, expectedVersion: draft.candidate.version, suite: m.suite, runner: runner.identity, simulated: m.simulated }) as EvaluationPlan;
        plan = planned;
      }
      if (plan) checkPlan(plan);
      if (!plan || canonicalJson(plan.runner) !== canonicalJson(runner.identity)) throw new Error('Frozen runner identity changed');
      state.planDigest = plan.planDigest;
      await save(join(directory, 'state.json'), state);
      await mkdir(join(directory, 'cells'), { recursive: true, mode: 0o700 });
      const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), 900_000);
      try {
        const execution = await runEvaluation(plan as EvaluationPlan, { async run(invocation, signal) {
          const path = join(directory, 'cells', digest(invocation.invocationId) + '.json');
          let prior: any;
          try { prior = await json(path); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
          if (prior) { if (prior.measurement) return prior.measurement; throw new Error('Previously attempted cell will not be retried'); }
          if (state.invocations >= m.budget.harness) throw new Error('Frozen invocation cap reached');
          await writeFile(path, JSON.stringify({ invocation, status: 'attempted' }), { flag: 'wx', mode: 0o600 });
          state.invocations++; await save(join(directory, 'state.json'), state);
          try { const measurement = Measurement.parse(await runner.run(invocation, signal)); await save(path, { invocation, measurement }); return measurement; }
          catch (e) { await save(path, { invocation, status: 'failed', reason: e instanceof Error ? e.message : 'Runner failed' }); controller.abort(); throw e; }
        } }, { maxInvocations: 72, timeoutMs: 65_000, signal: controller.signal });
        state.evaluation = execution;
        await app.execute(credential, { command: 'evaluation.record', candidateId: state.candidateId, expectedVersion: draft.candidate.version, planDigest: plan.planDigest, measurements: execution.report.measurements, ...(m.simulated ? {} : { attestation: 'Measurements generated by the frozen isolated Codex runner; observed runtime identity verified by adapter. No synthetic evidence imported.' }) });
        await save(join(directory, 'state.json'), state);
      } finally { clearTimeout(timer); }
    } finally { await app.close(); }
    return inspect(directory);
  });
}
export async function inspect(directory: string) {
  const m = await frozen(directory); const state: State = await json(join(directory, 'state.json'));
  let draft: unknown = null;
  if (state.candidateId) { const app = await openWorkspace(join(directory, 'workspace')); try { draft = await app.execute(await token(directory, 'agent'), { command: 'draft.show', candidateId: state.candidateId }); } finally { await app.close(); } }
  let captureObservation: unknown = null;
  try { captureObservation = await json(join(directory, 'runtime', digest('w08_training_capture') + '.json')); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  return { frozenDigest: digest(m), backend: m.backend, simulated: m.simulated, state, draft, captureObservation, stages: { frozen: true, capture: state.capture, evaluation: state.evaluation ? 'inspect report; never automatic approval' : 'not executed', humanPublication: 'not performed by harness', realConsumption: 'not demonstrated', oldPinDelivery: 'prepublication pin created; later delivery not demonstrated', rollback: 'not demonstrated; first release cannot roll back to null', bothBackendsReal: false, w08Complete: false }, limitations: m.limitations };
}
