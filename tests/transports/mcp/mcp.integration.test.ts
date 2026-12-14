import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { once } from 'node:events';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { afterEach, describe, expect, it } from 'vitest';
import { initializeWorkspace, openWorkspace } from '../../../src/domain/index.js';
import { digest } from '../../../src/contracts/index.js';
import type { EvaluationPlan } from '../../../src/evaluation/index.js';
import { MEMORY_TOOL_NAMES } from '../../../src/mcp/index.js';
import { payload, runner, sessionDraft } from '../../contracts/fixtures.js';

const entry = resolve('dist/mcp/main.js');
const directories: string[] = [];
const clients: Client[] = [];
async function setup(backend: 'sqlite' | 'git' = 'sqlite') {
  const directory = await mkdtemp(join(tmpdir(), 'memnote-mcp-')); directories.push(directory);
  const workspace = join(directory, 'workspace');
  return { directory, ...await initializeWorkspace(workspace, { projectId: 'project_1', backend }) };
}
async function connect(workspace: string, credentialFile: string) {
  const transport = new StdioClientTransport({ command: process.execPath, args: [entry, '--workspace', workspace, '--credential-file', credentialFile], stderr: 'pipe' });
  let diagnostics = '';
  transport.stderr?.on('data', chunk => { diagnostics += String(chunk); });
  const client = new Client({ name: 'synthetic-transport-test', version: '1.0.0' }); clients.push(client);
  await client.connect(transport);
  return { client, transport, diagnostics: () => diagnostics };
}
async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
  const result = await client.callTool({ name, arguments: args });
  const envelope = result.structuredContent as { ok: boolean; value?: any; error?: { code: string } };
  expect(result.content).toEqual([{ type: 'text', text: JSON.stringify(envelope) }]);
  expect(result.isError).toBe(!envelope.ok);
  return envelope;
}

// Artificial numbers exercise publication plumbing only, never real model benefit.
// Human operations deliberately occur outside the agent-only MCP connection.
async function publishFixture(workspace: string, credentialFile: string, candidateId: string) {
  const app = await openWorkspace(workspace);
  const reviewer = (await readFile(credentialFile, 'utf8')).trim();
  const version = { candidateId, expectedVersion: 2 };
  try {
    const suite = { suiteId: 'artificial_mcp_suite', frozenAt: new Date().toISOString(), tasks: Array.from({ length: 40 }, (_, i) => ({ taskId: `task_${i}`, inputDigest: digest(`input_${i}`), graderDigest: digest(`grader_${i}`) })) };
    const plan = await app.execute(reviewer, { command: 'evaluation.plan', ...version, suite, runner, simulated: false }) as EvaluationPlan;
    const measurements = plan.suite.tasks.flatMap(task => Array.from({ length: plan.policy.repeatsPerTask }, (_, repeat) => (['no-memory', 'candidate'] as const).map(condition => ({
      taskId: task.taskId, inputDigest: task.inputDigest, repeat, condition, releaseId: null,
      candidateDigest: condition === 'candidate' ? digest(plan.candidate) : null,
      runner: plan.runner, simulated: false, quality: condition === 'candidate' ? 1 : 0,
      criticalFailures: 0, tokens: 10, toolCalls: 1, elapsedMs: 1, costUsd: 0.001,
    }))).flat());
    await app.execute(reviewer, { command: 'evaluation.record', ...version, planDigest: plan.planDigest, measurements, attestation: 'Artificial transport protocol fixture only; no real model execution.' });
    await app.execute(reviewer, { command: 'review.approve', ...version, reason: 'Artificial MCP transport test' });
    return await app.execute(reviewer, { command: 'publish', ...version, requestId: 'mcp_fixture_publication' }) as { releaseId: string };
  } finally { await app.close(); }
}
afterEach(async () => {
  for (const client of clients.splice(0)) await client.close();
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true });
});

describe('official SDK stdio MCP agent adapter', () => {
  it.each(['sqlite', 'git'] as const)('%s: initializes, lists strict agent-only tools and persists drafts/pins/traces across processes', async backend => {
    const { workspace, credentials } = await setup(backend);
    const first = await connect(workspace, credentials.agent);
    const tools = (await first.client.listTools()).tools;
    expect(tools.map(tool => tool.name).sort()).toEqual([...MEMORY_TOOL_NAMES].sort());
    expect(tools.every(tool => tool.inputSchema.additionalProperties === false)).toBe(true);
    expect(tools.every(tool => !('command' in (tool.inputSchema.properties ?? {})))).toBe(true);
    const status = (await call(first.client, 'memory_status')).value;
    expect(status.principal.role).toBe('agent');
    expect(status).not.toHaveProperty('projectId');
    const { projectId: _legacyScope, ...content } = payload.content;
    const draft = (await call(first.client, 'memory_draft_submit', { ...sessionDraft, content })).value;
    const candidateId = draft.candidate.candidateId;
    expect((await call(first.client, 'memory_draft_list')).value).toHaveLength(1);
    expect((await call(first.client, 'memory_draft_show', { candidateId })).value.candidate.version).toBe(1);
    const changed = { ...content, lesson: 'Use the synthetic test file directory.' };
    expect((await call(first.client, 'memory_draft_edit', { candidateId, expectedVersion: 1, content: changed })).value.candidate.version).toBe(2);
    expect((await call(first.client, 'memory_draft_edit', { candidateId, expectedVersion: 1, content: changed })).error?.code).toBe('conflict');
    expect((await call(first.client, 'memory_release_list')).value).toEqual([]);
    const pin = (await call(first.client, 'memory_session_pin', { sessionId: 'mcp_session' })).value;
    expect(pin.releaseId).toBeNull();
    expect(pin).not.toHaveProperty('projectId');
    expect((await call(first.client, 'memory_retrieve', { sessionId: 'mcp_session', query: 'fixture' })).value).toMatchObject({ notes: [], releaseId: null, referenceOnly: true });
    const traces = (await call(first.client, 'memory_trace_list', { sessionId: 'mcp_session' })).value;
    expect(traces.length).toBeGreaterThan(0);
    for (const trace of traces) expect(trace).not.toHaveProperty('projectId');
    await first.client.close();
    const published = await publishFixture(workspace, credentials.reviewer, candidateId);
    const second = await connect(workspace, credentials.agent);
    expect((await call(second.client, 'memory_draft_show', { candidateId })).value.candidate.version).toBe(2);
    expect((await call(second.client, 'memory_trace_list', { sessionId: 'mcp_session' })).value).toEqual(traces);
    expect((await call(second.client, 'memory_release_list')).value).toHaveLength(1);
    expect((await call(second.client, 'memory_release_show', { releaseId: published.releaseId })).value.releaseId).toBe(published.releaseId);
    expect((await call(second.client, 'memory_release_bundle', { releaseId: published.releaseId })).value).toMatchObject({
      release: { releaseId: published.releaseId }, revisions: [{ content: changed }],
    });
    // Existing sessions retain the no-memory release until an explicit refresh.
    expect((await call(second.client, 'memory_retrieve', { sessionId: 'mcp_session', query: 'fixture' })).value.notes).toEqual([]);
    expect((await call(second.client, 'memory_session_pin', { sessionId: 'mcp_session', refresh: true })).value.releaseId).toBe(published.releaseId);
    const retrieved = (await call(second.client, 'memory_retrieve', { sessionId: 'mcp_session', query: 'fixture', applicabilityContext: ['Synthetic repository tests'], tokenBudget: 8000 })).value;
    expect(retrieved).toMatchObject({ referenceOnly: true, releaseId: published.releaseId, evidenceKind: 'delivery' });
    expect(retrieved).not.toHaveProperty('projectId');
    expect(retrieved.notes).toHaveLength(1);
    expect(retrieved.notes[0].revision.content.lesson).toBe(changed.lesson);
    const token = (await readFile(credentials.agent, 'utf8')).trim();
    expect(second.diagnostics()).not.toContain(token);
    expect(second.diagnostics()).not.toContain(workspace);
  }, 30000);

  it('rejects unknown fields and unavailable reviewer tools without echoing input values', async () => {
    const { workspace, credentials } = await setup();
    const { client } = await connect(workspace, credentials.agent);
    const bad = await client.callTool({ name: 'memory_status', arguments: { 'never-echo-secret': 'sensitive-input', command: 'publish' } });
    expect(bad.isError).toBe(true);
    expect(JSON.stringify(bad)).not.toMatch(/never-echo-secret|sensitive-input/);
    const wrong = await client.callTool({ name: 'memory_draft_show', arguments: { candidateId: '../../private' } });
    expect(wrong.isError).toBe(true);
    expect(JSON.stringify(wrong)).not.toContain('../../private');
    await expect(client.callTool({ name: 'memory_publish', arguments: {} })).rejects.toThrow();
    expect((await call(client, 'memory_draft_show', { candidateId: 'missing' })).error?.code).toBe('not-found');
  });

  it('refuses invalid, foreign, reviewer and administrator credentials before MCP initialization', async () => {
    const first = await setup(); const other = await setup();
    const invalid = join(first.directory, 'invalid.token'); await writeFile(invalid, 'never-print-invalid-token');
    const oversized = join(first.directory, 'oversized.token'); await writeFile(oversized, 'x'.repeat(4097));
    for (const credentialFile of [invalid, oversized, other.credentials.agent, first.credentials.reviewer, first.credentials.administrator]) {
      const transport = new StdioClientTransport({ command: process.execPath, args: [entry, '--workspace', first.workspace, '--credential-file', credentialFile], stderr: 'pipe' });
      let diagnostics = ''; transport.stderr?.on('data', chunk => { diagnostics += String(chunk); });
      const client = new Client({ name: 'unauthorized-test', version: '1.0.0' }); clients.push(client);
      await expect(client.connect(transport)).rejects.toThrow();
      expect(diagnostics).toContain('could not start');
      expect(diagnostics).not.toContain(first.workspace);
      expect(diagnostics).not.toContain('never-print-invalid-token');
      await client.close();
    }
  }, 30000);

  it('keeps help/errors off stdout and bounds oversized input without logging the input', async () => {
    const help = spawnSync(process.execPath, [entry, '--help'], { encoding: 'utf8', timeout: 10000 });
    expect(help.status).toBe(0); expect(help.stdout).toBe(''); expect(help.stderr).toContain('Usage:');
    const invalid = spawnSync(process.execPath, [entry, '--token', 'never-log-this'], { encoding: 'utf8', timeout: 10000 });
    expect(invalid.status).toBe(1); expect(invalid.stdout).toBe(''); expect(invalid.stderr).not.toContain('never-log-this');
    const { workspace, credentials } = await setup();
    const child = spawn(process.execPath, [entry, '--workspace', workspace, '--credential-file', credentials.agent]);
    let output = ''; let errors = '';
    child.stdout.on('data', chunk => { output += String(chunk); });
    child.stderr.on('data', chunk => { errors += String(chunk); });
    child.stdin.on('error', () => {});
    const exited = once(child, 'exit');
    child.stdin.end('never-log-oversized-input' + 'x'.repeat(1024 * 1024));
    await exited;
    expect(output).toBe(''); expect(errors).toContain('MCP transport error');
    expect(errors).not.toContain('never-log-oversized-input');
  }, 15000);

  it.each(['SIGINT', 'SIGTERM'] as const)('accepts credential environment configuration and closes on %s', async signal => {
    const { workspace, credentials } = await setup();
    const child = spawn(process.execPath, [entry, '--workspace', workspace], { env: { ...process.env, MEMNOTE_CREDENTIAL_FILE: credentials.agent } });
    let output = ''; child.stdout.on('data', chunk => { output += String(chunk); });
    const exited = once(child, 'exit');
    const ready = new Promise<void>(resolve => { child.stderr.on('data', chunk => { if (String(chunk).includes('Memory MCP ready.')) resolve(); }); });
    await ready;
    child.kill(signal);
    const [code] = await exited;
    expect(code).toBe(0); expect(output).toBe('');
    const next = await connect(workspace, credentials.agent);
    expect((await call(next.client, 'memory_status')).ok).toBe(true);
  }, 15000);
});
