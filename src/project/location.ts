import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, openSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import Database from 'better-sqlite3';
import type { InitializeWorkspace } from '../contracts/application.js';
import { Id, digest } from '../contracts/index.js';
import { DomainError, finalizeStagedGitStore, initializeWorkspace, openWorkspace } from '../domain/index.js';

export function managedProjectId(projectId?: string): string {
  return Id.parse(projectId ?? process.env.MEMNOTE_PROJECT ?? 'default');
}

/** Project IDs are case sensitive even on systems with case-insensitive filenames. */
function registryEntry(projectId?: string): string {
  const id = managedProjectId(projectId);
  const configured = process.env.XDG_DATA_HOME || (process.platform === 'win32' ? process.env.LOCALAPPDATA : undefined);
  const dataHome = configured && isAbsolute(configured) ? configured : join(homedir(), '.local', 'share');
  const key = createHash('sha256').update(id).digest('hex');
  return join(dataHome, 'memnote', 'projects', key);
}

// Older evidence records bind absolute paths. Register their original store in place.
const bindingFile = 'adopted-project.json';

export function managedProjectDirectory(projectId?: string, options?: { forRestore: true }): string {
  const entry = registryEntry(projectId);
  let binding: string;
  try { binding = readFileSync(join(entry, bindingFile), 'utf8'); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return entry;
    throw error;
  }
  const value = JSON.parse(binding);
  if (value.projectId !== managedProjectId(projectId) || typeof value.store !== 'string' || !isAbsolute(value.store)) {
    throw new DomainError('integrity-error', 'Invalid project registration');
  }
  if (options?.forRestore) {
    // The store itself may be missing, but its registered parent must still be canonical.
    if (realpathSync(dirname(value.store)) !== dirname(value.store)) throw new DomainError('integrity-error', 'Registered project parent has changed');
    return value.store;
  }
  if (realpathSync(value.store) !== value.store) throw new DomainError('integrity-error', 'Registered project location has changed');
  const db = new Database(join(value.store, 'application.sqlite'), { readonly: true, fileMustExist: true });
  try {
    const storedId = db.prepare("SELECT json_extract(value, '$.projectId') FROM metadata WHERE key='config'").pluck().get();
    if (storedId !== value.projectId) throw new DomainError('integrity-error', 'Registered project identity has changed');
  } finally { db.close(); }
  return value.store;
}

/** Resolve a role's active credential after rotation without trusting the filename alone. */
export function projectCredentialFile(store: string, role: 'agent' | 'reviewer' | 'administrator'): string {
  const directory = join(store, 'credentials');
  const db = new Database(join(store, 'application.sqlite'), { readonly: true, fileMustExist: true });
  try {
    const expected = db.prepare("SELECT digest FROM credentials WHERE json_extract(principal, '$.role')=?").pluck().all(role);
    if (expected.length !== 1) throw new DomainError('integrity-error', 'Project credential inventory is ambiguous');
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.startsWith(role + '.') || !entry.name.endsWith('.token')) continue;
      const file = join(directory, entry.name);
      const descriptor = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        const info = fstatSync(descriptor);
        if (info.isFile() && info.size <= 4096 && digest(readFileSync(descriptor, 'utf8').trim()) === expected[0]) return file;
      } finally { closeSync(descriptor); }
    }
    throw new DomainError('unauthenticated', 'The active project credential is unavailable');
  } finally { db.close(); }
}

function destinationExists(error: unknown) {
  return ['ENOTEMPTY', 'EEXIST'].includes((error as NodeJS.ErrnoException).code ?? '');
}

export async function adoptExistingProject(credentialFile: string, expectedId?: string) {
  const file = await realpath(resolve(credentialFile));
  const store = dirname(dirname(file));
  if (!/^administrator(?:\.[A-Za-z0-9_.-]+)?\.token$/.test(basename(file)) || basename(dirname(file)) !== 'credentials') {
    throw new DomainError('invalid-input', 'Select the original administrator credential file for this project');
  }
  const app = await openWorkspace(store);
  try {
    const token = (await readFile(file, 'utf8')).trim();
    const status = await app.execute(token, { command: 'status' }) as {
      projectId: string; backend: 'sqlite' | 'git'; principal: { role: string };
    };
    if (status.principal.role !== 'administrator') throw new DomainError('forbidden', 'Project adoption requires an administrator');
    const id = Id.parse(status.projectId);
    if (expectedId !== undefined && managedProjectId(expectedId) !== id) throw new DomainError('conflict', 'Project ID differs from the existing records');
    const entry = registryEntry(id);
    if (managedProjectDirectory(id) !== store) {
      const parent = dirname(entry);
      await mkdir(parent, { recursive: true, mode: 0o700 });
      const stage = await mkdtemp(join(parent, '.adopting-'));
      try {
        await writeFile(join(stage, bindingFile), JSON.stringify({ projectId: id, store }), { flag: 'wx', mode: 0o600 });
        try { await rename(stage, entry); }
        catch (error) {
          if (!destinationExists(error)) throw error;
          if (managedProjectDirectory(id) !== store) throw new DomainError('conflict', 'Another store is already registered for this project ID');
        }
      } finally { await rm(stage, { recursive: true, force: true }); }
    }
    return { projectId: id, backend: status.backend };
  } finally { await app.close(); }
}

/** Publish the complete first-run store atomically so concurrent launchers see the same credentials. */
export async function ensureManagedProject(projectId?: string, setup?: Pick<InitializeWorkspace, 'backend' | 'policy' | 'gitRemote'>): Promise<string> {
  const id = managedProjectId(projectId);
  const destination = registryEntry(id);
  try {
    const entry = await lstat(destination);
    if (!entry.isDirectory()) throw new Error('Invalid project storage');
    return managedProjectDirectory(id);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const parent = dirname(destination);
  await mkdir(parent, { recursive: true, mode: 0o700 });
  const staging = await mkdtemp(join(parent, '.initializing-'));
  const store = join(staging, 'project');
  try {
    await initializeWorkspace(store, { backend: 'sqlite', ...setup, projectId: id });
    if (setup?.backend === 'git') finalizeStagedGitStore(store, destination, setup.gitRemote);
    try { await rename(store, destination); }
    catch (error) {
      if (!destinationExists(error) || !(await lstat(destination)).isDirectory()) throw error;
    }
    return managedProjectDirectory(id);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
