import { mkdtemp, readFile, readdir, rm, stat, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, expect, it, vi } from 'vitest';
import { createResponsesRunner, taskFingerprint, type ResponsesRunnerOptions, type ResponsesOutputSchema } from '../../../src/adapters/responses/index.js';
import { digest, revisionDigest } from '../../../src/contracts/index.js';
import type { RunnerInvocation } from '../../../src/evaluation/index.js';
import { candidate, release, revision } from '../../contracts/fixtures.js';

const directories: string[] = [];
const task = { taskId: 'one', prompt: 'Return correct.', grade: (answer: string) => ({ quality: answer === 'correct' ? 1 : 0, criticalFailures: 0 }) };
const payload = () => ({ id: 'resp_fixture', model: 'fixture-model', status: 'completed', error: null, incomplete_details: null, output: [{ type: 'reasoning', summary: [] }, { type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'correct', annotations: [] }] }], usage: { input_tokens: 12, output_tokens: 3, total_tokens: 15 } });
const respond = (value: unknown = payload()) => new Response(JSON.stringify(value), { status: 200, headers: { 'x-request-id': 'req_fixture' } });
async function setup(overrides: Partial<ResponsesRunnerOptions> = {}) {
  const artifactDirectory = await mkdtemp(join(tmpdir(), 'responses-fixture-')); directories.push(artifactDirectory);
  const transport = vi.fn<typeof fetch>(async () => respond());
  const options: ResponsesRunnerOptions = { model: 'fixture-model', instructions: 'Answer directly.', tasks: [task], candidate, current: { release, revisions: [revision] }, artifactDirectory, simulated: true, budget: { maxRequests: 4, maxOutputTokens: 100 }, transport, ...overrides };
  const runner = await createResponsesRunner(options);
  const invocation: RunnerInvocation = { invocationId: 'one', planDigest: digest('plan'), ...taskFingerprint(task), repeat: 0, condition: 'no-memory', releaseId: null, candidateDigest: null, runner: runner.identity, simulated: options.simulated, captureEnabled: false, isolatedSession: true };
  return { artifactDirectory, transport, options, runner, invocation };
}
async function observation(f: Awaited<ReturnType<typeof setup>>, id = 'one') { return JSON.parse(await readFile(join(f.artifactDirectory, `${digest(id)}.json`), 'utf8')); }
afterEach(async () => { vi.unstubAllGlobals(); for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true }); });

it('freezes no-tools configuration, parses runtime identity/usage and records private honest observations', async () => {
  const f = await setup();
  expect(await f.runner.run(f.invocation)).toMatchObject({ quality: 1, tokens: 15, toolCalls: 0, costUsd: null });
  const [endpoint, request] = f.transport.mock.calls[0]!;
  expect(endpoint).toBe('https://api.openai.com/v1/responses');
  expect(request).toMatchObject({ method: 'POST', redirect: 'error' });
  expect(JSON.parse(request!.body as string)).toMatchObject({ store: false, background: false, stream: false, service_tier: 'default', tools: [], tool_choice: 'none', max_output_tokens: 100 });
  expect((await observation(f)).requestDigest).toBe(digest(request!.body as string));
  expect(await observation(f)).toMatchObject({ planDigest: f.invocation.planDigest, condition: 'no-memory', repeat: 0, graderDigest: f.invocation.graderDigest, taskOrigin: { kind: 'unknown' }, responseOrigin: 'scripted-fixture' });
  expect(request!.body).not.toContain('quality'); expect(request!.body).not.toContain('previous_response_id');
  expect(await observation(f)).toMatchObject({ responseId: 'resp_fixture', requestId: 'req_fixture', requestedModel: 'fixture-model', observedModel: 'fixture-model', accepted: true, answer: 'correct', costUsd: null });
  expect((await stat(f.artifactDirectory)).mode & 0o777).toBe(0o700);
  expect((await stat(join(f.artifactDirectory, `${digest('one')}.json`))).mode & 0o777).toBe(0o600);
  expect(() => Object.assign(f.runner.identity, { model: 'forged' })).toThrow();
});
it.each(['missing', 'mismatch', 'incomplete', 'failed', 'refusal', 'tool', 'malformed'])('refuses %s output and retains sanitized observation', async kind => {
  const value: any = payload();
  if (kind === 'missing') delete value.model;
  if (kind === 'mismatch') value.model = 'different-model';
  if (kind === 'incomplete' || kind === 'failed') value.status = kind;
  if (kind === 'refusal') value.output[1].content = [{ type: 'refusal', refusal: 'private refusal detail' }];
  if (kind === 'tool') value.output.push({ type: 'function_call', name: 'unapproved' });
  const f = await setup({ transport: async () => kind === 'malformed' ? new Response('not-json private detail') : respond(value) });
  await expect(f.runner.run(f.invocation)).rejects.toThrow();
  expect(await observation(f)).toMatchObject({ accepted: false, costUsd: null });
  expect(JSON.stringify(await observation(f))).not.toContain('private');
});
it('requires real execution, budget confirmation and credential, and synthetic transport before any network', async () => {
  const network = vi.fn<typeof fetch>(); vi.stubGlobal('fetch', network);
  const f = await setup();
  for (const gates of [{}, { allowRealExecution: true }, { allowRealExecution: true, budgetConfirmed: true }]) await expect(createResponsesRunner({ ...f.options, simulated: false, transport: undefined, ...gates })).rejects.toThrow('requires explicit');
  await expect(createResponsesRunner({ ...f.options, transport: undefined })).rejects.toThrow('explicit fixture');
  await expect(createResponsesRunner({ ...f.options, simulated: false, allowRealExecution: true, budgetConfirmed: true, apiKey: 'fixture-key' })).rejects.toThrow('only permitted');
  expect(network).not.toHaveBeenCalled();
});
it('real-gate protocol with stubbed fetch never persists credentials, headers or raw errors', async () => {
  const secret = 'fixture-secret-credential';
  const network = vi.fn<typeof fetch>(async () => respond({ ...payload(), output: [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: secret }] }] })); vi.stubGlobal('fetch', network);
  const f = await setup({ simulated: false, transport: undefined, allowRealExecution: true, budgetConfirmed: true, apiKey: secret });
  expect(await f.runner.run(f.invocation)).toMatchObject({ responseOrigin: 'real-agent-run', taskOrigin: { kind: 'unknown' } });
  expect(network.mock.calls[0]![1]!.headers).toMatchObject({ authorization: `Bearer ${secret}` });
  expect(await observation(f)).toMatchObject({ answer: '[REDACTED]', responseOrigin: 'real-agent-run' });
  network.mockRejectedValueOnce(new Error(`transport secret ${secret}`));
  await expect(f.runner.run({ ...f.invocation, invocationId: 'two' })).rejects.toThrow('protocol or transport failed');
  for (const file of await readdir(f.artifactDirectory)) if (file.endsWith('.json')) expect(await readFile(join(f.artifactDirectory, file), 'utf8')).not.toContain(secret);
});
it('binds all memory conditions and task/grader/config before consuming an attempt', async () => {
  const f = await setup();
  for (const bad of [{ inputDigest: digest('changed') }, { graderDigest: digest('changed') }, { condition: 'candidate', candidateDigest: digest('wrong') }, { condition: 'current', releaseId: 'wrong' }, { releaseId: release.releaseId }, { runner: { ...f.runner.identity, model: 'forged' } }]) await expect(f.runner.run({ ...f.invocation, ...bad } as RunnerInvocation)).rejects.toThrow();
  expect(f.transport).not.toHaveBeenCalled();
  await f.runner.run({ ...f.invocation, condition: 'candidate', candidateDigest: digest(candidate) });
  expect(f.transport.mock.calls[0]![1]!.body).toContain(candidate.revisions[0]!.content.lesson);
  await f.runner.run({ ...f.invocation, invocationId: 'current', condition: 'current', releaseId: release.releaseId });
});
it('keeps a durable budget across recreation and changed task sets, never retries failures or reused IDs', async () => {
  const f = await setup({ budget: { maxRequests: 2, maxOutputTokens: 10 } });
  await f.runner.run(f.invocation);
  const next = await createResponsesRunner({ ...f.options, tasks: [task, { ...task, taskId: 'another' }] });
  await expect(next.run(f.invocation)).rejects.toThrow('already attempted');
  await next.run({ ...f.invocation, invocationId: 'two' });
  await expect(next.run({ ...f.invocation, invocationId: 'three' })).rejects.toThrow('budget exhausted');
  expect(f.transport).toHaveBeenCalledTimes(2);
  const different = await createResponsesRunner({ ...f.options, budget: { maxRequests: 3, maxOutputTokens: 10 } });
  await expect(different.run({ ...f.invocation, invocationId: 'four', runner: different.identity })).rejects.toThrow('configuration mismatch');
});
it('reserves atomically across concurrent instances and fails closed on an abandoned lock', async () => {
  const f = await setup({ budget: { maxRequests: 1, maxOutputTokens: 10 } });
  const next = await createResponsesRunner(f.options);
  const outcomes = await Promise.allSettled([f.runner.run(f.invocation), next.run({ ...f.invocation, invocationId: 'other' })]);
  expect(outcomes.filter(outcome => outcome.status === 'fulfilled')).toHaveLength(1); expect(f.transport).toHaveBeenCalledTimes(1);
  await mkdir(join(f.artifactDirectory, '.budget-lock'));
  await expect(next.run({ ...f.invocation, invocationId: 'third' })).rejects.toThrow('budget locked');
});
it('charges failed attempts and does not retry after process recreation', async () => {
  const transport = vi.fn<typeof fetch>(async () => new Response('private error body', { status: 429 }));
  const f = await setup({ transport });
  await expect(f.runner.run(f.invocation)).rejects.toThrow('request rejected');
  const next = await createResponsesRunner(f.options);
  await expect(next.run(f.invocation)).rejects.toThrow('already attempted');
  expect(transport).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(await observation(f))).not.toContain('private error');
});
it('bounds fetch and body-read timeouts even when a fixture ignores cancellation', async () => {
  for (const transport of [async () => new Promise<Response>(() => {}), async () => new Response(new ReadableStream({ start() {} }))]) {
    const f = await setup({ timeoutMs: 15, transport });
    await expect(f.runner.run(f.invocation)).rejects.toThrow('timed out');
    expect(await observation(f)).toMatchObject({ accepted: false, failure: 'Responses execution timed out' });
  }
});
it('bounds body size and user cancellation without leaking transport exceptions', async () => {
  const large = await setup({ transport: async () => new Response('x'.repeat(1024 * 1024 + 1)) });
  await expect(large.runner.run(large.invocation)).rejects.toThrow('body exceeds');
  const f = await setup({ transport: async () => new Promise<Response>(() => {}) });
  const controller = new AbortController(); const pending = f.runner.run(f.invocation, controller.signal);
  setTimeout(() => controller.abort(), 20);
  await expect(pending).rejects.toThrow('aborted');
  const before = await setup(); const stopped = new AbortController(); stopped.abort();
  await expect(before.runner.run(before.invocation, stopped.signal)).rejects.toThrow('aborted'); expect(before.transport).not.toHaveBeenCalled();
});
it('validates configuration, snapshots options, and sanitizes grader exceptions', async () => {
  const f = await setup();
  for (const change of [{ timeoutMs: 900001 }, { budget: { maxRequests: 0, maxOutputTokens: 1 } }, { instructions: 'x'.repeat(300000) }, { tasks: [task, task] }]) await expect(createResponsesRunner({ ...f.options, ...change })).rejects.toThrow();
  f.options.model = 'changed'; f.options.budget.maxRequests = 999;
  await f.runner.run(f.invocation); expect(f.transport.mock.calls[0]![1]!.body).toContain('fixture-model');
  const gradeTask = { ...task, grade: () => { throw new Error('private grader exception'); } };
  const bad = await setup({ tasks: [gradeTask] });
  await expect(bad.runner.run({ ...bad.invocation, ...taskFingerprint(gradeTask) })).rejects.toThrow('protocol or transport failed');
  expect(JSON.stringify(await observation(bad))).not.toContain('private grader');
});

it('retains unavailable usage honestly and rejects an output-token budget violation', async () => {
  const missing = await setup({ transport: async () => respond({ ...payload(), usage: null, service_tier: 'default' }) });
  expect(await missing.runner.run(missing.invocation)).toMatchObject({ tokens: null, costUsd: null });
  expect(await observation(missing)).toMatchObject({ serviceTier: 'default' });
  const exceeded = await setup({ budget: { maxRequests: 1, maxOutputTokens: 2 } });
  await expect(exceeded.runner.run(exceeded.invocation)).rejects.toThrow('output-token budget exceeded');
  expect(await observation(exceeded)).toMatchObject({ tokens: 15, accepted: false });
});
it('rejects an oversized actual request before reserving or calling the transport', async () => {
  const many = { ...candidate, revisions: Array.from({ length: 40 }, (_, i) => { const { revisionId: _revisionId, ...base } = candidate.revisions[0]!; const next = { ...base, content: { ...base.content, noteId: `oversized_${i}`, lesson: 'x'.repeat(32000) } }; return { ...next, revisionId: revisionDigest(next) }; }) };
  const f = await setup({ candidate: many });
  await expect(f.runner.run({ ...f.invocation, condition: 'candidate', candidateDigest: digest(many) })).rejects.toThrow('request exceeds limit');
  expect(f.transport).not.toHaveBeenCalled();
  expect(await readdir(f.artifactDirectory)).toEqual([]);
});

it('snapshots invocation and nested runner before awaiting reservation or transport', async () => {
  let finish!: (response: Response) => void;
  let entered!: () => void;
  const pendingResponse = new Promise<Response>(resolve => { finish = resolve; });
  const transportEntered = new Promise<void>(resolve => { entered = resolve; });
  const f = await setup({ transport: async () => { entered(); return pendingResponse; } });
  const caller = structuredClone(f.invocation);
  const expected = structuredClone(caller);
  const pending = f.runner.run(caller);
  // This mutation occurs while durable reservation is pending, before transport.
  caller.taskId = 'mutated_task'; caller.inputDigest = digest('mutated_input'); caller.repeat = 99;
  caller.invocationId = 'mutated_invocation'; caller.condition = 'candidate'; caller.candidateDigest = digest('mutated_candidate');
  caller.runner.model = 'mutated_model';
  await transportEntered;
  // A second mutation during the network wait cannot alter metadata either.
  caller.graderDigest = digest('mutated_grader'); caller.planDigest = digest('mutated_plan'); caller.runner.adapter = 'mutated_adapter';
  finish(respond());
  const measurement = await pending;
  expect(measurement).toMatchObject({ taskId: expected.taskId, inputDigest: expected.inputDigest, repeat: expected.repeat, condition: expected.condition, candidateDigest: null, runner: expected.runner });
  expect(await observation(f)).toMatchObject({ invocationId: expected.invocationId, planDigest: expected.planDigest, graderDigest: expected.graderDigest, condition: expected.condition, repeat: expected.repeat, inputDigest: expected.inputDigest, requestedModel: expected.runner.model });
  expect(await readdir(f.artifactDirectory)).not.toContain(`${digest('mutated_invocation')}.json`);
  const attempt = JSON.parse(await readFile(join(f.artifactDirectory, 'attempts', `${digest(expected.invocationId)}.json`), 'utf8'));
  expect(attempt).toMatchObject({ invocationIdDigest: digest(expected.invocationId), planDigest: expected.planDigest, graderDigest: expected.graderDigest, inputDigest: expected.inputDigest, condition: expected.condition });
});

it('rejects synthetic credentials and global fetch fixtures before network or artifact creation', async () => {
  const f = await setup();
  const network = vi.fn<typeof fetch>(async () => respond()); vi.stubGlobal('fetch', network);
  for (const apiKey of ['fixture-secret', '']) await expect(createResponsesRunner({ ...f.options, apiKey })).rejects.toThrow('must not receive a credential');
  await expect(createResponsesRunner({ ...f.options, transport: globalThis.fetch })).rejects.toThrow('not global fetch');
  expect(network).not.toHaveBeenCalled(); expect(f.transport).not.toHaveBeenCalled();
  expect(await readdir(f.artifactDirectory)).toEqual([]);
  await f.runner.run(f.invocation);
  expect(f.transport.mock.calls[0]![1]!.headers).not.toHaveProperty('authorization');
});

const numberSchema = (): ResponsesOutputSchema => ({ type: 'object', properties: { value: { type: 'number' } }, required: ['value'], additionalProperties: false });
const jsonAnswer = (answer: string) => respond({ ...payload(), output: [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: answer }] }] });
it('serializes strict schemas and snapshots the complete task map before the first await', async () => {
  const schemas = { one: numberSchema(), future_task: numberSchema() };
  const original = structuredClone(schemas);
  const f = await setup();
  f.transport.mockImplementation(async () => jsonAnswer('{"value":9}'));
  const creating = createResponsesRunner({ ...f.options, outputSchemas: schemas });
  schemas.one.properties.value = { type: 'string', enum: ['mutated'] };
  schemas.future_task.required.push('mutated');
  const runner = await creating;
  await runner.run({ ...f.invocation, runner: runner.identity });
  const request = JSON.parse(f.transport.mock.calls[0]![1]!.body as string);
  expect(request.text).toEqual({ format: { type: 'json_schema', name: 'memnote_task_output', strict: true, schema: original.one } });
  expect((await observation(f)).controls.outputSchemas).toEqual(original);
  const changed = await createResponsesRunner({ ...f.options, outputSchemas: { ...original, future_task: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'], additionalProperties: false } } });
  expect(changed.identity).not.toEqual(runner.identity);
  await expect(changed.run({ ...f.invocation, invocationId: 'changed_schema', runner: changed.identity })).rejects.toThrow('configuration mismatch');
});
it.each(['```json\n{"value":7}\n```', '{"value":"7"}', '{"value":7,"extra":true}', '{}', '[]', 'not-json private detail'])('rejects invalid structured output without repair: %s', async answer => {
  const f = await setup({ outputSchemas: { one: numberSchema() }, transport: async () => jsonAnswer(answer) });
  await expect(f.runner.run(f.invocation)).rejects.toThrow('Responses output does not match frozen schema');
  expect(await observation(f)).toMatchObject({ accepted: false, failure: 'Responses output does not match frozen schema' });
});
it('enforces string enums locally while preserving number answers unconstrained by expected values', async () => {
  const schema: ResponsesOutputSchema = { type: 'object', properties: { base: { type: 'string', enum: ['module', 'cwd'] }, path: { type: 'string' } }, required: ['base', 'path'], additionalProperties: false };
  const f = await setup({ outputSchemas: { one: schema }, transport: async () => jsonAnswer('{"base":"unknown","path":"anything"}') });
  await expect(f.runner.run(f.invocation)).rejects.toThrow('does not match frozen schema');
  const number = await setup({ outputSchemas: { one: numberSchema() }, transport: async () => jsonAnswer('{"value":123}') });
  expect(await number.runner.run(number.invocation)).toMatchObject({ quality: 0 });
});
it('rejects malformed or incomplete schema configuration before creating attempts', async () => {
  const f = await setup();
  const invalid = [null, {}, { another: numberSchema() }, { one: { ...numberSchema(), additionalProperties: true } }, { one: { ...numberSchema(), required: [] } }, { one: { ...numberSchema(), required: ['value', 'value'] } }, { one: { ...numberSchema(), properties: { value: { type: 'number', const: 7 } } } }, { one: { ...numberSchema(), properties: { value: { type: 'string', enum: [] } } } }, { one: { ...numberSchema(), properties: { value: { type: 'array' } } } }];
  for (const outputSchemas of invalid) await expect(createResponsesRunner({ ...f.options, outputSchemas } as ResponsesRunnerOptions)).rejects.toThrow(/schema/);
  expect(f.transport).not.toHaveBeenCalled(); expect(await readdir(f.artifactDirectory)).toEqual([]);
});

it('describes the exact runner identity without credentials, filesystem artifacts or network', async () => {
  const { describeResponsesRunner } = await import('../../../src/adapters/responses/index.js');
  const f = await setup(); const network = vi.fn(); vi.stubGlobal('fetch', network);
  const identity = describeResponsesRunner({ model: f.options.model, instructions: f.options.instructions, tasks: f.options.tasks, simulated: true, budget: f.options.budget });
  expect(identity).toEqual(f.runner.identity);
  expect(await readdir(f.artifactDirectory)).toEqual([]); expect(network).not.toHaveBeenCalled();
  expect(() => describeResponsesRunner({ ...f.options, budget: { maxRequests: 0, maxOutputTokens: 10 } })).toThrow();
});
