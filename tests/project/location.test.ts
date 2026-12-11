import { mkdtemp, readFile, rename, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { backupWorkspace, restoreWorkspace } from '../../src/administration/index.js';
import { initializeWorkspace, openWorkspace } from '../../src/domain/index.js';
import { rotateCredential } from '../../src/domain/rotation.js';
import { adoptExistingProject, ensureManagedProject, managedProjectDirectory, projectCredentialFile } from '../../src/project/location.js';

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'managed-project-'));
  vi.stubEnv('XDG_DATA_HOME', root);
  vi.stubEnv('MEMNOTE_PROJECT', 'primary');
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

it('opens the same private project across concurrent launches and isolates case-sensitive IDs', async () => {
  const [first, second] = await Promise.all([ensureManagedProject(), ensureManagedProject('primary')]);
  expect(first).toBe(second);
  expect((await stat(first)).mode & 0o777).toBe(0o700);
  expect(managedProjectDirectory('Primary')).not.toBe(first);
  expect(() => managedProjectDirectory('../primary')).toThrow();
  const token = (await readFile(join(first, 'credentials', 'agent.token'), 'utf8')).trim();
  const app = await openWorkspace(second);
  try {
    expect(await app.execute(token, { command: 'status' })).toMatchObject({ projectId: 'primary', backend: 'sqlite' });
  } finally { await app.close(); }
});

it('registers an existing project in place, rejects conflicting records, and verifies its identity on reopen', async () => {
  const source = join(root, 'original');
  const original = await initializeWorkspace(source, { projectId: 'old', backend: 'git' });
  await expect(adoptExistingProject(original.credentials.agent)).rejects.toThrow();
  await expect(adoptExistingProject(original.credentials.administrator, 'other')).rejects.toThrow();
  const { credentialFile } = rotateCredential({ workspace: source, targetRole: 'administrator',
    administratorCredential: (await readFile(original.credentials.administrator, 'utf8')).trim() });
  expect(projectCredentialFile(source, 'administrator')).toBe(credentialFile);
  await Promise.all([adoptExistingProject(credentialFile), adoptExistingProject(credentialFile)]);
  expect(await ensureManagedProject('old')).toBe(source);
  const other = await initializeWorkspace(join(root, 'other'), { projectId: 'old', backend: 'sqlite' });
  await expect(adoptExistingProject(other.credentials.administrator)).rejects.toMatchObject({ code: 'conflict' });
  expect(managedProjectDirectory('old')).toBe(source);
  const administratorCredential = (await readFile(credentialFile, 'utf8')).trim();
  const backup = join(root, 'backup');
  await backupWorkspace({ workspace: source, administratorCredential, destination: backup });
  await rename(source, join(root, 'moved'));
  const destination = managedProjectDirectory('old', { forRestore: true });
  await restoreWorkspace({ source: backup, workspace: destination, expectedProjectId: 'old', administratorCredential });
  expect(await ensureManagedProject('old')).toBe(source);
  await rename(source, join(root, 'restored'));
  await initializeWorkspace(source, { projectId: 'replacement', backend: 'sqlite' });
  expect(() => managedProjectDirectory('old')).toThrow(/identity/);
});
