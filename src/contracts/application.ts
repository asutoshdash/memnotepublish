import { z } from 'zod';
import { ActiveHead, Digest, EvaluationSuite, Id, Measurement, NoteContent, ProjectPolicy, RunnerIdentity } from './index.js';

export const InitializeWorkspace = z.strictObject({
  projectId: Id,
  backend: z.enum(['sqlite', 'git']).default('sqlite'),
  policy: ProjectPolicy.optional(),
});
const candidateVersion = { candidateId: Id, expectedVersion: z.number().int().positive() };
const reason = z.string().trim().min(1).max(4000);
export const ApplicationCommand = z.discriminatedUnion('command', [
  z.strictObject({ command: z.literal('status') }),
  z.strictObject({ command: z.literal('draft.list') }),
  z.strictObject({ command: z.literal('draft.show'), candidateId: Id }),
  z.strictObject({ command: z.literal('draft.submit'), content: NoteContent }),
  z.strictObject({ command: z.literal('draft.edit'), ...candidateVersion, content: NoteContent }),
  z.strictObject({ command: z.literal('draft.retire'), retiredNoteIds: z.array(Id).min(1).max(100) }),
  z.strictObject({ command: z.literal('draft.reject'), ...candidateVersion, reason }),
  z.strictObject({ command: z.literal('evaluation.plan'), ...candidateVersion, suite: EvaluationSuite, runner: RunnerIdentity, simulated: z.boolean() }),
  z.strictObject({ command: z.literal('evaluation.record'), ...candidateVersion, planDigest: Digest, measurements: z.array(Measurement), attestation: reason.optional() }),
  z.strictObject({ command: z.literal('review.approve'), ...candidateVersion, reason }),
  z.strictObject({ command: z.literal('publish'), ...candidateVersion, requestId: Id }),
  z.strictObject({ command: z.literal('release.list') }),
  z.strictObject({ command: z.literal('release.show'), releaseId: Digest }),
  z.strictObject({ command: z.literal('release.bundle'), releaseId: Digest }),
  z.strictObject({ command: z.literal('rollback'), targetReleaseId: Digest, expectedHead: ActiveHead, requestId: Id, reason }),
  z.strictObject({ command: z.literal('session.pin'), sessionId: Id, refresh: z.boolean().default(false) }),
  z.strictObject({ command: z.literal('retrieve'), sessionId: Id, query: z.string().trim().min(1).max(4000), applicabilityContext: z.array(z.string().trim().min(1).max(32000)).max(100).default([]), tokenBudget: z.number().int().min(1).max(32000).default(2000) }),
  z.strictObject({ command: z.literal('trace.list'), sessionId: Id }),
]);
export type ApplicationCommand = z.infer<typeof ApplicationCommand>;
export type InitializeWorkspace = z.infer<typeof InitializeWorkspace>;
export interface WorkspaceInitialization {
  workspace: string;
  projectId: string;
  backend: 'sqlite' | 'git';
  credentials: { administrator: string; reviewer: string; agent: string };
}
/** Initialization is local-owner provisioning. Subsequent commands resolve a credential,
 * never a caller-supplied role. Responses are JSON-serializable domain records. */
export interface WorkspaceApplication {
  execute(credential: string, command: ApplicationCommand): Promise<unknown>;
  close(): Promise<void>;
}
