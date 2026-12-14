import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { expect, it, vi } from 'vitest';
import { startHttpServer } from '../../src/http/index.js';
import { installationDirectory, installationStorageKey } from '../../src/publisher/location.js';
import { setupRepository } from '../../src/publisher/onboarding.js';
import { payload, sessionDraft } from '../contracts/fixtures.js';

it('one installation shares its history across the dashboard, MCP and Codex', async () => {
  const root = await mkdtemp(join(tmpdir(), 'managed-publisher-'));
  const { projectId: _legacy, ...content } = payload.content;
  vi.stubEnv('XDG_DATA_HOME', root);
  const workspace = join(root, 'history');
  vi.stubEnv('MEMNOTE_HOME', workspace);
  const dashboardDirectory = join(root, 'dashboard');
  let server: Awaited<ReturnType<typeof startHttpServer>> | undefined;
  const client = new Client({ name: 'managed-project-fixture', version: '1' });
  try {
    await mkdir(join(dashboardDirectory, 'assets'), { recursive: true });
    await writeFile(join(dashboardDirectory, 'index.html'), '<html><head></head></html>');
    server = await startHttpServer({ dashboardDirectory, port: 0 });
    const transport = new StdioClientTransport({
      command: process.execPath, args: [resolve('dist/mcp/main.js')],
      env: { MEMNOTE_HOME: workspace }, stderr: 'pipe',
    });
    await client.connect(transport);
    const result = await client.callTool({ name: 'memory_draft_submit', arguments: { ...sessionDraft, content } });
    expect(result.structuredContent).toMatchObject({ ok: true, value: { candidate: { revisions: [{ content }] } } });

    const repo = join(root, 'repo');
    execFileSync('git', ['init', '-q', repo]);
    const setup = { repository: repo, projectId: installationStorageKey(), contexts: ['circulation'] };
    expect(installationDirectory()).toBe(workspace);
    await expect(setupRepository({ ...setup, workspace, backend: 'git' })).rejects.toMatchObject({ code: 'conflict' });
    const [first, second] = await Promise.all([setupRepository({ ...setup, workspace }), setupRepository({ ...setup, workspace })]);
    expect(second.configuration).toEqual(first.configuration);
    const hooks = JSON.parse(await readFile(first.artifacts.hooks, 'utf8'));
    expect(hooks.hooks.Stop[0].hooks[0].command).toContain(workspace);
    expect(hooks.hooks.Stop[0].hooks[0].command).not.toContain("'--project'");
    const event = { hook_event_name: 'Stop', session_id: 'desk', turn_id: 'one', stop_hook_active: false, cwd: repo };
    const hook = spawnSync(process.execPath, [resolve('dist/adapters/codex/main.js'), 'hook'], {
      input: JSON.stringify(event), encoding: 'utf8', cwd: repo, env: { MEMNOTE_HOME: workspace },
    });
    expect(JSON.parse(hook.stdout)).toMatchObject({ decision: 'block', reason: expect.stringContaining(workspace) });
    await server.close();
    server = await startHttpServer({ dashboardDirectory, port: 0 });
    const response = await fetch(server.url + '/v1/dashboard/commands', {
      method: 'POST', headers: { Origin: server.url, 'X-Memnote-Request': '1', 'Content-Type': 'application/json' },
      body: JSON.stringify({ command: 'draft.list' }),
    });
    expect(await response.json()).toMatchObject({ ok: true, value: [{ candidate: { revisions: [{ content }] } }] });
  } finally {
    await client.close(); await server?.close(); vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  }
});
