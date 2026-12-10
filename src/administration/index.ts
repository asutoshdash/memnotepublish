import Database from 'better-sqlite3';
import { execFileSync } from 'node:child_process';
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { chmod, lstat, mkdir, open, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { z } from 'zod';
import { Principal, canonicalJson, digest } from '../contracts/index.js';
import { WorkspaceConfig } from '../contracts/application.js';
import { DomainError, initializeGitRepository, openGitWorkspaceStore, openWorkspace } from '../domain/index.js';
import { SQLiteMemoryStore } from '../storage/sqlite/index.js';

const Entry = z.strictObject({ path: z.string().min(1).max(4096), sha256: z.string().regex(/^[a-f0-9]{64}$/), mode: z.number().int().min(0).max(0o777) });
const Manifest = z.strictObject({
  format: z.literal('trusted-memory-workspace-backup-v1'),
  workspace: z.string().min(1).max(4096),
  projectId: z.string(),
  backend: z.enum(['sqlite', 'git']),
  createdAt: z.iso.datetime(),
  entries: z.array(Entry),
});
const ManifestEnvelope = z.strictObject({ payload: Manifest, authentication: z.string().regex(/^[a-f0-9]{64}$/) });
type Config = z.infer<typeof WorkspaceConfig>;
type Entry = z.infer<typeof Entry>;

const excludedTopLevel = new Set([
  'application.sqlite', 'application.sqlite-wal', 'application.sqlite-shm',
  'memory.sqlite', 'memory.sqlite-wal', 'memory.sqlite-shm',
  'memory.git', 'git-journal.sqlite', 'git-journal.sqlite-wal', 'git-journal.sqlite-shm',
  'codex-hooks.sqlite', 'codex-hooks.sqlite-wal', 'codex-hooks.sqlite-shm',
  'credentials', '.memnote-maintenance.lock', 'open-dashboard.html',
]);

function fail(code: 'invalid-input'|'unauthenticated'|'forbidden'|'not-found'|'conflict'|'integrity-error'|'storage-unavailable', message: string): never {
  throw new DomainError(code, message);
}
function sha256(bytes: Buffer): string { return createHash('sha256').update(bytes).digest('hex'); }
function inside(parent: string, child: string): boolean { return child === parent || child.startsWith(parent + sep); }
async function regular(path: string): Promise<void> {
  const value = await lstat(path);
  if (!value.isFile() || value.isSymbolicLink()) fail('integrity-error', 'Workspace backup accepts regular files only');
}
async function writePrivate(path: string, bytes: Buffer, mode = 0o600): Promise<Entry> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const handle = await open(path, 'wx', mode);
  try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
  return { path: '', sha256: sha256(bytes), mode };
}
async function readConfig(db: Database.Database): Promise<Config> {
  if (db.pragma('user_version', { simple: true }) !== 1 || db.pragma('integrity_check', { simple: true }) !== 'ok') fail('integrity-error', 'Workspace database integrity failed');
  const row = db.prepare('SELECT value FROM metadata WHERE key=?').get('config') as { value: string } | undefined;
  if (!row) fail('integrity-error', 'Workspace configuration missing');
  return WorkspaceConfig.parse(JSON.parse(row.value));
}
function authenticate(db: Database.Database, credential: string, config: Config): void {
  const token = credential.trim();
  if (token.length < 20 || token.length > 200) fail('unauthenticated', 'Valid administrator credential required');
  const row = db.prepare('SELECT principal FROM credentials WHERE digest=?').get(digest(token)) as { principal: string } | undefined;
  if (!row) fail('unauthenticated', 'Valid administrator credential required');
  const principal = Principal.parse(JSON.parse(row.principal));
  if (!principal.projects.includes(config.projectId)) fail('forbidden', 'Project access denied');
  if (principal.role !== 'administrator') fail('forbidden', 'Workspace maintenance requires an administrator credential');
}
function acquire(db: Database.Database): string {
  const token = randomUUID();
  db.transaction(() => {
    const row = db.prepare('SELECT pid FROM operation_lock WHERE id=1').get() as { pid: number } | undefined;
    if (row) fail('conflict', 'Workspace must be quiesced before maintenance');
    db.prepare('INSERT INTO operation_lock VALUES (1,?,?)').run(process.pid, token);
  }).immediate();
  return token;
}
async function snapshotSqlite(source: string, destination: string, clearOperationLock = false): Promise<void> {
  const db = new Database(source, { fileMustExist: true, timeout: 1000 });
  try { await db.backup(destination); }
  finally { db.close(); }
  const copy = new Database(destination);
  try {
    if (clearOperationLock) copy.prepare('DELETE FROM operation_lock').run();
    copy.pragma('wal_checkpoint(TRUNCATE)');
    if (copy.pragma('integrity_check', { simple: true }) !== 'ok') fail('integrity-error', 'SQLite snapshot integrity failed');
  } finally { copy.close(); }
  await chmod(destination, 0o600);
}
async function inventoryFiles(workspace: string, target: string, entries: Entry[], current = workspace): Promise<void> {
  for (const name of await readdir(current)) {
    if (current === workspace && excludedTopLevel.has(name)) continue;
    const source = join(current, name);
    const info = await lstat(source);
    if (info.isSymbolicLink()) fail('integrity-error', 'Workspace contains a symbolic link; maintenance refused');
    if (info.isDirectory()) { await inventoryFiles(workspace, target, entries, source); continue; }
    if (!info.isFile()) fail('integrity-error', 'Workspace contains an unsupported file type');
    const rel = relative(workspace, source);
    const bytes = await readFile(source);
    const saved = await writePrivate(join(target, 'files', rel), bytes, info.mode & 0o777);
    entries.push({ ...saved, path: `files/${rel}` });
  }
}
async function credentials(db: Database.Database, workspace: string, target: string, entries: Entry[], administratorCredential: string): Promise<void> {
  const directory = join(workspace, 'credentials');
  const info = await lstat(directory);
  if (!info.isDirectory() || info.isSymbolicLink()) fail('integrity-error', 'Credential directory is invalid');
  const names = (await readdir(directory)).sort();
  if (names.length !== 3 || names.some(name => !/^[A-Za-z0-9_.-]+\.token$/.test(name))) fail('integrity-error', 'Workspace credential set is incomplete or unexpected');
  const expected = new Set((db.prepare('SELECT digest FROM credentials').all() as { digest: string }[]).map(row => row.digest));
  const administratorDigest = digest(administratorCredential.trim());
  if (!expected.has(administratorDigest)) fail('integrity-error', 'Administrator credential does not match the active workspace principals');
  const observed = new Set<string>();
  for (const name of names) {
    const source = join(directory, name); await regular(source);
    const bytes = await readFile(source);
    const credentialDigest = digest(bytes.toString('utf8').trim());
    if (!expected.has(credentialDigest) || observed.has(credentialDigest)) fail('integrity-error', 'Credential files do not match active workspace principals');
    observed.add(credentialDigest);
    // The administrator credential authenticates the backup manifest and must
    // remain an independently held restore secret, not a file inside the
    // authenticated archive. Restore reconstructs this file from the supplied
    // credential after verifying the archive.
    if (credentialDigest === administratorDigest) continue;
    const saved = await writePrivate(join(target, 'credentials', name), bytes);
    entries.push({ ...saved, path: `credentials/${name}` });
  }
  if (observed.size !== expected.size) fail('integrity-error', 'Credential files do not match active workspace principals');
}
async function recordTree(root: string, current: string, entries: Entry[]): Promise<void> {
  for (const name of await readdir(current)) {
    const path = join(current, name); const info = await lstat(path);
    if (info.isSymbolicLink()) fail('integrity-error', 'Authoritative backup contains a symbolic link');
    if (info.isDirectory()) { await recordTree(root, path, entries); continue; }
    if (!info.isFile()) fail('integrity-error', 'Authoritative backup contains an unsupported file type');
    const rel = relative(root, path); entries.push({ path: rel, sha256: sha256(await readFile(path)), mode: info.mode & 0o777 });
  }
}
async function addDatabase(path: string, target: string, rel: string, entries: Entry[], clearOperationLock = false): Promise<void> {
  await regular(path); const destination = join(target, rel);
  await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
  await snapshotSqlite(path, destination, clearOperationLock);
  const bytes = await readFile(destination); entries.push({ path: rel, sha256: sha256(bytes), mode: 0o600 });
}
async function verifyEntries(source: string, entries: Entry[]): Promise<void> {
  const seen = new Set<string>();
  for (const entry of entries) {
    if (entry.path.startsWith('/') || entry.path.split('/').some(part => part === '' || part === '.' || part === '..') || seen.has(entry.path)) fail('integrity-error', 'Invalid backup inventory');
    seen.add(entry.path);
    const path = resolve(source, entry.path);
    if (!inside(source, path)) fail('integrity-error', 'Backup entry escapes its root');
    await regular(path);
    if (sha256(await readFile(path)) !== entry.sha256) fail('integrity-error', 'Backup checksum mismatch');
  }
}
async function copyEntries(source: string, target: string, entries: Entry[]): Promise<void> {
  for (const entry of entries) {
    const bytes = await readFile(join(source, entry.path));
    const destination = entry.path.startsWith('files/') ? join(target, entry.path.slice(6)) : join(target, entry.path);
    await writePrivate(destination, bytes, 0o600);
  }
}

function authentication(manifest: z.infer<typeof Manifest>, credential: string): string {
  return createHmac('sha256', credential.trim()).update(canonicalJson(manifest)).digest('hex');
}
function verifyAuthentication(manifest: z.infer<typeof Manifest>, credential: string, value: string): void {
  const expected = Buffer.from(authentication(manifest, credential), 'hex');
  const received = Buffer.from(value, 'hex');
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) fail('integrity-error', 'Backup manifest authentication failed');
}
async function verifyRequiredInventory(source: string, manifest: z.infer<typeof Manifest>, db: Database.Database, administratorCredential: string): Promise<void> {
  const paths = new Set(manifest.entries.map(entry => entry.path));
  for (const path of ['application.sqlite', ...(manifest.backend === 'sqlite'
    ? ['authoritative/memory.sqlite']
    : ['authoritative/git/backup.json', 'authoritative/git/journal.sqlite'])]) {
    if (!paths.has(path)) fail('integrity-error', 'Backup required inventory is incomplete');
  }
  const credentialEntries = manifest.entries.filter(entry => entry.path.startsWith('credentials/'));
  const expected = new Set((db.prepare('SELECT digest FROM credentials').all() as { digest: string }[]).map(row => row.digest));
  const administratorDigest = digest(administratorCredential.trim());
  if (!expected.has(administratorDigest)) fail('integrity-error', 'Administrator credential does not match the backup principals');
  const observed = new Set<string>([administratorDigest]);
  for (const entry of credentialEntries) {
    if (!/^credentials\/[A-Za-z0-9_.-]+\.token$/.test(entry.path)) fail('integrity-error', 'Backup credential inventory is invalid');
    const valueDigest = digest((await readFile(join(source, entry.path), 'utf8')).trim());
    if (!expected.has(valueDigest) || observed.has(valueDigest)) fail('integrity-error', 'Backup credential inventory differs from active principals');
    observed.add(valueDigest);
  }
  if (observed.size !== expected.size) fail('integrity-error', 'Backup credential inventory differs from active principals');
}

export async function backupWorkspace(input: { workspace: string; destination: string; administratorCredential: string }): Promise<{ destination: string; manifest: z.infer<typeof Manifest> }> {
  const workspace = resolve(input.workspace); const destination = resolve(input.destination);
  if (inside(workspace, destination)) fail('invalid-input', 'Backup destination must be outside the workspace');
  try { const info = await lstat(workspace); if (!info.isDirectory() || info.isSymbolicLink()) fail('integrity-error', 'Workspace directory is invalid'); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') fail('not-found', 'Workspace not found'); throw error; }
  try { await lstat(destination); fail('conflict', 'Backup destination must not exist'); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  await mkdir(dirname(destination), { recursive: true });
  const stage = join(dirname(destination), `.${basename(destination)}.tmp-${randomUUID()}`);
  await mkdir(stage, { mode: 0o700 });
  const applicationPath = join(workspace, 'application.sqlite');
  try { await regular(applicationPath); }
  catch (error) { await rm(stage, { recursive: true, force: true }); throw error; }
  const app = new Database(applicationPath, { fileMustExist: true, timeout: 1000 });
  let lock: string | undefined;
  try {
    const config = await readConfig(app); authenticate(app, input.administratorCredential, config); lock = acquire(app);
    const entries: Entry[] = [];
    await addDatabase(applicationPath, stage, 'application.sqlite', entries, true);
    await credentials(app, workspace, stage, entries, input.administratorCredential);
    try { await addDatabase(join(workspace, 'codex-hooks.sqlite'), stage, 'codex-hooks.sqlite', entries); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    await inventoryFiles(workspace, stage, entries);
    const authoritative = join(stage, 'authoritative'); await mkdir(authoritative, { mode: 0o700 });
    if (config.backend === 'sqlite') {
      const store = new SQLiteMemoryStore(join(workspace, 'memory.sqlite'));
      try { const result = await store.backup(join(authoritative, 'memory.sqlite')); if (!result.ok) fail(result.error.code === 'conflict' ? 'conflict' : 'storage-unavailable', result.error.message); }
      finally { await store.close(); }
    } else {
      const store = openGitWorkspaceStore(workspace, config.gitRemote);
      try { const result = await store.backup(join(authoritative, 'git')); if (!result.ok) fail(result.error.code === 'publication-pending' ? 'conflict' : 'storage-unavailable', result.error.message); }
      finally { await store.close(); }
    }
    await recordTree(stage, authoritative, entries);
    const manifest = Manifest.parse({ format: 'trusted-memory-workspace-backup-v1', workspace, projectId: config.projectId, backend: config.backend, createdAt: new Date().toISOString(), entries: entries.sort((a, b) => a.path.localeCompare(b.path)) });
    await writePrivate(join(stage, 'manifest.json'), Buffer.from(canonicalJson({ payload: manifest, authentication: authentication(manifest, input.administratorCredential) }) + '\n'));
    await rename(stage, destination);
    return { destination, manifest };
  } catch (error) { await rm(stage, { recursive: true, force: true }); throw error; }
  finally { if (lock) app.prepare('DELETE FROM operation_lock WHERE id=1 AND token=?').run(lock); app.close(); }
}

export async function restoreWorkspace(input: { source: string; workspace: string; administratorCredential: string }): Promise<{ workspace: string; projectId: string; backend: 'sqlite'|'git' }> {
  const source = resolve(input.source); const workspace = resolve(input.workspace);
  try { if (!(await lstat(source)).isDirectory()) fail('not-found', 'Backup not found'); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') fail('not-found', 'Backup not found'); throw error; }
  const envelope = ManifestEnvelope.parse(JSON.parse(await readFile(join(source, 'manifest.json'), 'utf8')));
  const manifest = envelope.payload;
  if (manifest.workspace !== workspace) fail('conflict', 'Backup must be restored to its original workspace path');
  try { await lstat(workspace); fail('conflict', 'Restore target must not exist; quiesce and move the damaged workspace first'); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  await verifyEntries(source, manifest.entries);
  const backupDb = new Database(join(source, 'application.sqlite'), { readonly: true, fileMustExist: true });
  let config: Config;
  try {
    config = await readConfig(backupDb); authenticate(backupDb, input.administratorCredential, config);
    verifyAuthentication(manifest, input.administratorCredential, envelope.authentication);
    if (config.projectId !== manifest.projectId || config.backend !== manifest.backend) fail('integrity-error', 'Backup identity mismatch');
    await verifyRequiredInventory(source, manifest, backupDb, input.administratorCredential);
  }
  finally { backupDb.close(); }
  await mkdir(dirname(workspace), { recursive: true });
  const stage = join(dirname(workspace), `.${basename(workspace)}.restore-${randomUUID()}`);
  await mkdir(stage, { mode: 0o700 });
  let installed = false;
  try {
    const ordinary = manifest.entries.filter(entry => entry.path !== 'application.sqlite' && entry.path !== 'codex-hooks.sqlite' && !entry.path.startsWith('authoritative/'));
    await copyEntries(source, stage, ordinary);
    await writePrivate(join(stage, 'credentials', 'administrator.token'), Buffer.from(`${input.administratorCredential.trim()}\n`));
    await snapshotSqlite(join(source, 'application.sqlite'), join(stage, 'application.sqlite'), true);
    if (manifest.entries.some(entry => entry.path === 'codex-hooks.sqlite')) await snapshotSqlite(join(source, 'codex-hooks.sqlite'), join(stage, 'codex-hooks.sqlite'));
    if (manifest.backend === 'sqlite') {
      const store = new SQLiteMemoryStore(join(stage, 'memory.sqlite'));
      try { const result = await store.restore(join(source, 'authoritative', 'memory.sqlite')); if (!result.ok) fail('integrity-error', result.error.message); }
      finally { await store.close(); }
    } else {
      initializeGitRepository(stage, config.gitRemote);
      const journal = join(stage, 'git-journal.sqlite');
      const store = openGitWorkspaceStore(stage, config.gitRemote);
      try {
        const backup = join(source, 'authoritative', 'git');
        const result = await store.restore(backup);
        if (!result.ok) fail(result.error.code === 'conflict' ? 'conflict' : 'integrity-error', result.error.message);
        // The backend checks every saved ref. A pre-publication backup has no
        // ref for its project, so also verify that absence on the bound remote.
        if (config.gitRemote !== undefined) {
          const git = (args: string[]) => execFileSync('git', ['--git-dir', join(stage, 'memory.git'), ...args],
            { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
          const ref = 'refs/heads/memory/' + config.projectId;
          if (!git(['for-each-ref', '--format=%(objectname)', ref]).trim() && git(['ls-remote', '--refs', 'origin', ref]).trim())
            fail('conflict', 'Remote differs from empty backup');
        }
      }
      finally { await store.close(); }
      const db = new Database(journal);
      try { db.prepare('UPDATE metadata SET value=? WHERE key=?').run(canonicalJson({ format: 1, repositoryPath: join(workspace, 'memory.git'), prefix: 'refs/heads/memory/', remote: config.gitRemote === undefined ? null : 'origin' }), 'identity'); }
      finally { db.close(); }
    }
    await rename(stage, workspace); installed = true;
    const application = await openWorkspace(workspace);
    try { await application.execute(input.administratorCredential.trim(), { command: 'status' }); }
    finally { await application.close(); }
    return { workspace, projectId: manifest.projectId, backend: manifest.backend };
  } catch (error) {
    await rm(installed ? workspace : stage, { recursive: true, force: true });
    throw error;
  }
}
