import Database from 'better-sqlite3';
import { execFileSync } from 'node:child_process';
import { chmod, mkdtemp, readFile, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { backupWorkspace, restoreWorkspace } from '../../src/administration/index.js';
import { initializeWorkspace, openWorkspace } from '../../src/domain/index.js';
import { GitMemoryStore } from '../../src/storage/git/index.js';
import { SQLiteMemoryStore } from '../../src/storage/sqlite/index.js';
import { release, revision, sessionDraft } from '../contracts/fixtures.js';
import { rotateCredential } from '../../src/domain/rotation.js';

const roots: string[] = [];
async function setup(backend: 'sqlite'|'git', withRemote = false) {
  const root = await mkdtemp(join(tmpdir(), 'workspace-admin-')); roots.push(root);
  const workspace = join(root, 'workspace');
  const remote = join(root, 'origin.git');
  if (withRemote) execFileSync('git', ['init', '--bare', remote], { stdio: 'pipe' });
  const initialized = await initializeWorkspace(workspace, { projectId: 'project_1', backend, gitRemote: withRemote ? remote : undefined });
  const administrator = (await readFile(initialized.credentials.administrator, 'utf8')).trim();
  const agent = (await readFile(initialized.credentials.agent, 'utf8')).trim();
  const app = await openWorkspace(workspace);
  try { await app.execute(agent, { command: 'draft.submit', ...sessionDraft, content: revision.content }); }
  finally { await app.close(); }
  const store = backend === 'sqlite'
    ? new SQLiteMemoryStore(join(workspace, 'memory.sqlite'))
    : new GitMemoryStore({ repositoryPath: join(workspace, 'memory.git'), statePath: join(workspace, 'git-journal.sqlite'), ...(withRemote && { remote: 'origin' }) });
  const publication = await store.publish({ requestId: 'workspace_backup', projectId: 'project_1', expectedHead: { releaseId: null, generation: 0 }, release, revisions: [revision] });
  expect(publication.ok).toBe(true); await store.close();
  const hooks = new Database(join(workspace, 'codex-hooks.sqlite'));
  hooks.exec('CREATE TABLE events(value TEXT); INSERT INTO events VALUES (\'guard-state\')'); hooks.close();
  await writeFile(join(workspace, 'operator-note.txt'), 'retained operational artifact\n', { mode: 0o600 });
  return { root, workspace, remote, backup: join(root, 'backup'), initialized, administrator, agent };
}
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });

for (const backend of ['sqlite', 'git'] as const) describe(`${backend} operational workspace maintenance`, () => {
  it('backs up and restores credentials, operational records, authoritative memory and hook guards', async () => {
    const value = await setup(backend);
    const result = await backupWorkspace({ workspace: value.workspace, destination: value.backup, administratorCredential: value.administrator });
    expect(result.manifest).toMatchObject({ backend, projectId: 'project_1' });
    expect(result.manifest.entries.map(entry => entry.path)).toEqual(expect.arrayContaining(['application.sqlite', 'codex-hooks.sqlite', 'credentials/reviewer.token', 'credentials/agent.token', 'files/operator-note.txt']));
    expect(result.manifest.entries.map(entry => entry.path)).not.toContain('credentials/administrator.token');
    await rm(value.workspace, { recursive: true });
    expect(await restoreWorkspace({ source: value.backup, workspace: value.workspace, administratorCredential: value.administrator })).toMatchObject({ backend, projectId: 'project_1' });
    expect((await stat(value.workspace)).mode & 0o777).toBe(0o700);
    expect((await stat(join(value.workspace, 'credentials/agent.token'))).mode & 0o777).toBe(0o600);
    expect((await readFile(join(value.workspace, 'credentials/agent.token'), 'utf8')).trim()).toBe(value.agent);
    expect(await readFile(join(value.workspace, 'operator-note.txt'), 'utf8')).toBe('retained operational artifact\n');
    const hookDb = new Database(join(value.workspace, 'codex-hooks.sqlite'), { readonly: true });
    expect(hookDb.prepare('SELECT value FROM events').get()).toEqual({ value: 'guard-state' }); hookDb.close();
    const app = await openWorkspace(value.workspace);
    try { expect(await app.execute(value.agent, { command: 'draft.list' })).toHaveLength(1); }
    finally { await app.close(); }
    const store = backend === 'sqlite'
      ? new SQLiteMemoryStore(join(value.workspace, 'memory.sqlite'))
      : new GitMemoryStore({ repositoryPath: join(value.workspace, 'memory.git'), statePath: join(value.workspace, 'git-journal.sqlite') });
    expect(await store.activeHead('project_1')).toMatchObject({ ok: true, value: { releaseId: release.releaseId, generation: 1 } }); await store.close();
  });
});

it('requires an administrator, refuses active work and detects tampered backup bytes before restore', async () => {
  const value = await setup('sqlite');
  await expect(backupWorkspace({ workspace: value.workspace, destination: value.backup, administratorCredential: value.agent })).rejects.toMatchObject({ code: 'forbidden' });
  const db = new Database(join(value.workspace, 'application.sqlite'));
  db.prepare('INSERT INTO operation_lock VALUES (1,?,?)').run(process.pid, 'active'); db.close();
  await expect(backupWorkspace({ workspace: value.workspace, destination: value.backup, administratorCredential: value.administrator })).rejects.toMatchObject({ code: 'conflict' });
  const clear = new Database(join(value.workspace, 'application.sqlite')); clear.prepare('DELETE FROM operation_lock').run(); clear.close();
  await backupWorkspace({ workspace: value.workspace, destination: value.backup, administratorCredential: value.administrator });
  await writeFile(join(value.backup, 'credentials/agent.token'), 'tampered\n');
  await rm(value.workspace, { recursive: true });
  await expect(restoreWorkspace({ source: value.backup, workspace: value.workspace, administratorCredential: value.administrator })).rejects.toMatchObject({ code: 'integrity-error' });
  await expect(stat(value.workspace)).rejects.toMatchObject({ code: 'ENOENT' });
});

it('binds restoration to the original absent workspace and authenticates against the backup', async () => {
  const value = await setup('sqlite');
  await backupWorkspace({ workspace: value.workspace, destination: value.backup, administratorCredential: value.administrator });
  await expect(restoreWorkspace({ source: value.backup, workspace: value.workspace, administratorCredential: value.administrator })).rejects.toMatchObject({ code: 'conflict' });
  await rm(value.workspace, { recursive: true });
  await expect(restoreWorkspace({ source: value.backup, workspace: join(value.root, 'other'), administratorCredential: value.administrator })).rejects.toMatchObject({ code: 'conflict' });
  await expect(restoreWorkspace({ source: value.backup, workspace: value.workspace, administratorCredential: value.agent })).rejects.toMatchObject({ code: 'forbidden' });
});

it('authenticates the complete backup manifest and restores sensitive files with fixed private modes', async () => {
  const value = await setup('sqlite');
  await backupWorkspace({ workspace: value.workspace, destination: value.backup, administratorCredential: value.administrator });
  const path = join(value.backup, 'manifest.json');
  const envelope = JSON.parse(await readFile(path, 'utf8')) as { payload: { entries: { path: string; mode: number }[] }; authentication: string };
  envelope.payload.entries.find(entry => entry.path === 'credentials/agent.token')!.mode = 0o777;
  await writeFile(path, JSON.stringify(envelope));
  await rm(value.workspace, { recursive: true });
  await expect(restoreWorkspace({ source: value.backup, workspace: value.workspace, administratorCredential: value.administrator })).rejects.toMatchObject({ code: 'integrity-error' });
  await expect(stat(value.workspace)).rejects.toMatchObject({ code: 'ENOENT' });
  await chmod(join(value.backup, 'credentials', 'agent.token'), 0o777);
});

it('keeps the manifest authentication secret outside the backup', async () => {
  const value = await setup('sqlite');
  const result = await backupWorkspace({ workspace: value.workspace, destination: value.backup, administratorCredential: value.administrator });
  expect(result.manifest.entries.map(entry => entry.path)).not.toContain('credentials/administrator.token');
  const files = await Promise.all(result.manifest.entries.map(async entry => readFile(join(value.backup, entry.path))));
  expect(files.some(bytes => bytes.includes(value.administrator))).toBe(false);
  await rm(value.workspace, { recursive: true });
  await restoreWorkspace({ source: value.backup, workspace: value.workspace, administratorCredential: value.administrator });
  expect((await readFile(join(value.workspace, 'credentials/administrator.token'), 'utf8')).trim()).toBe(value.administrator);
});

it('rejects a symlinked application database before SQLite creates external sidecars', async () => {
  const value = await setup('sqlite');
  const external = join(value.root, 'external.sqlite');
  await rename(join(value.workspace, 'application.sqlite'), external);
  await symlink(external, join(value.workspace, 'application.sqlite'));
  await expect(backupWorkspace({ workspace: value.workspace, destination: value.backup, administratorCredential: value.administrator })).rejects.toMatchObject({ code: 'integrity-error' });
  await expect(stat(`${external}-wal`)).rejects.toMatchObject({ code: 'ENOENT' });
  await expect(stat(`${external}-shm`)).rejects.toMatchObject({ code: 'ENOENT' });
});

it('backs up the active rotated credential set and restores only the replacement token', async () => {
  const value = await setup('sqlite');
  const rotated = rotateCredential({ workspace: value.workspace, administratorCredential: value.administrator, targetRole: 'agent' });
  const nextAgent = (await readFile(rotated.credentialFile, 'utf8')).trim();
  await backupWorkspace({ workspace: value.workspace, destination: value.backup, administratorCredential: value.administrator });
  await rm(value.workspace, { recursive: true });
  await restoreWorkspace({ source: value.backup, workspace: value.workspace, administratorCredential: value.administrator });
  const app = await openWorkspace(value.workspace);
  try {
    await expect(app.execute(value.agent, { command: 'status' })).rejects.toMatchObject({ code: 'unauthenticated' });
    expect(await app.execute(nextAgent, { command: 'status' })).toMatchObject({ principal: { role: 'agent', subject: rotated.subject } });
  } finally { await app.close(); }
});

it('preserves the configured Git destination and refuses to restore over changed remote history', async () => {
  const v = await setup('git', true);
  const repo = join(v.workspace, 'memory.git');
  const git = (repository: string, ...args: string[]) => execFileSync('git', ['-C', repository, ...args], { encoding: 'utf8', stdio: 'pipe' }).trim();
  const backup = { workspace: v.workspace, destination: v.backup, administratorCredential: v.administrator };
  const restore = { workspace: v.workspace, source: v.backup, administratorCredential: v.administrator };
  git(repo, 'remote', 'set-url', '--push', 'origin', join(v.root, 'other.git'));
  await expect(backupWorkspace(backup)).rejects.toMatchObject({ code: 'integrity-error' });
  git(repo, 'config', '--unset', 'remote.origin.pushurl');
  const ref = 'refs/heads/memory/project_1';
  const expected = git(v.remote, 'rev-parse', ref);
  await backupWorkspace(backup);
  await rm(v.workspace, { recursive: true });
  git(v.remote, 'update-ref', '-d', ref);
  await expect(restoreWorkspace(restore)).rejects.toMatchObject({ code: 'conflict' });
  await expect(stat(v.workspace)).rejects.toMatchObject({ code: 'ENOENT' });
  expect(git(v.remote, 'for-each-ref', ref)).toBe('');
  git(v.remote, 'update-ref', ref, expected);
  await restoreWorkspace(restore);
  expect(git(repo, 'remote', 'get-url', '--push', 'origin')).toBe(v.remote);
  expect(git(repo, 'rev-parse', ref)).toBe(expected);
  const app = await openWorkspace(v.workspace);
  try { expect(await app.execute(v.agent, { command: 'status' })).toMatchObject({ head: { releaseId: release.releaseId } }); }
  finally { await app.close(); }
});
