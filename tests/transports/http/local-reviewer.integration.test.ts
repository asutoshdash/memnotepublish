import { sessionDraft } from '../../contracts/fixtures.js';
import Database from 'better-sqlite3';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { initializeWorkspace, openWorkspace } from '../../../src/domain/index.js';
import { startHttpServer } from '../../../src/http/index.js';

it('runs the local dashboard as the existing workspace reviewer without credential files', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'memnote-local-dashboard-'));
  let server: Awaited<ReturnType<typeof startHttpServer>> | undefined;
  const otherOrigin = 'http://localhost:35512';
  try {
    const init = await initializeWorkspace(join(dir, 'workspace'), { projectId: 'local', backend: 'sqlite' });
    const reviewerToken = (await readFile(init.credentials.reviewer, 'utf8')).trim();
    const app = await openWorkspace(init.workspace);
    const reviewer = await app.execute(reviewerToken, { command: 'status' }) as { principal: { role: string; subject: string } };
    await app.close();
    await rm(join(init.workspace, 'credentials'), { recursive: true });
    await mkdir(join(dir, 'dashboard', 'assets'), { recursive: true });
    await writeFile(join(dir, 'dashboard', 'index.html'), '<html><head></head></html>');
    function post(path: string, input: object, headers: Record<string, string> = {}) {
      return fetch(server!.url + path, { method: 'POST', headers: {
        Origin: server!.url, 'Content-Type': 'application/json', 'X-Memnote-Request': '1', ...headers,
      }, body: JSON.stringify(input) });
    }
    const route = '/v1/dashboard/commands';
    const status = { command: 'status' };
    server = await startHttpServer({ workspace: init.workspace, port: 0, allowedOrigins: [otherOrigin] });
    expect((await post(route, status)).status).toBe(404);
    await server.close();
    server = await startHttpServer({ workspace: init.workspace, dashboardDirectory: join(dir, 'dashboard'), port: 0, allowedOrigins: [otherOrigin] });
    expect(await (await post(route, status)).json()).toMatchObject({ ok: true, value: { principal: reviewer.principal } });
    expect((await post(route, status, { Origin: otherOrigin })).status).toBe(400);
    expect((await post(route, status, { Origin: '' })).status).toBe(400);
    expect((await post(route, status, { 'X-Memnote-Request': '' })).status).toBe(400);
    expect((await post(route, status, { 'Content-Type': 'text/plain' })).status).toBe(400);
    expect((await post(route, status, { Authorization: 'Bearer fake' })).status).toBe(400);
    expect((await post('/v1/commands', status)).status).toBe(401);
    expect((await post('/v1/commands', status, { Authorization: 'Bearer local-dashboard-reviewer' })).status).toBe(401);
    expect((await post('/v1/commands', status, { Authorization: 'Bearer ' + reviewerToken })).status).toBe(200);
    expect(await (await post(route, { command: 'hr.list' })).json()).toMatchObject({ ok: true, value: { runs: [] } });
    const content = { kind: 'lesson', projectId: 'local', noteId: 'example', title: 'Example', experience: 'Observed in a test.',
      lesson: 'Check the current record.', evidence: [{ source: 'fixture', observedAt: '2026-01-01T00:00:00Z', digest: null, verification: 'unverified' }],
      applicability: { scope: 'local', prerequisites: [], exceptions: [] }, expiresAt: null, provenance: 'Fixture' };
    const response = await (await post(route, { command: 'draft.submit', ...sessionDraft, content })).json();
    expect(response).toMatchObject({ ok: true, value: { status: 'draft' } });
    const { candidateId, version } = response.value.candidate;
    const review = { candidateId, expectedVersion: version, reason: 'Review the observation.' };
    expect((await post(route, { command: 'review.approve', ...review })).status).toBe(422);
    expect(await (await post(route, { command: 'draft.reject', ...review })).json()).toMatchObject({ ok: true, value: { rejection: { reviewer: reviewer.principal.subject } } });
    const db = new Database(join(init.workspace, 'application.sqlite'), { readonly: true });
    try {
      const row = db.prepare("SELECT body FROM audit WHERE json_extract(body,'$.command')='draft.reject'").pluck().get() as string;
      expect(JSON.parse(row)).toMatchObject({ subject: reviewer.principal.subject, access: 'local-dashboard' });
    } finally { db.close(); }
  } finally { await server?.close(); await rm(dir, { recursive: true, force: true }); }
});
