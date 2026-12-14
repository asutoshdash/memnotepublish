import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { digest, revisionDigest, type MemoryStore, type PublishRequest, type Result } from '../../src/contracts/index.js';
import { release, revision } from '../contracts/fixtures.js';
import { GitMemoryStore } from '../../src/storage/git/index.js';
import { SQLiteMemoryStore } from '../../src/storage/sqlite/index.js';

export function storageParity(name: string, create: (directory: string) => Promise<MemoryStore>) {
  describe(`${name} shared storage semantics`, () => {
    const stores: MemoryStore[] = [];
    const directories: string[] = [];
    async function open() {
      const directory = await mkdtemp(join(tmpdir(), 'memory-parity-'));
      directories.push(directory);
      const store = await create(directory);
      stores.push(store);
      return store;
    }
    afterEach(async () => {
      await Promise.all(stores.splice(0).map(store => store.close()));
      await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true })));
    });
    const unwrap = <T>(result: Result<T>): T => {
      if (!result.ok) throw new Error(JSON.stringify(result.error));
      return result.value;
    };
    const first: PublishRequest = { requestId: 'publish_first', projectId: 'project_1', expectedHead: { releaseId: null, generation: 0 }, release, revisions: [revision] };

    it('preserves exact identities, project isolation, CAS generations and retry receipts across rollback', async () => {
      const store = await open();
      expect(unwrap(await store.activeHead('project_1'))).toEqual(first.expectedHead);
      const original = unwrap(await store.publish(first));
      expect(unwrap(await store.getRelease('project_1', release.releaseId))).toEqual(release);
      expect(unwrap(await store.getRevision('project_1', revision.revisionId))).toEqual(revision);
      expect((await store.getRelease('other_project', release.releaseId)).ok).toBe(false);
      expect((await store.getRevision('other_project', revision.revisionId)).ok).toBe(false);
      const manifest = { ...release.manifest, parentReleaseId: release.releaseId, notes: [] };
      const secondRelease = { manifest, releaseId: digest(manifest) };
      const second = unwrap(await store.publish({ requestId: 'publish_second', projectId: 'project_1', expectedHead: { releaseId: release.releaseId, generation: 1 }, release: secondRelease, revisions: [] }));
      expect(second.generation).toBe(2);
      expect(unwrap(await store.publish(first))).toEqual(original);
      expect(unwrap(await store.activeHead('project_1'))).toEqual({ releaseId: secondRelease.releaseId, generation: 2 });
      expect((await store.publish({ ...first, requestId: 'stale_publish' })).ok).toBe(false);
      const rollback = { requestId: 'rollback', projectId: 'project_1', expectedHead: { releaseId: secondRelease.releaseId, generation: 2 }, targetReleaseId: release.releaseId, reason: 'Synthetic rollback test' };
      expect((await store.activate(rollback, { subject: 'agent_1', role: 'agent', projects: ['project_1'] })).ok).toBe(false);
      const restored = unwrap(await store.activate(rollback, { subject: 'reviewer_1', role: 'reviewer', projects: ['project_1'] }));
      expect(restored.generation).toBe(3);
      expect(unwrap(await store.publicationStatus('project_1', 'publish_first'))).toEqual(original);
      expect(unwrap(await store.activeHead('project_1'))).toEqual({ releaseId: release.releaseId, generation: 3 });
    });

    it('retains original receipts when a history starts writing scope-free notes and releases', async () => {
      const store = await open();
      const legacy = unwrap(await store.publish(first));
      expect(legacy.projectId).toBe(first.projectId);

      const { projectId: _scope, ...content } = revision.content;
      const { revisionId: _id, ...payload } = revision;
      const updated = { ...payload, content, revisionId: revisionDigest({ ...payload, content }) };
      const { approval, projectId: _namespace, ...fields } = release.manifest;
      const manifest = { ...fields, schemaVersion: 3 as const, parentReleaseId: release.releaseId,
        evaluationBinding: approval.binding, notes: [{ noteId: content.noteId, revisionId: updated.revisionId }] };
      const next: PublishRequest = { ...first, requestId: 'scope_free', expectedHead: { releaseId: release.releaseId, generation: 1 },
        release: { manifest, releaseId: digest(manifest) }, revisions: [updated] };
      const receipt = unwrap(await store.publish(next));
      expect(receipt).not.toHaveProperty('projectId');
      expect(unwrap(await store.getRevision(first.projectId, updated.revisionId))).toEqual(updated);
      expect(unwrap(await store.getRelease(first.projectId, receipt.releaseId))).toEqual(next.release);
      const reviewer = { role: 'reviewer' as const, projects: [first.projectId], subject: 'reviewer_1' };
      const activate = { projectId: first.projectId, requestId: 'activate_new', targetReleaseId: receipt.releaseId,
        expectedHead: { releaseId: receipt.releaseId, generation: 2 }, reason: 'Synthetic activation' };
      const active = unwrap(await store.activate(activate, reviewer));
      expect(active).not.toHaveProperty('projectId');
      unwrap(await store.rebuildIndex(first.projectId));
      const backup = join(directories[0]!, 'mixed-history-backup');
      unwrap(await store.backup(backup));
      const target = await open();
      unwrap(await target.restore(backup));
      expect(unwrap(await target.publish(next))).toEqual(receipt);
      expect(unwrap(await target.activate(activate, reviewer))).toEqual(active);
      expect(unwrap(await target.publish(first))).toEqual(legacy);
    });

    it('imports portable history without activation and rejects corrupted snapshots atomically', async () => {
      const source = await open();
      unwrap(await source.publish(first));
      const snapshot = unwrap(await source.exportProject('project_1'));
      const target = await open();
      unwrap(await target.importProject(snapshot));
      expect(unwrap(await target.activeHead('project_1'))).toEqual({ releaseId: null, generation: 0 });
      expect(unwrap(await target.getRelease('project_1', release.releaseId))).toEqual(release);
      unwrap(await target.rebuildIndex('project_1'));
      expect(unwrap(await target.activeHead('project_1'))).toEqual({ releaseId: null, generation: 0 });
      const corrupt = structuredClone(snapshot);
      corrupt.revisions[0]!.content.lesson = 'Changed after publication';
      expect((await target.importProject(corrupt)).ok).toBe(false);
      expect(unwrap(await target.getRevision('project_1', revision.revisionId))).toEqual(revision);
    });

    it('restores a backup with the exact active generation and original retry receipt', async () => {
      const source = await open();
      const receipt = unwrap(await source.publish(first));
      const backup = join(directories[0]!, 'backup');
      unwrap(await source.backup(backup));
      const target = await open();
      unwrap(await target.restore(backup));
      expect(unwrap(await target.activeHead('project_1'))).toEqual({ releaseId: release.releaseId, generation: 1 });
      expect(unwrap(await target.publish(first))).toEqual(receipt);
      expect(unwrap(await target.getRelease('project_1', release.releaseId))).toEqual(release);
    });
  });
}

storageParity('Git', async directory => {
  execFileSync('git', ['init', '--bare', join(directory, 'repository.git')], { stdio: 'ignore' });
  return new GitMemoryStore({ repositoryPath: join(directory, 'repository.git'), statePath: join(directory, 'state.sqlite') });
});

storageParity('SQLite', async directory => new SQLiteMemoryStore(join(directory, 'memory.sqlite')));

it('moves portable release history between Git and SQLite without changing bytes or activating it', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'memory-portable-'));
  execFileSync('git', ['init', '--bare', join(directory, 'repository.git')], { stdio: 'ignore' });
  const sqlite = new SQLiteMemoryStore(join(directory, 'source.sqlite'));
  const git = new GitMemoryStore({ repositoryPath: join(directory, 'repository.git'), statePath: join(directory, 'git.sqlite') });
  const destination = new SQLiteMemoryStore(join(directory, 'destination.sqlite'));
  const unwrap = <T>(result: Result<T>): T => {
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value;
  };
  try {
    unwrap(await sqlite.publish({ requestId: 'portable', projectId: 'project_1', expectedHead: { releaseId: null, generation: 0 }, release, revisions: [revision] }));
    unwrap(await git.importProject(unwrap(await sqlite.exportProject('project_1'))));
    expect(unwrap(await git.activeHead('project_1'))).toEqual({ releaseId: null, generation: 0 });
    unwrap(await destination.importProject(unwrap(await git.exportProject('project_1'))));
    expect(unwrap(await destination.activeHead('project_1'))).toEqual({ releaseId: null, generation: 0 });
    expect(unwrap(await destination.getRelease('project_1', release.releaseId))).toEqual(release);
    expect(unwrap(await destination.getRevision('project_1', revision.revisionId))).toEqual(revision);
  } finally {
    await Promise.all([sqlite.close(), git.close(), destination.close()]);
    await rm(directory, { recursive: true, force: true });
  }
});
