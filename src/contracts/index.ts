import { canonicalJson } from './canonical-json.js';
export { canonicalJson } from './canonical-json.js';
import { SessionEvidence } from './session-source.js';
export * from './session-source.js';
import { createHash } from 'node:crypto';
import { z } from 'zod';

export const Id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/);
export const Digest = z.string().regex(/^[a-f0-9]{64}$/);
export const Timestamp = z.iso.datetime();
const Text = z.string().trim().min(1).max(32000);
const Labels = z.array(Text).max(100);
const unique = (items: string[]) => new Set(items).size === items.length;
export const Role = z.enum(['agent', 'reviewer', 'administrator']);
// Constructed by authentication, NEVER accepted from request bodies.
export const Principal = z.strictObject({ subject: Id, role: Role, projects: z.array(Id).min(1) });
export const Evidence = z.strictObject({ source: Text, sourceRunId: Id.optional(), digest: Digest.nullable(), verification: z.enum(['unverified', 'verified', 'contradicted']), observedAt: Timestamp });
export const Applicability = z.strictObject({ scope: Text, prerequisites: Labels, exceptions: Labels });
export const NoteContent = z.strictObject({
  noteId: Id, projectId: Id.optional(), kind: z.enum(['lesson', 'procedure', 'decision', 'pitfall']),
  title: Text, experience: Text, lesson: Text, evidence: z.array(Evidence).min(1).max(100),
  applicability: Applicability, expiresAt: Timestamp.nullable(), provenance: Text, sessionEvidence: SessionEvidence.optional(),
});
export const Revision = z.strictObject({ schemaVersion: z.literal(1), revisionId: Digest, content: NoteContent, createdAt: Timestamp, author: Id });
export const Candidate = z.strictObject({ schemaVersion: z.literal(1), candidateId: Id, projectId: Id.optional(),
  version: z.number().int().positive(), baseReleaseId: Digest.nullable(), revisions: z.array(Revision).max(10000),
  retiredNoteIds: z.array(Id).max(10000), createdAt: Timestamp,
}).superRefine((v, ctx) => {
  if (!unique(v.revisions.map(r => r.content.noteId)) || !unique(v.retiredNoteIds)) ctx.addIssue({ code: 'custom', message: 'Duplicate note IDs' });
  if (v.revisions.some(r => (r.content.projectId !== undefined && v.projectId !== undefined && r.content.projectId !== v.projectId) || v.retiredNoteIds.includes(r.content.noteId))) ctx.addIssue({ code: 'custom', message: 'Conflicting storage identity or simultaneously retired revision' });
});
export const EvaluationBinding = z.strictObject({ candidateDigest: Digest, suiteDigest: Digest, agentConfigDigest: Digest, policyDigest: Digest });
export const Approval = z.strictObject({ reviewer: Id, candidateDigest: Digest, evaluationDigest: Digest, binding: EvaluationBinding, approvedAt: Timestamp, reason: Text });
const manifestFields = {
  parentReleaseId: Digest.nullable(), candidateDigest: Digest, evaluationDigest: Digest,
  notes: z.array(z.strictObject({ noteId: Id, revisionId: Digest })).max(10000), createdAt: Timestamp,
};
// Historical releases retain their original canonical bytes and release IDs.
export const ReleaseManifest = z.discriminatedUnion('schemaVersion', [
  z.strictObject({ schemaVersion: z.literal(1), projectId: Id, ...manifestFields, approval: Approval }),
  z.strictObject({ schemaVersion: z.literal(2), projectId: Id, ...manifestFields, evaluationBinding: EvaluationBinding }),
  z.strictObject({ schemaVersion: z.literal(3), ...manifestFields, evaluationBinding: EvaluationBinding }),
]).superRefine((v, ctx) => {
  if (!unique(v.notes.map(n => n.noteId))) ctx.addIssue({ code: 'custom', message: 'Duplicate notes' });
  if (v.schemaVersion === 1) {
    if (v.candidateDigest !== v.approval.candidateDigest || v.candidateDigest !== v.approval.binding.candidateDigest || v.evaluationDigest !== v.approval.evaluationDigest) ctx.addIssue({ code: 'custom', message: 'Approval binding mismatch' });
  } else if (v.evaluationBinding.candidateDigest !== v.candidateDigest) {
    ctx.addIssue({ code: 'custom', message: 'Evaluation binding mismatch' });
  }
});
export const Release = z.strictObject({ releaseId: Digest, manifest: ReleaseManifest });
export const ProjectPolicy = z.strictObject({ schemaVersion: z.literal(1), criticalFailureDefinition: Text,
  maxNewCriticalRegressions: z.number().int().nonnegative().default(0), maxQualityLoss: z.number().min(0).max(1).default(0),
  maxCostUsd: z.number().nonnegative().nullable(), requireMeasuredCost: z.boolean(),
  repeatsPerTask: z.number().int().min(3).default(3), minimumTasks: z.number().int().min(2),
});
export const RunnerIdentity = z.strictObject({ adapter: Text, runnerVersion: Text, model: Text, instructionsDigest: Digest, toolsDigest: Digest, agentConfigDigest: Digest });
export const TaskOrigin = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('observed-incident'), sourceRunId: Id }),
  z.strictObject({ kind: z.literal('constructed-case') }),
  z.strictObject({ kind: z.literal('unknown') }),
]);
export const ResponseOrigin = z.enum(['scripted-fixture', 'real-agent-run', 'reviewer-attested']);
export const EvaluationSuite = z.strictObject({ suiteId: Id, frozenAt: Timestamp, tasks: z.array(z.strictObject({ taskId: Id, inputDigest: Digest, graderDigest: Digest, taskOrigin: TaskOrigin.optional() })).min(2) })
  .refine(v => unique(v.tasks.map(t => t.taskId)), 'Duplicate task IDs');
export const Measurement = z.strictObject({ taskId: Id, repeat: z.number().int().nonnegative(), condition: z.enum(['no-memory', 'current', 'candidate']),
  releaseId: Digest.nullable(), candidateDigest: Digest.nullable(), inputDigest: Digest, runner: RunnerIdentity, simulated: z.boolean(),
  taskOrigin: TaskOrigin.optional(), responseOrigin: ResponseOrigin.optional(),
  quality: z.number().min(0).max(1).nullable(), criticalFailures: z.number().int().nonnegative().nullable(),
  tokens: z.number().int().nonnegative().nullable(), toolCalls: z.number().int().nonnegative().nullable(), elapsedMs: z.number().nonnegative().nullable(), costUsd: z.number().nonnegative().nullable(),
}).refine(v => v.condition === 'candidate' ? v.releaseId === null && v.candidateDigest !== null : v.candidateDigest === null && (v.condition === 'no-memory' ? v.releaseId === null : v.releaseId !== null), 'Condition/release mismatch')
  .refine(v => v.responseOrigin === undefined || (v.responseOrigin === 'scripted-fixture') === v.simulated, 'Response origin conflicts with simulation mode');
export const EvaluationReport = z.strictObject({ schemaVersion: z.literal(1), binding: EvaluationBinding,
  baselineReleaseId: Digest.nullable(), measurements: z.array(Measurement),
  quality: z.enum(['improvement', 'degradation', 'no-demonstrated-change', 'insufficient-evidence']),
  pairedTaskInterval: z.tuple([z.number(), z.number()]).nullable(), newCriticalRegressions: z.number().int().nonnegative().nullable(),
  costDeltaUsd: z.number().nullable(), eligibleForApproval: z.boolean(), reasons: Labels,
}).superRefine((v, ctx) => {
  if (v.pairedTaskInterval && v.pairedTaskInterval[0] > v.pairedTaskInterval[1]) ctx.addIssue({ code: 'custom', message: 'Reversed confidence interval' });
  if (v.eligibleForApproval && (v.quality === 'insufficient-evidence' || v.quality === 'degradation' || v.measurements.length === 0 || v.measurements.some(m => m.simulated))) ctx.addIssue({ code: 'custom', message: 'Unavailable or simulated evidence cannot permit promotion' });
  if (v.measurements.some(m => m.condition === 'candidate' && m.candidateDigest !== v.binding.candidateDigest)) ctx.addIssue({ code: 'custom', message: 'Candidate measurement binding mismatch' });
  if (v.measurements.some(m => m.runner.agentConfigDigest !== v.binding.agentConfigDigest)) ctx.addIssue({ code: 'custom', message: 'Agent configuration changed across memory comparison' });
  if (!unique(v.measurements.map(m => `${m.taskId}/${m.repeat}/${m.condition}`))) ctx.addIssue({ code: 'custom', message: 'Duplicate measurement' });
});
export const ErrorCode = z.enum(['invalid-input', 'unauthenticated', 'forbidden', 'not-found', 'conflict', 'approval-invalid', 'evidence-insufficient', 'storage-unavailable', 'publication-pending', 'integrity-error']);
export const Failure = z.strictObject({ code: ErrorCode, message: Text, retryable: z.boolean(), requestId: Id });
export type Result<T> = { ok: true; value: T } | { ok: false; error: z.infer<typeof Failure> };
export const ActiveHead = z.strictObject({ releaseId: Digest.nullable(), generation: z.number().int().nonnegative() });
export const PublishRequest = z.strictObject({ requestId: Id, projectId: Id, expectedHead: ActiveHead, release: Release, revisions: z.array(Revision).max(10000) });
export const PublishReceipt = z.strictObject({ requestId: Id, projectId: Id.optional(), releaseId: Digest, backend: z.enum(['sqlite', 'git']), gitCommit: z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/).nullable(), committedAt: Timestamp, generation: z.number().int().positive() }).refine(v => v.backend === 'git' ? v.gitCommit !== null : v.gitCommit === null, 'Backend/commit mismatch');
export const ActivationRequest = z.strictObject({ requestId: Id, projectId: Id, expectedHead: ActiveHead, targetReleaseId: Digest, reason: Text });
export const PortableSnapshot = z.strictObject({ schemaVersion: z.literal(1), projectId: Id, activeReleaseId: Digest.nullable(), releases: z.array(Release), revisions: z.array(Revision) });
export const RetrievalRequest = z.strictObject({ projectId: Id, sessionId: Id, releaseId: Digest, query: Text, applicabilityContext: Labels, tokenBudget: z.number().int().min(1).max(32000).default(2000) });
export const SessionPin = z.strictObject({ projectId: Id, sessionId: Id, releaseId: Digest.nullable(), previousReleaseId: Digest.nullable(), pinnedAt: Timestamp, reason: z.enum(['start', 'explicit-refresh']) });
export const DeliveryTrace = z.strictObject({ projectId: Id, sessionId: Id, releaseId: Digest, revisionIds: z.array(Digest), tokenizer: Text, policyDigest: Digest, totalTokens: z.number().int().nonnegative(), deliveredAt: Timestamp, evidenceKind: z.literal('delivery') });
export const UsageReport = z.strictObject({ projectId: Id, sessionId: Id, revisionId: Digest, reportedAt: Timestamp, evidenceKind: z.literal('self-reported-use') });
export const DEFAULT_RANKING = Object.freeze({ relevance: 0.5, reliability: 0.25, usefulness: 0.15, freshness: 0.1 });
export type Candidate = z.infer<typeof Candidate>;
export type Revision = z.infer<typeof Revision>;
export type Release = z.infer<typeof Release>;
export type Principal = z.infer<typeof Principal>;
export type PublishRequest = z.infer<typeof PublishRequest>;
export type PublishReceipt = z.infer<typeof PublishReceipt>;
export type PortableSnapshot = z.infer<typeof PortableSnapshot>;

export function digest(value: unknown): string { return createHash('sha256').update(canonicalJson(value)).digest('hex'); }
export function revisionDigest(revision: Omit<Revision, 'revisionId'>): string { return digest(revision); }
export function validateRevision(value: unknown): Revision {
  const revision = Revision.parse(value);
  const { revisionId, ...payload } = revision;
  if (revisionId !== revisionDigest(payload)) throw new Error('Revision integrity mismatch');
  return revision;
}
export function validateRelease(value: unknown): Release {
  const release = Release.parse(value);
  if (release.releaseId !== digest(release.manifest)) throw new Error('Release integrity mismatch');
  return release;
}
/** Trusted internal adapter boundary. W04 authenticates/authorizes before calling.
 * Every adapter validates payloads, CAS and immutable identity; agents never receive an adapter. */
export interface MemoryStore {
  readonly backend: 'sqlite' | 'git';
  publish(request: PublishRequest): Promise<Result<PublishReceipt>>;
  publicationStatus(projectId: string, requestId: string): Promise<Result<PublishReceipt | null>>;
  activeHead(projectId: string): Promise<Result<z.infer<typeof ActiveHead>>>;
  getRelease(projectId: string, releaseId: string): Promise<Result<Release>>;
  getRevision(projectId: string, revisionId: string): Promise<Result<Revision>>;
  activate(request: z.infer<typeof ActivationRequest>, reviewer: Principal): Promise<Result<PublishReceipt>>;
  exportProject(projectId: string): Promise<Result<PortableSnapshot>>;
  // Import validates and archives only; never changes the active head.
  importProject(snapshot: PortableSnapshot): Promise<Result<void>>;
  backup(destination: string): Promise<Result<void>>;
  restore(source: string): Promise<Result<void>>;
  rebuildIndex(projectId: string): Promise<Result<void>>;
  close(): Promise<void>;
}

/** Cross-record validation required at every storage publication boundary. */
export function validatePublication(value: unknown): PublishRequest {
  const request = PublishRequest.parse(value);
  const release = validateRelease(request.release);
  if (('projectId' in release.manifest && release.manifest.projectId !== request.projectId) || request.expectedHead.releaseId !== release.manifest.parentReleaseId) throw new Error('Publication storage identity or parent mismatch');
  const revisions = request.revisions.map(validateRevision);
  const byId = new Map(revisions.map(r => [r.revisionId, r]));
  if (byId.size !== revisions.length || revisions.length !== release.manifest.notes.length) throw new Error('Publication requires exact revision closure');
  for (const note of release.manifest.notes) {
    const revision = byId.get(note.revisionId);
    if (!revision || (revision.content.projectId !== undefined && revision.content.projectId !== request.projectId) || revision.content.noteId !== note.noteId) throw new Error('Publication revision mismatch');
  }
  return request;
}
export function validateSnapshot(value: unknown): PortableSnapshot {
  const snapshot = PortableSnapshot.parse(value);
  const releases = snapshot.releases.map(validateRelease);
  const revisions = snapshot.revisions.map(validateRevision);
  const releaseIds = new Set(releases.map(r => r.releaseId));
  const byId = new Map(revisions.map(r => [r.revisionId, r]));
  if (releaseIds.size !== releases.length || byId.size !== revisions.length) throw new Error('Duplicate snapshot identity');
  if (snapshot.activeReleaseId !== null && !releaseIds.has(snapshot.activeReleaseId)) throw new Error('Missing snapshot active release');
  if (revisions.some(r => r.content.projectId !== undefined && r.content.projectId !== snapshot.projectId)) throw new Error('Snapshot storage identity mismatch');
  for (const release of releases) {
    if (('projectId' in release.manifest && release.manifest.projectId !== snapshot.projectId) || (release.manifest.parentReleaseId !== null && !releaseIds.has(release.manifest.parentReleaseId))) throw new Error('Snapshot storage identity/parent mismatch');
    for (const note of release.manifest.notes) {
      const revision = byId.get(note.revisionId);
      if (!revision || revision.content.noteId !== note.noteId) throw new Error('Missing snapshot revision');
    }
  }
  return snapshot;
}
