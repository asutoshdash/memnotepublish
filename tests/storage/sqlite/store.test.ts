import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import Database from 'better-sqlite3';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { SQLiteMemoryStore } from '../../../src/storage/sqlite/index.js';
import { digest } from '../../../src/contracts/index.js';
import type { PublishRequest, Result } from '../../../src/contracts/index.js';
import { release, revision } from '../../contracts/fixtures.js';
const directories: string[] = [];
const stores: SQLiteMemoryStore[] = [];
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'memory-sqlite-')); directories.push(dir);
  const path = join(dir, 'memory.db'); const store = new SQLiteMemoryStore(path, { timeoutMs: 20 }); stores.push(store);
  return { dir, path, store };
}
function unwrap<T>(result: Result<T>): T { if (!result.ok) throw new Error(JSON.stringify(result.error)); return result.value; }
function request(id = 'publish_1', parent: string | null = null, generation = 0): PublishRequest {
  const manifest = { ...release.manifest, parentReleaseId: parent, createdAt: `2026-11-12T00:00:0${generation}.000Z` };
  return { requestId: id, projectId: 'project_1', expectedHead: { releaseId: parent, generation }, release: { releaseId: digest(manifest), manifest }, revisions: [revision] };
}
const reviewer = { subject: 'human', role: 'reviewer' as const, projects: ['project_1'] };
afterEach(async () => { for (const store of stores.splice(0)) await store.close(); for (const path of directories.splice(0)) rmSync(path, { recursive: true, force: true }); });
describe('authoritative SQLite storage', () => {
  it('persists immutable release closure, receipts and active generation across restart', async () => {
    const { store, path } = setup(); const req = request(); const receipt = unwrap(await store.publish(req));
    expect(receipt.backend).toBe('sqlite'); expect(receipt.generation).toBe(1);
    expect(unwrap(await store.getRelease('project_1', req.release.releaseId))).toEqual(req.release);
    expect(unwrap(await store.getRevision('project_1', revision.revisionId))).toEqual(revision);
    await store.close(); const reopened = new SQLiteMemoryStore(path); stores.push(reopened);
    expect(unwrap(await reopened.publicationStatus('project_1', req.requestId))).toEqual(receipt);
    expect(unwrap(await reopened.activeHead('project_1'))).toEqual({ releaseId: req.release.releaseId, generation: 1 });
    expect(unwrap(await reopened.publish(req))).toEqual(receipt);
  });
  it('serializes competing connections and preserves original receipt after rollback', async () => {
    const { store, path } = setup(); const second = new SQLiteMemoryStore(path); stores.push(second);
    const a = request(); const [first, conflicting] = await Promise.all([store.publish(a), second.publish(request('competing'))]);
    const receipt = unwrap(first); expect(conflicting).toMatchObject({ ok: false, error: { code: 'conflict' } });
    const b = request('publish_2', a.release.releaseId, 1); unwrap(await second.publish(b));
    unwrap(await store.activate({ requestId: 'rollback', projectId: 'project_1', expectedHead: { releaseId: b.release.releaseId, generation: 2 }, targetReleaseId: a.release.releaseId, reason: 'Synthetic rollback' }, reviewer));
    expect(unwrap(await second.publish(a))).toEqual(receipt);
    expect(unwrap(await store.activeHead('project_1')).generation).toBe(3);
    expect(await store.publish(request('stale', a.release.releaseId, 1))).toMatchObject({ ok: false, error: { code: 'conflict' } });
    expect(await store.publish({ ...a, revisions: [], release: { ...a.release, manifest: { ...a.release.manifest, notes: [] } } })).toMatchObject({ ok: false });
    expect(await store.publish({ ...b, requestId: a.requestId })).toMatchObject({ ok: false, error: { code: 'conflict' } });
  });
  it('bounds busy failures and does not leave partial publication', async () => {
    const { store, path } = setup(); const blocker = new Database(path); blocker.exec('BEGIN IMMEDIATE');
    try { expect(await store.publish(request())).toMatchObject({ ok: false, error: { code: 'storage-unavailable', retryable: true } }); }
    finally { blocker.exec('ROLLBACK'); blocker.close(); }
    expect(unwrap(await store.publicationStatus('project_1', 'publish_1'))).toBeNull();
    expect(unwrap(await store.activeHead('project_1')).generation).toBe(0);
    unwrap(await store.publish(request()));
  });
  it('rolls back revision, release and head writes when receipt write fails', async () => {
    const { store, path } = setup(); const db = new Database(path);
    db.exec("CREATE TRIGGER reject_receipt BEFORE INSERT ON receipts BEGIN SELECT RAISE(ABORT, 'synthetic fault'); END;");
    expect(await store.publish(request())).toMatchObject({ ok: false });
    expect(unwrap(await store.activeHead('project_1')).generation).toBe(0);
    expect(await store.getRevision('project_1', revision.revisionId)).toMatchObject({ ok: false, error: { code: 'not-found' } });
    db.exec('DROP TRIGGER reject_receipt'); db.close(); unwrap(await store.publish(request()));
  });
  it('enforces project isolation, input identity and reviewer activation capability', async () => {
    const { store } = setup(); const req = request(); unwrap(await store.publish(req));
    expect(await store.getRelease('other', req.release.releaseId)).toMatchObject({ ok: false, error: { code: 'not-found' } });
    expect(unwrap(await store.publicationStatus('other', req.requestId))).toBeNull();
    expect(await store.getRevision('../bad', revision.revisionId)).toMatchObject({ ok: false, error: { code: 'invalid-input' } });
    expect(await store.publish({ ...req, projectId: 'other' })).toMatchObject({ ok: false, error: { code: 'invalid-input' } });
    const activation = { requestId: 'activate', projectId: 'project_1', expectedHead: { releaseId: req.release.releaseId, generation: 1 }, targetReleaseId: req.release.releaseId, reason: 'test' };
    for (const principal of [{ ...reviewer, role: 'agent' as const }, { ...reviewer, role: 'administrator' as const }, { ...reviewer, projects: ['other'] }]) expect(await store.activate(activation, principal)).toMatchObject({ ok: false, error: { code: 'forbidden' } });
  });
  it('imports portable history without activation or publication receipts', async () => {
    const { store } = setup(); const { store: target, path } = setup(); unwrap(await store.publish(request()));
    const snapshot = unwrap(await store.exportProject('project_1')); unwrap(await target.importProject(snapshot));
    expect(unwrap(await target.activeHead('project_1'))).toEqual({ releaseId: null, generation: 0 });
    expect(unwrap(await target.publicationStatus('project_1', 'publish_1'))).toBeNull();
    unwrap(await target.rebuildIndex('project_1'));
    const db = new Database(path); expect(db.prepare('SELECT count(*) AS count FROM memory_fts').get()).toEqual({ count: 0 }); db.close();
    expect(await target.importProject({ ...snapshot, revisions: [] })).toMatchObject({ ok: false });
    unwrap(await target.activate({ requestId: 'review-import', projectId: 'project_1', expectedHead: { releaseId: null, generation: 0 }, targetReleaseId: snapshot.activeReleaseId!, reason: 'Reviewed imported release' }, reviewer));
    expect(unwrap(await target.activeHead('project_1')).generation).toBe(1);
  });
  it('backs up consistent state and restores atomically with receipts and generation', async () => {
    const { store, dir, path } = setup(); const a = request(); const original = unwrap(await store.publish(a));
    const backup = join(dir, 'backup.db'); unwrap(await store.backup(backup));
    unwrap(await store.publish(request('second', a.release.releaseId, 1)));
    unwrap(await store.restore(backup));
    expect(unwrap(await store.activeHead('project_1'))).toEqual({ releaseId: a.release.releaseId, generation: 1 });
    expect(unwrap(await store.publicationStatus('project_1', 'publish_1'))).toEqual(original);
    expect(unwrap(await store.publicationStatus('project_1', 'second'))).toBeNull();
    const db = new Database(path); expect(db.pragma('integrity_check', { simple: true })).toBe('ok'); db.close();
  });
  it('rejects malformed and semantically corrupt backup without changing live state', async () => {
    const { store, dir } = setup(); const req = request(); unwrap(await store.publish(req)); const before = unwrap(await store.exportProject('project_1'));
    const broken = join(dir, 'broken.db'); writeFileSync(broken, 'not a database'); expect(await store.restore(broken)).toMatchObject({ ok: false });
    const backup = join(dir, 'backup.db'); unwrap(await store.backup(backup));
    const db = new Database(backup); db.prepare('UPDATE revisions SET body=?').run(JSON.stringify({ ...revision, author: 'tampered' })); db.close();
    expect(await store.restore(backup)).toMatchObject({ ok: false, error: { code: 'integrity-error' } });
    expect(unwrap(await store.exportProject('project_1'))).toEqual(before);
  });
  it('rebuilds search from validated published manifests and keeps per-project boundaries', async () => {
    const { store, path } = setup(); unwrap(await store.publish(request())); const db = new Database(path);
    db.exec('DELETE FROM memory_fts'); unwrap(await store.rebuildIndex('project_1'));
    expect(db.prepare("SELECT revision FROM memory_fts WHERE memory_fts MATCH 'fixture' AND project=?").all('project_1')).toEqual([{ revision: revision.revisionId }]);
    expect(db.prepare("SELECT revision FROM memory_fts WHERE memory_fts MATCH 'fixture' AND project=?").all('other')).toEqual([]);
    expect(db.pragma('journal_mode', { simple: true })).toBe('wal'); db.close();
  });
  it('recovers after a writer process dies with an uncommitted WAL transaction', async () => {
    const { store, path } = setup(); unwrap(await store.publish(request()));
    const child = spawn(process.execPath, ['--input-type=module', '-e', `
      import Database from 'better-sqlite3';
      const db = new Database(process.argv[1]);
      db.exec("BEGIN IMMEDIATE; DELETE FROM heads;");
      process.stdout.write('ready');
      setInterval(() => {}, 1000);
    `, path], { stdio: ['ignore', 'pipe', 'pipe'] });
    try {
      await Promise.race([once(child.stdout, 'data'), once(child, 'exit').then(() => { throw new Error('Writer exited early'); })]);
      child.kill('SIGKILL'); await once(child, 'exit');
      expect(unwrap(await store.activeHead('project_1')).generation).toBe(1);
      expect(unwrap(await store.publicationStatus('project_1', 'publish_1'))).not.toBeNull();
    } finally { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); }
  });
  it('rejects database row keys that do not match their content', async () => {
    const { store, path } = setup(); unwrap(await store.publish(request()));
    const db = new Database(path); db.prepare('UPDATE revisions SET project=?').run('other'); db.close();
    expect(await store.getRevision('other', revision.revisionId)).toMatchObject({ ok: false, error: { code: 'integrity-error' } });
    expect(await store.exportProject('other')).toMatchObject({ ok: false, error: { code: 'integrity-error' } });
  });
  it('keeps original store if restored receipt audit or head is corrupt', async () => {
    const { store, dir } = setup(); unwrap(await store.publish(request())); const before = unwrap(await store.exportProject('project_1'));
    const backup = join(dir, 'audit.db'); unwrap(await store.backup(backup));
    const db = new Database(backup); db.prepare('UPDATE audit SET body=?').run('{}'); db.close();
    expect(await store.restore(backup)).toMatchObject({ ok: false, error: { code: 'integrity-error' } });
    expect(unwrap(await store.exportProject('project_1'))).toEqual(before);
  });

});
