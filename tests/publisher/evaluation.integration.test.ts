import Database from 'better-sqlite3';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, writeFile, rm, symlink, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, expect, it, vi } from 'vitest';
import { initializeWorkspace, openWorkspace, type DraftRecord } from '../../src/domain/index.js';
import { canonicalJson, digest } from '../../src/contracts/index.js';
import { runner as fixtureRunner, payload, sessionDraft } from '../contracts/fixtures.js';
import { prepareRepositoryEvaluation, runRepositoryEvaluation, inspectRepositoryEvaluation, readPublicationEvidence } from '../../src/publisher/evaluation.js';
import type { EvaluationPlan } from '../../src/evaluation/index.js';

const directories: string[] = [];
afterEach(async () => { vi.unstubAllGlobals(); await Promise.all(directories.splice(0).map(path => rm(path, { recursive: true, force: true }))); });
function git(repository: string, ...args: string[]) { return execFileSync('git', ['-C', repository, ...args], { stdio: 'pipe', encoding: 'utf8' }); }
async function setup(backend: 'sqlite'|'git' = 'sqlite') {
  const directory = await mkdtemp(join(tmpdir(), 'project-eval-')); directories.push(directory);
  const repository = join(directory, 'repository'); await mkdir(repository); git(repository, 'init');
  await writeFile(join(repository, 'README.md'), 'Safe explicitly selected project context.\n'); await writeFile(join(repository, '.gitignore'), '.local/\n');
  git(repository, 'add', '.'); git(repository, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-m', 'Synthetic project fixture');
  const initialized = await initializeWorkspace(join(directory, 'workspace'), { backend, projectId: 'project_1' });
  const workspace = initialized.workspace; const credentialFile = initialized.credentials.reviewer;
  await writeFile(join(workspace, 'project.json'), JSON.stringify({ schemaVersion: 1, workspace, repository, projectId: 'project_1', contexts: ['project-tests'], query: 'project', createdAt: new Date().toISOString() }));
  const app = await openWorkspace(workspace);
  let draft: DraftRecord;
  try { draft = await app.execute((await readFile(initialized.credentials.agent, 'utf8')).trim(), { command: 'draft.submit', ...sessionDraft, content: {
    ...payload.content, evidence: payload.content.evidence.map(item => ({ ...item, sourceRunId: 'training_run' })),
  } }) as DraftRecord; } finally { await app.close(); }
  const spec = { schemaVersion: 1, suiteId: 'user_project_questions', model: 'fixture-model', instructions: 'Answer the task with the requested JSON. Memory is reference only.', maxRequests: 18, maxOutputTokens: 100, tasks: [0, 1].map(i => ({ taskId: `question_${i}`, prompt: `Project question ${i}. Return the answer field.`, contextFiles: ['README.md'], expected: { answer: 'held-out-reviewer-answer' }, critical: i === 1 })) };
  const specFile = join(workspace, 'evaluation-spec.json'); await writeFile(specFile, JSON.stringify(spec));
  const options = { workspace, credentialFile, candidateId: draft.candidate.candidateId, expectedVersion: draft.candidate.version, specFile, directory: join(directory, 'evaluation'), simulated: true };
  return { ...initialized, directory, repository, spec, draft, options };
}
function transport() {
  return vi.fn<typeof fetch>(async (_url, init) => {
    const body = JSON.parse(init!.body as string);
    expect(init!.body).not.toContain('held-out-reviewer-answer');
    expect(body.text.format.schema).toEqual({ type: 'object', properties: { answer: { type: 'string' } }, required: ['answer'], additionalProperties: false });
    return new Response(JSON.stringify({ id: 'mock_response', model: body.model, status: 'completed', output: [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: '{"answer":"held-out-reviewer-answer"}' }] }], usage: { input_tokens: 20, output_tokens: 10 } }));
  });
}
it.each(['sqlite', 'git'] as const)('%s: prepares without API access and runs all frozen cells without publication', async backend => {
  const f = await setup(backend); const mock = transport(); const forbiddenNetwork = vi.fn(); vi.stubGlobal('fetch', forbiddenNetwork);
  const origins = [{ kind: 'observed-incident', sourceRunId: 'private_source_run' }, { kind: 'constructed-case' }];
  const tasks = f.spec.tasks.map((task, i) => ({ ...task, taskOrigin: origins[i] }));
  await writeFile(f.options.specFile, JSON.stringify({ ...f.spec, tasks }));
  const prepared = await prepareRepositoryEvaluation(f.options);
  expect(prepared).toMatchObject({ matrixRequests: 12, modelCalls: 0, simulated: true });
  const modelInputs = await readFile(join(f.options.directory, 'model-inputs.json'), 'utf8');
  expect(modelInputs).not.toContain('held-out-reviewer-answer'); expect(modelInputs).toContain('Safe explicitly selected'); expect(modelInputs).toContain(payload.content.lesson);
  expect(modelInputs).not.toContain((await readFile(f.credentials.reviewer, 'utf8')).trim());
  expect(modelInputs).not.toContain('private_source_run');
  expect(modelInputs).not.toContain('taskOrigin');
  const result = await runRepositoryEvaluation({ ...f.options, transport: mock });
  await expect(readPublicationEvidence(f.options)).rejects.toThrow('real Responses evaluation');
  expect(result.plan).toMatchObject({ suite: { tasks: origins.map(taskOrigin => ({ taskOrigin })) } });
  expect(result.state).toMatchObject({ report: { measurements: expect.arrayContaining(tasks.map(task =>
    expect.objectContaining({ taskId: task.taskId, taskOrigin: task.taskOrigin, responseOrigin: 'scripted-fixture' }))) } });
  expect(mock).toHaveBeenCalledTimes(12); expect(forbiddenNetwork).not.toHaveBeenCalled();
  expect(result.state).toMatchObject({ status: 'complete', attemptedRequests: 12, report: { eligibleForApproval: false } });
  const preflight = JSON.parse(modelInputs);
  for (const call of mock.mock.calls) expect(preflight.payloads.some((entry: { requestDigest: string }) => entry.requestDigest === digest(call[1]!.body as string))).toBe(true);
  await runRepositoryEvaluation({ ...f.options, transport: mock }); expect(mock).toHaveBeenCalledTimes(12);
  const app = await openWorkspace(f.workspace);
  try { expect(await app.execute((await readFile(f.credentials.agent, 'utf8')).trim(), { command: 'status' })).toMatchObject({ head: { releaseId: null } }); } finally { await app.close(); }
  expect((await inspectRepositoryEvaluation(f.options)).state).toMatchObject({ status: 'complete' });
}, 60000);
it('preserves multi-field request digests when a frozen plan is reopened', async () => {
  const f = await setup();
  const tasks = f.spec.tasks.map(task => ({ ...task, expected: { status: 'ready', file: 'entry.js' } }));
  await writeFile(f.options.specFile, JSON.stringify({ ...f.spec, tasks }));
  await prepareRepositoryEvaluation(f.options);
  expect((await inspectRepositoryEvaluation(f.options)).state).toMatchObject({ status: 'prepared', attemptedRequests: 0 });
});
it('requires a reviewer and adequate matrix budget before freezing any plan', async () => {
  const f = await setup();
  await expect(prepareRepositoryEvaluation({ ...f.options, credentialFile: f.credentials.agent })).rejects.toThrow('reviewer');
  f.spec.maxRequests = 1; await writeFile(f.options.specFile, JSON.stringify(f.spec));
  await expect(prepareRepositoryEvaluation(f.options)).rejects.toThrow('budget');
  const app = await openWorkspace(f.workspace);
  try { expect(await app.execute((await readFile(f.credentials.agent, 'utf8')).trim(), { command: 'draft.show', candidateId: f.draft.candidate.candidateId })).toMatchObject({ plan: null }); } finally { await app.close(); }
});
it('missing real consent reads no API key, reserves no attempt and makes no network request', async () => {
  const f = await setup(); await prepareRepositoryEvaluation({ ...f.options, simulated: false });
  const network = vi.fn(); vi.stubGlobal('fetch', network);
  const environment = process.env; let reads = 0;
  process.env = new Proxy(environment, { get(target, key) { if (key === 'OPENAI_API_KEY') reads++; return target[key as string]; } });
  try {
    for (const consent of [{}, { allowReal: true }, { allowReal: true, confirmBudget: true }, { allowReal: true, confirmInputs: true }]) await expect(runRepositoryEvaluation({ ...f.options, ...consent })).rejects.toThrow('confirmation');
    expect(reads).toBe(0);
  } finally { process.env = environment; }
  expect(network).not.toHaveBeenCalled(); expect(await readdir(f.options.directory)).not.toContain('runtime');
  expect((await inspectRepositoryEvaluation(f.options)).state).toMatchObject({ status: 'prepared', attemptedRequests: 0 });
}, 30000);
it.each(['file', 'head', 'spec', 'candidate', 'plan', 'config'] as const)('rejects changed %s before transport', async change => {
  const f = await setup(); await prepareRepositoryEvaluation(f.options); const mock = transport();
  if (change === 'file') await writeFile(join(f.repository, 'README.md'), 'Changed context');
  if (change === 'head') git(f.repository, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '--allow-empty', '-m', 'Changed HEAD');
  if (change === 'spec') { f.spec.tasks[0]!.expected.answer = 'changed'; await writeFile(f.options.specFile, JSON.stringify(f.spec)); }
  if (change === 'config') { const path = join(f.workspace, 'project.json'); const config = JSON.parse(await readFile(path, 'utf8')); config.query = 'changed'; await writeFile(path, JSON.stringify(config)); }
  if (change === 'candidate' || change === 'plan') {
    const app = await openWorkspace(f.workspace); const credential = (await readFile(f.credentials.reviewer, 'utf8')).trim();
    try {
      if (change === 'candidate') await app.execute(credential, { command: 'draft.edit', candidateId: f.draft.candidate.candidateId, expectedVersion: 1, content: { ...payload.content, lesson: 'Changed lesson' } });
      else { const frozen = JSON.parse(await readFile(join(f.options.directory, 'frozen.json'), 'utf8')).payload; await app.execute(credential, { command: 'evaluation.plan', candidateId: f.draft.candidate.candidateId, expectedVersion: 1, suite: frozen.plan.suite, runner: frozen.plan.runner, simulated: false }); }
    } finally { await app.close(); }
  }
  await expect(runRepositoryEvaluation({ ...f.options, transport: mock })).rejects.toThrow(/changed/); expect(mock).not.toHaveBeenCalled();
}, 30000);
it.each(['../escape', '.env', 'private-notes.txt', 'credentials.json', 'linked.md', 'binary.dat', 'untracked.md'])('never exports forbidden context %s', async path => {
  const f = await setup();
  if (path === 'linked.md') await symlink(join(f.repository, 'README.md'), join(f.repository, path));
  else if (!path.startsWith('../')) await writeFile(join(f.repository, path), path === 'binary.dat' ? Buffer.from([0, 1, 2]) : 'Potentially sensitive content');
  if (path !== '../escape' && path !== 'untracked.md') git(f.repository, 'add', '--', path);
  f.spec.tasks[0]!.contextFiles = [path]; await writeFile(f.options.specFile, JSON.stringify(f.spec));
  await expect(prepareRepositoryEvaluation(f.options)).rejects.toThrow();
  expect(await readdir(f.directory)).not.toContain('evaluation');
});
it('refuses an unignored repository output directory and holds failed cells without retries', async () => {
  const f = await setup();
  await expect(prepareRepositoryEvaluation({ ...f.options, directory: join(f.repository, 'evaluation') })).rejects.toThrow('Repository verification');
  await prepareRepositoryEvaluation(f.options);
  const mock = vi.fn<typeof fetch>(async () => new Response('private provider error', { status: 500 }));
  const result = await runRepositoryEvaluation({ ...f.options, transport: mock });
  expect(result.state).toMatchObject({ status: 'failed', attemptedRequests: 1 }); expect(mock).toHaveBeenCalledTimes(1);
  await expect(runRepositoryEvaluation({ ...f.options, transport: mock })).rejects.toThrow('cannot retry'); expect(mock).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(result)).not.toContain('private provider error');
}, 30000);
// Artificial reviewer-intake fixture only: this publication is not model-benefit evidence.
async function publishFixture(f: Awaited<ReturnType<typeof setup>>, draft = f.draft) {
  const app = await openWorkspace(f.workspace); const credential = (await readFile(f.credentials.reviewer, 'utf8')).trim();
  const version = { candidateId: draft.candidate.candidateId, expectedVersion: draft.candidate.version };
  try {
    const suite = { suiteId: 'artificial_current_release', frozenAt: new Date().toISOString(), tasks: Array.from({ length: 40 }, (_, i) => ({ taskId: `task_${i}`, inputDigest: digest(`task_${i}`), graderDigest: digest(`grader_${i}`) })) };
    const plan = await app.execute(credential, { command: 'evaluation.plan', ...version, suite, runner: fixtureRunner, simulated: false }) as EvaluationPlan;
    const conditions = draft.baseHead.releaseId ? ['no-memory', 'current', 'candidate'] as const : ['no-memory', 'candidate'] as const;
    const measurements = plan.suite.tasks.flatMap(task => Array.from({ length: 3 }, (_, repeat) => conditions.map(condition => ({ taskId: task.taskId, inputDigest: task.inputDigest, repeat, condition, releaseId: condition === 'current' ? draft.baseHead.releaseId : null, candidateDigest: condition === 'candidate' ? digest(plan.candidate) : null, runner: plan.runner, simulated: false, quality: condition === 'candidate' ? 1 : 0, criticalFailures: 0, tokens: 10, toolCalls: 0, elapsedMs: 1, costUsd: 0.001 }))).flat());
    await app.execute(credential, { command: 'evaluation.record', ...version, planDigest: plan.planDigest, measurements, attestation: 'Artificial current-release test fixture; not real model evidence.' });
    return await app.execute(credential, { command: 'publish', ...version, requestId: 'current_fixture' }) as { releaseId: string };
  } finally { await app.close(); }
}
it('retrieves the approved current closure through the domain and evaluates all three conditions', async () => {
  const f = await setup(); const receipt = await publishFixture(f); const app = await openWorkspace(f.workspace);
  try { const draft = await app.execute((await readFile(f.credentials.agent, 'utf8')).trim(), { command: 'draft.submit', ...sessionDraft, content: { ...payload.content, lesson: 'New candidate lesson' } }) as DraftRecord; f.options.candidateId = draft.candidate.candidateId; } finally { await app.close(); }
  const disclosed = { ...f.spec, tasks: f.spec.tasks.map((task, i) =>
    i === 0 ? { ...task, taskOrigin: { kind: 'observed-incident', sourceRunId: 'training_run' } } : task) };
  await writeFile(f.options.specFile, JSON.stringify(disclosed));
  await expect(prepareRepositoryEvaluation(f.options)).rejects.toThrow('current memory');
  await writeFile(f.options.specFile, JSON.stringify(f.spec));
  expect(await prepareRepositoryEvaluation(f.options)).toMatchObject({ matrixRequests: 18 });
  const inputs = JSON.parse(await readFile(join(f.options.directory, 'model-inputs.json'), 'utf8'));
  expect(inputs.payloads.filter((entry: { condition: string }) => entry.condition === 'current')).toHaveLength(2);
  expect(JSON.stringify(inputs)).toContain(payload.content.lesson); expect(JSON.stringify(inputs)).toContain('New candidate lesson');
  const mock = transport(); const result = await runRepositoryEvaluation({ ...f.options, transport: mock });
  expect(mock).toHaveBeenCalledTimes(18); expect(result.currentReleaseId).toBe(receipt.releaseId);
  expect(result.state).toMatchObject({ status: 'complete' });
}, 60000);

it.each(['*.md', ':(glob)*.md'])('rejects an untracked literal pathspec filename %s even when tracked files match its pattern', async path => {
  const f = await setup();
  await writeFile(join(f.repository, path), 'Untracked content must not be exported');
  f.spec.tasks[0]!.contextFiles = [path]; await writeFile(f.options.specFile, JSON.stringify(f.spec));
  await expect(prepareRepositoryEvaluation(f.options)).rejects.toThrow('Repository verification failed');
  expect(await readdir(f.directory)).not.toContain('evaluation');
});

it.each(['quality', 'costUsd'])('rejects cached %s corruption before any further network requests', async field => {
  const f = await setup(); await prepareRepositoryEvaluation(f.options); const mock = transport();
  await runRepositoryEvaluation({ ...f.options, transport: mock }); expect(mock).toHaveBeenCalledTimes(12);
  const cells = (await readdir(join(f.options.directory, 'cells'))).sort();
  const path = join(f.options.directory, 'cells', cells.at(-1)!); const cell = JSON.parse(await readFile(path, 'utf8'));
  cell.measurement[field] = field === 'quality' ? 0 : 0.001;
  await writeFile(path, JSON.stringify(cell));
  // Missing earlier cells must not cause calls before discovering corrupt later evidence.
  await rm(join(f.options.directory, 'cells', cells[0]!));
  await expect(runRepositoryEvaluation({ ...f.options, transport: mock })).rejects.toThrow('Cached measurement differs');
  expect(mock).toHaveBeenCalledTimes(12);
}, 30000);

it('prepares a private evaluation inside an ignored repository directory', async () => {
  const f = await setup();
  await mkdir(join(f.repository, '.local'));
  const directory = join(f.repository, '.local', 'evaluation');
  const result = await prepareRepositoryEvaluation({ ...f.options, directory });
  expect(result).toMatchObject({ directory, matrixRequests: 12, modelCalls: 0 });
  expect(JSON.parse(await readFile(join(directory, 'frozen.json'), 'utf8')).payload.directory).toBe(directory);
});

// Recreate the persisted request produced by the v1 writer just before storage commit.
// The ordinary publication recovery path then writes the historical release and receipt.
function stageLegacyIntent(workspace: string, draft: DraftRecord, requestId: string) {
  const { candidate, approval } = draft;
  if (!approval) throw new Error('Fixture requires a recorded approval');
  const manifest = { schemaVersion: 1, projectId: 'project_1', parentReleaseId: candidate.baseReleaseId,
    candidateDigest: approval.candidateDigest, evaluationDigest: approval.evaluationDigest, approval,
    notes: candidate.revisions.map(r => ({ noteId: r.content.noteId, revisionId: r.revisionId })), createdAt: approval.approvedAt };
  const binding = { candidateId: candidate.candidateId, expectedVersion: candidate.version, reviewer: approval.reviewer };
  const request = { requestId, projectId: 'project_1', expectedHead: draft.baseHead,
    release: { releaseId: digest(manifest), manifest }, revisions: candidate.revisions };
  const db = new Database(join(workspace, 'application.sqlite'));
  try {
    db.transaction(() => {
      db.prepare('INSERT INTO operations VALUES (?,?,?,NULL)').run(requestId, 'publish', canonicalJson({ binding, request }));
      db.prepare('UPDATE drafts SET body=? WHERE id=?').run(canonicalJson({ ...draft, status: 'publishing' }), candidate.candidateId);
    })();
  } finally { db.close(); }
}

// This exercises real-mode record formats using a completely local fetch stub and fake key.
// It verifies the checker and produces no evidence about a provider or model.
it.each([
  { backend: 'sqlite', legacy: false }, { backend: 'git', legacy: false }, { backend: 'sqlite', legacy: true },
] as const)('$backend: verifies a published release from recorded Responses artifacts, offline (legacy=$legacy)', async ({ backend, legacy }) => {
  const f = await setup(backend);
  const tasks = Array.from({ length: 8 }, (_, i) => ({
    ...f.spec.tasks[0]!, taskId: `comparison_${i}`, prompt: `Check fixture case ${i}`, critical: false,
  }));
  await writeFile(f.options.specFile, JSON.stringify({ ...f.spec, tasks, maxRequests: 48 }));
  const options = { ...f.options, simulated: false };
  // Freeze and replay with the same compiled grader the CLI uses. Vitest's TS
  // transformation has a different function fingerprint from the distributed build.
  const fixtureDriver = `
    import { prepareRepositoryEvaluation, runRepositoryEvaluation } from './dist/publisher/evaluation.js';
    const [options, lesson, expected] = JSON.parse(process.argv[1]);
    let calls = 0;
    globalThis.fetch = async (_url, init) => {
      const body = JSON.parse(init.body);
      const answer = body.input.includes(lesson) ? expected : 'fixture-baseline';
      return new Response(JSON.stringify({
        id: 'synthetic-response-' + ++calls, model: body.model, status: 'completed',
        output: [{ type: 'message', role: 'assistant', status: 'completed',
          content: [{ type: 'output_text', text: JSON.stringify({ answer }) }] }],
        usage: { input_tokens: 20, output_tokens: 10 },
      }));
    };
    await prepareRepositoryEvaluation(options);
    const result = await runRepositoryEvaluation({ ...options, allowReal: true, confirmBudget: true, confirmInputs: true });
    if (!result.state.report.eligibleForApproval || calls !== 48) throw new Error('Invalid fixture');
  `;
  execFileSync(process.execPath, ['--input-type=module', '-e', fixtureDriver,
    JSON.stringify([options, payload.content.lesson, tasks[0]!.expected.answer])], {
    env: { ...process.env, OPENAI_API_KEY: 'test-only-fake-credential' },
  });
  const credential = (await readFile(f.credentials.reviewer, 'utf8')).trim();
  const app = await openWorkspace(f.workspace);
  const version = { candidateId: f.draft.candidate.candidateId, expectedVersion: f.draft.candidate.version };
  let receipt;
  try {
    if (legacy) {
      await app.execute(credential, { command: 'review.approve', ...version, reason: 'Historical approval fixture' });
      const approved = await app.execute(credential, { command: 'draft.show', candidateId: version.candidateId }) as DraftRecord;
      stageLegacyIntent(f.workspace, approved, 'verify_fixture');
    }
    receipt = await app.execute(credential, { command: 'publish', ...version, requestId: 'verify_fixture' }) as { releaseId: string };
  } finally { await app.close(); }
  const verify = (releaseId: string, credentialFile = f.credentials.reviewer) => {
    const args = ['dist/cli/main.js', 'verify-publication', '--workspace', f.workspace,
      '--credential-file', credentialFile, '--directory', options.directory, '--release', releaseId, '--json'];
    const result = spawnSync(process.execPath, args, { encoding: 'utf8', env: { ...process.env, OPENAI_API_KEY: '' } });
    if (result.error) throw result.error;
    return { status: result.status, ...JSON.parse(result.status === 0 ? result.stdout : result.stderr) };
  };
  const later = await openWorkspace(f.workspace);
  let next: DraftRecord;
  try {
    next = await later.execute(credential, { command: 'draft.submit', ...sessionDraft, content: { ...payload.content, lesson: 'Second fixture release' } }) as DraftRecord;
  } finally { await later.close(); }
  const newer = await publishFixture(f, next);
  expect(newer.releaseId).not.toBe(receipt.releaseId);
  const original = verify(receipt.releaseId);
  expect(original).toMatchObject({ status: 0, ok: true, value: { verified: true, backend, receipt, publishedBy: expect.any(String) } });
  if (legacy) expect(original.value).toHaveProperty('approvedAt');
  else expect(original.value).not.toHaveProperty('approvedAt');

  const db = new Database(join(f.workspace, 'application.sqlite'));
  try {
    if (legacy) {
      db.prepare("DELETE FROM audit WHERE json_extract(body,'$.command')='review.approve'").run();
      expect(verify(receipt.releaseId)).toMatchObject({ status: 1, ok: false, error: { code: 'integrity-error' } });
      return;
    }
    const saved = db.prepare("SELECT sequence,body FROM audit WHERE json_extract(body,'$.command')='publish' AND json_extract(body,'$.detail.releaseId')=?").get(receipt.releaseId) as {sequence: number; body: string};
    expect(db.prepare("SELECT count(*) FROM audit WHERE json_extract(body,'$.command')='review.approve'").pluck().get()).toBe(0);
    const update = db.prepare('UPDATE audit SET body=? WHERE sequence=?');
    const event = JSON.parse(saved.body);
    for (const invalid of [{ ...event, subject: 'unrelated_publisher' }, { ...event, detail: { ...event.detail, releaseId: newer.releaseId } }]) {
      update.run(canonicalJson(invalid), saved.sequence);
      expect(verify(receipt.releaseId)).toMatchObject({ status: 1, ok: false, error: { code: 'integrity-error' } });
    }
    update.run(saved.body, saved.sequence);
  } finally { db.close(); }
  expect(verify(receipt.releaseId, f.credentials.agent)).toMatchObject({ status: 1, ok: false, error: { code: 'forbidden' } });
  expect(verify(digest('another release'))).toMatchObject({ status: 1, ok: false });
  const cells = await readdir(join(options.directory, 'cells'));
  const record = join(options.directory, 'runtime', cells[0]!);
  const observation = JSON.parse(await readFile(record, 'utf8'));
  for (const usage of [null, { input_tokens: 1, output_tokens: 1 }, { input_tokens: 0, output_tokens: f.spec.maxOutputTokens + 1 }]) {
    await writeFile(record, JSON.stringify({ ...observation, usage }));
    expect(verify(receipt.releaseId)).toMatchObject({ status: 1, ok: false, error: { code: 'evidence-insufficient' } });
  }
  await writeFile(record, JSON.stringify({ ...observation, responseOrigin: 'scripted-fixture' }));
  expect(verify(receipt.releaseId)).toMatchObject({ status: 1, ok: false, error: { code: 'evidence-insufficient' } });
}, 60000);
