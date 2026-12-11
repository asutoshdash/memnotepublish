import { projectEvaluationLimits } from './evaluation-limits.js';
import { z } from 'zod';
import { Id, TaskOrigin, Timestamp } from '../contracts/index.js';

export const ProjectConfiguration = z.strictObject({
  schemaVersion: z.literal(1),
  workspace: z.string().min(1).max(4096),
  repository: z.string().min(1).max(4096),
  projectId: Id,
  contexts: z.array(z.string().trim().min(1).max(32000)).min(1).max(100),
  query: z.string().trim().min(1).max(4000),
  createdAt: Timestamp,
});
export type ProjectConfiguration = z.infer<typeof ProjectConfiguration>;

const field = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/).max(128);
const expectedAnswer = z.record(field, z.union([z.string().max(16000), z.number().finite()]))
  .refine(value => Object.keys(value).length > 0 && Object.keys(value).length <= 32);
export const ProjectEvaluationSpec = z.strictObject({
  schemaVersion: z.literal(1),
  suiteId: Id,
  model: z.string().trim().min(1).max(256),
  instructions: z.string().trim().min(1).max(8000),
  maxRequests: z.number().int().min(1).max(projectEvaluationLimits.maxRequests),
  maxOutputTokens: z.number().int().min(1).max(2048),
  tasks: z.array(z.strictObject({
    taskId: Id,
    taskOrigin: TaskOrigin.optional(),
    prompt: z.string().trim().min(1).max(16000),
    contextFiles: z.array(z.string().min(1).max(512)).max(10).default([]),
    expected: expectedAnswer,
    critical: z.boolean(),
  })).min(projectEvaluationLimits.minTasks).max(projectEvaluationLimits.maxTasks),
}).refine(value => new Set(value.tasks.map(task => task.taskId)).size === value.tasks.length,
  { message: 'Task IDs must be unique' });
export type ProjectEvaluationSpec = z.infer<typeof ProjectEvaluationSpec>;
