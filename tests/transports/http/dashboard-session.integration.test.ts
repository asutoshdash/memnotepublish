import { createHmac, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, expect } from 'vitest';
import { startHttpServer } from '../../../src/http/index.js';
import { DashboardPairing } from '../../../src/http/pairing.js';
import { WindowsEnrollment } from '../../../src/http/windows-enrollment.js';
import { initializeWorkspace } from '../../../src/domain/index.js';

it('rejects Windows reviewer enrollment with an agent or administrator credential', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'memnote-enroll-role-'));
  try {
    const init = await initializeWorkspace(join(dir, 'workspace'), { projectId: 'local', backend: 'sqlite' });
    for (const role of ['agent', 'administrator'] as const) {
      const result = spawnSync(process.execPath, ['dist/http/main.js', '--workspace', init.workspace,
        '--dashboard', 'dist/dashboard', '--port', '0', '--dashboard-windows-confirm',
        '--dashboard-credential-file', init.credentials[role]], { encoding: 'utf8', timeout: 10000 });
      expect(result.status).toBe(1);
      expect(JSON.parse(result.stderr)).toMatchObject({ ok: false, error: { code: 'forbidden' } });
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

it('restricts pairing and browser sessions to their own dashboard origin', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'memnote-session-'));
  const key = randomBytes(32);
  const otherOrigin = 'http://localhost:35001';
  const init = await initializeWorkspace(join(dir, 'workspace'), { projectId: 'local', backend: 'sqlite' });
  const credential = (await readFile(init.credentials.reviewer, 'utf8')).trim();
  await mkdir(join(dir, 'dashboard/assets'), { recursive: true });
  await writeFile(join(dir, 'dashboard/index.html'), '<html><head></head></html>');
  const server = await startHttpServer({ workspace: init.workspace, port: 0, allowedOrigins: [otherOrigin],
    dashboardDirectory: dir + '/dashboard', windowsEnrollment: new WindowsEnrollment(key, () => new Promise(() => {})),
    pairing: new DashboardPairing(key, credential) });
  function post(path: string, origin: string, body: object, bearer?: string) {
    return fetch(server.url + path, { method: 'POST', headers: {
      'Content-Type': 'application/json', 'X-Memnote-Request': '1', Origin: origin,
      ...(bearer ? {Authorization: 'Bearer ' + bearer} : {}),
    }, body: JSON.stringify(body) });
  }
  try {
    expect((await post('/v1/dashboard/enroll', otherOrigin, {})).status).toBe(400);
    expect((await fetch(server.url + '/v1/dashboard/enroll', {method:'POST', headers:{Origin:server.url,'Content-Type':'application/json'},body:'{}'})).status).toBe(400);
    const attempt = await (await post('/v1/dashboard/enroll', server.url, {})).json();
    expect(Object.keys(attempt).sort()).toEqual(['code','id']);
    expect((await post('/v1/dashboard/enroll-status', otherOrigin, {id:attempt.id})).status).toBe(400);
    expect(await (await post('/v1/dashboard/enroll-status', server.url, {id:attempt.id})).json()).toEqual({state:'pending'});
    expect((await post('/v1/dashboard/challenge', otherOrigin, {})).status).toBe(400);
    const { nonce } = await (await post('/v1/dashboard/challenge', server.url, {})).json();
    const proof = createHmac('sha256', key).update(nonce).digest('hex');
    const { token } = await (await post('/v1/dashboard/connect', server.url, { nonce, proof })).json();
    expect(typeof token).toBe('string');
    expect(token).not.toBe(credential);
    expect((await post('/v1/dashboard/connect', server.url, { nonce, proof })).status).toBe(401);
    expect((await post('/v1/commands', otherOrigin, {command:'status'}, token)).status).toBe(400);
    const reply = await (await post('/v1/commands', server.url, {command:'status'}, token)).json();
    expect(reply).toMatchObject({ok:true,value:{principal:{role:'reviewer'}}});
  } finally { await server.close(); await rm(dir, {recursive:true,force:true}); }
});
