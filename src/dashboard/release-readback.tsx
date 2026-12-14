import { useState } from 'react';
import { SessionCitation } from './session-capture.js';
import { canonicalJson } from '../contracts/canonical-json.js';
import type { Release, Revision } from '../contracts/index.js';
import type { DraftRecord } from '../domain/index.js';

type Bundle = { release: Release; revisions: Revision[] };
type Props = {
  draft: DraftRecord;
  onCheck: (releaseId: string | null) => void;
  command: (input: Record<string, unknown>) => Promise<unknown>;
};
type Check = { state: 'ready' | 'loading' } | { state: 'matched'; revisions: Revision[] } | { state: 'error'; message: string };

async function hashJson(value: unknown) {
  const bytes = new TextEncoder().encode(canonicalJson(value));
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function compareBundle(draft: DraftRecord, bundle: Bundle) {
  const { candidate, approval, receipt, report } = draft;
  if (!receipt || !bundle?.release?.manifest || !Array.isArray(bundle.revisions)) {
    throw new Error('The publication receipt or release bundle is incomplete.');
  }
  const { release, revisions } = bundle;
  const { manifest } = release;
  const [candidateDigest, releaseId] = await Promise.all([hashJson(candidate), hashJson(manifest)]);
  const scopeMatches = manifest.schemaVersion === 3
    ? !('projectId' in manifest) && !('projectId' in receipt)
    : typeof candidate.projectId === 'string' && manifest.projectId === candidate.projectId && receipt.projectId === candidate.projectId;
  if (release.releaseId !== receipt.releaseId || releaseId !== receipt.releaseId || !scopeMatches ||
      manifest.parentReleaseId !== candidate.baseReleaseId) {
    throw new Error('The returned manifest differs from the release identified by this publication receipt.');
  }
  if (manifest.candidateDigest !== candidateDigest) throw new Error('The manifest identifies a different candidate.');
  if (manifest.schemaVersion === 1) {
    if (!approval || approval.candidateDigest !== candidateDigest || manifest.evaluationDigest !== approval.evaluationDigest ||
        canonicalJson(manifest.approval) !== canonicalJson(approval)) {
      throw new Error('The historical release differs from its recorded approval.');
    }
  } else if (manifest.schemaVersion === 2 || manifest.schemaVersion === 3) {
    if (!report?.eligibleForApproval || report.binding.candidateDigest !== candidateDigest ||
        await hashJson(report) !== manifest.evaluationDigest ||
        canonicalJson(manifest.evaluationBinding) !== canonicalJson(report.binding)) {
      throw new Error('The release differs from the qualifying evaluation for this candidate.');
    }
  } else {
    throw new Error('Unrecognized release format.');
  }

  const expectedNotes = candidate.revisions.map(({ content, revisionId, author }) => ({ noteId: content.noteId, revisionId }));
  if (canonicalJson(manifest.notes) !== canonicalJson(expectedNotes) || revisions.length !== candidate.revisions.length ||
      revisions.some((revision, i) => canonicalJson(revision) !== canonicalJson(candidate.revisions[i]))) {
    throw new Error('The published notes differ from the evaluated revision set or its contents.');
  }
  return revisions;
}

export function ReleaseReadback({ draft, command, onCheck }: Props) {
  if (draft.status !== 'published' || !draft.receipt) return null;
  return <PublishedNotes key={draft.receipt.releaseId} draft={draft} command={command} onCheck={onCheck} />;
}

function PublishedNotes({ draft, command, onCheck }: Props) {
  const [check, setCheck] = useState<Check>({ state: 'ready' });
  const releaseId = draft.receipt!.releaseId;

  async function readNotes() {
    onCheck(null);
    setCheck({ state: 'loading' });
    try {
      const bundle = await command({ command: 'release.bundle', releaseId });
      const revisions = await compareBundle(draft, bundle as Bundle);
      setCheck({ state: 'matched', revisions });
      onCheck(releaseId);
    } catch (error) {
      setCheck({ state: 'error', message: error instanceof Error ? error.message : 'The release could not be read. Try checking again.' });
    }
  }

  return <section aria-label="Published note readback">
    <h3>Published notes</h3>
    <p>Read the release by its receipt ID and compare the stored notes with the evaluated candidate.</p>
    <code>{releaseId}</code>
    <div className="actions"><button type="button" className="secondary" disabled={check.state === 'loading'} onClick={readNotes}>Check published notes</button></div>
    <div role="status">
      {check.state === 'loading' && <p>Reading published notes…</p>}
      {check.state === 'matched' && <p className="notice">Published notes match the evaluated candidate.</p>}
    </div>
    {check.state === 'error' && <p className="error" role="alert">{check.message}</p>}
    {check.state === 'matched' && <details><summary>Inspect {check.revisions.length} published {check.revisions.length === 1 ? 'revision' : 'revisions'}</summary>
      {check.revisions.length === 0 && <p>This release contains no notes.</p>}
      {check.revisions.map(({ content, revisionId, author }) => <article className="revision" key={revisionId}>
        <h4>{content.title}</h4><p>{content.lesson}</p><p className="muted">{content.applicability.scope}</p><code>{revisionId}</code><SessionCitation note={content} submitter={author} />
      </article>)}
    </details>}
  </section>;
}
