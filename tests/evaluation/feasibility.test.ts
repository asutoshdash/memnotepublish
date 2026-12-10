import { expect, it } from 'vitest';
import { ProjectPolicy } from '../../src/contracts/index.js';
import { publicationFeasibility } from '../../src/evaluation/feasibility.js';
import { pairedTaskInterval } from '../../src/evaluation/index.js';

const policy = ProjectPolicy.parse({
  schemaVersion: 1, criticalFailureDefinition: 'Fixture error', maxNewCriticalRegressions: 0,
  maxQualityLoss: 0, requireMeasuredCost: false, maxCostUsd: null, minimumTasks: 2,
});

it('needs eight independent perfect gains for zero tolerated loss under the current bound', () => {
  expect(publicationFeasibility(7, policy, false).possible).toBe(false);
  const eight = publicationFeasibility(8, policy, false);
  expect(eight).toMatchObject({ possible: true, taskCount: 8, requestCount: 48, reasons: [] });
  expect(eight.bestCaseInterval).toEqual(pairedTaskInterval(Array(8).fill(1)));
  expect(publicationFeasibility(8, policy, true)).toMatchObject({ possible: true, requestCount: 72 });
});

it('counts repeats as requests while preserving the task-level quality bound', () => {
  const three = publicationFeasibility(3, policy, false);
  const repeated = publicationFeasibility(3, { ...policy, repeatsPerTask: 4 }, false);
  expect(repeated).toMatchObject({ possible: false, requestCount: 24, bestCaseInterval: three.bestCaseInterval });
  expect(publicationFeasibility(3, { ...policy, maxQualityLoss: -three.bestCaseInterval![0] }, false).possible).toBe(true);
});

it('honors minimum independent tasks even when the best possible interval would pass', () => {
  expect(publicationFeasibility(8, { ...policy, minimumTasks: 9 }, false).possible).toBe(false);
  expect(publicationFeasibility(1, policy, false).bestCaseInterval).toBeNull();
});

it.each([{ requireMeasuredCost: true }, { maxCostUsd: 0 }, { maxCostUsd: 99 }])(
  'explains when unavailable measured cost prevents qualification (%j)', override => {
    const result = publicationFeasibility(8, { ...policy, ...override }, false);
    expect(result.possible).toBe(false);
    expect(result.reasons.join(' ')).toMatch(/measured dollar cost/);
  },
);
