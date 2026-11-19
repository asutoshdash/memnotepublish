import Database from 'better-sqlite3';
import { randomBytes, randomUUID } from 'node:crypto';
import { chmodSync, openSync, closeSync, fsyncSync, lstatSync, readFileSync, readdirSync, realpathSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { z } from 'zod';
import { Principal, canonicalJson, digest } from '../contracts/index.js';
import { DomainError } from './index.js';

const RotationRequest = z.strictObject({
  workspace: z.string().min(1),
  administratorCredential: z.string().trim().min(20).max(200),
  targetRole: z.enum(['administrator', 'reviewer', 'agent']),
});

export type RotationRequest = z.input<typeof RotationRequest>;
export interface RotationReceipt {
  credentialFile: string;
  subject: string;
  role: 'administrator' | 'reviewer' | 'agent';
  rotatedAt: string;
}

function privateFile(path: string, value: string): void {
  const descriptor = openSync(path, 'wx', 0o600);
  try { writeFileSync(descriptor, `${value}\n`, 'utf8'); fsyncSync(descriptor); }
  finally { closeSync(descriptor); }
  chmodSync(path, 0o600);
  const parent = openSync(dirname(path), 'r');
  try { fsyncSync(parent); } finally { closeSync(parent); }
}

function matchingCredentialFiles(directory: string, oldDigest: string, keep: string): string[] {
  return readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(directory, entry.name))
    .filter((path) => path !== keep && statSync(path).size <= 4096)
    .filter((path) => {
      try { return digest(readFileSync(path, 'utf8').trim()) === oldDigest; }
      catch { return false; }
    });
}

function validateCredentialDirectory(workspace: string, directory: string): void {
  let current: string = sep;
  for (const part of workspace.split(sep).filter(Boolean)) {
    current = join(current, part);
    const info = lstatSync(current);
    if (info.isSymbolicLink()) throw new DomainError('integrity-error', 'Credential rotation refuses symbolic-link workspace paths');
  }
  const info = lstatSync(directory);
  if (!info.isDirectory() || info.isSymbolicLink() || realpathSync(directory) !== directory) throw new DomainError('integrity-error', 'Credential directory must be a real workspace directory');
  const application = lstatSync(join(workspace, 'application.sqlite'));
  if (!application.isFile() || application.isSymbolicLink()) throw new DomainError('integrity-error', 'Workspace database must be a regular file');
}
function validateCredentialInventory(db: Database.Database, directory: string): void {
  const expected = new Set((db.prepare('SELECT digest FROM credentials').all() as { digest: string }[]).map(row => row.digest));
  const observed = new Set<string>();
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (!entry.isFile() || entry.isSymbolicLink() || !/^[A-Za-z0-9_.-]+\.token$/.test(entry.name)) throw new DomainError('integrity-error', 'Credential directory contains an unexpected entry');
    const path = join(directory, entry.name);
    if (statSync(path).size > 4096) throw new DomainError('integrity-error', 'Credential file is too large');
    const valueDigest = digest(readFileSync(path, 'utf8').trim());
    if (!expected.has(valueDigest) || observed.has(valueDigest)) throw new DomainError('integrity-error', 'Credential files do not match active principals');
    observed.add(valueDigest);
  }
  if (observed.size !== expected.size) throw new DomainError('integrity-error', 'Credential files do not match active principals');
}

/**
 * Rotate one existing workspace principal. The role and project grants are copied
 * from the stored principal and are never supplied by the caller, so rotating an
 * agent cannot turn that agent into a reviewer.
 */
export function rotateCredential(value: RotationRequest): RotationReceipt {
  const request = RotationRequest.parse(value);
  const workspace = resolve(request.workspace);
  const credentialsDirectory = join(workspace, 'credentials');
  validateCredentialDirectory(workspace, credentialsDirectory);
  chmodSync(credentialsDirectory, 0o700);

  const db = new Database(join(workspace, 'application.sqlite'), { fileMustExist: true, timeout: 1000 });
  const operationToken = randomUUID();
  let credentialFile: string | null = null;
  let oldDigest = '';
  let committed = false;
  try {
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = FULL');
    const version = db.pragma('user_version', { simple: true });
    if (version !== 1) throw new DomainError('integrity-error', 'Unsupported workspace version');
    validateCredentialInventory(db, credentialsDirectory);

    const administratorRow = db.prepare('SELECT principal FROM credentials WHERE digest=?')
      .get(digest(request.administratorCredential)) as { principal: string } | undefined;
    if (!administratorRow) throw new DomainError('unauthenticated', 'Valid administrator credential required');
    const administrator = Principal.parse(JSON.parse(administratorRow.principal));
    if (administrator.role !== 'administrator') throw new DomainError('forbidden', 'Credential rotation requires an administrator');

    const targets = (db.prepare('SELECT digest,principal FROM credentials').all() as { digest: string; principal: string }[])
      .map((row) => ({ ...row, parsed: Principal.parse(JSON.parse(row.principal)) }))
      .filter((row) => row.parsed.role === request.targetRole);
    if (targets.length !== 1) throw new DomainError('conflict', 'Workspace must contain exactly one target role principal');
    const target = targets[0]!;
    if (!target.parsed.projects.some((project) => administrator.projects.includes(project))) {
      throw new DomainError('forbidden', 'Administrator cannot rotate a credential outside its projects');
    }

    try { db.prepare('INSERT INTO operation_lock(id,pid,token) VALUES (1,?,?)').run(process.pid, operationToken); }
    catch { throw new DomainError('conflict', 'Workspace must be quiesced before credential rotation'); }
    validateCredentialDirectory(workspace, credentialsDirectory);
    validateCredentialInventory(db, credentialsDirectory);
    oldDigest = target.digest;
    const nextCredential = randomBytes(32).toString('base64url');
    const nextDigest = digest(nextCredential);
    credentialFile = join(credentialsDirectory, `${request.targetRole}.${target.parsed.subject}.${randomUUID()}.token`);
    if (basename(credentialFile).includes('..')) throw new DomainError('integrity-error', 'Invalid credential file name');
    privateFile(credentialFile, nextCredential);

    const rotatedAt = new Date().toISOString();
    db.transaction(() => {
      const changed = db.prepare('UPDATE credentials SET digest=? WHERE digest=? AND principal=?')
        .run(nextDigest, oldDigest, target.principal);
      if (changed.changes !== 1) throw new DomainError('conflict', 'Credential changed during rotation');
      db.prepare('INSERT INTO audit(body) VALUES (?)').run(canonicalJson({
        subject: administrator.subject,
        command: 'credential.rotate',
        at: rotatedAt,
        detail: { targetSubject: target.parsed.subject, targetRole: target.parsed.role },
      }));
      db.prepare('DELETE FROM operation_lock WHERE id=1 AND token=?').run(operationToken);
    }).immediate();
    committed = true;

    try {
      for (const path of matchingCredentialFiles(credentialsDirectory, oldDigest, credentialFile)) {
        try { unlinkSync(path); } catch { /* The revoked digest remains unusable even if cleanup fails. */ }
      }
    } catch { /* Credential cleanup is best-effort after durable revocation. */ }
    return { credentialFile, subject: target.parsed.subject, role: target.parsed.role, rotatedAt };
  } catch (error) {
    try { db.prepare('DELETE FROM operation_lock WHERE id=1 AND token=?').run(operationToken); } catch { /* preserve the original failure */ }
    if (credentialFile && !committed) {
      try { unlinkSync(credentialFile); } catch { /* preserve the original failure */ }
    }
    if (error instanceof DomainError) throw error;
    throw new DomainError('storage-unavailable', 'Credential rotation could not complete');
  } finally {
    db.close();
  }
}
