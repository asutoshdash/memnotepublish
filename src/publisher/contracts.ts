import { evaluationLimits } from './evaluation-limits.js';
import { z } from 'zod';
import { Id, TaskOrigin, Timestamp } from '../contracts/index.js';

const repositorySettings = {
  workspace: z.string().min(1).max(4096),
  repository: z.string().min(1).max(4096),
  contexts: z.array(z.string().trim().min(1).max(32000)).min(1).max(100),
  query: z.string().trim().min(1).max(4000),
  createdAt: Timestamp,
};
export const RepositoryConfiguration = z.discriminatedUnion('schemaVersion', [
  z.strictObject({ schemaVersion: z.literal(1), projectId: Id, ...repositorySettings }),
  z.strictObject({ schemaVersion: z.literal(2), historyId: Id, ...repositorySettings }),
]);
export function storageIdentity(settings: RepositoryConfiguration) {
  return settings.schemaVersion === 1 ? settings.projectId : settings.historyId;
}
export type RepositoryConfiguration = z.infer<typeof RepositoryConfiguration>;

const field = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/).max(128);
const expectedAnswer = z.record(field, z.union([z.string().max(16000), z.number().finite()]))
  .refine(value => Object.keys(value).length > 0 && Object.keys(value).length <= 32);
export const EvaluationSpec = z.strictObject({
  schemaVersion: z.literal(1),
  suiteId: Id,
  model: z.string().trim().min(1).max(256),
  instructions: z.string().trim().min(1).max(8000),
  maxRequests: z.number().int().min(1).max(evaluationLimits.maxRequests),
  maxOutputTokens: z.number().int().min(1).max(2048),
  tasks: z.array(z.strictObject({
    taskId: Id,
    taskOrigin: TaskOrigin.optional(),
    prompt: z.string().trim().min(1).max(16000),
    contextFiles: z.array(z.string().min(1).max(512)).max(10).default([]),
    expected: expectedAnswer,
    critical: z.boolean(),
  })).min(evaluationLimits.minTasks).max(evaluationLimits.maxTasks),
}).refine(value => new Set(value.tasks.map(task => task.taskId)).size === value.tasks.length,
  { message: 'Task IDs must be unique' });
export type EvaluationSpec = z.infer<typeof EvaluationSpec>;
