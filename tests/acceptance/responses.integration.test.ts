import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, expect, it, vi } from 'vitest';
import { fixtures, responseFormats } from '../../src/acceptance/scenario.js';
import { acceptanceArguments } from '../../src/acceptance/arguments.js';
import { prepare, capture, run, inspect } from '../../src/acceptance/index.js';
import { createResponsesRunner, type ResponsesRunnerOptions } from '../../src/adapters/responses/index.js';
const roots: string[] = [];
async function directory() { const root = await mkdtemp(join(tmpdir(), 'w32-')); roots.push(root); return join(root, 'experiment'); }
const originalKey = process.env.OPENAI_API_KEY;
afterEach(async () => { vi.unstubAllGlobals(); if (originalKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = originalKey; await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });
it('CLI validates explicit adapter budgets and never echoes secret arguments', () => {
  const base = ['prepare', '--directory', '/tmp/not-created', '--model', 'fixture', '--adapter', 'responses'];
  for (const extra of [[], ['--max-api-requests', '1'], ['--max-api-requests', 'Infinity', '--max-output-tokens', '20'], ['--max-api-requests', '81', '--max-output-tokens', '20'], ['--max-api-requests', '1', '--max-output-tokens', '0']]) expect(() => acceptanceArguments([...base, ...extra])).toThrow('Responses requires');
  expect(acceptanceArguments([...base, '--max-api-requests', '2', '--max-output-tokens', '500']).values.adapter).toBe('responses');
  expect(() => acceptanceArguments(['prepare', '--directory', '/tmp/x', '--model', 'x', '--adapter', 'invalid'])).toThrow('valid backend/adapter');
  expect(() => acceptanceArguments(['capture', '--directory', '/tmp/x', '--adapter', 'responses'])).toThrow('not valid');
  try { acceptanceArguments([...base, '--api-key', 'secret-must-not-appear']); throw new Error('Expected failure'); } catch (error) { expect(String(error)).not.toContain('secret-must-not-appear'); }
});
it('prepares and inspects without credentials; real capture requires both gates before reading key or fetching', async () => {
  delete process.env.OPENAI_API_KEY;
  const transport = vi.fn(() => { throw new Error('No network authorized'); }); vi.stubGlobal('fetch', transport);
  const dir = await directory();
  const prepared = await prepare({ directory: dir, backend: 'sqlite', model: 'fixture-model', adapter: 'responses', apiBudget: { maxRequests: 2, maxOutputTokens: 500 } });
  expect(prepared.modelCalls).toBe(0); expect((await inspect(dir)).adapter).toBe('responses');
  const originalEnvironment = process.env; let keyReads = 0;
  process.env = new Proxy(originalEnvironment, { get(target, key) { if (key === 'OPENAI_API_KEY') keyReads++; return target[key as string]; } });
  try {
    await expect(capture(dir)).rejects.toThrow('--allow-real and --confirm-budget');
    await expect(capture(dir, true)).rejects.toThrow('--allow-real and --confirm-budget');
    await expect(capture(dir, false, undefined, { budgetConfirmed: true })).rejects.toThrow('--allow-real and --confirm-budget');
    expect(keyReads).toBe(0);
    await expect(capture(dir, true, undefined, { budgetConfirmed: true })).rejects.toThrow('OPENAI_API_KEY');
    expect(keyReads).toBe(1);
  } finally { process.env = originalEnvironment; }
  expect(transport).not.toHaveBeenCalled();
  expect((await inspect(dir)).state.capture).toBe('unattempted');
});
it('routes synthetic Responses capture and evaluation through one shared request budget with distinct report', async () => {
  const dir = await directory(); let requests = 0; const seen: ResponsesRunnerOptions[] = [];
  const transport: typeof fetch = async (_url, init) => {
    requests++; const body = JSON.parse(init!.body as string);
    expect(body.max_output_tokens).toBe(500);
    const answer = requests === 1 ? { title: 'Fixture convention', experience: 'Constructed training incident', lesson: 'Use module-relative test fixtures; exclude caller runtime input.' } : body.text.format.schema.properties.value ? { value: 0 } : { base: 'cwd', path: 'incorrect' };
    return new Response(JSON.stringify({ id: 'synthetic_response', model: body.model, status: 'completed', output: [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: JSON.stringify(answer) }] }], usage: { input_tokens: 10, output_tokens: 20 } }));
  };
  const execution = { transport, responsesFactory: async (options: ResponsesRunnerOptions) => { seen.push(options); return createResponsesRunner(options); } };
  await prepare({ directory: dir, backend: 'sqlite', model: 'fixture-model', adapter: 'responses', simulated: true, apiBudget: { maxRequests: 2, maxOutputTokens: 500 } });
  const captured = await capture(dir, false, undefined, execution);
  expect(captured.state.capture).toBe('ready');
  const result = await run(dir, join(dir, 'workspace/credentials/reviewer.token'), false, undefined, execution);
  expect(requests).toBe(2); expect(seen).toHaveLength(2);
  expect(seen[0]!.artifactDirectory).toBe(seen[1]!.artifactDirectory);
  expect(seen[0]!.apiKey).toBeUndefined(); expect(seen[1]!.candidate).toBeDefined();
  expect(result.experiment).toContain('not Codex hook/runtime proof');
  expect(result.apiBudget).toEqual({ maxRequests: 2, maxOutputTokens: 500 });
  expect((result.state.evaluation as any).report.eligibleForApproval).toBe(false);
  expect((result.state.evaluation as any).report.measurements).toHaveLength(1);
  const manifest = await readFile(join(dir, 'frozen.json'), 'utf8'); expect(manifest).not.toContain('apiKey');
});

it('runs synthetic capture and all 72 cells with answer-neutral per-task schemas and one frozen identity', async () => {
  const dir = await directory(); const seen: ResponsesRunnerOptions[] = []; const identities: unknown[] = []; const counts = new Map<string, number>();
  const transport: typeof fetch = async (_url, init) => {
    const body = JSON.parse(init!.body as string);
    const envelope = JSON.parse(body.input.slice(body.input.indexOf('\n') + 1));
    const fixture = fixtures.find(item => item.prompt === envelope.task);
    const taskId = fixture?.taskId ?? 'training_capture';
    counts.set(taskId, (counts.get(taskId) ?? 0) + 1);
    expect(body.text).toEqual({ format: { type: 'json_schema', name: 'memnote_task_output', strict: true, schema: responseFormats[taskId] } });
    const answer = fixture ? fixture.expected : { title: 'Fixture convention', experience: 'Constructed training incident', lesson: 'Resolve project fixtures from the test module; exclude caller input.' };
    return new Response(JSON.stringify({ id: 'synthetic_response', model: body.model, status: 'completed', output: [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: JSON.stringify(answer) }] }], usage: { input_tokens: 10, output_tokens: 20 } }));
  };
  const execution = { transport, responsesFactory: async (options: ResponsesRunnerOptions) => { seen.push(options); const runner = await createResponsesRunner(options); identities.push(runner.identity); return runner; } };
  await prepare({ directory: dir, backend: 'sqlite', model: 'fixture-model', adapter: 'responses', simulated: true, apiBudget: { maxRequests: 73, maxOutputTokens: 500 } });
  expect((await capture(dir, false, undefined, execution)).state.capture).toBe('ready');
  const result = await run(dir, join(dir, 'workspace/credentials/reviewer.token'), false, undefined, execution);
  expect(result.state.invocations).toBe(73);
  expect((result.state.evaluation as any).report.measurements).toHaveLength(72);
  expect((result.state.evaluation as any).report.eligibleForApproval).toBe(false);
  expect(counts.get('training_capture')).toBe(1);
  for (const fixture of fixtures) expect(counts.get(fixture.taskId)).toBe(6);
  expect(seen).toHaveLength(2); expect(identities[0]).toEqual(identities[1]);
  for (const options of seen) expect(options.outputSchemas).toEqual(responseFormats);
  const manifest = JSON.parse(await readFile(join(dir, 'frozen.json'), 'utf8'));
  expect(manifest.payload.responseFormats).toEqual(responseFormats);
  expect(responseFormats.irrelevant_control!.properties).toEqual({ value: { type: 'number' } });
  for (const schema of Object.values(responseFormats)) expect(JSON.stringify(schema)).not.toMatch(/_samples|case\.json|const|expected/);
}, 60000);
