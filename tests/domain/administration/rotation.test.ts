import Database from 'better-sqlite3';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import { initializeWorkspace, openWorkspace } from '../../../src/domain/index.js';
import { rotateCredential } from '../../../src/domain/rotation.js';
import { Principal } from '../../../src/contracts/index.js';

const directories: string[] = [];
afterEach(() => { for (const path of directories.splice(0)) rmSync(path, { recursive: true, force: true }); });

describe('credential rotation', () => {
  it('requires an administrator, revokes the old agent token and preserves the agent role', async () => {
    const parent = mkdtempSync(join(tmpdir(), 'rotation-')); directories.push(parent);
    const workspace = join(parent, 'workspace');
    const initialization = await initializeWorkspace(workspace, { projectId: 'project_1', backend: 'sqlite' });
    const administrator = readFileSync(initialization.credentials.administrator, 'utf8').trim();
    const oldAgent = readFileSync(initialization.credentials.agent, 'utf8').trim();

    expect(() => rotateCredential({ workspace, administratorCredential: oldAgent, targetRole: 'reviewer' })).toThrow('administrator');
    const receipt = rotateCredential({ workspace, administratorCredential: administrator, targetRole: 'agent' });
    expect(receipt).toMatchObject({ role: 'agent' });
    expect(statSync(receipt.credentialFile).mode & 0o777).toBe(0o600);
    const nextAgent = readFileSync(receipt.credentialFile, 'utf8').trim();
    expect(nextAgent).not.toBe(oldAgent);

    const app = await openWorkspace(workspace);
    try {
      await expect(app.execute(oldAgent, { command: 'status' })).rejects.toMatchObject({ code: 'unauthenticated' });
      expect(await app.execute(nextAgent, { command: 'status' })).toMatchObject({ principal: { role: 'agent', subject: receipt.subject } });
      await expect(app.execute(nextAgent, { command: 'review.approve', candidateId: 'candidate_1', expectedVersion: 1, reason: 'forged' })).rejects.toMatchObject({ code: 'forbidden' });
    } finally { await app.close(); }

    const db = new Database(join(workspace, 'application.sqlite'), { readonly: true });
    const principals = (db.prepare('SELECT principal FROM credentials').all() as { principal: string }[]).map((row) => Principal.parse(JSON.parse(row.principal)));
    const audit = db.prepare('SELECT body FROM audit ORDER BY sequence DESC LIMIT 1').get() as { body: string };
    db.close();
    expect(principals.filter((principal) => principal.role === 'agent')).toEqual([{ subject: receipt.subject, role: 'agent', projects: ['project_1'] }]);
    expect(audit.body).not.toContain(nextAgent);
    expect(JSON.parse(audit.body)).toMatchObject({ command: 'credential.rotate', detail: { targetRole: 'agent', targetSubject: receipt.subject } });
  });

  it('refuses rotation while a workspace operation lock is active', async () => {
    const parent = mkdtempSync(join(tmpdir(), 'rotation-lock-')); directories.push(parent);
    const workspace = join(parent, 'workspace');
    const initialization = await initializeWorkspace(workspace, { projectId: 'project_1', backend: 'sqlite' });
    const administrator = readFileSync(initialization.credentials.administrator, 'utf8').trim();
    const db = new Database(join(workspace, 'application.sqlite'));
    db.prepare('INSERT INTO operation_lock VALUES (1,?,?)').run(process.pid, 'active'); db.close();
    expect(() => rotateCredential({ workspace, administratorCredential: administrator, targetRole: 'reviewer' })).toThrow();
    const check = new Database(join(workspace, 'application.sqlite'), { readonly: true });
    expect(check.prepare('SELECT token FROM operation_lock').get()).toEqual({ token: 'active' }); check.close();
  });

  it('refuses a symlinked credential directory without writing or changing authentication', async () => {
    const parent = mkdtempSync(join(tmpdir(), 'rotation-link-')); directories.push(parent);
    const workspace = join(parent, 'workspace');
    const initialization = await initializeWorkspace(workspace, { projectId: 'project_1', backend: 'sqlite' });
    const administrator = readFileSync(initialization.credentials.administrator, 'utf8').trim();
    const external = join(parent, 'external');
    const original = join(parent, 'credentials-original');
    const { mkdirSync, renameSync } = await import('node:fs');
    mkdirSync(external); renameSync(join(workspace, 'credentials'), original); symlinkSync(external, join(workspace, 'credentials'), 'dir');
    expect(() => rotateCredential({ workspace, administratorCredential: administrator, targetRole: 'agent' })).toThrow('real workspace directory');
    expect(readdirSync(external)).toEqual([]);
    const db = new Database(join(workspace, 'application.sqlite'), { readonly: true });
    expect(db.prepare('SELECT COUNT(*) AS count FROM credentials').get()).toEqual({ count: 3 }); db.close();
  });
});
