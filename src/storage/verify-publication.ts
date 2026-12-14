import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { PublishReceipt, canonicalJson, digest, validatePublication, validateRelease, validateRevision, validateSnapshot } from '../contracts/index.js';
import type { Release, Revision } from '../contracts/index.js';

type Bundle = { release: Release; revisions: Revision[] };

function requireMatch(condition: unknown): asserts condition {
  if (!condition) throw new Error('Published storage records differ from the publication receipt');
}

function readSQLite(workspace: string, receipt: PublishReceipt, scope: string): Bundle {
  const db = new Database(join(workspace, 'memory.sqlite'), { readonly: true, fileMustExist: true });
  try {
    return db.transaction(() => {
      const row = db.prepare(`SELECT r.body AS receipt, r.digest, a.body AS audit
        FROM receipts r JOIN audit a USING(project,request)
        WHERE r.project=? AND r.request=?`).get(scope, receipt.requestId) as
        { receipt: string; digest: string; audit: string } | undefined;
      requireMatch(row && canonicalJson(JSON.parse(row.receipt)) === canonicalJson(receipt));
      const event = JSON.parse(row.audit);
      requireMatch(event.operation === 'publish' && digest(event) === row.digest);
      const request = validatePublication(event.request);
      requireMatch(request.requestId === receipt.requestId && request.projectId === scope
        && request.release.releaseId === receipt.releaseId && request.expectedHead.generation + 1 === receipt.generation);
      const releaseRow = db.prepare('SELECT body FROM releases WHERE project=? AND id=?')
        .get(scope, receipt.releaseId) as { body: string } | undefined;
      requireMatch(releaseRow);
      const release = validateRelease(JSON.parse(releaseRow.body));
      requireMatch(canonicalJson(release) === canonicalJson(request.release));
      const readRevision = db.prepare('SELECT body FROM revisions WHERE project=? AND id=?');
      const revisions = release.manifest.notes.map(note => {
        const body = readRevision.pluck().get(scope, note.revisionId);
        requireMatch(typeof body === 'string');
        const revision = validateRevision(JSON.parse(body));
        requireMatch(revision.revisionId === note.revisionId);
        return revision;
      });
      return { release, revisions };
    }).deferred();
  } finally { db.close(); }
}

function readGit(workspace: string, receipt: PublishReceipt, scope: string): Bundle {
  const commit = receipt.gitCommit;
  requireMatch(commit);
  const repo = join(workspace, 'memory.git');
  const git = (...args: string[]) => execFileSync('git', ['--no-replace-objects', '--git-dir', repo, ...args], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000, maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_OPTIONAL_LOCKS: '0' },
  });
  const confirmed = git('rev-parse', '--verify', 'refs/tam/confirmed/' + scope + '^{commit}').trim();
  git('merge-base', '--is-ancestor', commit, confirmed);

  const readState = (oid: string) => {
    const state = JSON.parse(git('cat-file', 'blob', oid + ':state.json'));
    const snapshot = validateSnapshot(state.snapshot);
    requireMatch(state.format === 'trusted-memory-git-v1' && snapshot.projectId === scope
      && Array.isArray(state.approved) && state.approved.includes(receipt.releaseId));
    const release = snapshot.releases.find(item => item.releaseId === receipt.releaseId);
    requireMatch(release && git('cat-file', 'blob', oid + ':releases/' + release.releaseId + '.json') === canonicalJson(release));
    const byId = new Map(snapshot.revisions.map(revision => [revision.revisionId, revision]));
    const revisions = release.manifest.notes.map(note => {
      const revision = byId.get(note.revisionId);
      requireMatch(revision);
      const markdown = '---\n' + canonicalJson(revision) + '\n---\n\n# ' + revision.content.title + '\n\n' + revision.content.lesson + '\n';
      requireMatch(git('cat-file', 'blob', oid + ':notes/' + note.revisionId + '.md') === markdown);
      return revision;
    });
    return { bundle: { release, revisions }, state };
  };
  const { bundle, state } = readState(commit);
  const { event } = state;
  requireMatch(event.operation === 'publish' && event.requestId === receipt.requestId
    && event.releaseId === receipt.releaseId && event.generation === receipt.generation && event.committedAt === receipt.committedAt
    && state.head.releaseId === receipt.releaseId && state.head.generation === receipt.generation);
  const request = {
    projectId: scope, requestId: receipt.requestId,
    expectedHead: { releaseId: bundle.release.manifest.parentReleaseId, generation: receipt.generation - 1 },
    ...bundle,
  };
  requireMatch(event.requestDigest === digest({ operation: 'publish', request }));
  // A later release or rollback can change the active head. The confirmed history
  // must still expose the same immutable release and note revisions.
  if (confirmed !== commit) requireMatch(canonicalJson(readState(confirmed).bundle) === canonicalJson(bundle));
  return bundle;
}

/** Read committed publication evidence without opening a storage writer or running recovery. */
export function readPublishedBundle(workspace: string, value: PublishReceipt, installationScope = value.projectId): Bundle {
  const receipt = PublishReceipt.parse(value);
  requireMatch(typeof installationScope === 'string' && (receipt.projectId === undefined || receipt.projectId === installationScope));
  return receipt.backend === 'sqlite' ? readSQLite(workspace, receipt, installationScope) : readGit(workspace, receipt, installationScope);
}
