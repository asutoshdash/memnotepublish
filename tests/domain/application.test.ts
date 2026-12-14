import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { initializeWorkspace, openWorkspace } from '../../src/domain/index.js';
import type { DraftRecord } from '../../src/domain/index.js';
import type { WorkspaceApplication } from '../../src/contracts/application.js';
import { canonicalJson, digest } from '../../src/contracts/index.js';
import { payload, sessionDraft } from '../contracts/fixtures.js';
import { evaluateMeasurements, type EvaluationPlan, type Report } from '../../src/evaluation/index.js';

const directories: string[] = []; const apps: WorkspaceApplication[] = [];
afterEach(async () => { for (const app of apps.splice(0)) await app.close(); for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true }); });
async function setup(backend: 'sqlite' | 'git' = 'sqlite', withRemote = false) {
  const parent = mkdtempSync(join(tmpdir(), 'domain-memory-')); directories.push(parent); const home = join(parent, 'workspace');
  const remote = join(parent, 'remote.git');
  if (withRemote) execFileSync('git', ['init', '--bare', remote], { stdio: 'pipe' });
  const initialization = await initializeWorkspace(home, { projectId: 'project_1', backend, gitRemote: withRemote ? remote : undefined });
  const app = await openWorkspace(home); apps.push(app);
  const credentials = { agent: readFileSync(initialization.credentials.agent, 'utf8').trim(), reviewer: readFileSync(initialization.credentials.reviewer, 'utf8').trim(), administrator: readFileSync(initialization.credentials.administrator, 'utf8').trim() };
  return { home, app, credentials, initialization, remote };
}
const suite = { suiteId: 'held_out', frozenAt: '2026-01-01T00:00:00.000Z', tasks: Array.from({ length: 12 }, (_, i) => ({ taskId: `task_${i}`, inputDigest: digest(`input_${i}`), graderDigest: digest(`grader_${i}`) })) };
const runner = { adapter: 'test-fixture-only', runnerVersion: '1', model: 'synthetic-numerical-data', instructionsDigest: digest('instructions'), toolsDigest: digest('tools'), agentConfigDigest: digest('config') };
async function submit(app: WorkspaceApplication, token: string, lesson = payload.content.lesson): Promise<DraftRecord> { return await app.execute(token, { command: 'draft.submit', ...sessionDraft, content: { ...payload.content, lesson } }) as DraftRecord; }
async function evidence(app: WorkspaceApplication, token: string, draft: DraftRecord, simulated = false) {
  const plan = await app.execute(token, { command: 'evaluation.plan', candidateId: draft.candidate.candidateId, expectedVersion: draft.candidate.version, suite, runner, simulated }) as EvaluationPlan;
  // Artificial numerical fixtures test authorization/gates only. They are NOT model evidence.
  const measurements = plan.suite.tasks.flatMap(task => Array.from({ length: 3 }, (_, repeat) => {
    const conditions = plan.candidate.baseReleaseId ? ['no-memory', 'current', 'candidate'] as const : ['no-memory', 'candidate'] as const;
    return conditions.map(condition => ({ taskId: task.taskId, repeat, condition, releaseId: condition === 'current' ? plan.candidate.baseReleaseId : null, candidateDigest: condition === 'candidate' ? digest(plan.candidate) : null, inputDigest: task.inputDigest, runner: plan.runner, simulated, quality: condition === 'candidate' ? 1 : 0, criticalFailures: 0, costUsd: null, tokens: null, toolCalls: null, elapsedMs: null }));
  }).flat());
  const report = await app.execute(token, { command: 'evaluation.record', candidateId: draft.candidate.candidateId, expectedVersion: draft.candidate.version, planDigest: plan.planDigest, measurements, attestation: 'Synthetic numeric test fixture; not real model evidence' }) as Report;
  return { plan, report, measurements };
}
async function approve(app: WorkspaceApplication, token: string, draft: DraftRecord) { return app.execute(token, { command: 'review.approve', candidateId: draft.candidate.candidateId, expectedVersion: draft.candidate.version, reason: 'Synthetic fixture approval' }); }
async function publish(app: WorkspaceApplication, token: string, draft: DraftRecord, requestId = 'publish_one') { return await app.execute(token, { command: 'publish', candidateId: draft.candidate.candidateId, expectedVersion: draft.candidate.version, requestId }) as { releaseId: string; generation: number; requestId: string }; }

describe('workspace provisioning and authenticated domain', () => {
  it('creates separate private credentials, stores only digests, and refuses overwrite', async () => {
    const { home, initialization, credentials } = await setup();
    expect(statSync(home).mode & 0o777).toBe(0o700);
    for (const path of Object.values(initialization.credentials)) expect(statSync(path).mode & 0o777).toBe(0o600);
    const db = new Database(join(home, 'application.sqlite'));
    const rows = db.prepare('SELECT * FROM credentials').all(); db.close();
    expect(rows).toHaveLength(3); expect(JSON.stringify(rows).includes(credentials.agent)).toBe(false);
    await expect(initializeWorkspace(home, { projectId: 'project_1', backend: 'sqlite' })).rejects.toMatchObject({ code: 'conflict' });
  });
  it('rejects unknown credentials, cross-workspace credentials, project injection and caller roles', async () => {
    const { app, credentials } = await setup(); const other = await setup();
    await expect(app.execute('bad-token', { command: 'status' })).rejects.toMatchObject({ code: 'unauthenticated' });
    await expect(app.execute(other.credentials.agent, { command: 'status' })).rejects.toMatchObject({ code: 'unauthenticated' });
    await expect(app.execute(other.credentials.agent, { command: 'release.bundle', releaseId: digest('unknown') })).rejects.toMatchObject({ code: 'unauthenticated' });
    await expect(app.execute(credentials.agent, { command: 'release.bundle', releaseId: digest('unapproved') })).rejects.toMatchObject({ code: 'not-found' });
    await expect(app.execute(credentials.agent, { command: 'draft.submit', ...sessionDraft, content: { ...payload.content, projectId: 'other' } })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(app.execute(credentials.agent, { command: 'status', role: 'reviewer' } as never)).rejects.toMatchObject({ code: 'invalid-input' });
    const draft = await submit(app, credentials.agent);
    for (const token of [credentials.agent, credentials.administrator]) await expect(approve(app, token, draft)).rejects.toMatchObject({ code: 'forbidden' });
  });
  it('permits another note in the same candidate when its own source is supplied', async () => {
    const { app, credentials } = await setup();
    const first = await submit(app, credentials.agent);
    const edit = { command: 'draft.edit' as const, candidateId: first.candidate.candidateId, expectedVersion: 1,
      content: { ...payload.content, noteId: 'another_note' } };
    await expect(app.execute(credentials.agent, edit)).rejects.toMatchObject({ code: 'invalid-input' });
    const source = { ...sessionDraft.source, sessionId: 'another_session' };
    const updated = await app.execute(credentials.agent, { ...edit, drafter: sessionDraft.drafter, source }) as DraftRecord;
    expect(updated.candidate.version).toBe(2);
    expect(updated.candidate.revisions[0]).toEqual(first.candidate.revisions[0]);
    expect(updated.candidate.revisions[1]?.content.sessionEvidence?.source.sessionId).toBe('another_session');
  });
  it('blocks simulated or absent evidence and requires attestation for real-result imports', async () => {
    const { app, credentials } = await setup(); const draft = await submit(app, credentials.agent);
    await expect(approve(app, credentials.reviewer, draft)).rejects.toMatchObject({ code: 'evidence-insufficient' });
    const { report } = await evidence(app, credentials.reviewer, draft, true);
    expect(report.eligibleForApproval).toBe(false);
    await expect(approve(app, credentials.reviewer, draft)).rejects.toMatchObject({ code: 'evidence-insufficient' });
    const { plan, measurements } = await evidence(app, credentials.reviewer, draft);
    await expect(app.execute(credentials.reviewer, { command: 'evaluation.record', candidateId: draft.candidate.candidateId, expectedVersion: 1, planDigest: plan.planDigest, measurements })).rejects.toMatchObject({ code: 'evidence-insufficient' });
    await expect(app.execute(credentials.agent, { command: 'evaluation.record', candidateId: draft.candidate.candidateId, expectedVersion: 1, planDigest: plan.planDigest, measurements, attestation: 'forged' })).rejects.toMatchObject({ code: 'forbidden' });
  });
  it('publishes an existing approval bound to a pre-provenance report', async () => {
    const { home, app, credentials } = await setup();
    const draft = await submit(app, credentials.agent);
    await evidence(app, credentials.reviewer, draft);
    await approve(app, credentials.reviewer, draft);
    const id = draft.candidate.candidateId;
    const db = new Database(join(home, 'application.sqlite'));
    try {
      const row = db.prepare('SELECT body FROM drafts WHERE id=?').get(id) as { body: string };
      const legacy: DraftRecord = JSON.parse(row.body);
      for (const measurement of legacy.report!.measurements) {
        delete measurement.taskOrigin;
        delete measurement.responseOrigin;
      }
      legacy.approval!.evaluationDigest = digest(legacy.report);
      db.prepare("UPDATE audit SET body=json_set(body,'$.detail.reportDigest',?) WHERE json_extract(body,'$.command')='evaluation.record'")
        .run(legacy.approval!.evaluationDigest);
      db.prepare('UPDATE drafts SET body=? WHERE id=?').run(canonicalJson(legacy), id);
    } finally {
      db.close();
    }
    expect((await publish(app, credentials.reviewer, draft)).generation).toBe(1);
  });
  it('invalidates approval and evaluation on edits, rejects stale versions and records rejection', async () => {
    const { app, credentials } = await setup(); const draft = await submit(app, credentials.agent); await evidence(app, credentials.reviewer, draft); await approve(app, credentials.reviewer, draft);
    const edited = await app.execute(credentials.agent, { command: 'draft.edit', candidateId: draft.candidate.candidateId, expectedVersion: 1, content: { ...payload.content, lesson: 'Changed lesson' } }) as DraftRecord;
    expect(edited).toMatchObject({ candidate: { version: 2 }, plan: null, report: null, approval: null, status: 'draft' });
    await expect(approve(app, credentials.reviewer, draft)).rejects.toMatchObject({ code: 'conflict' });
    await expect(publish(app, credentials.reviewer, edited)).rejects.toMatchObject({ code: 'evidence-insufficient' });
    const rejected = await app.execute(credentials.reviewer, { command: 'draft.reject', candidateId: edited.candidate.candidateId, expectedVersion: 2, reason: 'Needs further evidence' }) as DraftRecord;
    expect(rejected.status).toBe('rejected'); expect(rejected.rejection?.reason).toBe('Needs further evidence');
    await expect(app.execute(credentials.agent, { command: 'draft.edit', candidateId: draft.candidate.candidateId, expectedVersion: 2, content: payload.content })).rejects.toMatchObject({ code: 'conflict' });
  });
  it('serializes active instances without open SQL transactions across operations and reclaims dead owners', async () => {
    const { app, home, credentials } = await setup(); const db = new Database(join(home, 'application.sqlite'));
    db.prepare('INSERT INTO operation_lock VALUES (1,?,?)').run(process.pid, 'active-owner');
    await expect(app.execute(credentials.agent, { command: 'status' })).rejects.toMatchObject({ code: 'conflict' });
    db.prepare('UPDATE operation_lock SET pid=?').run(2147483647);
    expect(await app.execute(credentials.agent, { command: 'status' })).toMatchObject({ projectId: 'project_1' });
    expect(db.prepare('SELECT * FROM operation_lock').all()).toEqual([]); db.close();
  });
  it('fails closed on incomplete initialization or missing authoritative storage', async () => {
    for (const backend of ['sqlite', 'git'] as const) {
      const { app, home } = await setup(backend); await app.close();
      const db = new Database(join(home, 'application.sqlite'));
      db.prepare('DELETE FROM metadata WHERE key=?').run('ready');
      await expect(openWorkspace(home)).rejects.toMatchObject({ code: 'integrity-error' });
      db.prepare('INSERT INTO metadata VALUES (?,?)').run('ready', '1'); db.close();
      rmSync(backend === 'sqlite' ? join(home, 'memory.sqlite') : join(home, 'memory.git', 'HEAD'));
      await expect(openWorkspace(home)).rejects.toMatchObject({ code: 'integrity-error' });
    }
  });
});

for (const backend of ['sqlite', 'git'] as const) describe(`${backend} real domain flow with synthetic numerical evidence`, () => {
  it('checks the session source before saving and preserves the selected passage through editing and publication', async () => {
    const { app, credentials } = await setup(backend);
    const source = { kind: 'artifact' as const, filename: 'desk.md', sessionId: 'desk', sourceAgent: 'desk agent',
      text: 'Private earlier conversation\r\nAgent: assumed the hold was active.\r\nChecker: hold expired.\r\nUnrelated later text.', startLine: 2, endLine: 3 };
    const drafter = { kind: 'model' as const, name: 'synthetic-editor' };
    const content = payload.content;
    const create = { command: 'draft.submit' as const, content };
    // @ts-expect-error Exercise untyped requests that omit the session and drafter.
    await expect(app.execute(credentials.reviewer, create)).rejects.toMatchObject({ code: 'invalid-input' });
    // @ts-expect-error The drafting identity is required on every submission.
    await expect(app.execute(credentials.reviewer, { ...create, source })).rejects.toMatchObject({ code: 'invalid-input' });
    await expect(app.execute(credentials.reviewer, { ...create, source: { ...source, endLine: 8 }, drafter })).rejects.toMatchObject({ code: 'invalid-input' });
    await expect(app.execute(credentials.agent, { command: 'draft.generate', source, confirmPaid: true, model: 'fixture' })).rejects.toMatchObject({ code: 'forbidden' });
    expect(await app.execute(credentials.reviewer, { command: 'draft.list' })).toEqual([]);

    const first = await app.execute(credentials.reviewer, { ...create, source, drafter }) as DraftRecord;
    const revision = first.candidate.revisions[0]!;
    const citation = revision.content.sessionEvidence!;
    expect(revision.author).not.toBe(drafter.name);
    expect(citation).toEqual({ drafter, source: { kind: 'artifact', filename: 'desk.md', sessionId: 'desk', sourceAgent: 'desk agent',
      digest: createHash('sha256').update(source.text).digest('hex'), startLine: 2, endLine: 3,
      passage: 'Agent: assumed the hold was active.\nChecker: hold expired.' } });
    expect(JSON.stringify(first)).not.toContain('Private earlier conversation');
    const edit = { command: 'draft.edit' as const, candidateId: first.candidate.candidateId, expectedVersion: 1 };
    await expect(app.execute(credentials.agent, { ...edit, content: { ...content, noteId: 'another_note' } })).rejects.toMatchObject({ code: 'invalid-input' });
    // @ts-expect-error Stored metadata cannot replace intake of a session on a new submission.
    await expect(app.execute(credentials.agent, { ...create, content: revision.content })).rejects.toMatchObject({ code: 'invalid-input' });
    await expect(app.execute(credentials.agent, { ...edit, content: { ...content, sessionEvidence: { ...citation, drafter: { ...drafter, name: 'changed' } } } })).rejects.toMatchObject({ code: 'invalid-input' });
    const edited = await app.execute(credentials.agent, { ...edit, content: { ...content, lesson: 'Read the current hold status.' } }) as DraftRecord;
    expect(edited.candidate.revisions[0]!.content.sessionEvidence).toEqual(citation);
    expect(edited.candidate.revisions[0]!.revisionId).not.toBe(revision.revisionId);

    const tasks = suite.tasks.map((task, i) => i === 0 ? { ...task, taskOrigin: {kind: 'observed-incident' as const, sourceRunId: 'desk'} } : task);
    await expect(app.execute(credentials.reviewer, { command: 'evaluation.plan', candidateId: first.candidate.candidateId,
      expectedVersion: 2, suite: { ...suite, tasks }, runner, simulated: true })).rejects.toMatchObject({ code: 'invalid-input' });
    await evidence(app, credentials.reviewer, edited);
    const receipt = await publish(app, credentials.reviewer, edited);
    expect(await app.execute(credentials.agent, { command: 'release.bundle', releaseId: receipt.releaseId }))
      .toMatchObject({ revisions: [{ content: { sessionEvidence: citation } }] });
  });
  it('publishes the evaluated version directly, survives restart, preserves old pins and supports audited rollback', async () => {
    const { app, home, credentials } = await setup(backend);
    expect(await app.execute(credentials.agent, { command: 'session.pin', sessionId: 'empty', refresh: false })).toMatchObject({ releaseId: null });
    const first = await submit(app, credentials.agent);
    const { report } = await evidence(app, credentials.reviewer, first);
    for (const token of [credentials.agent, credentials.administrator]) {
      await expect(publish(app, token, first)).rejects.toMatchObject({ code: 'forbidden' });
    }
    const receipt = await publish(app, credentials.reviewer, first);
    const bundle = await app.execute(credentials.agent, { command: 'release.bundle', releaseId: receipt.releaseId });
    expect(bundle).toMatchObject({ release: { releaseId: receipt.releaseId, manifest: {
      schemaVersion: 3, candidateDigest: digest(first.candidate), evaluationDigest: digest(report), evaluationBinding: report.binding,
    } }, revisions: first.candidate.revisions });
    expect(bundle).not.toHaveProperty('release.manifest.approval');
    expect(await app.execute(credentials.reviewer, { command: 'draft.show', candidateId: first.candidate.candidateId }))
      .toMatchObject({ status: 'published', approval: null, receipt });
    await expect(app.execute(credentials.agent, { command: 'draft.retire', retiredNoteIds: [payload.content.noteId] })).rejects.toMatchObject({ code: 'forbidden' });
    const retirement = await app.execute(credentials.reviewer, { command: 'draft.retire', retiredNoteIds: [payload.content.noteId] }) as DraftRecord;
    expect(retirement).toMatchObject({ status: 'draft', plan: null, report: null, approval: null, candidate: { baseReleaseId: receipt.releaseId, retiredNoteIds: [payload.content.noteId], revisions: [] } });
    expect(await app.execute(credentials.reviewer, { command: 'release.bundle', releaseId: receipt.releaseId })).toMatchObject({ revisions: first.candidate.revisions });
    await app.execute(credentials.agent, { command: 'session.pin', sessionId: 'session', refresh: false });
    const stale = await submit(app, credentials.agent, 'Stale candidate'); await evidence(app, credentials.reviewer, stale);
    const second = await submit(app, credentials.agent, 'Always resolve fixture paths from this test file.'); await evidence(app, credentials.reviewer, second); await approve(app, credentials.reviewer, second);
    const newer = await publish(app, credentials.reviewer, second, 'publish_two');
    expect(await app.execute(credentials.reviewer, { command: 'release.bundle', releaseId: receipt.releaseId })).toMatchObject({ revisions: first.candidate.revisions });
    await expect(publish(app, credentials.reviewer, stale, 'stale_request')).rejects.toMatchObject({ code: 'conflict' });
    await expect(evidence(app, credentials.reviewer, stale)).rejects.toMatchObject({ code: 'conflict' });
    expect(await publish(app, credentials.reviewer, first)).toEqual(receipt);
    const retrieval = await app.execute(credentials.agent, { command: 'retrieve', sessionId: 'session', query: 'fixture', applicabilityContext: [payload.content.applicability.scope], tokenBudget: 2000 }) as { releaseId: string; totalTokens: number; notes: { revision: { content: typeof payload.content } }[] };
    expect(retrieval.releaseId).toBe(receipt.releaseId); expect(retrieval.notes[0]?.revision.content.lesson).toBe(payload.content.lesson); expect(retrieval.totalTokens).toBe(Buffer.byteLength(canonicalJson(retrieval)));
    expect(await app.execute(credentials.agent, { command: 'session.pin', sessionId: 'session', refresh: true })).toMatchObject({ releaseId: newer.releaseId, previousReleaseId: receipt.releaseId });
    const rollback = { command: 'rollback' as const, requestId: 'rollback', targetReleaseId: receipt.releaseId, expectedHead: { releaseId: newer.releaseId, generation: 2 }, reason: 'Synthetic rollback' };
    await expect(app.execute(credentials.agent, rollback)).rejects.toMatchObject({ code: 'forbidden' });
    expect(await app.execute(credentials.reviewer, rollback)).toMatchObject({ generation: 3, releaseId: receipt.releaseId });
    expect(await app.execute(credentials.reviewer, rollback)).toMatchObject({ generation: 3 });
    await app.close(); const reopened = await openWorkspace(home); apps.push(reopened);
    expect(await publish(reopened, credentials.reviewer, first)).toEqual(receipt);
    expect(await reopened.execute(credentials.agent, { command: 'status' })).toMatchObject({ head: { generation: 3, releaseId: receipt.releaseId } });
    expect((await reopened.execute(credentials.agent, { command: 'trace.list', sessionId: 'session' }) as unknown[])).toHaveLength(3);
    expect(await reopened.execute(credentials.reviewer, { command: 'trace.list', sessionId: 'session' })).toEqual([]);
  });
  it('refuses missing, simulated, altered and stale evidence before creating a publication request', async () => {
    const { app, home, credentials } = await setup(backend);
    const draft = await submit(app, credentials.agent);
    const { candidateId } = draft.candidate;
    await expect(publish(app, credentials.reviewer, draft)).rejects.toMatchObject({ code: 'evidence-insufficient' });
    await evidence(app, credentials.reviewer, draft, true);
    await expect(publish(app, credentials.reviewer, draft)).rejects.toMatchObject({ code: 'evidence-insufficient' });
    const { plan, measurements } = await evidence(app, credentials.reviewer, draft);
    const db = new Database(join(home, 'application.sqlite'));
    try {
      const saved = db.prepare('SELECT body FROM drafts WHERE id=?').pluck().get(candidateId) as string;
      const altered = JSON.parse(saved);
      altered.report = evaluateMeasurements(plan, measurements.map(row => ({ ...row, elapsedMs: 10 })));
      db.prepare('UPDATE drafts SET body=? WHERE id=?').run(canonicalJson(altered), candidateId);
      await expect(publish(app, credentials.reviewer, draft)).rejects.toMatchObject({ code: 'integrity-error' });
      db.prepare('UPDATE drafts SET body=? WHERE id=?').run(saved, candidateId);
      await app.execute(credentials.agent, { command: 'draft.edit', candidateId, expectedVersion: 1, content: { ...payload.content, lesson: 'Revised.' } });
      await expect(publish(app, credentials.reviewer, draft)).rejects.toMatchObject({ code: 'conflict' });
      expect(db.prepare("SELECT COUNT(*) FROM operations WHERE kind='publish'").pluck().get()).toEqual(0);
    } finally { db.close(); }
  });
  it('resumes a version-one publication intent using its original release ID', async () => {
    const { app, home, credentials } = await setup(backend);
    const first = await submit(app, credentials.agent);
    await evidence(app, credentials.reviewer, first);
    const parent = await publish(app, credentials.reviewer, first);
    const draft = await app.execute(credentials.agent, { command: 'draft.submit', ...sessionDraft, content: { ...payload.content, noteId: 'second_note' } }) as DraftRecord;
    expect(draft.candidate.revisions).toHaveLength(2);
    await evidence(app, credentials.reviewer, draft);
    await approve(app, credentials.reviewer, draft);
    const approved = await app.execute(credentials.reviewer, { command: 'draft.show', candidateId: draft.candidate.candidateId }) as DraftRecord;
    const approval = approved.approval!;
    const manifest = { schemaVersion: 1, projectId: payload.content.projectId, parentReleaseId: parent.releaseId,
      candidateDigest: approval.candidateDigest, evaluationDigest: approval.evaluationDigest, approval,
      notes: draft.candidate.revisions.map(r => ({ noteId: r.content.noteId, revisionId: r.revisionId })), createdAt: approval.approvedAt };
    const release = { releaseId: digest(manifest), manifest };
    const request = { projectId: manifest.projectId, requestId: 'legacy', expectedHead: draft.baseHead, release, revisions: draft.candidate.revisions };
    const binding = { candidateId: draft.candidate.candidateId, expectedVersion: 1, reviewer: approval.reviewer };
    const db = new Database(join(home, 'application.sqlite'));
    try {
      db.prepare('UPDATE drafts SET body=? WHERE id=?').run(canonicalJson({ ...approved, status: 'publishing' }), binding.candidateId);
      db.prepare("INSERT INTO operations VALUES (?,'publish',?,NULL)").run(request.requestId, canonicalJson({ binding, request }));
      const update = db.prepare('UPDATE operations SET body=? WHERE id=?');
      for (const alteredManifest of [
        { ...manifest, approval: { ...approval, reason: 'Different approval.' } },
        { ...manifest, notes: [...manifest.notes].reverse() },
      ]) {
        const alteredRequest = { ...request, release: { releaseId: digest(alteredManifest), manifest: alteredManifest } };
        update.run(canonicalJson({ binding, request: alteredRequest }), request.requestId);
        await expect(publish(app, credentials.reviewer, draft, 'legacy')).rejects.toMatchObject({ code: 'integrity-error' });
        expect(await app.execute(credentials.agent, { command: 'release.list' })).toHaveLength(1);
      }
      update.run(canonicalJson({ binding, request }), request.requestId);
    } finally { db.close(); }
    const receipt = await publish(app, credentials.reviewer, draft, 'legacy');
    expect(receipt.releaseId).toEqual(release.releaseId);
    expect(await publish(app, credentials.reviewer, draft, 'legacy')).toEqual(receipt);
    expect(await app.execute(credentials.agent, { command: 'release.show', releaseId: receipt.releaseId })).toEqual(release);
  });
  it('recovers backend success when the operational receipt transaction fails', async () => {
    const { app, home, credentials } = await setup(backend); const draft = await submit(app, credentials.agent); await evidence(app, credentials.reviewer, draft);
    const db = new Database(join(home, 'application.sqlite'));
    db.exec("CREATE TRIGGER fail_finalization BEFORE INSERT ON releases BEGIN SELECT RAISE(ABORT,'synthetic crash'); END;");
    await expect(publish(app, credentials.reviewer, draft)).rejects.toMatchObject({ code: 'storage-unavailable' });
    expect(await app.execute(credentials.agent, { command: 'draft.show', candidateId: draft.candidate.candidateId })).toMatchObject({ status: 'publishing' });
    await expect(app.execute(credentials.agent, { command: 'draft.edit', candidateId: draft.candidate.candidateId, expectedVersion: 1, content: payload.content })).rejects.toMatchObject({ code: 'conflict' });
    db.exec('DROP TRIGGER fail_finalization'); db.close(); await app.close(); const reopened = await openWorkspace(home); apps.push(reopened);
    expect(await publish(reopened, credentials.reviewer, draft)).toMatchObject({ generation: 1 });
    expect((await reopened.execute(credentials.agent, { command: 'release.list' }) as unknown[])).toHaveLength(1);
  });
});

it('filters before ranking, preserves qualifications, and counts metadata/omission pointers in the budget', async () => {
  const { app, credentials } = await setup(); const first = await submit(app, credentials.agent); await evidence(app, credentials.reviewer, first); await approve(app, credentials.reviewer, first); await publish(app, credentials.reviewer, first);
  await app.execute(credentials.agent, { command: 'session.pin', sessionId: 'session', refresh: false });
  const request = { command: 'retrieve' as const, sessionId: 'session', query: 'fixture', applicabilityContext: [payload.content.applicability.scope], tokenBudget: 2000 };
  expect(await app.execute(credentials.agent, { ...request, applicabilityContext: [] })).toMatchObject({ notes: [] });
  expect(await app.execute(credentials.agent, { ...request, applicabilityContext: [payload.content.applicability.scope, 'Generated fixtures'] })).toMatchObject({ notes: [] });
  const bounded = await app.execute(credentials.agent, { ...request, tokenBudget: 600 }) as { totalTokens: number; notes: unknown[]; omitted: unknown[] };
  expect(bounded.notes).toEqual([]); expect(bounded.omitted).toHaveLength(1); expect(bounded.totalTokens).toBeLessThanOrEqual(600); expect(bounded.totalTokens).toBe(Buffer.byteLength(canonicalJson(bounded)));
  await expect(app.execute(credentials.agent, { ...request, tokenBudget: 1 })).rejects.toMatchObject({ code: 'invalid-input' });
  const expired = await app.execute(credentials.agent, { command: 'draft.submit', ...sessionDraft, content: { ...payload.content, expiresAt: '2020-01-01T00:00:00.000Z' } }) as DraftRecord;
  await evidence(app, credentials.reviewer, expired); await approve(app, credentials.reviewer, expired); await publish(app, credentials.reviewer, expired, 'expire');
  await app.execute(credentials.agent, { command: 'session.pin', sessionId: 'session', refresh: true });
  expect(await app.execute(credentials.agent, request)).toMatchObject({ notes: [] });
});

it('rejects operational receipt corruption instead of returning a false cached publication or rollback', async () => {
  const { app, home, credentials } = await setup(); const draft = await submit(app, credentials.agent);
  await evidence(app, credentials.reviewer, draft); await approve(app, credentials.reviewer, draft); const receipt = await publish(app, credentials.reviewer, draft);
  const db = new Database(join(home, 'application.sqlite'));
  const original = (db.prepare('SELECT receipt FROM operations WHERE id=?').get('publish_one') as { receipt: string }).receipt;
  const corrupt = JSON.parse(original); corrupt.projectId = 'wrong_project';
  db.prepare('UPDATE operations SET receipt=? WHERE id=?').run(JSON.stringify(corrupt), 'publish_one');
  await expect(publish(app, credentials.reviewer, draft)).rejects.toMatchObject({ code: 'integrity-error' });
  db.prepare('UPDATE operations SET receipt=? WHERE id=?').run(original, 'publish_one');
  expect(await publish(app, credentials.reviewer, draft)).toEqual(receipt);
  const rollback = { command: 'rollback' as const, requestId: 'rollback_corrupt', targetReleaseId: receipt.releaseId, expectedHead: { releaseId: receipt.releaseId, generation: 1 }, reason: 'Synthetic rollback' };
  await app.execute(credentials.reviewer, rollback);
  const altered = JSON.parse((db.prepare('SELECT receipt FROM operations WHERE id=?').get(rollback.requestId) as { receipt: string }).receipt); altered.generation = 99;
  db.prepare('UPDATE operations SET receipt=? WHERE id=?').run(JSON.stringify(altered), rollback.requestId); db.close();
  await expect(app.execute(credentials.reviewer, rollback)).rejects.toMatchObject({ code: 'integrity-error' });
});

it('withholds publication after a rejected origin push and retries the same request after reopening', async () => {
  const { home, app, credentials, remote } = await setup('git', true);
  const reviewer = credentials.reviewer;
  const repo = join(home, 'memory.git');
  const draft = await submit(app, credentials.agent); await evidence(app, reviewer, draft); await approve(app, reviewer, draft);
  const opts = { stdio: 'pipe' as const, encoding: 'utf8' as const };
  // Change both fetch and push URLs together so a comparison between those two alone would pass.
  execFileSync('git', ['-C', repo, 'remote', 'set-url', 'origin', join(home, 'other.git')], opts);
  await expect(publish(app, reviewer, draft)).rejects.toMatchObject({ code: 'integrity-error' });
  await expect(openWorkspace(home)).rejects.toMatchObject({ code: 'integrity-error' });
  execFileSync('git', ['-C', repo, 'remote', 'set-url', 'origin', remote], opts);
  const hook = join(remote, 'hooks', 'pre-receive');
  writeFileSync(hook, '#!/bin/sh\nexit 1\n', { mode: 0o700 });
  await expect(publish(app, reviewer, draft)).rejects.toMatchObject({ code: 'publication-pending' });
  expect(await app.execute(reviewer, { command: 'release.list' })).toEqual([]);
  expect(execFileSync('git', ['-C', remote, 'for-each-ref', 'refs/heads/memory/project_1'], opts)).toBe('');
  await app.close();
  unlinkSync(hook);
  const reopened = await openWorkspace(home); apps.push(reopened);
  expect(await reopened.execute(reviewer, { command: 'draft.show', candidateId: draft.candidate.candidateId }))
    .toMatchObject({ status: 'publishing', pendingPublicationRequestId: 'publish_one' });
  const receipt = await publish(reopened, reviewer, draft);
  expect(receipt).toMatchObject({ gitCommit: execFileSync('git', ['-C', remote, 'rev-parse', 'refs/heads/memory/project_1'], opts).trim() });
  expect(await publish(reopened, reviewer, draft)).toEqual(receipt);
  expect(await reopened.execute(reviewer, { command: 'release.bundle', releaseId: receipt.releaseId }))
    .toMatchObject({ revisions: draft.candidate.revisions });
});
