import { mkdir, mkdtemp, readFile, writeFile, rename, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { backupWorkspace, restoreWorkspace } from '../../src/administration/index.js';
import { initializeWorkspace, openWorkspace } from '../../src/domain/index.js';
import { rotateCredential } from '../../src/domain/rotation.js';
import { ensureInstallation, installationDirectory, installationCredentialFile } from '../../src/publisher/location.js';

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

it('opens one private history across concurrent launches and ignores old ambient selectors', async () => {
  const [first, second] = await Promise.all([ensureInstallation(), ensureInstallation()]);
  expect(first).toBe(second);
  expect((await stat(first)).mode & 0o777).toBe(0o700);
  expect(installationDirectory('Primary')).not.toBe(first);
  expect(() => installationDirectory('../primary')).toThrow();
  const token = (await readFile(join(first, 'credentials', 'agent.token'), 'utf8')).trim();
  const app = await openWorkspace(second);
  try {
    expect(await app.execute(token, { command: 'status' })).toMatchObject({ projectId: expect.stringMatching(/^history_/), backend: 'sqlite' });
  } finally { await app.close(); }
});

it('resolves an existing registration in place and verifies its identity on reopen', async () => {
  const source = join(root, 'original');
  const original = await initializeWorkspace(source, { projectId: 'old', backend: 'git' });
  const entry = installationDirectory('old');
  await mkdir(entry, { recursive: true });
  await writeFile(join(entry, 'adopted-project.json'), JSON.stringify({ projectId: 'old', store: source }));
  vi.stubEnv('MEMNOTE_HOME', entry);
  const { credentialFile } = rotateCredential({ workspace: source, targetRole: 'administrator',
    administratorCredential: (await readFile(original.credentials.administrator, 'utf8')).trim() });
  expect(installationCredentialFile(source, 'administrator')).toBe(credentialFile);
  expect(await ensureInstallation()).toBe(source);
  const administratorCredential = (await readFile(credentialFile, 'utf8')).trim();
  const backup = join(root, 'backup');
  await backupWorkspace({ workspace: source, administratorCredential, destination: backup });
  await rename(source, join(root, 'moved'));
  const destination = installationDirectory('old', { forRestore: true });
  await restoreWorkspace({ source: backup, workspace: destination, expectedProjectId: 'old', administratorCredential });
  expect(await ensureInstallation()).toBe(source);
  await rename(source, join(root, 'restored'));
  await initializeWorkspace(source, { projectId: 'replacement', backend: 'sqlite' });
  expect(() => installationDirectory('old')).toThrow(/identity/);
});

it('opens an existing named history in place using only its directory', async () => {
  const directory = join(root, 'old-installation');
  const initial = await initializeWorkspace(directory, { projectId: 'original', backend: 'git' });
  vi.stubEnv('MEMNOTE_HOME', directory);
  expect(await ensureInstallation()).toBe(directory);
  const app = await openWorkspace(installationDirectory());
  try {
    const token = (await readFile(initial.credentials.agent, 'utf8')).trim();
    expect(await app.execute(token, { command: 'status' })).toMatchObject({ backend: 'git' });
  } finally { await app.close(); }
});
