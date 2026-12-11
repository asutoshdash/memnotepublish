import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { GitMemoryStore } from '../../../src/storage/git/index.js';
import type { GitMemoryStoreOptions } from '../../../src/storage/git/index.js';
import { digest } from '../../../src/contracts/index.js';
import type { PublishRequest, Result } from '../../../src/contracts/index.js';
import { release, revision } from '../../contracts/fixtures.js';

const first: PublishRequest = { requestId: 'first', projectId: 'project_1', expectedHead: { releaseId: null, generation: 0 }, release, revisions: [revision] };
const unwrap = <T>(result: Result<T>): T => { if (!result.ok) throw new Error(JSON.stringify(result.error)); return result.value; };
const directories: string[] = []; const stores: GitMemoryStore[] = [];
function git(repo: string, args: string[], input?: string) { return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', ...(input === undefined ? {} : { input }), stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, GIT_AUTHOR_NAME: 'Synthetic', GIT_AUTHOR_EMAIL: 'synthetic@localhost', GIT_COMMITTER_NAME: 'Synthetic', GIT_COMMITTER_EMAIL: 'synthetic@localhost' } }).trim(); }
function setup(remote = false, faultInjector?: GitMemoryStoreOptions['faultInjector']) {
  const dir = mkdtempSync(join(tmpdir(), 'memory-git-')); directories.push(dir);
  const repo = join(dir, 'repo'); const remotePath = join(dir, 'remote.git');
  execFileSync('git', ['init', repo], { stdio: 'ignore' });
  if (remote) { execFileSync('git', ['init', '--bare', remotePath], { stdio: 'ignore' }); git(repo, ['remote', 'add', 'origin', remotePath]); }
  const options: GitMemoryStoreOptions = { repositoryPath: repo, statePath: join(dir, 'state.sqlite'), ...(remote ? { remote: 'origin' } : {}), ...(faultInjector ? { faultInjector } : {}) };
  const store = new GitMemoryStore(options); stores.push(store);
  return { dir, repo, remotePath, store, options };
}
afterEach(async () => { for (const store of stores.splice(0)) await store.close(); for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true }); });

describe('Git authoritative memory storage', () => {
  it('publishes exact immutable Markdown/manifest bytes without touching dirty checkout or index', async () => {
    const { repo, store } = setup();
    writeFileSync(join(repo, 'user.txt'), 'initial'); git(repo, ['add', 'user.txt']); git(repo, ['commit', '-m', 'ordinary']);
    writeFileSync(join(repo, 'user.txt'), 'staged'); git(repo, ['add', 'user.txt']); writeFileSync(join(repo, 'user.txt'), 'dirty');
    const before = git(repo, ['status', '--porcelain']); const index = readFileSync(join(repo, '.git/index'));
    const receipt = unwrap(await store.publish(first));
    expect(git(repo, ['status', '--porcelain'])).toBe(before); expect(readFileSync(join(repo, '.git/index'))).toEqual(index);
    expect(git(repo, ['show', `${receipt.gitCommit}:notes/${revision.revisionId}.md`])).toContain(revision.content.lesson);
    expect(JSON.parse(git(repo, ['show', `${receipt.gitCommit}:releases/${release.releaseId}.json`]))).toEqual(release);
    expect(unwrap(await store.publish(first))).toEqual(receipt);
    expect(unwrap(await store.publicationStatus('project_1', 'first'))).toEqual(receipt);
    expect(unwrap(await store.activeHead('project_1'))).toEqual({ releaseId: release.releaseId, generation: 1 });
    expect((await store.publish({ ...first, revisions: [] })).ok).toBe(false);
    expect((await store.getRelease('other', release.releaseId)).ok).toBe(false);
    expect((await store.publish({ ...first, requestId: 'stale' })).ok).toBe(false);
  });

  it('confirms the configured remote before exposing publication', async () => {
    const { store, remotePath } = setup(true);
    const receipt = unwrap(await store.publish(first));
    expect(git(remotePath, ['rev-parse', 'refs/heads/memory/project_1'])).toBe(receipt.gitCommit);
    expect(unwrap(await store.publicationStatus('project_1', 'absent'))).toBeNull();
  });

  it('keeps a failed push pending across restart and safely retries the original commit', async () => {
    const { store, remotePath, options, repo } = setup(true);
    const hook = join(remotePath, 'hooks/pre-receive'); writeFileSync(hook, '#!/bin/sh\nexit 1\n'); chmodSync(hook, 0o700);
    expect(await store.publish(first)).toMatchObject({ ok: false, error: { code: 'publication-pending' } });
    const intended = git(repo, ['rev-parse', 'refs/heads/memory/project_1']);
    expect(await store.activeHead('project_1')).toMatchObject({ ok: false, error: { code: 'publication-pending' } });
    expect(await store.getRelease('project_1', release.releaseId)).toMatchObject({ ok: false, error: { code: 'publication-pending' } });
    await store.close();
    const reopened = new GitMemoryStore(options); stores.push(reopened);
    expect(await reopened.publicationStatus('project_1', 'first')).toMatchObject({ ok: false, error: { code: 'publication-pending' } });
    writeFileSync(hook, '#!/bin/sh\nexit 0\n');
    const receipt = unwrap(await reopened.publish(first));
    expect(receipt.gitCommit).toBe(intended); expect(git(remotePath, ['rev-parse', 'refs/heads/memory/project_1'])).toBe(intended);
    expect(unwrap(await reopened.publish(first))).toEqual(receipt);
  });

  it.each(['after-intent', 'after-local-ref', 'after-push', 'after-confirmed-ref'] as const)('recovers the durable %s crash boundary', async point => {
    let crashed = false;
    const { store, options, repo } = setup(true, current => { if (!crashed && current === point) { crashed = true; throw new Error('synthetic crash'); } });
    expect((await store.publish(first)).ok).toBe(false);
    await store.close();
    const reopened = new GitMemoryStore({ ...options, faultInjector: () => {} }); stores.push(reopened);
    const receipt = unwrap(await reopened.publish(first));
    expect(git(repo, ['rev-list', '--count', 'refs/heads/memory/project_1'])).toBe('1');
    expect(unwrap(await reopened.activeHead('project_1'))).toEqual({ releaseId: release.releaseId, generation: 1 });
    expect(unwrap(await reopened.publicationStatus('project_1', 'first'))).toEqual(receipt);
  });

  it('recovers remote acceptance from status without repushing after lost acknowledgment', async () => {
    const { store, options, remotePath } = setup(true, point => { if (point === 'after-push') throw new Error('synthetic crash'); });
    expect((await store.publish(first)).ok).toBe(false); await store.close();
    const hook = join(remotePath, 'hooks/pre-receive'); writeFileSync(hook, '#!/bin/sh\nexit 1\n'); chmodSync(hook, 0o700);
    const reopened = new GitMemoryStore({ ...options, faultInjector: () => {} }); stores.push(reopened);
    expect(unwrap(await reopened.publicationStatus('project_1', 'first'))?.generation).toBe(1);
  });

  it('detects changed remote heads and never force pushes over them', async () => {
    const { store, repo, remotePath } = setup(true);
    const original = unwrap(await store.publish(first));
    const tree = git(remotePath, ['rev-parse', `${original.gitCommit}^{tree}`]);
    const external = git(remotePath, ['commit-tree', tree, '-p', original.gitCommit!, '-m', 'ordinary external commit']);
    git(remotePath, ['update-ref', 'refs/heads/memory/project_1', external, original.gitCommit!]);
    const manifest = { ...release.manifest, parentReleaseId: release.releaseId, notes: [] };
    expect(await store.publish({ ...first, requestId: 'second', expectedHead: { releaseId: release.releaseId, generation: 1 }, release: { manifest, releaseId: digest(manifest) }, revisions: [] })).toMatchObject({ ok: false, error: { code: 'conflict' } });
    expect(git(remotePath, ['rev-parse', 'refs/heads/memory/project_1'])).toBe(external);
    expect(git(repo, ['rev-parse', 'refs/heads/memory/project_1'])).toBe(original.gitCommit);
  });

  it('checks request digest and rollback generation, retaining old retry receipts', async () => {
    const { store } = setup(); const original = unwrap(await store.publish(first));
    const rollback = { requestId: 'rollback', projectId: 'project_1', expectedHead: { releaseId: release.releaseId, generation: 1 }, targetReleaseId: release.releaseId, reason: 'synthetic rollback' };
    expect(await store.activate(rollback, { subject: 'admin', role: 'administrator', projects: ['project_1'] })).toMatchObject({ ok: false, error: { code: 'forbidden' } });
    unwrap(await store.activate(rollback, { subject: 'reviewer', role: 'reviewer', projects: ['project_1'] }));
    expect(unwrap(await store.publish(first))).toEqual(original);
    expect(unwrap(await store.activeHead('project_1'))).toEqual({ releaseId: release.releaseId, generation: 2 });
    expect(await store.activate({ ...rollback, requestId: 'stale_rollback' }, { subject: 'reviewer', role: 'reviewer', projects: ['project_1'] })).toMatchObject({ ok: false, error: { code: 'conflict' } });
    const changed = structuredClone(first); changed.release.manifest.createdAt = '2030-01-01T00:00:00.000Z'; changed.release.releaseId = digest(changed.release.manifest);
    expect(await store.publish(changed)).toMatchObject({ ok: false, error: { code: 'conflict' } });
  });

  it('rebuilds solely from confirmed manifests and excludes imported archives and ordinary branches', async () => {
    const { store, repo, dir } = setup();
    unwrap(await store.importProject({ schemaVersion: 1, projectId: 'project_1', activeReleaseId: release.releaseId, releases: [release], revisions: [revision] }));
    unwrap(await store.rebuildIndex('project_1'));
    expect(unwrap(await store.searchIndex('project_1', 'fixture'))).toEqual([]);
    expect(unwrap(await store.activeHead('project_1'))).toEqual({ releaseId: null, generation: 0 });
    unwrap(await store.publish(first));
    writeFileSync(join(repo, 'ordinary.md'), 'unapproved secret lesson'); git(repo, ['add', '.']); git(repo, ['commit', '-m', 'ordinary unapproved']);
    const db = new Database(join(dir, 'state.sqlite')); db.prepare('DELETE FROM memory_index').run(); db.close();
    unwrap(await store.rebuildIndex('project_1'));
    expect(unwrap(await store.searchIndex('project_1', 'fixture'))).toEqual([{ releaseId: release.releaseId, revisionId: revision.revisionId }]);
    expect(unwrap(await store.searchIndex('project_1', 'secret'))).toEqual([]);
    expect(unwrap(await store.searchIndex('other', 'fixture'))).toEqual([]);
  });

  it('restores a bundle and journal into a fresh repository and keeps corrupt restore atomic', async () => {
    const { store, dir } = setup(); const original = unwrap(await store.publish(first));
    const backup = join(dir, 'backup'); unwrap(await store.backup(backup));
    const target = setup(); unwrap(await target.store.restore(backup));
    expect(unwrap(await target.store.publish(first))).toEqual(original);
    expect(unwrap(await target.store.getRevision('project_1', revision.revisionId))).toEqual(revision);
    writeFileSync(join(backup, 'journal.sqlite'), 'corrupt');
    expect((await target.store.restore(backup)).ok).toBe(false);
    expect(unwrap(await target.store.activeHead('project_1'))).toEqual({ releaseId: release.releaseId, generation: 1 });
  });

  it('serializes competing instances and reconstructs receipts after journal loss', async () => {
    const { store, options, dir } = setup(); const other = new GitMemoryStore(options); stores.push(other);
    const responses = await Promise.all([store.publish(first), other.publish({ ...first, requestId: 'competitor' })]);
    expect(responses.filter(r => r.ok)).toHaveLength(1);
    const receipt = unwrap(responses[0]!);
    const db = new Database(join(dir, 'state.sqlite')); db.prepare('DELETE FROM journal').run(); db.close();
    expect(unwrap(await other.publish(first))).toEqual(receipt);
    expect(unwrap(await other.publicationStatus('project_1', 'first'))).toEqual(receipt);
  });

  it('rejects a state read raced by another instance before preparation', async () => {
    let competitor: GitMemoryStore | undefined; let competing: Promise<Result<unknown>> | undefined;
    const { store, options } = setup(false, point => {
      if (point === 'before-prepare' && competitor) { const writer = competitor; competitor = undefined; competing = writer.publish({ ...first, requestId: 'competitor' }); }
    });
    competitor = new GitMemoryStore({ ...options, faultInjector: () => {} }); stores.push(competitor);
    expect(await store.publish(first)).toMatchObject({ ok: false, error: { code: 'conflict' } });
    expect((await competing)?.ok).toBe(true);
    expect(unwrap(await store.activeHead('project_1'))).toEqual({ releaseId: release.releaseId, generation: 1 });
    expect(unwrap(await store.publicationStatus('project_1', 'first'))).toBeNull();
  });

  it('recognizes accepted ancestor after lost acknowledgment while refusing later divergent work', async () => {
    const { store, options, remotePath, repo } = setup(true, point => { if (point === 'after-push') throw new Error('synthetic lost acknowledgment'); });
    expect((await store.publish(first)).ok).toBe(false);
    const accepted = git(remotePath, ['rev-parse', 'refs/heads/memory/project_1']);
    git(repo, ['update-ref', 'refs/remotes/origin/memory/project_1', accepted]);
    const trackingBefore = git(repo, ['for-each-ref', '--format=%(refname) %(objectname)', 'refs/remotes/']);
    const tree = git(remotePath, ['rev-parse', `${accepted}^{tree}`]);
    const descendant = git(remotePath, ['commit-tree', tree, '-p', accepted, '-m', 'external descendant']);
    git(remotePath, ['update-ref', 'refs/heads/memory/project_1', descendant, accepted]);
    await store.close(); const reopened = new GitMemoryStore({ ...options, faultInjector: () => {} }); stores.push(reopened);
    expect(unwrap(await reopened.publicationStatus('project_1', 'first'))?.gitCommit).toBe(accepted);
    expect(git(repo, ['for-each-ref', '--format=%(refname) %(objectname)', 'refs/remotes/'])).toBe(trackingBefore);
    const manifest = { ...release.manifest, parentReleaseId: release.releaseId, notes: [] };
    expect(await reopened.publish({ ...first, requestId: 'second', expectedHead: { releaseId: release.releaseId, generation: 1 }, release: { manifest, releaseId: digest(manifest) }, revisions: [] })).toMatchObject({ ok: false, error: { code: 'conflict' } });
    expect(git(remotePath, ['rev-parse', 'refs/heads/memory/project_1'])).toBe(descendant);
  });

  it('does not trust a forged confirmed SQLite receipt', async () => {
    const { store, dir } = setup(); unwrap(await store.publish(first));
    const db = new Database(join(dir, 'state.sqlite')); const row = db.prepare('SELECT event FROM journal WHERE request=?').get('first') as { event: string };
    const event = JSON.parse(row.event); event.generation = 99;
    db.prepare('UPDATE journal SET event=? WHERE request=?').run(JSON.stringify(event), 'first'); db.close();
    expect(await store.publicationStatus('project_1', 'first')).toMatchObject({ ok: false, error: { code: 'integrity-error' } });
  });

  it.each(['malformed-parent', 'incorrect-parent', 'duplicate-request', 'missing-confirmed', 'missing-branch', 'detached-journal'] as const)('rejects %s backup before writing restore intent and can reopen', async corruption => {
    const source = setup(); unwrap(await source.store.publish(first));
    const backup = join(source.dir, 'backup'); unwrap(await source.store.backup(backup));
    const target = setup(); const original = unwrap(await target.store.publish(first));
    const db = new Database(join(backup, 'journal.sqlite'));
    if (corruption === 'malformed-parent') db.prepare("UPDATE journal SET old_oid='invalid'").run();
    if (corruption === 'incorrect-parent') db.prepare('UPDATE journal SET old_oid=commit_oid').run();
    if (corruption === 'duplicate-request') db.exec('CREATE TABLE duplicate_rows AS SELECT * FROM journal; INSERT INTO duplicate_rows SELECT * FROM journal; DROP TABLE journal; ALTER TABLE duplicate_rows RENAME TO journal;');
    if (corruption === 'detached-journal') {
      const row = db.prepare('SELECT commit_oid FROM journal').get() as { commit_oid: string };
      const tree = git(source.repo, ['rev-parse', `${row.commit_oid}^{tree}`]);
      const detached = git(source.repo, ['commit-tree', tree, '-m', 'detached synthetic event']);
      // Ensure the object is available while keeping it outside the confirmed graph.
      git(target.repo, ['fetch', '--no-write-fetch-head', source.repo, detached]);
      db.prepare('UPDATE journal SET commit_oid=?').run(detached);
    }
    db.close();
    if (corruption === 'missing-confirmed' || corruption === 'missing-branch') {
      const path = join(backup, 'backup.json'); const manifest = JSON.parse(readFileSync(path, 'utf8'));
      delete manifest.refs[corruption === 'missing-confirmed' ? 'refs/tam/confirmed/project_1' : 'refs/heads/memory/project_1'];
      writeFileSync(path, JSON.stringify(manifest));
    }
    expect((await target.store.restore(backup)).ok).toBe(false);
    expect(existsSync(target.options.statePath + '.restore.json')).toBe(false);
    expect(unwrap(await target.store.publicationStatus('project_1', 'first'))).toEqual(original);
    await target.store.close(); const reopened = new GitMemoryStore(target.options); stores.push(reopened);
    expect(unwrap(await reopened.activeHead('project_1'))).toEqual({ releaseId: release.releaseId, generation: 1 });
  });

  it('rejects restore before intent when a changed memory branch is checked out', async () => {
    const { store, options, repo, dir } = setup(); unwrap(await store.publish(first));
    const backup = join(dir, 'backup'); unwrap(await store.backup(backup));
    const manifest = { ...release.manifest, parentReleaseId: release.releaseId, notes: [] };
    const second = unwrap(await store.publish({ ...first, requestId: 'second', expectedHead: { releaseId: release.releaseId, generation: 1 }, release: { manifest, releaseId: digest(manifest) }, revisions: [] }));
    git(repo, ['checkout', 'memory/project_1']); const before = git(repo, ['status', '--porcelain']);
    expect(await store.restore(backup)).toMatchObject({ ok: false, error: { code: 'conflict' } });
    expect(existsSync(options.statePath + '.restore.json')).toBe(false);
    expect(git(repo, ['rev-parse', 'HEAD'])).toBe(second.gitCommit);
    expect(git(repo, ['status', '--porcelain'])).toBe(before);
    await store.close(); const reopened = new GitMemoryStore(options); stores.push(reopened);
    expect(unwrap(await reopened.activeHead('project_1')).generation).toBe(2);
  });

  it('checks checked-out branches again when replaying a valid interrupted restore intent', async () => {
    const { store, options, repo, dir } = setup(); const original = unwrap(await store.publish(first));
    const backup = join(dir, 'backup'); unwrap(await store.backup(backup));
    const manifest = { ...release.manifest, parentReleaseId: release.releaseId, notes: [] };
    const second = unwrap(await store.publish({ ...first, requestId: 'second', expectedHead: { releaseId: release.releaseId, generation: 1 }, release: { manifest, releaseId: digest(manifest) }, revisions: [] }));
    await store.close();
    const backupDb = new Database(join(backup, 'journal.sqlite')); const journal = backupDb.prepare('SELECT * FROM journal').all(); backupDb.close();
    const branch = 'refs/heads/memory/project_1'; const confirmed = 'refs/tam/confirmed/project_1';
    writeFileSync(options.statePath + '.restore.json', JSON.stringify({ from: { [branch]: second.gitCommit, [confirmed]: second.gitCommit }, to: { [branch]: original.gitCommit, [confirmed]: original.gitCommit }, journal }));
    git(repo, ['checkout', 'memory/project_1']);
    expect(() => new GitMemoryStore(options)).toThrow('checked-out');
    expect(git(repo, ['rev-parse', 'HEAD'])).toBe(second.gitCommit);
    git(repo, ['checkout', '--detach']);
    const reopened = new GitMemoryStore(options); stores.push(reopened);
    expect(unwrap(await reopened.activeHead('project_1')).generation).toBe(1);
  });
});
