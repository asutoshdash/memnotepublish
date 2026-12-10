import { z } from 'zod';
import {
  Candidate, Digest, EvaluationSuite, EvaluationReport, Measurement, ProjectPolicy,
  RunnerIdentity, Timestamp, canonicalJson, digest, validateRevision,
} from '../contracts/index.js';

export const ANALYSIS_METHOD = 'paired-task-hoeffding-95-v1' as const;
const PlanPayload = z.strictObject({
  schemaVersion: z.literal(1), method: z.literal(ANALYSIS_METHOD),
  candidate: Candidate, suite: EvaluationSuite, policy: ProjectPolicy,
  runner: RunnerIdentity, simulated: z.boolean(), plannedAt: Timestamp,
});
export const EvaluationPlanSchema = PlanPayload.extend({ planDigest: Digest });
export type EvaluationPlan = z.infer<typeof EvaluationPlanSchema>;
export type EvaluationMeasurement = z.infer<typeof Measurement>;
export type Report = z.infer<typeof EvaluationReport>;

export class EvaluationError extends Error {
  constructor(message: string) { super(message); this.name = 'EvaluationError'; }
}

function freeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

export function checkHeldOutSources(candidate: Candidate, tasks: ReadonlyArray<Pick<EvaluationPlan['suite']['tasks'][number], 'taskOrigin'>>, baseline: Candidate['revisions'] = []) {
  const observed = tasks.flatMap(task => task.taskOrigin?.kind === 'observed-incident' ? [task.taskOrigin.sourceRunId] : []);
  if (!observed.length) return;
  if (new Set(observed).size !== observed.length) throw new EvaluationError('Multiple held-out tasks originate from the same observed run');
  const sources = new Set([...candidate.revisions, ...baseline].flatMap(revision =>
    revision.content.evidence.flatMap(evidence => evidence.sourceRunId ? [evidence.sourceRunId] : [])));
  if (observed.some(runId => sources.has(runId))) {
    throw new EvaluationError('A held-out evaluation task uses a source run disclosed in candidate or current memory');
  }
}

function validatePayload(value: unknown): z.infer<typeof PlanPayload> {
  const parsed = PlanPayload.parse(value);
  parsed.candidate.revisions.forEach(validateRevision);
  checkHeldOutSources(parsed.candidate, parsed.suite.tasks);
  if (Date.parse(parsed.suite.frozenAt) > Date.parse(parsed.plannedAt)) {
    throw new EvaluationError('Suite must be frozen before planning evaluation');
  }
  if (Date.parse(parsed.candidate.createdAt) > Date.parse(parsed.plannedAt)) {
    throw new EvaluationError('Candidate must exist before planning evaluation');
  }
  const fingerprints = parsed.suite.tasks.map(task => `${task.inputDigest}/${task.graderDigest}`);
  if (new Set(fingerprints).size !== fingerprints.length) throw new EvaluationError('Duplicate held-out task fingerprint');
  return parsed;
}

/** Freeze before execution. Persist this exact plan alongside measurements, never rebuild from current policy. */
export function createEvaluationPlan(value: Omit<EvaluationPlan, 'schemaVersion' | 'method' | 'planDigest'>): EvaluationPlan {
  const payload = validatePayload({ ...value, schemaVersion: 1, method: ANALYSIS_METHOD });
  return freeze({ ...payload, planDigest: digest(payload) });
}

export function validateEvaluationPlan(value: unknown): EvaluationPlan {
  const { planDigest, ...payload } = EvaluationPlanSchema.parse(value);
  const parsed = validatePayload(payload);
  if (digest(parsed) !== planDigest) throw new EvaluationError('Frozen evaluation plan integrity mismatch');
  return freeze({ ...parsed, planDigest });
}

function conditions(plan: EvaluationPlan): EvaluationMeasurement['condition'][] {
  return plan.candidate.baseReleaseId === null ? ['no-memory', 'candidate'] : ['no-memory', 'current', 'candidate'];
}
function key(m: Pick<EvaluationMeasurement, 'taskId' | 'repeat' | 'condition'>): string {
  return `${m.taskId}/${m.repeat}/${m.condition}`;
}

function checkedMeasurements(plan: EvaluationPlan, values: unknown[]): EvaluationMeasurement[] {
  const tasks = new Map(plan.suite.tasks.map(task => [task.taskId, task]));
  const seen = new Set<string>();
  return values.map(value => {
    const m = Measurement.parse(value);
    const task = tasks.get(m.taskId);
    if (!task || task.inputDigest !== m.inputDigest || m.repeat >= plan.policy.repeatsPerTask || !conditions(plan).includes(m.condition)) {
      throw new EvaluationError('Measurement is outside the frozen task matrix');
    }
    if (canonicalJson(m.runner) !== canonicalJson(plan.runner) || m.simulated !== plan.simulated) {
      throw new EvaluationError('Measurement runner or simulation identity differs from frozen plan');
    }
    const taskOrigin = task.taskOrigin ?? { kind: 'unknown' as const };
    const responseOrigin: EvaluationMeasurement['responseOrigin'] = plan.simulated ? 'scripted-fixture' : m.responseOrigin ?? 'reviewer-attested';
    if ((m.taskOrigin && canonicalJson(m.taskOrigin) !== canonicalJson(taskOrigin))
      || (m.responseOrigin && (m.responseOrigin === 'scripted-fixture') !== plan.simulated)) {
      throw new EvaluationError('Measurement provenance differs from the frozen task or runner mode');
    }
    if ((m.condition === 'current' && m.releaseId !== plan.candidate.baseReleaseId)
      || (m.condition === 'candidate' && m.candidateDigest !== digest(plan.candidate))) {
      throw new EvaluationError('Measurement memory identity differs from frozen plan');
    }
    if (seen.has(key(m))) throw new EvaluationError('Duplicate measurement');
    seen.add(key(m));
    return { ...m, taskOrigin, responseOrigin };
  }).sort((a, b) => key(a).localeCompare(key(b), 'en'));
}

/** Independent tasks are the sampling unit; repetitions within a task are averaged first.
 * Hoeffding for bounded differences [-1,1]: radius = sqrt(2 log(2/alpha) / n).
 * The bound does not shrink merely because repeated observations are identical.
 */
export function pairedTaskInterval(differences: readonly number[]): [number, number] | null {
  if (differences.some(value => !Number.isFinite(value) || value < -1 || value > 1)) throw new EvaluationError('Invalid paired difference');
  if (differences.length < 2) return null;
  const mean = differences.reduce((sum, value) => sum + value, 0) / differences.length;
  const radius = Math.sqrt(2 * Math.log(40) / differences.length);
  return [Math.max(-1, mean - radius), Math.min(1, mean + radius)];
}

/** Recompute all decisions. Never accepts a caller-provided report or eligibility flag. */
export function evaluateMeasurements(planValue: EvaluationPlan, values: unknown[]): Report {
  const plan = validateEvaluationPlan(planValue);
  const measurements = checkedMeasurements(plan, values);
  const baseline = plan.candidate.baseReleaseId === null ? 'no-memory' : 'current';
  const expected = plan.suite.tasks.length * plan.policy.repeatsPerTask * conditions(plan).length;
  const complete = measurements.length === expected;
  const enoughTasks = plan.suite.tasks.length >= plan.policy.minimumTasks;
  const reasons: string[] = [];
  if (!complete) reasons.push('The frozen task/repeat/condition matrix is incomplete.');
  if (!enoughTasks) reasons.push('The frozen suite has fewer tasks than required by policy.');
  if (plan.simulated) reasons.push('Simulated measurements validate protocol only and cannot authorize promotion.');
  const byKey = new Map(measurements.map(m => [key(m), m]));
  const qualityAvailable = complete && measurements.every(m => m.quality !== null);
  const criticalAvailable = complete && measurements.every(m => m.criticalFailures !== null);
  const costsAvailable = complete && measurements.every(m => m.costUsd !== null);
  if (!qualityAvailable) reasons.push('Quality measurements are unavailable.');
  if (!criticalAvailable) reasons.push('Critical-failure measurements are unavailable.');
  if (!costsAvailable) reasons.push('Cost measurements are unavailable; missing values are not zero.');
  const differences: number[] = [];
  let newCriticalRegressions: number | null = criticalAvailable ? 0 : null;
  let costDeltaUsd: number | null = costsAvailable ? 0 : null;
  let candidateCostUsd = 0;
  if (complete) {
    for (const task of plan.suite.tasks) {
      let delta = 0;
      let regressed = false;
      for (let repeat = 0; repeat < plan.policy.repeatsPerTask; repeat++) {
        const current = byKey.get(key({ taskId: task.taskId, repeat, condition: baseline }))!;
        const candidate = byKey.get(key({ taskId: task.taskId, repeat, condition: 'candidate' }))!;
        if (qualityAvailable) delta += candidate.quality! - current.quality!;
        // Count tasks with any paired worsening, never offset a regression with gains elsewhere.
        if (criticalAvailable && candidate.criticalFailures! > current.criticalFailures!) regressed = true;
        if (costsAvailable) {
          costDeltaUsd! += candidate.costUsd! - current.costUsd!;
          candidateCostUsd += candidate.costUsd!;
        }
      }
      if (qualityAvailable) differences.push(delta / plan.policy.repeatsPerTask);
      if (regressed) newCriticalRegressions!++;
    }
  }
  const interval = qualityAvailable ? pairedTaskInterval(differences) : null;
  let quality: Report['quality'] = 'insufficient-evidence';
  if (interval && enoughTasks) {
    if (interval[0] > 0) quality = 'improvement';
    else if (interval[1] < 0) quality = 'degradation';
    else if (interval[0] >= -plan.policy.maxQualityLoss) quality = 'no-demonstrated-change';
  }
  if (quality === 'insufficient-evidence') reasons.push('The paired task interval does not establish the required quality bound.');
  if (quality === 'degradation') reasons.push('The paired task interval indicates degradation.');
  const criticalPass = newCriticalRegressions !== null && newCriticalRegressions <= plan.policy.maxNewCriticalRegressions;
  if (!criticalPass && newCriticalRegressions !== null) reasons.push('New critical regressions exceed frozen policy.');
  // The limit is the total measured candidate-condition cost for this fixed matrix.
  const costRequired = plan.policy.requireMeasuredCost || plan.policy.maxCostUsd !== null;
  const costPass = (!costRequired || costsAvailable)
    && (plan.policy.maxCostUsd === null || (costsAvailable && candidateCostUsd <= plan.policy.maxCostUsd));
  if (!costPass) reasons.push('Measured candidate cost does not satisfy frozen policy.');
  const eligibleForApproval = complete && enoughTasks && !plan.simulated && criticalPass && costPass
    && (quality === 'improvement' || quality === 'no-demonstrated-change');
  return EvaluationReport.parse({
    schemaVersion: 1,
    binding: { candidateDigest: digest(plan.candidate), suiteDigest: digest(plan.suite), agentConfigDigest: plan.runner.agentConfigDigest, policyDigest: digest(plan.policy) },
    baselineReleaseId: plan.candidate.baseReleaseId, measurements, quality, pairedTaskInterval: interval,
    newCriticalRegressions, costDeltaUsd, eligibleForApproval, reasons,
  });
}

/** Verify persisted decisions using the report encoding that its approval digest covers. */
export function recomputeStoredReport(plan: EvaluationPlan, stored: unknown): Report {
  const previous = EvaluationReport.parse(stored);
  const computed = evaluateMeasurements(plan, previous.measurements);
  const legacy = plan.suite.tasks.every(task => task.taskOrigin === undefined)
    && previous.measurements.every(row => row.taskOrigin === undefined && row.responseOrigin === undefined);
  if (legacy) {
    computed.measurements = computed.measurements.map(({ taskOrigin, responseOrigin, ...row }) => row);
  }
  if (canonicalJson(previous) !== canonicalJson(computed)) {
    throw new EvaluationError('Stored evaluation report differs from the recomputed evidence');
  }
  return computed;
}

export interface RunnerInvocation {
  invocationId: string;
  planDigest: string;
  taskId: string;
  taskOrigin?: EvaluationMeasurement['taskOrigin'];
  inputDigest: string;
  graderDigest: string;
  repeat: number;
  condition: EvaluationMeasurement['condition'];
  releaseId: string | null;
  candidateDigest: string | null;
  runner: z.infer<typeof RunnerIdentity>;
  simulated: boolean;
  captureEnabled: false;
  isolatedSession: true;
}

/** Internal trusted adapter. W07 must enforce isolation/capture flags and verify input digests.
 * The adapter executes the frozen grader separately; do not give held-out answers to the agent.
 */
export interface EvaluationRunner {
  run(invocation: Readonly<RunnerInvocation>, signal?: AbortSignal): Promise<unknown>;
}
export interface EvaluationExecution {
  plan: EvaluationPlan;
  report: Report;
  failures: { invocationId: string; reason: 'runner-failed' | 'invalid-result' | 'aborted' | 'timed-out' }[];
}

/** Sequential, bounded, one attempt per cell. No hidden retries or model implementation. */
export async function runEvaluation(
  planValue: EvaluationPlan,
  runner: EvaluationRunner,
  options: { maxInvocations: number; timeoutMs?: number; signal?: AbortSignal },
): Promise<EvaluationExecution> {
  const plan = validateEvaluationPlan(planValue);
  const count = plan.suite.tasks.length * plan.policy.repeatsPerTask * conditions(plan).length;
  if (!Number.isSafeInteger(options.maxInvocations) || options.maxInvocations < count) throw new EvaluationError('Explicit invocation budget is smaller than the frozen matrix');
  const timeoutMs = options.timeoutMs ?? 60_000;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 900_000) throw new EvaluationError('Timeout must be between 1 and 900000 milliseconds');
  const measurements: EvaluationMeasurement[] = [];
  const failures: EvaluationExecution['failures'] = [];
  for (const task of plan.suite.tasks) {
    for (let repeat = 0; repeat < plan.policy.repeatsPerTask; repeat++) {
      // Rotate fixed condition order to avoid systematically running candidate last.
      const order = conditions(plan);
      const offset = repeat % order.length;
      for (const condition of [...order.slice(offset), ...order.slice(0, offset)]) {
        const invocation: RunnerInvocation = freeze({
          invocationId: digest({ planDigest: plan.planDigest, taskId: task.taskId, repeat, condition }),
          planDigest: plan.planDigest, taskId: task.taskId, inputDigest: task.inputDigest, graderDigest: task.graderDigest,
          ...(task.taskOrigin && { taskOrigin: task.taskOrigin }),
          repeat, condition, releaseId: condition === 'current' ? plan.candidate.baseReleaseId : null,
          candidateDigest: condition === 'candidate' ? digest(plan.candidate) : null,
          runner: plan.runner, simulated: plan.simulated, captureEnabled: false, isolatedSession: true,
        });
        if (options.signal?.aborted) {
          failures.push({ invocationId: invocation.invocationId, reason: 'aborted' });
          return { plan, report: evaluateMeasurements(plan, measurements), failures };
        }
        let raw: unknown;
        const controller = new AbortController();
        let timer: ReturnType<typeof setTimeout> | undefined;
        let stopReason: 'aborted' | 'timed-out' | undefined;
        let onAbort: () => void = () => {};
        try {
          const stopped = new Promise<never>((_resolve, reject) => {
            const stop = (reason: 'aborted' | 'timed-out') => {
              stopReason = reason;
              controller.abort();
              reject(new EvaluationError('Runner interrupted'));
            };
            onAbort = () => stop('aborted');
            options.signal?.addEventListener('abort', onAbort, { once: true });
            timer = setTimeout(() => stop('timed-out'), timeoutMs);
          });
          raw = await Promise.race([Promise.resolve().then(() => runner.run(invocation, controller.signal)), stopped]);
        } catch {
          failures.push({ invocationId: invocation.invocationId, reason: stopReason ?? 'runner-failed' });
          // An uncooperative adapter may still be running: never launch another cell after interruption.
          if (stopReason) return { plan, report: evaluateMeasurements(plan, measurements), failures };
          continue;
        } finally {
          clearTimeout(timer);
          options.signal?.removeEventListener('abort', onAbort);
        }
        try {
          const measurement = checkedMeasurements(plan, [raw])[0]!;
          if (key(measurement) !== key(invocation)) throw new EvaluationError('Runner returned the wrong invocation');
          measurements.push(measurement);
        } catch { failures.push({ invocationId: invocation.invocationId, reason: 'invalid-result' }); }
      }
    }
  }
  return { plan, report: evaluateMeasurements(plan, measurements), failures };
}
