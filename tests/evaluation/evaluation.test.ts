import { describe, expect, it } from 'vitest';
import { digest } from '../../src/contracts/index.js';
import { candidate, hash, runner, time } from '../contracts/fixtures.js';
import {
  createEvaluationPlan, evaluateMeasurements, pairedTaskInterval, recomputeStoredReport, runEvaluation,
  validateEvaluationPlan,
} from '../../src/evaluation/index.js';
import type { EvaluationMeasurement, EvaluationPlan, RunnerInvocation } from '../../src/evaluation/index.js';

function plan(tasks = 2, simulated = false, current = false): EvaluationPlan {
  return createEvaluationPlan({
    candidate: { ...candidate, baseReleaseId: current ? hash : null },
    suite: { suiteId: 'suite', frozenAt: time, tasks: Array.from({ length: tasks }, (_, i) => ({ taskId: `task_${i}`, inputDigest: digest(`input_${i}`), graderDigest: digest(`grader_${i}`) })) },
    policy: { schemaVersion: 1, criticalFailureDefinition: 'Synthetic severity fixture', maxNewCriticalRegressions: 0, maxQualityLoss: 0, maxCostUsd: null, requireMeasuredCost: false, repeatsPerTask: 3, minimumTasks: 2 },
    runner, plannedAt: time, simulated,
  });
}
it('counts an observed source run at most once in the frozen suite', () => {
  const p = plan();
  const tasks = p.suite.tasks.map(task => ({ ...task, taskOrigin: { kind: 'observed-incident' as const, sourceRunId: 'same_run' } }));
  expect(() => createEvaluationPlan({ candidate: p.candidate, policy: p.policy, runner: p.runner,
    simulated: false, plannedAt: time, suite: { ...p.suite, tasks } })).toThrow('same observed run');
});

function matrix(p: EvaluationPlan, candidateQuality = 1, baselineQuality = 0): EvaluationMeasurement[] {
  return p.suite.tasks.flatMap(task => Array.from({ length: p.policy.repeatsPerTask }, (_, repeat) => {
    const conditions = p.candidate.baseReleaseId === null ? ['no-memory', 'candidate'] as const : ['no-memory', 'current', 'candidate'] as const;
    return conditions.map(condition => ({
      taskId: task.taskId, inputDigest: task.inputDigest, repeat, condition,
      releaseId: condition === 'current' ? p.candidate.baseReleaseId : null,
      candidateDigest: condition === 'candidate' ? digest(p.candidate) : null,
      runner: p.runner, simulated: p.simulated, quality: condition === 'candidate' ? candidateQuality : baselineQuality,
      criticalFailures: 0, tokens: 10, toolCalls: 1, elapsedMs: 100, costUsd: 0.01,
    }));
  }).flat());
}
function replan(p: EvaluationPlan, policy: Partial<EvaluationPlan['policy']>): EvaluationPlan {
  const { schemaVersion: _version, method: _method, planDigest: _digest, ...input } = p;
  return createEvaluationPlan({ ...input, policy: { ...p.policy, ...policy } });
}

describe('frozen evidence', () => {
  it.each([true, false])('binds task source and response mode independently (simulated=%s)', simulated => {
    const { schemaVersion, method, planDigest, ...input } = plan(3, simulated);
    const [observed, constructed, unlabelled] = input.suite.tasks;
    const p = createEvaluationPlan({ ...input, suite: { ...input.suite, tasks: [
      { ...observed!, taskOrigin: { kind: 'observed-incident', sourceRunId: 'run17' } },
      { ...constructed!, taskOrigin: { kind: 'constructed-case' } }, unlabelled!,
    ] } });
    const rows = matrix(p);
    const reportedGeneration = simulated ? 'scripted-fixture' : 'real-agent-run';
    const report = evaluateMeasurements(p, rows.map(row => ({ ...row, responseOrigin: reportedGeneration })));
    for (const row of report.measurements) {
      const task = p.suite.tasks.find(task => task.taskId === row.taskId)!;
      expect(row.taskOrigin).toEqual(task.taskOrigin ?? { kind: 'unknown' });
      expect(row.responseOrigin).toBe(reportedGeneration);
    }
    const unlabelledRows = evaluateMeasurements(p, rows).measurements;
    expect(unlabelledRows.every(row => row.responseOrigin === (simulated ? 'scripted-fixture' : 'reviewer-attested'))).toBe(true);
    expect(recomputeStoredReport(p, report)).toEqual(report);
    const row = report.measurements.find(row => row.taskId === observed!.taskId)!;
    for (const altered of [
      { ...row, taskOrigin: { kind: 'constructed-case' } },
      { ...row, taskOrigin: { kind: 'observed-incident', sourceRunId: 'other-run' } },
      { ...row, responseOrigin: simulated ? 'real-agent-run' : 'scripted-fixture' },
    ]) expect(() => evaluateMeasurements(p, [altered])).toThrow();
  });

  it('recomputes historical approval digests without adding fields to persisted measurements', () => {
    const p = plan();
    const current = evaluateMeasurements(p, matrix(p));
    const legacy = { ...current, measurements: current.measurements.map(({ taskOrigin, responseOrigin, ...row }) => row) };
    expect(digest(recomputeStoredReport(p, legacy))).toBe(digest(legacy));
    expect(digest(legacy)).not.toBe(digest(current));
    expect(() => recomputeStoredReport(p, { ...legacy, costDeltaUsd: 50 })).toThrow(/recomputed/);
    expect(() => recomputeStoredReport(p, { ...legacy, measurements: [current.measurements[0], ...legacy.measurements.slice(1)] })).toThrow(/recomputed/);
  });

  it('detaches and deeply freezes inputs and verifies persisted digests', () => {
    const p = plan();
    expect(Object.isFrozen(p.candidate.revisions[0]!.content)).toBe(true);
    expect(() => { p.policy.maxQualityLoss = 1; }).toThrow();
    const copy = JSON.parse(JSON.stringify(p));
    copy.policy.maxQualityLoss = 1;
    expect(() => validateEvaluationPlan(copy)).toThrow(/integrity/);
    expect(validateEvaluationPlan(JSON.parse(JSON.stringify(p)))).toEqual(p);
  });
  it('rejects future-frozen suites and invalid candidate revision content', () => {
    const { schemaVersion: _version, method: _method, planDigest: _digest, ...input } = plan();
    expect(() => createEvaluationPlan({ ...input, plannedAt: '2025-01-01T00:00:00.000Z' })).toThrow(/frozen/);
    const altered = structuredClone(input);
    altered.candidate.revisions[0]!.content.lesson = 'Changed';
    expect(() => createEvaluationPlan(altered)).toThrow(/integrity/);
  });
  it('rejects duplicate task fingerprints disguised with different task IDs', () => {
    const { schemaVersion: _version, method: _method, planDigest: _digest, ...input } = plan();
    const copy = structuredClone(input);
    copy.suite.tasks[1] = { ...copy.suite.tasks[0]!, taskId: 'alias' };
    expect(() => createEvaluationPlan(copy)).toThrow(/fingerprint/);
  });
  it.each(['model', 'runnerVersion', 'instructionsDigest', 'toolsDigest', 'agentConfigDigest'] as const)('rejects changed runner %s', field => {
    const p = plan(); const m = matrix(p);
    m[0]!.runner = { ...m[0]!.runner, [field]: field.endsWith('Digest') ? digest('changed') : 'changed' };
    expect(() => evaluateMeasurements(p, m)).toThrow(/runner/);
  });
  it('rejects altered task inputs, wrong current releases, candidate edits, duplicate and excess cells', () => {
    const p = plan(2, false, true);
    for (const change of [
      (m: EvaluationMeasurement[]) => { m[0]!.inputDigest = hash; },
      (m: EvaluationMeasurement[]) => { m.find(v => v.condition === 'current')!.releaseId = digest('wrong'); },
      (m: EvaluationMeasurement[]) => { m.find(v => v.condition === 'candidate')!.candidateDigest = digest('wrong'); },
      (m: EvaluationMeasurement[]) => { m.push(m[0]!); },
      (m: EvaluationMeasurement[]) => { m[0]!.repeat = 3; },
      (m: EvaluationMeasurement[]) => { m[0]!.taskId = 'unknown'; },
    ]) { const m = matrix(p); change(m); expect(() => evaluateMeasurements(p, m)).toThrow(); }
  });
});

describe('paired release gates (synthetic numerical fixtures, no model evidence)', () => {
  it('uses the bounded 95% task interval, not repeat count or zero observed variance', () => {
    expect(pairedTaskInterval([1, 1])).toEqual([-0.9206455826398414, 1]);
    expect(pairedTaskInterval([1])).toBeNull();
    expect(() => pairedTaskInterval([Number.NaN, 1])).toThrow();
    const p = plan();
    const r = evaluateMeasurements(p, matrix(p));
    expect(r.quality).toBe('insufficient-evidence');
    expect(r.eligibleForApproval).toBe(false);
    const repeated = replan(p, { repeatsPerTask: 30 });
    expect(evaluateMeasurements(repeated, matrix(repeated)).pairedTaskInterval).toEqual(r.pairedTaskInterval);
  });
  it('recognizes sufficient improvement while simulations can never promote', () => {
    const p = plan(40);
    expect(evaluateMeasurements(p, matrix(p))).toMatchObject({ quality: 'improvement', eligibleForApproval: true, newCriticalRegressions: 0 });
    const simulated = plan(40, true);
    expect(evaluateMeasurements(simulated, matrix(simulated))).toMatchObject({ quality: 'improvement', eligibleForApproval: false });
    const wrongSimulation = matrix(simulated); wrongSimulation[0]!.simulated = false;
    expect(() => evaluateMeasurements(simulated, wrongSimulation)).toThrow(/simulation/);
  });
  it('distinguishes degradation, inconclusive results, and bounded no demonstrated change', () => {
    const p = plan(40);
    expect(evaluateMeasurements(p, matrix(p, 0, 1))).toMatchObject({ quality: 'degradation', eligibleForApproval: false });
    expect(evaluateMeasurements(p, matrix(p, 0.5, 0.5))).toMatchObject({ quality: 'insufficient-evidence', eligibleForApproval: false });
    const tolerant = replan(p, { maxQualityLoss: 0.5 });
    expect(evaluateMeasurements(tolerant, matrix(tolerant, 0.5, 0.5))).toMatchObject({ quality: 'no-demonstrated-change', eligibleForApproval: true });
    expect(evaluateMeasurements(tolerant, matrix(tolerant, 0, 1)).eligibleForApproval).toBe(false);
  });
  it('uses current memory as baseline while requiring the no-memory controls', () => {
    const p = plan(40, false, true); const m = matrix(p);
    for (const row of m) if (row.condition === 'current') row.quality = 1;
    expect(evaluateMeasurements(p, m).eligibleForApproval).toBe(false);
    const missingControls = m.filter(row => row.condition !== 'no-memory');
    expect(evaluateMeasurements(p, missingControls)).toMatchObject({ quality: 'insufficient-evidence', pairedTaskInterval: null, eligibleForApproval: false });
  });
  it('counts regressing tasks without cancellation and checks the frozen critical limit', () => {
    const p = plan(40); const m = matrix(p);
    m.find(row => row.taskId === 'task_0' && row.condition === 'candidate')!.criticalFailures = 1;
    m.find(row => row.taskId === 'task_1' && row.condition === 'no-memory')!.criticalFailures = 20;
    expect(evaluateMeasurements(p, m)).toMatchObject({ newCriticalRegressions: 1, eligibleForApproval: false });
  });
  it('retains missing quality, critical and cost values as unavailable', () => {
    const p = plan(40);
    for (const field of ['quality', 'criticalFailures'] as const) {
      const m = matrix(p); m[0]![field] = null;
      expect(evaluateMeasurements(p, m).eligibleForApproval).toBe(false);
    }
    const m = matrix(p); m[0]!.costUsd = null;
    expect(evaluateMeasurements(p, m)).toMatchObject({ costDeltaUsd: null, eligibleForApproval: true });
    expect(evaluateMeasurements(replan(p, { requireMeasuredCost: true }), m).eligibleForApproval).toBe(false);
    expect(evaluateMeasurements(replan(p, { maxCostUsd: 5 }), m).eligibleForApproval).toBe(false);
    expect(evaluateMeasurements(replan(p, { maxCostUsd: 1 }), matrix(p)).eligibleForApproval).toBe(false);
    expect(evaluateMeasurements(replan(p, { minimumTasks: 41 }), matrix(p)).eligibleForApproval).toBe(false);
  });
  it('keeps candidate experiment cost separate from comparison delta and control costs', () => {
    const p = replan(plan(40, false, true), { maxCostUsd: 2.5, requireMeasuredCost: true });
    const m = matrix(p);
    for (const row of m) row.costUsd = row.condition === 'no-memory' ? 10 : row.condition === 'current' ? 0.03 : 0.02;
    const result = evaluateMeasurements(p, m);
    expect(result.costDeltaUsd).toBeCloseTo(-1.2);
    expect(result.eligibleForApproval).toBe(true);
    expect(evaluateMeasurements(replan(p, { maxCostUsd: 2.3 }), m).eligibleForApproval).toBe(false);
  });
  it('preserves misleading-task regressions within an improving bundle', () => {
    const p = plan(40); const m = matrix(p);
    for (const row of m) {
      if (row.taskId === 'task_0') {
        row.quality = row.condition === 'candidate' ? 0 : 1;
        row.criticalFailures = row.condition === 'candidate' ? 1 : 0;
      }
    }
    expect(evaluateMeasurements(p, m)).toMatchObject({ quality: 'improvement', newCriticalRegressions: 1, eligibleForApproval: false });
  });
  it('does not silently drop invalid values or extra reported eligibility flags', () => {
    const p = plan(); const m = matrix(p);
    expect(() => evaluateMeasurements(p, [{ ...m[0], quality: Number.POSITIVE_INFINITY }])).toThrow();
    expect(() => evaluateMeasurements(p, [{ ...m[0], eligibleForApproval: true }])).toThrow();
    expect(evaluateMeasurements(p, [])).toMatchObject({ eligibleForApproval: false, costDeltaUsd: null, newCriticalRegressions: null });
  });
});

describe('bounded runner protocol', () => {
  function response(invocation: RunnerInvocation): EvaluationMeasurement {
    return { taskId: invocation.taskId, inputDigest: invocation.inputDigest, repeat: invocation.repeat, condition: invocation.condition,
      releaseId: invocation.releaseId, candidateDigest: invocation.candidateDigest, runner: invocation.runner, simulated: invocation.simulated,
      quality: 1, criticalFailures: 0, costUsd: null, tokens: null, toolCalls: null, elapsedMs: null };
  }
  it('uses isolated capture-disabled calls, frozen grader references and unique deterministic IDs', async () => {
    const p = plan(2, true, true); const calls: RunnerInvocation[] = [];
    const result = await runEvaluation(p, { async run(invocation) {
      calls.push(invocation); expect(Object.isFrozen(invocation)).toBe(true);
      expect(invocation).toMatchObject({ captureEnabled: false, isolatedSession: true, simulated: true });
      expect(invocation.graderDigest).toBe(p.suite.tasks.find(t => t.taskId === invocation.taskId)!.graderDigest);
      expect(invocation).not.toHaveProperty('candidate');
      return response(invocation);
    } }, { maxInvocations: 18 });
    expect(calls).toHaveLength(18); expect(new Set(calls.map(c => c.invocationId)).size).toBe(18);
    expect(result.failures).toEqual([]); expect(result.report.eligibleForApproval).toBe(false);
    expect(result.report.measurements).toHaveLength(18);
  });
  it('rejects an insufficient invocation budget before any runner calls', async () => {
    let calls = 0;
    await expect(runEvaluation(plan(), { async run() { calls++; } }, { maxInvocations: 11 })).rejects.toThrow(/budget/);
    expect(calls).toBe(0);
  });
  it('records failed and invalid cells without retry, leaking errors, or substituting zero scores', async () => {
    let calls = 0;
    const result = await runEvaluation(plan(2, true), { async run(invocation) {
      calls++;
      if (calls === 1) throw new Error('secret transcript');
      if (calls === 2) return { ...response(invocation), repeat: 2 };
      return response(invocation);
    } }, { maxInvocations: 12 });
    expect(calls).toBe(12); expect(result.failures.map(f => f.reason)).toEqual(['runner-failed', 'invalid-result']);
    expect(result.report.measurements).toHaveLength(10);
    expect(result.report.eligibleForApproval).toBe(false);
    expect(JSON.stringify(result)).not.toContain('secret transcript');
  });
  it('stops before invoking on cancellation', async () => {
    const controller = new AbortController(); controller.abort();
    const result = await runEvaluation(plan(), { async run() { throw new Error('should not run'); } }, { maxInvocations: 12, signal: controller.signal });
    expect(result.failures[0]?.reason).toBe('aborted');
    expect(result.report.measurements).toEqual([]);
  });
  it('bounds an uncooperative runner and never launches another invocation after timeout', async () => {
    let calls = 0; let runnerSignal: AbortSignal | undefined;
    const result = await runEvaluation(plan(), { async run(_invocation, signal) {
      calls++; runnerSignal = signal; return new Promise(() => {});
    } }, { maxInvocations: 12, timeoutMs: 10 });
    expect(calls).toBe(1); expect(runnerSignal?.aborted).toBe(true);
    expect(result.failures[0]?.reason).toBe('timed-out');
    expect(result.report.eligibleForApproval).toBe(false);
  });
  it('returns on mid-invocation cancellation even if the adapter ignores it', async () => {
    const controller = new AbortController();
    const result = await runEvaluation(plan(), { async run() {
      setTimeout(() => controller.abort(), 5); return new Promise(() => {});
    } }, { maxInvocations: 12, signal: controller.signal });
    expect(result.failures[0]?.reason).toBe('aborted');
    expect(result.report.eligibleForApproval).toBe(false);
  });
});
