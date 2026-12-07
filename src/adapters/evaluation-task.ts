import type { z } from 'zod';
import type { RunnerInvocation } from '../evaluation/index.js';
import { TaskOrigin, canonicalJson, digest } from '../contracts/index.js';

export interface TextEvaluationTask {
  taskId: string;
  prompt: string;
  taskOrigin?: z.infer<typeof TaskOrigin> | undefined;
  grade: (answer: string) => { quality: number | null; criticalFailures: number | null };
}

export function taskFingerprint(task: TextEvaluationTask) {
  return {
    taskId: task.taskId,
    inputDigest: digest(task.prompt),
    graderDigest: digest(task.grade.toString()),
    ...(task.taskOrigin === undefined ? {} : { taskOrigin: TaskOrigin.parse(task.taskOrigin) }),
  };
}

export function snapshotTask(task: TextEvaluationTask): TextEvaluationTask {
  return { ...task, ...(task.taskOrigin === undefined ? {} : { taskOrigin: TaskOrigin.parse(task.taskOrigin) }) };
}

export function checkedTaskOrigin(task: TextEvaluationTask, invocation: Readonly<RunnerInvocation>) {
  const fingerprint = taskFingerprint(task);
  const taskOrigin = fingerprint.taskOrigin ?? { kind: 'unknown' as const };
  if (fingerprint.inputDigest !== invocation.inputDigest || fingerprint.graderDigest !== invocation.graderDigest
      || canonicalJson(taskOrigin) !== canonicalJson(invocation.taskOrigin ?? { kind: 'unknown' })) {
    throw new Error('Held-out task fingerprint mismatch');
  }
  return taskOrigin;
}
