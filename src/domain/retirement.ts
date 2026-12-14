import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  ActiveHead,
  Candidate,
  Id,
  Principal,
  Release,
  Revision,
  canonicalJson,
  validateRelease,
  validateRevision,
} from '../contracts/index.js';
import type { DraftRecord } from './index.js';

const RetirementRequest = z.strictObject({
  projectId: Id,
  principal: Principal,
  baseHead: ActiveHead,
  release: Release,
  revisions: z.array(Revision),
  retiredNoteIds: z.array(Id).min(1),
  candidateId: Id.optional(),
  createdAt: z.iso.datetime().optional(),
});

export type RetirementRequest = z.input<typeof RetirementRequest>;

/**
 * Build a retirement as an ordinary unevaluated candidate. The current approved
 * release and all of its revisions remain immutable; publication of a later,
 * separately evaluated and approved candidate is what removes the notes from
 * future retrieval.
 */
export function createRetirementDraft(value: RetirementRequest): DraftRecord {
  const request = RetirementRequest.parse(value);
  if (request.principal.role !== 'reviewer') {
    throw new Error('Retirement requires a reviewer credential');
  }
  if (!request.principal.projects.includes(request.projectId)) {
    throw new Error('Retirement installation access denied');
  }
  if (request.baseHead.releaseId === null) {
    throw new Error('Retirement requires an approved active release');
  }

  const release = validateRelease(request.release);
  if (
    release.releaseId !== request.baseHead.releaseId
    || ('projectId' in release.manifest && release.manifest.projectId !== request.projectId)
  ) {
    throw new Error('Retirement release does not match the active release');
  }

  const revisions = request.revisions.map(validateRevision);
  const byRevision = new Map(revisions.map((revision) => [revision.revisionId, revision]));
  if (byRevision.size !== revisions.length || revisions.length !== release.manifest.notes.length) {
    throw new Error('Retirement requires the exact active release closure');
  }
  for (const note of release.manifest.notes) {
    const revision = byRevision.get(note.revisionId);
    if (
      !revision
      || (revision.content.projectId !== undefined && revision.content.projectId !== request.projectId)
      || revision.content.noteId !== note.noteId
    ) {
      throw new Error('Retirement release closure is incomplete or mismatched');
    }
  }

  const retiredNoteIds = [...new Set(request.retiredNoteIds)];
  if (retiredNoteIds.length !== request.retiredNoteIds.length) {
    throw new Error('Retirement note identifiers must be unique');
  }
  const currentNoteIds = new Set(revisions.map((revision) => revision.content.noteId));
  if (retiredNoteIds.some((noteId) => !currentNoteIds.has(noteId))) {
    throw new Error('Retirement can only target notes in the active release');
  }

  const candidate = Candidate.parse({
    schemaVersion: 1,
    candidateId: request.candidateId ?? randomUUID(),
    version: 1,
    baseReleaseId: release.releaseId,
    revisions: revisions.filter((revision) => !retiredNoteIds.includes(revision.content.noteId)),
    retiredNoteIds,
    createdAt: request.createdAt ?? new Date().toISOString(),
  });

  // Ensure callers cannot observe accidental mutation of the supplied closure.
  if (canonicalJson(request.revisions) !== canonicalJson(revisions)) {
    throw new Error('Retirement closure changed during validation');
  }

  return {
    candidate,
    baseHead: request.baseHead,
    status: 'draft',
    plan: null,
    report: null,
    approval: null,
    receipt: null,
    rejection: null,
    attestation: null,
  };
}
