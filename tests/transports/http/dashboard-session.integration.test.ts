import { createHmac, randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, expect } from 'vitest';
import { startHttpServer } from '../../../src/http/index.js';
import { DashboardPairing } from '../../../src/http/pairing.js';
import { initializeWorkspace } from '../../../src/domain/index.js';

it('restricts pairing and browser sessions to their own dashboard origin', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'memnote-session-'));
  const key = randomBytes(32);
  const otherOrigin = 'http://localhost:35001';
  const init = await initializeWorkspace(join(dir, 'workspace'), { projectId: 'local', backend: 'sqlite' });
  const credential = (await readFile(init.credentials.reviewer, 'utf8')).trim();
  const server = await startHttpServer({ workspace: init.workspace, port: 0, allowedOrigins: [otherOrigin],
    pairing: new DashboardPairing(key, credential) });
  function post(path: string, origin: string, body: object, bearer?: string) {
    return fetch(server.url + path, { method: 'POST', headers: {
      'Content-Type': 'application/json', 'X-Memnote-Request': '1', Origin: origin,
      ...(bearer ? {Authorization: 'Bearer ' + bearer} : {}),
    }, body: JSON.stringify(body) });
  }
  try {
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
