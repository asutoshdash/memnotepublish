import { createHash } from 'node:crypto';
import { closeSync, constants, existsSync, fstatSync, openSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { lstat, mkdir, mkdtemp, readFile, realpath, rename, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import Database from 'better-sqlite3';
import type { InitializeWorkspace } from '../contracts/application.js';
import { Id, digest } from '../contracts/index.js';
import { DomainError, finalizeStagedGitStore, initializeWorkspace } from '../domain/index.js';

// Each process opens one installation. Named directories are recognized only for
// compatibility with stored registrations and previously issued hook commands.
function dataDirectory() {
  const configured = process.env.XDG_DATA_HOME || (process.platform === 'win32' ? process.env.LOCALAPPDATA : undefined);
  const dataHome = configured && isAbsolute(configured) ? configured : join(homedir(), '.local', 'share');
  return join(dataHome, 'memnote');
}

function legacyDirectory(id: string) {
  return join(dataDirectory(), 'projects', createHash('sha256').update(Id.parse(id)).digest('hex'));
}

function registryEntry(legacyId?: string): string {
  if (legacyId !== undefined) return legacyDirectory(legacyId);
  const directory = process.env.MEMNOTE_HOME;
  if (directory !== undefined) {
    if (!isAbsolute(directory)) throw new DomainError('invalid-input', 'MEMNOTE_HOME must be an absolute directory');
    return resolve(directory);
  }
  const prior = legacyDirectory('default');
  return existsSync(prior) ? prior : join(dataDirectory(), 'publisher');
}

// Older manifests and backup receipts contain the original storage identity.
export function installationStorageKey(directory = installationDirectory()): string {
  const file = join(directory, 'application.sqlite');
  if (!existsSync(file)) return 'history_' + createHash('sha256').update(resolve(dirname(file))).digest('hex').slice(0, 32);
  const db = new Database(file, { readonly: true, fileMustExist: true });
  try { return Id.parse(db.prepare("SELECT json_extract(value, '$.projectId') FROM metadata WHERE key='config'").pluck().get()); }
  finally { db.close(); }
}

// Older evidence records bind absolute paths. Read their existing registration in place.
const bindingFile = 'adopted-project.json';

export function installationDirectory(projectId?: string, options?: { forRestore: true }): string {
  const entry = registryEntry(projectId);
  let binding: string;
  try { binding = readFileSync(join(entry, bindingFile), 'utf8'); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return entry;
    throw error;
  }
  const value = JSON.parse(binding);
  if ((projectId !== undefined && value.projectId !== Id.parse(projectId)) || typeof value.store !== 'string' || !isAbsolute(value.store)) {
    throw new DomainError('integrity-error', 'Invalid legacy storage registration');
  }
  if (options?.forRestore) {
    // The store itself may be missing, but its registered parent must still be canonical.
    if (realpathSync(dirname(value.store)) !== dirname(value.store)) throw new DomainError('integrity-error', 'Registered history parent has changed');
    return value.store;
  }
  if (realpathSync(value.store) !== value.store) throw new DomainError('integrity-error', 'Registered history location has changed');
  const db = new Database(join(value.store, 'application.sqlite'), { readonly: true, fileMustExist: true });
  try {
    const storedId = db.prepare("SELECT json_extract(value, '$.projectId') FROM metadata WHERE key='config'").pluck().get();
    if (storedId !== value.projectId) throw new DomainError('integrity-error', 'Registered history identity has changed');
  } finally { db.close(); }
  return value.store;
}

/** Resolve a role's active credential after rotation without trusting the filename alone. */
export function installationCredentialFile(store: string, role: 'agent' | 'reviewer' | 'administrator'): string {
  const directory = join(store, 'credentials');
  const db = new Database(join(store, 'application.sqlite'), { readonly: true, fileMustExist: true });
  try {
    const expected = db.prepare("SELECT digest FROM credentials WHERE json_extract(principal, '$.role')=?").pluck().all(role);
    if (expected.length !== 1) throw new DomainError('integrity-error', 'Installation credential inventory is ambiguous');
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.startsWith(role + '.') || !entry.name.endsWith('.token')) continue;
      const file = join(directory, entry.name);
      const descriptor = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        const info = fstatSync(descriptor);
        if (info.isFile() && info.size <= 4096 && digest(readFileSync(descriptor, 'utf8').trim()) === expected[0]) return file;
      } finally { closeSync(descriptor); }
    }
    throw new DomainError('unauthenticated', 'The active installation credential is unavailable');
  } finally { db.close(); }
}

function destinationExists(error: unknown) {
  return ['ENOTEMPTY', 'EEXIST'].includes((error as NodeJS.ErrnoException).code ?? '');
}

/** Publish the complete first-run store atomically so concurrent launchers see the same credentials. */
export async function ensureInstallation(setup?: Pick<InitializeWorkspace, 'backend' | 'policy' | 'gitRemote'>): Promise<string> {
  const id = installationStorageKey();
  const destination = registryEntry();
  try {
    const entry = await lstat(destination);
    if (!entry.isDirectory()) throw new Error('Invalid installation storage');
    return installationDirectory();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const parent = dirname(destination);
  await mkdir(parent, { recursive: true, mode: 0o700 });
  const staging = await mkdtemp(join(parent, '.initializing-'));
  const store = join(staging, 'history');
  try {
    await initializeWorkspace(store, { backend: 'sqlite', ...setup, projectId: id });
    if (setup?.backend === 'git') finalizeStagedGitStore(store, destination, setup.gitRemote);
    try { await rename(store, destination); }
    catch (error) {
      if (!destinationExists(error) || !(await lstat(destination)).isDirectory()) throw error;
    }
    return installationDirectory();
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
