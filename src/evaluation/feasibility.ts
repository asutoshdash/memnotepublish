import type { z } from 'zod';
import type { ProjectPolicy } from '../contracts/index.js';
import { pairedTaskInterval } from './interval.js';

/** Upper bound for a Responses project run under its frozen policy; never a release decision. */
export function publicationFeasibility(taskCount: number, policy: z.infer<typeof ProjectPolicy>, hasBaseline: boolean) {
  if (!Number.isSafeInteger(taskCount) || taskCount < 0) throw new RangeError('Task count must be a nonnegative integer');
  const requestCount = taskCount * policy.repeatsPerTask * (hasBaseline ? 3 : 2);
  const bestCaseInterval = pairedTaskInterval(Array.from({ length: taskCount }, () => 1));
  const reasons: string[] = [];
  if (taskCount < policy.minimumTasks) reasons.push('The suite has fewer independent tasks than project policy requires.');
  if (!bestCaseInterval || bestCaseInterval[0] < -policy.maxQualityLoss) {
    reasons.push('Even a perfect candidate against a failing baseline cannot meet the paired quality bound.');
  }
  if (policy.requireMeasuredCost || policy.maxCostUsd !== null) {
    reasons.push('Project policy requires measured dollar cost, which the Responses project runner does not record.');
  }
  return {
    possible: reasons.length === 0, taskCount, requestCount, bestCaseInterval, reasons,
    assumptions: 'Assumes the frozen request budget covers the matrix, independent tasks, a complete real evaluation, a quality gain of one on every task, and zero new critical regressions. Repeats increase request count without increasing independent task count.',
  };
}
