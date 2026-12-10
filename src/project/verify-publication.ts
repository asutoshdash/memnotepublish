import Database from 'better-sqlite3';
import { join } from 'node:path';
import { z } from 'zod';
import { ActiveHead, Approval, Candidate, Digest, Id, PublishReceipt, canonicalJson, digest, validatePublication, validateRelease } from '../contracts/index.js';
import { authenticateWorkspace, DomainError } from '../domain/index.js';
import { readPublishedBundle } from '../storage/verify-publication.js';
import { readPublicationEvidence } from './evaluation.js';

interface VerifyPublication {
  workspace: string;
  directory: string;
  credential: string;
  releaseId: string;
}

function check(condition: boolean, message: string): asserts condition {
  if (!condition) throw new DomainError('integrity-error', message);
}

function readRecord(db: Database.Database, sql: string, id: string) {
  const row = db.prepare(sql).pluck().get(id);
  if (typeof row !== 'string') throw new DomainError('not-found', 'A required publication record is missing.');
  return JSON.parse(row) as unknown;
}

export async function verifyProjectPublication(input: VerifyPublication) {
  const releaseId = Digest.parse(input.releaseId);
  const db = new Database(join(input.workspace, 'application.sqlite'), { readonly: true, fileMustExist: true });
  try {
    const config = z.object({ projectId: Id, backend: z.enum(['sqlite', 'git']) }).parse(
      readRecord(db, 'SELECT value FROM metadata WHERE key=?', 'config'));
    const principal = authenticateWorkspace(db, config.projectId, input.credential);
    if (principal.role !== 'reviewer') throw new DomainError('forbidden', 'Publication verification requires a reviewer credential.');
    let evidence: Awaited<ReturnType<typeof readPublicationEvidence>>;
    try {
      evidence = await readPublicationEvidence(input);
    } catch {
      throw new DomainError('evidence-insufficient', 'The evaluation directory must contain a complete, eligible, internally consistent real-run record for this workspace.');
    }
    const { candidate, plan, report } = evidence;
    const candidateDigest = digest(candidate);
    const evaluationDigest = digest(report);
    const publication = db.transaction(() => {
      const draft = z.object({
        status: z.literal('published'), candidate: Candidate, baseHead: ActiveHead, approval: Approval,
        attestation: z.object({ statement: z.string().min(1), reviewer: Id }), plan: z.unknown(),
        report: z.unknown(), receipt: PublishReceipt,
      }).parse(readRecord(db, 'SELECT body FROM drafts WHERE id=?', candidate.candidateId));
      const release = validateRelease(readRecord(db, 'SELECT body FROM releases WHERE id=?', releaseId));
      const { manifest } = release;
      check(digest(draft.candidate) === candidateDigest
        && digest(draft.plan) === digest(plan) && digest(draft.report) === evaluationDigest,
      'The published candidate and its recorded evaluation must match the frozen experiment.');
      const approval = draft.approval;
      check(manifest.candidateDigest === candidateDigest && manifest.evaluationDigest === evaluationDigest
        && canonicalJson(approval) === canonicalJson(manifest.approval) && canonicalJson(report.binding) === canonicalJson(approval.binding),
      'The release approval does not bind this candidate and eligible report.');
      const approvalEvent = db.prepare("SELECT 1 FROM audit WHERE json_extract(body,'$.command')='review.approve' AND json_extract(body,'$.subject')=? AND json_extract(body,'$.detail')=? LIMIT 1")
        .get(approval.reviewer, canonicalJson(approval));
      check(!!approvalEvent, 'The reviewer approval event is missing.');
      const receipt = draft.receipt;
      check(release.releaseId === releaseId && receipt.releaseId === releaseId && receipt.projectId === config.projectId
        && candidate.projectId === config.projectId && receipt.backend === config.backend && receipt.generation === draft.baseHead.generation + 1,
      'The receipt does not identify this release in the selected workspace.');
      const operation = db.prepare("SELECT body,receipt FROM operations WHERE id=? AND kind='publish'").get(receipt.requestId) as {body: string; receipt: string | null} | undefined;
      check(!!operation?.receipt && digest(JSON.parse(operation.receipt)) === digest(receipt), 'The completed publication receipt is missing or inconsistent.');
      const intent = JSON.parse(operation.body);
      const request = validatePublication(intent.request);
      check(intent.binding?.candidateId === candidate.candidateId && intent.binding.expectedVersion === candidate.version
        && request.requestId === receipt.requestId && digest(request.expectedHead) === digest(draft.baseHead)
        && manifest.parentReleaseId === candidate.baseReleaseId && digest(request.release) === digest(release)
        && digest(request.revisions) === digest(candidate.revisions), 'The saved publication request differs from the approved candidate.');
      return { receipt, release, approval };
    })();
    const bundle = await readPublishedBundle(input.workspace, publication.receipt);
    check(digest(bundle.release) === digest(publication.release) && digest(bundle.revisions) === digest(candidate.revisions),
      'Authoritative storage differs from the approved release or revisions.');
    return {
      verified: true, projectId: config.projectId, backend: config.backend, receipt: publication.receipt,
      candidateId: candidate.candidateId, version: candidate.version, candidateDigest, planDigest: plan.planDigest,
      evaluationDigest, measurements: report.measurements.length, reviewer: publication.approval.reviewer,
      approvedAt: publication.approval.approvedAt, notes: publication.release.manifest.notes,
    };
  } finally { db.close(); }
}
