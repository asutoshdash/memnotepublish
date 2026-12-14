import { isAbsolute } from 'node:path';
import { z } from 'zod';
import { ActiveHead, DraftingAgent, SessionSourceInput, Digest, EvaluationSuite, Id, Measurement, NoteContent, ProjectPolicy, RunnerIdentity } from './index.js';

export const GitRemoteEndpoint = z.string().min(1).max(4096).refine(value => {
  if (/[\x00-\x1f\x7f]/.test(value) || value !== value.trim()) return false;
  if (isAbsolute(value)) return true;
  if (!/^(https|ssh):\/\//.test(value) || /[?#\\]/.test(value)) return false;
  try {
    const url = new URL(value);
    return Boolean(url.hostname && url.pathname.length > 1) && !url.password
      && (url.protocol === 'ssh:' || !url.username);
  } catch { return false; }
}, 'Use an absolute local path or an HTTPS or SSH repository URL without embedded secrets.');

const remoteMatchesBackend = (config: { backend: string; gitRemote?: string | undefined }) =>
  config.gitRemote === undefined || config.backend === 'git';
export const InitializeWorkspace = z.strictObject({
  projectId: Id,
  backend: z.enum(['sqlite', 'git']).default('sqlite'),
  gitRemote: GitRemoteEndpoint.optional(),
  policy: ProjectPolicy.optional(),
}).refine(remoteMatchesBackend, 'A publication remote requires the Git backend.');
export const WorkspaceConfig = z.strictObject({
  schemaVersion: z.literal(1), projectId: Id, backend: z.enum(['sqlite', 'git']),
  gitRemote: GitRemoteEndpoint.optional(), policy: ProjectPolicy,
}).refine(remoteMatchesBackend, 'A publication remote requires the Git backend.');
export const DraftContent = NoteContent.extend({ projectId: Id.optional() });
const capture = { source: SessionSourceInput.optional(), drafter: DraftingAgent.optional() };
const candidateVersion = { candidateId: Id, expectedVersion: z.number().int().positive() };
const reason = z.string().trim().min(1).max(4000);
export const ApplicationCommand = z.discriminatedUnion('command', [
  z.strictObject({ command: z.literal('status') }),
  z.strictObject({ command: z.literal('draft.list') }),
  z.strictObject({ command: z.literal('draft.show'), candidateId: Id }),
  z.strictObject({ command: z.literal('draft.generate'), source: SessionSourceInput, model: z.string().trim().min(1).max(128), confirmPaid: z.literal(true) }),
  z.strictObject({ command: z.literal('draft.submit'), content: DraftContent, source: SessionSourceInput, drafter: DraftingAgent }),
  z.strictObject({ command: z.literal('draft.edit'), ...candidateVersion, content: DraftContent, ...capture }),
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
