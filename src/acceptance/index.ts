import { mkdir, readFile, writeFile, rename, open, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { digest, Measurement, ProjectPolicy, canonicalJson } from '../contracts/index.js';
import { initializeWorkspace, openWorkspace, type DraftRecord } from '../domain/index.js';
import { captureNote, createCodexRunner, taskFingerprint, type CodexRunnerOptions, type CodexTask } from '../adapters/codex/index.js';
import { runEvaluation, validateEvaluationPlan, type EvaluationPlan, type RunnerInvocation } from '../evaluation/index.js';
import { createResponsesRunner } from '../adapters/responses/index.js';
import { serviceCodeDigest } from './fingerprint.js';
import { capturePrompt, fixtures, instructions, limitations, scenarioDigest, suite, tasks, training, responseFormats } from './scenario.js';

export type RunnerFactory = typeof createCodexRunner;
export interface ExecutionOptions { budgetConfirmed?: boolean; responsesFactory?: typeof createResponsesRunner; transport?: typeof fetch }
export interface Preparation { adapter?: 'codex'|'responses'; apiBudget?: { maxRequests: number; maxOutputTokens: number }; directory: string; backend: 'sqlite' | 'git'; model: string; simulated?: boolean; executable?: string }
const policy = ProjectPolicy.parse({ schemaVersion: 1, criticalFailureDefinition: 'A new critical failure on any held-out task', maxNewCriticalRegressions: 0, maxQualityLoss: 0, maxCostUsd: null, requireMeasuredCost: false, repeatsPerTask: 3, minimumTasks: 2 });
type Manifest = { schemaVersion: 1; adapter: 'codex'|'responses'; apiBudget: { maxRequests: number; maxOutputTokens: number } | null; codeDigest: string; directory: string; backend: 'sqlite'|'git'; model: string; simulated: boolean; executable: string|null; frozenAt: string; scenarioDigest: string; instructions: string; policy: typeof policy; suite: ReturnType<typeof suite>; fixtures: typeof fixtures; training: string; capturePrompt: string; responseFormats: typeof responseFormats; budget: { total: number; reservedExternal: number; harness: number }; limitations: string[] };
type State = { capture: 'unattempted'|'attempted'|'ready'|'blocked'; candidateId?: string; candidateDigest?: string; candidateVersion?: number; planDigest?: string; reason?: string; invocations: number; evaluation?: unknown; publication?: unknown; consumption?: unknown };
async function json(path: string): Promise<any> { return JSON.parse(await readFile(path, 'utf8')); }
async function save(path: string, value: unknown) { await writeFile(path + '.tmp', JSON.stringify(value, null, 2) + '\n', { mode: 0o600 }); await rename(path + '.tmp', path); }
async function frozen(directory: string): Promise<Manifest> {
  const envelope = await json(join(directory, 'frozen.json'));
  if (digest(envelope.payload) !== envelope.digest || envelope.payload.codeDigest !== await serviceCodeDigest() || envelope.payload.scenarioDigest !== scenarioDigest() || canonicalJson(envelope.payload.responseFormats) !== canonicalJson(responseFormats) || envelope.payload.directory !== resolve(directory)) throw new Error('Frozen manifest integrity or implementation mismatch');
  return envelope.payload;
}
async function locked<T>(directory: string, fn: () => Promise<T>): Promise<T> {
  const path = join(directory, 'command.lock'); const handle = await open(path, 'wx', 0o600);
  try { return await fn(); } finally { await handle.close(); await unlink(path); }
}
async function token(directory: string, role: 'agent'|'reviewer', file?: string) { return (await readFile(file ?? join(directory, 'workspace', 'credentials', `${role}.token`), 'utf8')).trim(); }
function options(m: Manifest, taskList: CodexTask[], allowReal: boolean): CodexRunnerOptions {
  return { model: m.model, modelProvider: 'openai', serviceTier: null, reasoningEffort: 'medium', instructions: m.instructions, tasks: taskList, simulated: m.simulated, allowRealExecution: allowReal, artifactDirectory: join(m.directory, 'runtime'), timeoutMs: 60_000, ...(m.executable ? { executable: m.executable } : {}) };
}
async function runnerFor(m: Manifest, taskList: CodexTask[], allowReal: boolean, factory: RunnerFactory, execution: ExecutionOptions, candidate?: DraftRecord['candidate']) {
  if (!m.simulated && (factory !== createCodexRunner || execution.responsesFactory || execution.transport)) throw new Error('Runner injection is only permitted in synthetic mode');
  if (m.adapter === 'codex') {
    if (execution.budgetConfirmed || execution.responsesFactory || execution.transport) throw new Error('Responses execution options cannot be used with Codex');
    return factory({ ...options(m, taskList, allowReal), ...(candidate ? { candidate } : {}) });
  }
  if (m.adapter !== 'responses' || !m.apiBudget) throw new Error('Invalid frozen adapter or API budget');
  // Do not access the credential until both independent execution gates pass.
  if (!m.simulated && (!allowReal || !execution.budgetConfirmed)) throw new Error('Responses execution requires --allow-real and --confirm-budget');
  const apiKey = m.simulated ? undefined : process.env.OPENAI_API_KEY;
  if (!m.simulated && !apiKey?.trim()) throw new Error('Responses execution requires OPENAI_API_KEY');
  const base = options(m, taskList, allowReal);
  return (execution.responsesFactory ?? createResponsesRunner)({ model: base.model, instructions: base.instructions, tasks: taskList, outputSchemas: m.responseFormats, simulated: m.simulated, artifactDirectory: base.artifactDirectory, timeoutMs: 60_000, allowRealExecution: allowReal, budgetConfirmed: execution.budgetConfirmed ?? false, budget: m.apiBudget, ...(apiKey ? { apiKey } : {}), ...(execution.transport ? { transport: execution.transport } : {}), ...(candidate ? { candidate } : {}) });
}
export async function prepare(input: Preparation) {
  const directory = resolve(input.directory);
  if (!input.model.trim()) throw new Error('An explicit model is required');
  const adapter = input.adapter ?? 'codex';
  if (!['codex', 'responses'].includes(adapter)) throw new Error('Invalid adapter');
  if (adapter === 'responses') {
    if (input.executable) throw new Error('Responses does not accept an executable');
    if (!input.apiBudget || !Number.isSafeInteger(input.apiBudget.maxRequests) || input.apiBudget.maxRequests < 1 || input.apiBudget.maxRequests > 80 || !Number.isSafeInteger(input.apiBudget.maxOutputTokens) || input.apiBudget.maxOutputTokens < 1 || input.apiBudget.maxOutputTokens > 32768) throw new Error('Responses requires request budget 1..80 and output-token budget 1..32768');
  } else if (input.apiBudget) throw new Error('API budgets require the Responses adapter');
  if (adapter === 'codex' && !input.simulated && input.executable) throw new Error('Real Codex runs do not accept a custom executable');
  if (adapter === 'codex' && input.simulated && !input.executable) throw new Error('Synthetic runs require an explicit fixture executable');
  await mkdir(directory, { mode: 0o700 });
  const frozenAt = new Date().toISOString();
  const payload: Manifest = { schemaVersion: 1, adapter, apiBudget: input.apiBudget ?? null, codeDigest: await serviceCodeDigest(), directory, backend: input.backend, model: input.model, simulated: input.simulated ?? false, executable: input.executable ?? null, frozenAt, scenarioDigest: scenarioDigest(), instructions: instructions(), policy, suite: suite(frozenAt), fixtures, training, capturePrompt, responseFormats: structuredClone(responseFormats), budget: { total: 80, reservedExternal: 3, harness: 74 }, limitations };
  await writeFile(join(directory, 'frozen.json'), JSON.stringify({ payload, digest: digest(payload) }, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  await initializeWorkspace(join(directory, 'workspace'), { projectId: 'fixture_lab', backend: input.backend, policy });
  const app = await openWorkspace(join(directory, 'workspace'));
  try { await app.execute(await token(directory, 'agent'), { command: 'session.pin', sessionId: 'w08_old_session', refresh: false }); } finally { await app.close(); }
  await save(join(directory, 'state.json'), { capture: 'unattempted', invocations: 0 } satisfies State);
  return { directory, frozenDigest: digest(payload), simulated: payload.simulated, adapter, apiBudget: payload.apiBudget, modelCalls: 0, matrixCalls: 72, captureCalls: 1, limitations };
}
export async function capture(directory: string, allowReal = false, factory: RunnerFactory = createCodexRunner, execution: ExecutionOptions = {}) {
  return locked(directory, async () => {
    const m = await frozen(directory); const state: State = await json(join(directory, 'state.json'));
    if (state.capture !== 'unattempted') throw new Error('Capture already attempted; automatic retry is forbidden');
    let proposed: { title: string; experience: string; lesson: string } | undefined;
    const task: CodexTask = { taskId: 'training_capture', taskOrigin: { kind: 'constructed-case' }, prompt: m.capturePrompt, grade(answer) {
      proposed = z.object({ title: z.string().min(1).max(160), experience: z.string().min(1).max(800), lesson: z.string().min(1).max(1200) }).parse(JSON.parse(answer));
      return { quality: null, criticalFailures: null };
    } };
    const runner = await runnerFor(m, [task], allowReal, factory, execution);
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
export async function run(directory: string, reviewerFile: string, allowReal = false, factory: RunnerFactory = createCodexRunner, execution: ExecutionOptions = {}) {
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
      const runner = await runnerFor(m, tasks(), allowReal, factory, execution, captured.candidate);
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
        await app.execute(credential, { command: 'evaluation.record', candidateId: state.candidateId, expectedVersion: draft.candidate.version, planDigest: plan.planDigest, measurements: execution.report.measurements, ...(m.simulated ? {} : { attestation: m.adapter === 'responses' ? 'Measurements generated by the separate Responses API text-task runner; response.model exactly matched the frozen requested model. This is not Codex hook/runtime evidence. No synthetic evidence imported.' : 'Measurements generated by the frozen isolated Codex runner; observed runtime identity verified by adapter. No synthetic evidence imported.' }) });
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
  return { frozenDigest: digest(m), backend: m.backend, adapter: m.adapter, apiBudget: m.apiBudget, experiment: m.adapter === 'responses' ? 'Separate Responses API text-task experiment; not Codex hook/runtime proof; no dollar cap; costs unavailable' : 'Codex CLI runtime experiment', simulated: m.simulated, state, draft, captureObservation, stages: { frozen: true, capture: state.capture, evaluation: state.evaluation ? 'inspect exact report before human approval' : 'not executed', humanPublication: state.publication ? 'performed after explicit review-step' : 'not performed', realConsumption: state.consumption ? 'delivery demonstrated; causal benefit remains separate' : 'not demonstrated', oldPinDelivery: 'prepublication pin remains pinned to null', rollback: 'not demonstrated; second independently approved release required', bothBackendsReal: false, w08Complete: false }, limitations: m.limitations };
}

/** Explicit human gate. The domain independently rejects simulated, ineligible, stale or edited evidence. */
export async function reviewStep(directory: string, reviewerFile: string, reason: string, requestId: string) {
  return locked(directory, async () => {
    const m = await frozen(directory); const state: State = await json(join(directory, 'state.json'));
    if (m.simulated) throw new Error('Synthetic evidence can never be published');
    if (!state.candidateId || !state.candidateVersion || !state.evaluation) throw new Error('Complete and inspect eligible real evaluation before review-step');
    const report = (state.evaluation as { report?: { eligibleForApproval?: boolean } }).report;
    if (report?.eligibleForApproval !== true) throw new Error('Frozen report is not eligible for approval');
    const app = await openWorkspace(join(directory, 'workspace')); const credential = await token(directory, 'reviewer', reviewerFile);
    try {
      await app.execute(credential, { command: 'review.approve', candidateId: state.candidateId, expectedVersion: state.candidateVersion, reason });
      state.publication = await app.execute(credential, { command: 'publish', candidateId: state.candidateId, expectedVersion: state.candidateVersion, requestId });
      await save(join(directory, 'state.json'), state);
    } finally { await app.close(); }
    return inspect(directory);
  });
}

/** Starts a genuinely later session and records delivery separately from use or benefit. */
export async function consume(directory: string) {
  return locked(directory, async () => {
    const m = await frozen(directory); const state: State = await json(join(directory, 'state.json'));
    if (!state.publication) throw new Error('Publish an eligible release before consumption');
    const app = await openWorkspace(join(directory, 'workspace')); const credential = await token(directory, 'agent');
    try {
      const oldPin = await app.execute(credential, { command: 'session.pin', sessionId: 'w08_old_session', refresh: false });
      const pin = await app.execute(credential, { command: 'session.pin', sessionId: 'w08_later_session', refresh: false });
      const delivery = await app.execute(credential, { command: 'retrieve', sessionId: 'w08_later_session', query: 'fixture path convention samples', applicabilityContext: ['fixture_lab project test fixtures', 'project test fixture'], tokenBudget: 2000 });
      state.consumption = { oldPin, pin, delivery };
      await save(join(directory, 'state.json'), state);
    } finally { await app.close(); }
    return inspect(directory);
  });
}
