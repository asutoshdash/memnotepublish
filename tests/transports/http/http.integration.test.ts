import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { request } from 'node:http';
import type { IncomingHttpHeaders } from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { initializeWorkspace } from '../../../src/domain/index.js';
import { startHttpServer, validateOrigin } from '../../../src/http/index.js';
import { payload, runner, hash, sessionDraft } from '../../contracts/fixtures.js';
import { digest } from '../../../src/contracts/index.js';
import { MAX_TRANSPORT_BYTES } from '../../../src/transports/common.js';

const directories: string[] = [];
const servers: Awaited<ReturnType<typeof startHttpServer>>[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) await server.close();
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});
async function setup(backend: 'sqlite' | 'git' = 'sqlite') {
  const parent = mkdtempSync(join(tmpdir(), 'http-memory-')); directories.push(parent);
  const workspace = join(parent, 'workspace');
  const init = await initializeWorkspace(workspace, { projectId: 'project_1', backend });
  const agent = readFileSync(init.credentials.agent, 'utf8').trim();
  const reviewer = readFileSync(init.credentials.reviewer, 'utf8').trim();
  const server = await startHttpServer({ workspace, port: 0, allowedOrigins: ['http://localhost:5173'] }); servers.push(server);
  return { workspace, agent, reviewer, server };
}
function call(url: string, token: string, body: unknown = { command: 'status' }, overrides: { method?: string; path?: string; headers?: Record<string, string | string[] | undefined>; raw?: string } = {}): Promise<{ status: number; headers: IncomingHttpHeaders; body: any }> {
  const target = new URL(url);
  const headers: Record<string, string | string[]> = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-Memnote-Request': '1' };
  for (const [key, value] of Object.entries(overrides.headers ?? {})) { if (value === undefined) delete headers[key]; else headers[key] = value; }
  return new Promise((resolve, reject) => {
    const req = request({ hostname: target.hostname, port: target.port, path: overrides.path ?? '/v1/commands', method: overrides.method ?? 'POST', headers }, res => {
      let text = ''; res.setEncoding('utf8'); res.on('data', chunk => { text += chunk; });
      res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, body: text ? JSON.parse(text) : null }));
    });
    req.on('error', reject);
    req.end(overrides.raw ?? JSON.stringify(body));
  });
}

for (const backend of ['sqlite', 'git'] as const) describe(`${backend} HTTP boundary`, () => {
  it('authenticates each request, isolates installations and keeps publication human-gated', async () => {
    const { server, agent, reviewer } = await setup(backend);
    expect(server.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    const status = (await call(server.url, agent)).body;
    expect(status).toMatchObject({ ok: true, value: { principal: { role: 'agent' } } });
    expect(status.value).not.toHaveProperty('projectId');
    const other = await setup(backend);
    expect((await call(server.url, other.agent)).status).toBe(401);
    expect((await call(server.url, agent, { command: 'draft.submit', ...sessionDraft, content: { ...payload.content, projectId: 'other' } })).status).toBe(403);
    const draft = await call(server.url, agent, { command: 'draft.submit', ...sessionDraft, content: payload.content });
    expect(draft.status).toBe(200);
    const version = { candidateId: draft.body.value.candidate.candidateId, expectedVersion: 1 };
    expect((await call(server.url, agent, { command: 'review.approve', ...version, reason: 'Must fail' })).status).toBe(403);
    const plan = await call(server.url, reviewer, { command: 'evaluation.plan', ...version, runner, simulated: true, suite: { suiteId: 'http_fixture', frozenAt: '2026-01-01T00:00:00.000Z', tasks: [{ taskId: 'task_a', inputDigest: hash, graderDigest: hash }, { taskId: 'task_b', inputDigest: digest('task_b'), graderDigest: hash }] } });
    expect(plan.status).toBe(200);
    expect((await call(server.url, reviewer, { command: 'evaluation.record', ...version, planDigest: plan.body.value.planDigest, measurements: [] })).status).toBe(200);
    expect((await call(server.url, reviewer, { command: 'review.approve', ...version, reason: 'Simulated evidence must fail' })).status).toBe(422);
    expect((await call(server.url, reviewer, { command: 'publish', ...version, requestId: 'denied' })).status).toBe(422);
    await server.close();
    const reopened = await startHttpServer({ workspace: other.workspace, port: 0 }); servers.push(reopened);
    expect((await call(reopened.url, other.agent)).status).toBe(200);
  });

  it('rejects hostile browser requests, ambiguous headers and unvalidated JSON', async () => {
    const { server, agent } = await setup(backend);
    for (const headers of [
      { Host: 'evil.example' }, { Host: new URL(server.url).hostname },
      { Origin: 'null' }, { Origin: 'http://evil.example' }, { Origin: `${server.url}/` }, { Origin: '*' },
      { Origin: [server.url, server.url] }, { Authorization: [`Bearer ${agent}`, `Bearer ${agent}`] },
      { 'Content-Type': 'text/plain' }, { 'Content-Type': ['application/json', 'application/json'] },
      { 'X-Memnote-Request': undefined }, { 'X-Memnote-Request': '1, 1' },
      { Cookie: 'credential=ignored' }, { 'Content-Encoding': 'gzip' },
    ]) expect((await call(server.url, agent, undefined, { headers })).status).toBe(400);
    expect((await call(server.url, agent, undefined, { headers: { Authorization: undefined } })).status).toBe(401);
    expect((await call(server.url, agent, undefined, { path: '/v1/commands?token=secret' })).status).toBe(404);
    expect((await call(server.url, agent, { command: 'status', role: 'reviewer' })).status).toBe(400);
    expect((await call(server.url, agent, { command: 'status', projectId: 'other' })).status).toBe(400);
    expect((await call(server.url, agent, undefined, { raw: '{' })).status).toBe(400);
    expect((await call(server.url, agent, undefined, { raw: 'x'.repeat(MAX_TRANSPORT_BYTES + 1), headers: { 'Transfer-Encoding': 'chunked' } })).status).toBe(400);
    expect((await call(server.url, agent, undefined, { headers: { 'Content-Length': String(MAX_TRANSPORT_BYTES + 1) }, raw: '' })).status).toBe(400);
    expect((await call(server.url, agent)).status).toBe(200);
  });

  it('provides minimal health and exact CORS preflight without authorizing mutations', async () => {
    const { server, agent } = await setup(backend);
    const health = await call(server.url, '', undefined, { method: 'GET', path: '/health', raw: '' });
    expect(health.body).toEqual({ ok: true });
    const headers = { Origin: 'http://localhost:5173', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization, content-type, x-memnote-request' };
    const preflight = await call(server.url, '', undefined, { method: 'OPTIONS', headers, raw: '' });
    expect(preflight.status).toBe(204);
    expect(preflight.headers['access-control-allow-origin']).toBe(headers.Origin);
    expect(preflight.headers['access-control-allow-credentials']).toBeUndefined();
    expect((await call(server.url, '', undefined, { headers })).status).toBe(401);
    expect((await call(server.url, agent, undefined, { headers: { Origin: server.url } })).status).toBe(200);
    expect((await call(server.url, '', undefined, { method: 'OPTIONS', headers: { ...headers, 'Access-Control-Request-Headers': '*' }, raw: '' })).status).toBe(400);
  });

  it('returns sanitized storage failures and closes idempotently after pending operations', async () => {
    const { workspace, server, agent } = await setup(backend);
    const db = new Database(join(workspace, 'application.sqlite'));
    db.exec("CREATE TRIGGER http_failure BEFORE INSERT ON drafts BEGIN SELECT RAISE(ABORT,'secret-internal-sql'); END;");
    const failed = await call(server.url, agent, { command: 'draft.submit', ...sessionDraft, content: payload.content });
    expect(failed.status).toBe(503);
    expect(JSON.stringify(failed.body)).not.toMatch(/secret-internal-sql|stack|SQLITE|CREATE TRIGGER/);
    db.close();
    const responses = await Promise.all(Array.from({ length: 8 }, () => call(server.url, agent)));
    expect(responses.every(response => [200, 409].includes(response.status))).toBe(true);
    await Promise.all([server.close(), server.close()]);
    const reopened = await startHttpServer({ workspace, port: 0 }); servers.push(reopened);
    expect((await call(reopened.url, agent)).status).toBe(200);
    await reopened.close();
    rmSync(backend === 'sqlite' ? join(workspace, 'memory.sqlite') : join(workspace, 'memory.git', 'HEAD'));
    await expect(startHttpServer({ workspace, port: 0 })).rejects.toMatchObject({ code: 'integrity-error' });
  });
});

it('rejects noncanonical or nonloopback configured origins before opening storage', async () => {
  for (const value of ['*', 'null', 'https://localhost:5173', 'http://localhost.evil:5173', 'http://127.1:5173', 'http://localhost:5173/', 'http://user@localhost:5173']) expect(() => validateOrigin(value)).toThrow();
  await expect(startHttpServer({ workspace: '/missing', port: -1 })).rejects.toThrow('Invalid port');
});

it('runs the built entry point, shuts down on SIGTERM, rejects host options and hides startup failures', async () => {
  const { workspace, server, agent } = await setup(); await server.close();
  const child = spawn(process.execPath, ['dist/http/main.js', '--workspace', workspace, '--port', '0'], { stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    const [chunk] = await once(child.stdout!, 'data');
    const output = JSON.parse(String(chunk));
    expect(Object.keys(output)).toEqual(['url']);
    expect((await call(output.url, agent)).status).toBe(200);
    const exited = once(child, 'exit'); child.kill('SIGTERM');
    expect(await exited).toEqual([0, null]);
  } finally { child.kill('SIGKILL'); }
  for (const args of [['--host', '0.0.0.0'], ['--workspace', '/missing-secret-workspace']]) {
    const invalid = spawn(process.execPath, ['dist/http/main.js', ...args]); let output = '';
    invalid.stderr.on('data', chunk => { output += String(chunk); });
    expect((await once(invalid, 'exit'))[0]).toBe(1);
    expect(output).not.toMatch(/missing-secret-workspace|stack|Error:/);
    expect(JSON.parse(output).ok).toBe(false);
  }
});

it('drains a partially received command before closing its workspace', async () => {
  const { server, agent, workspace } = await setup();
  const target = new URL(server.url);
  let complete!: () => void;
  const response = new Promise<number>((resolve, reject) => {
    const req = request({ hostname: target.hostname, port: target.port, path: '/v1/commands', method: 'POST', headers: { Authorization: `Bearer ${agent}`, 'Content-Type': 'application/json', 'X-Memnote-Request': '1', 'Transfer-Encoding': 'chunked' } }, res => { res.resume(); res.on('end', () => resolve(res.statusCode!)); });
    req.on('error', reject);
    req.write('{"command":');
    complete = () => req.end('"status"}');
  });
  // A round trip ensures the server has accepted the preceding partial request.
  expect((await call(server.url, agent)).status).toBe(200);
  const closing = server.close();
  complete();
  expect(await response).toBe(200);
  await closing;
  const reopened = await startHttpServer({ workspace, port: 0 }); servers.push(reopened);
  expect((await call(reopened.url, agent)).status).toBe(200);
});
