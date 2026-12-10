import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, expect, it } from 'vitest';
import { digest, type PublishRequest } from '../../src/contracts/index.js';
import { GitMemoryStore } from '../../src/storage/git/index.js';
import { SQLiteMemoryStore } from '../../src/storage/sqlite/index.js';
import { readPublishedBundle } from '../../src/storage/verify-publication.js';
import { release, revision } from '../contracts/fixtures.js';

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

async function setup(backend: 'git' | 'sqlite') {
  const dir = mkdtempSync(join(tmpdir(), 'memnote-publication-read-'));
  dirs.push(dir);
  const repo = join(dir, 'memory.git');
  if (backend === 'git') execFileSync('git', ['init', '--bare', repo], { stdio: 'ignore' });
  const store = backend === 'git'
    ? new GitMemoryStore({ repositoryPath: repo, statePath: join(dir, 'git-journal.sqlite') })
    : new SQLiteMemoryStore(join(dir, 'memory.sqlite'));
  const request: PublishRequest = { requestId: 'test_publish', projectId: 'project_1',
    expectedHead: { generation: 0, releaseId: null }, release, revisions: [revision] };
  try {
    const result = await store.publish(request);
    if (!result.ok) throw new Error(result.error.message);
    const manifest = { ...release.manifest, parentReleaseId: release.releaseId };
    const newer = await store.publish({ ...request, requestId: 'newer', expectedHead: { generation: 1, releaseId: release.releaseId },
      release: { releaseId: digest(manifest), manifest } });
    if (!newer.ok) throw new Error(newer.error.message);
    return { dir, repo, receipt: result.value };
  } finally { await store.close(); }
}

it.each(['sqlite', 'git'] as const)('%s verifies an earlier receipt and rejects a substituted receipt', async backend => {
  const { dir, receipt } = await setup(backend);
  expect(readPublishedBundle(dir, receipt)).toEqual({ release, revisions: [revision] });
  expect(() => readPublishedBundle(dir, { ...receipt, generation: receipt.generation + 1 })).toThrow();
  expect(() => readPublishedBundle(dir, { ...receipt, projectId: 'other_project' })).toThrow();
});

it('detects a missing authoritative SQLite revision despite a complete audit copy', async () => {
  const { dir, receipt } = await setup('sqlite');
  const db = new Database(join(dir, 'memory.sqlite'));
  try { db.prepare('DELETE FROM revisions WHERE id=?').run(revision.revisionId); }
  finally { db.close(); }
  expect(() => readPublishedBundle(dir, receipt)).toThrow();
});

it('rejects an existing Git publication commit outside confirmed history without repairing refs', async () => {
  const { dir, repo, receipt } = await setup('git');
  const confirmed = 'refs/tam/confirmed/project_1';
  execFileSync('git', ['--git-dir', repo, 'update-ref', '-d', confirmed]);
  expect(() => readPublishedBundle(dir, receipt)).toThrow();
  expect(execFileSync('git', ['--git-dir', repo, 'for-each-ref', confirmed], { encoding: 'utf8' })).toBe('');
});
