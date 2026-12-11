import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { expect, it, vi } from 'vitest';
import { startHttpServer } from '../../src/http/index.js';
import { managedProjectDirectory } from '../../src/project/location.js';
import { onboardProject } from '../../src/project/onboarding.js';
import { payload } from '../contracts/fixtures.js';

it('opens a fresh project dashboard and shares its records with project-bound agent launchers', async () => {
  const root = await mkdtemp(join(tmpdir(), 'managed-publisher-'));
  const projectId = payload.content.projectId;
  vi.stubEnv('XDG_DATA_HOME', root);
  vi.stubEnv('MEMNOTE_PROJECT', projectId);
  const dashboardDirectory = join(root, 'dashboard');
  let server: Awaited<ReturnType<typeof startHttpServer>> | undefined;
  const client = new Client({ name: 'managed-project-fixture', version: '1' });
  try {
    await mkdir(join(dashboardDirectory, 'assets'), { recursive: true });
    await writeFile(join(dashboardDirectory, 'index.html'), '<html><head></head></html>');
    server = await startHttpServer({ dashboardDirectory, port: 0 });
    const transport = new StdioClientTransport({
      command: process.execPath, args: [resolve('dist/mcp/main.js'), '--project', projectId],
      env: { XDG_DATA_HOME: root }, stderr: 'pipe',
    });
    await client.connect(transport);
    const result = await client.callTool({ name: 'memory_draft_submit', arguments: { content: payload.content } });
    expect(result.structuredContent).toMatchObject({ ok: true, value: { candidate: { projectId } } });

    const repo = join(root, 'repo');
    execFileSync('git', ['init', '-q', repo]);
    const setup = { repository: repo, projectId, contexts: ['circulation'] };
    const workspace = managedProjectDirectory(projectId);
    await expect(onboardProject({ ...setup, workspace, backend: 'git' })).rejects.toMatchObject({ code: 'conflict' });
    const [first, second] = await Promise.all([onboardProject({ ...setup, workspace }), onboardProject({ ...setup, workspace })]);
    expect(second.configuration).toEqual(first.configuration);
    const hooks = JSON.parse(await readFile(first.artifacts.hooks, 'utf8'));
    expect(hooks.hooks.Stop[0].hooks[0].command).toContain("'--project'");
    expect(hooks.hooks.Stop[0].hooks[0].command).not.toContain(workspace);
    const event = { hook_event_name: 'Stop', session_id: 'desk', turn_id: 'one', stop_hook_active: false, cwd: repo };
    const hook = spawnSync(process.execPath, [resolve('dist/adapters/codex/main.js'), 'hook', '--project', projectId], {
      input: JSON.stringify(event), encoding: 'utf8', cwd: repo, env: { XDG_DATA_HOME: root },
    });
    expect(JSON.parse(hook.stdout)).toMatchObject({ decision: 'block', reason: expect.stringContaining("'--project'") });
    await server.close();
    server = await startHttpServer({ projectId, dashboardDirectory, port: 0 });
    const response = await fetch(server.url + '/v1/dashboard/commands', {
      method: 'POST', headers: { Origin: server.url, 'X-Memnote-Request': '1', 'Content-Type': 'application/json' },
      body: JSON.stringify({ command: 'draft.list' }),
    });
    expect(await response.json()).toMatchObject({ ok: true, value: [{ candidate: { projectId } }] });
  } finally {
    await client.close(); await server?.close(); vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  }
});
