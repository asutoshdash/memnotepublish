import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { request } from 'node:http';
import { expect, test } from 'vitest';
import { initializeWorkspace } from '../../../src/domain/index.js';
import { startHttpServer } from '../../../src/http/index.js';
import { loadDashboard } from '../../../src/http/assets.js';

test('serves only snapshotted build assets with browser protections and keeps API authenticated', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'memnote-assets-'));
  let server: Awaited<ReturnType<typeof startHttpServer>> | undefined;
  try {
    const build = join(directory, 'build');
    await mkdir(join(build, 'assets'), { recursive: true });
    await writeFile(join(build, 'index.html'), '<!doctype html><title>Memory</title>');
    await writeFile(join(build, 'assets', 'index-fixture.js'), 'export const fixture = true;');
    await writeFile(join(build, 'assets', 'private.json'), '{"private":"never serve"}');
    await writeFile(join(build, 'secret.token'), 'never serve');
    const init = await initializeWorkspace(join(directory, 'workspace'), { projectId: 'assets', backend: 'sqlite' });
    server = await startHttpServer({ workspace: init.workspace, port: 0, dashboardDirectory: build });
    const index = await fetch(server.url);
    expect(index.status).toBe(200);
    expect(index.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(index.headers.get('content-security-policy')).not.toContain('unsafe-inline');
    expect(index.headers.get('cache-control')).toBe('no-store');
    expect(await index.text()).toContain('<title>Memory</title>');
    await writeFile(join(build, 'assets', 'index-fixture.js'), 'changed-after-start');
    const asset = await fetch(`${server.url}/assets/index-fixture.js`);
    expect(asset.headers.get('content-type')).toContain('text/javascript');
    expect(await asset.text()).toBe('export const fixture = true;');
    for (const path of ['/secret.token', '/assets/private.json', '/assets/../secret.token', '/assets/%2e%2e/secret.token', '/index.html?secret=1', '/credentials/agent.token']) {
      const status = await new Promise<number>((resolve, reject) => {
        const req = request(`${server!.url}`, { path }, res => { res.resume(); res.on('end', () => resolve(res.statusCode!)); });
        req.on('error', reject); req.end();
      });
      expect(status).toBe(404);
    }
    expect((await fetch(server.url, { headers: { Origin: 'http://evil.example' } })).status).toBe(400);
    const headers = { 'Content-Type': 'application/json', 'X-Memnote-Request': '1' };
    expect((await fetch(`${server.url}/v1/commands`, { method: 'POST', headers, body: '{"command":"status"}' })).status).toBe(401);
    const token = (await readFile(init.credentials.agent, 'utf8')).trim();
    expect((await fetch(`${server.url}/v1/commands`, { method: 'POST', headers: { ...headers, Authorization: `Bearer ${token}` }, body: '{"command":"status"}' })).status).toBe(200);
  } finally { await server?.close(); await rm(directory, { recursive: true, force: true }); }
});

test('rejects an entry file escaping the build directory and ignores asset symlinks', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'memnote-assets-'));
  try {
    const build = join(directory, 'build');
    await mkdir(join(build, 'assets'), { recursive: true });
    await writeFile(join(directory, 'secret'), 'private');
    await symlink(join(directory, 'secret'), join(build, 'index.html'));
    await expect(loadDashboard(build)).rejects.toThrow('Invalid dashboard asset');
    await rm(join(build, 'index.html'));
    await writeFile(join(build, 'index.html'), 'public');
    await symlink(join(directory, 'secret'), join(build, 'assets', 'secret.js'));
    expect((await loadDashboard(build)).has('/assets/secret.js')).toBe(false);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
