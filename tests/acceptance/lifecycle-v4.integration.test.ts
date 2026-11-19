import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Measurement, canonicalJson, digest } from '../../src/contracts/index.js';
import { openWorkspace } from '../../src/domain/index.js';
import {
  captureLifecycleStage, consumeLifecycleStageA, inspectLifecycle, prepareLifecycleForTest,
  reviewLifecycleStage, rollbackLifecycle, runLifecycleStage, type LifecycleRunnerFactory,
} from '../../src/acceptance/lifecycle.js';
import { stageALessons, stageBLessons } from '../../src/acceptance/lifecycle-v4.js';

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(path => rm(path, { recursive: true, force: true }))); });
async function workspace() { const root = await mkdtemp(join(tmpdir(), 'w08-v4-')); roots.push(root); return join(root, 'lifecycle'); }

function fixtureFactory(): LifecycleRunnerFactory {
  return async options => {
    const identity = { adapter: 'test-only-real-shaped-lifecycle', runnerVersion: 'fixture-v1', model: options.model, instructionsDigest: digest(options.instructions), toolsDigest: digest([]), agentConfigDigest: digest({ model: options.model, instructions: options.instructions }) };
    return { identity, async run(invocation) {
      const task = options.tasks.find(item => item.taskId === invocation.taskId)!;
      let answer = 'deliberately unknown without candidate memory';
      if (invocation.taskId === 'w08_v4_capture_a') answer = JSON.stringify({ title: 'Stage A repository operations', experience: 'Twelve frozen source incidents', lesson: stageALessons.map(item => item.lesson).join(' ') });
      else if (invocation.taskId === 'w08_v4_capture_b') answer = JSON.stringify({ title: 'Stage B repository operations', experience: 'Eight additional frozen source incidents', lesson: stageBLessons.map(item => item.lesson).join(' ') });
      else if (invocation.taskId === 'a_later_application') answer = stageALessons[0]!.answer;
      else if (invocation.condition === 'candidate') {
        const source = invocation.taskId.startsWith('a_') ? stageALessons : stageBLessons;
        answer = source.find(item => `${invocation.taskId[0]}_${item.id}` === invocation.taskId)!.answer;
      }
      const { invocationId: _invocationId, planDigest: _planDigest, graderDigest: _graderDigest, captureEnabled: _captureEnabled, isolatedSession: _isolatedSession, ...binding } = invocation;
      return Measurement.parse({ ...binding, ...task.grade(answer), tokens: 1, toolCalls: 0, elapsedMs: 1, costUsd: null });
    } } as Awaited<ReturnType<LifecycleRunnerFactory>>;
  };
}

describe('W08 lifecycle v4 test-only real-shaped fixture', () => {
  for (const backend of ['sqlite', 'git'] as const) it(`${backend}: completes two eligible releases, later application, pins, delivery and rollback`, async () => {
    const directory = await workspace(); const runner = fixtureFactory();
    await prepareLifecycleForTest({ directory, backend, model: 'fixture-model', modelProvider: 'fixture-provider', serviceTier: null, reasoningEffort: 'medium' });
    await captureLifecycleStage(directory, 'a', false, runner);
    const reviewer = join(directory, 'workspace/credentials/reviewer.token');
    let result: any = await runLifecycleStage(directory, 'a', reviewer, false, runner);
    expect(result.stages.a.evaluation.report.eligibleForApproval).toBe(true);
    expect(result.stages.a.evaluation.report.measurements).toHaveLength(72);
    await reviewLifecycleStage(directory, 'a', reviewer, 'TEST ONLY exact Stage A review', 'publish_stage_a');
    result = await consumeLifecycleStageA(directory, false, runner);
    expect(result.stages.consumptionA.oldPin.releaseId).toBeNull();
    expect(result.stages.consumptionA.application.outcome.quality).toBe(1);
    expect(result.stages.consumptionA.application.agentReportedUse).toBeNull();
    expect(result.stages.consumptionA.application.causalClaim).toBe(false);
    const statePath = join(directory, 'lifecycle-state.json');
    const authenticState = await readFile(statePath, 'utf8');
    const forgedState = JSON.parse(authenticState);
    forgedState.payload.consumptionA.application.outcome.quality = 0;
    forgedState.mac = digest(forgedState.payload);
    await writeFile(statePath, canonicalJson(forgedState) + '\n');
    await expect(captureLifecycleStage(directory, 'b', false, runner)).rejects.toThrow('integrity mismatch');
    await writeFile(statePath, authenticState);
    await captureLifecycleStage(directory, 'b', false, runner);
    result = await runLifecycleStage(directory, 'b', reviewer, false, runner);
    expect(result.stages.b.evaluation.report.eligibleForApproval).toBe(true);
    expect(result.stages.b.evaluation.report.measurements).toHaveLength(72);
    await reviewLifecycleStage(directory, 'b', reviewer, 'TEST ONLY exact Stage B review', 'publish_stage_b');
    result = await rollbackLifecycle(directory, reviewer, 'rollback_to_stage_a', 'TEST ONLY verified rollback');
    expect(result.backendComplete).toBe(true);
    expect(result.stages.rollback.aPin.releaseId).toBe(result.stages.a.releaseId);
    expect(result.stages.rollback.bPin.releaseId).toBe(result.stages.b.releaseId);
    expect(result.stages.rollback.rollbackPin.releaseId).toBe(result.stages.a.releaseId);
    expect(result.stages.rollback.trace.length).toBeGreaterThan(0);
    expect((await inspectLifecycle(directory)).backendComplete).toBe(true);
    expect(JSON.parse(await readFile(join(directory, 'lifecycle-v4.json'), 'utf8')).payload.testOnly).toBe(true);
  }, 120_000);

  it('production review gates reject missing evidence and test-only preparation is not a CLI option', async () => {
    const directory = await workspace(); await prepareLifecycleForTest({ directory, backend: 'sqlite', model: 'fixture-model', modelProvider: 'fixture-provider', serviceTier: null, reasoningEffort: 'medium' });
    const reviewer = join(directory, 'workspace/credentials/reviewer.token');
    await expect(reviewLifecycleStage(directory, 'a', reviewer, 'no evidence', 'bad_publish')).rejects.toThrow('not eligible');
  });

  it('derives completion from authoritative lifecycle evidence even if a state editor recomputes its digest', async () => {
    const directory = await workspace();
    await prepareLifecycleForTest({ directory, backend: 'sqlite', model: 'fixture-model', modelProvider: 'fixture-provider', serviceTier: null, reasoningEffort: 'medium' });
    const statePath = join(directory, 'lifecycle-state.json');
    const envelope = JSON.parse(await readFile(statePath, 'utf8'));
    envelope.payload.complete = true;
    envelope.mac = digest(envelope.payload);
    await writeFile(statePath, canonicalJson(envelope) + '\n');
    await expect(inspectLifecycle(directory)).rejects.toThrow('integrity mismatch');
  });

  it('rejects a preexisting partial plan before invoking a runner cell', async () => {
    const directory = await workspace(); const base = fixtureFactory(); const invocations: string[] = [];
    const runner: LifecycleRunnerFactory = async options => {
      const created = await base(options);
      return { ...created, async run(invocation, signal) { invocations.push(invocation.invocationId); return created.run(invocation, signal); } };
    };
    await prepareLifecycleForTest({ directory, backend: 'sqlite', model: 'fixture-model', modelProvider: 'fixture-provider', serviceTier: null, reasoningEffort: 'medium' });
    const captured: any = await captureLifecycleStage(directory, 'a', false, runner);
    invocations.length = 0;
    const reviewerFile = join(directory, 'workspace/credentials/reviewer.token');
    const reviewer = (await readFile(reviewerFile, 'utf8')).trim();
    const app = await openWorkspace(join(directory, 'workspace'));
    try {
      await app.execute(reviewer, {
        command: 'evaluation.plan', candidateId: captured.stages.a.candidateId, expectedVersion: captured.stages.a.candidateVersion,
        suite: { suiteId: 'hostile_partial_suite', frozenAt: new Date(0).toISOString(), tasks: Array.from({ length: 10 }, (_, index) => ({ taskId: `partial_${index}`, inputDigest: digest(`input_${index}`), graderDigest: digest(`grader_${index}`) })) },
        runner: { adapter: 'hostile', runnerVersion: '1', model: 'fixture-model', instructionsDigest: digest('hostile'), toolsDigest: digest([]), agentConfigDigest: digest('hostile') }, simulated: false,
      });
    } finally { await app.close(); }
    await expect(runLifecycleStage(directory, 'a', reviewerFile, false, runner)).rejects.toThrow('exact frozen candidate, suite, policy or runner');
    expect(invocations).toEqual([]);
  });
});
