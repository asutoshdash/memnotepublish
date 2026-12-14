import Database from 'better-sqlite3';
import { randomBytes, randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { z } from 'zod';
import { ActiveHead, Approval, Candidate, DEFAULT_RANKING, DeliveryTrace, NoteContent, Principal, ProjectPolicy, PublishReceipt, Release, SessionPin, canonicalJson, captureSessionSource, digest, revisionDigest, validatePublication, validateRelease, validateRevision } from '../contracts/index.js';
import type { MemoryStore, PublishRequest, Result, Revision } from '../contracts/index.js';
import { ApplicationCommand, InitializeWorkspace, WorkspaceConfig } from '../contracts/application.js';
import type { WorkspaceApplication, WorkspaceInitialization } from '../contracts/application.js';
import { checkHeldOutSources, createEvaluationPlan, evaluateMeasurements, recomputeStoredReport, validateEvaluationPlan } from '../evaluation/index.js';
import type { EvaluationPlan, Report } from '../evaluation/index.js';
import { SQLiteMemoryStore } from '../storage/sqlite/index.js';
import { GitMemoryStore } from '../storage/git/index.js';
import { DraftingError, generateDraftProposals } from '../drafting/index.js';
import { createRetirementDraft } from './retirement.js';

export class DomainError extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = 'DomainError'; }
}
const fail = (code: string, message: string): never => { throw new DomainError(code, message); };
const now = () => new Date().toISOString();
type Config = z.infer<typeof WorkspaceConfig>;
type Head = z.infer<typeof ActiveHead>;
type ApprovalRecord = z.infer<typeof Approval>;
type Receipt = z.infer<typeof PublishReceipt>;
export interface DraftRecord {
  candidate: Candidate;
  baseHead: Head;
  status: 'draft' | 'evaluated' | 'approved' | 'publishing' | 'published' | 'rejected';
  plan: EvaluationPlan | null;
  report: Report | null;
  approval: ApprovalRecord | null;
  receipt: Receipt | null;
  pendingPublicationRequestId?: string;
  rejection: { reason: string; reviewer: string; rejectedAt: string } | null;
  attestation: { statement: string; reviewer: string; recordedAt: string } | null;
}
const DEFAULT_POLICY = ProjectPolicy.parse({ schemaVersion: 1, criticalFailureDefinition: 'A new critical failure on any held-out task', maxNewCriticalRegressions: 0, maxQualityLoss: 0, maxCostUsd: null, requireMeasuredCost: false, repeatsPerTask: 3, minimumTasks: 2 });
function result<T>(value: Result<T>): T { if (!value.ok) throw new DomainError(value.error.code, value.error.message); return value.value; }
function workspaceGit(home: string, args: string[]): string {
  return execFileSync('git', ['--git-dir', join(home, 'memory.git'), ...args], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  });
}

export function initializeGitRepository(home: string, endpoint?: string): void {
  execFileSync('git', ['init', '--bare', join(home, 'memory.git')], { stdio: 'pipe', timeout: 15000 });
  if (endpoint !== undefined) workspaceGit(home, ['remote', 'add', 'origin', endpoint]);
}

function checkPublicationRemote(home: string, endpoint: string): void {
  try {
    const fetch = workspaceGit(home, ['remote', 'get-url', '--all', 'origin']);
    const push = workspaceGit(home, ['remote', 'get-url', '--push', '--all', 'origin']);
    if (fetch === endpoint + '\n' && push === fetch) return;
  } catch { /* Avoid exposing possibly credential-bearing replacement URLs. */ }
  fail('integrity-error', 'Git origin differs from the configured publication endpoint');
}

export function openGitWorkspaceStore(home: string, endpoint?: string): GitMemoryStore {
  if (endpoint !== undefined) checkPublicationRemote(home, endpoint);
  return new GitMemoryStore({ repositoryPath: join(home, 'memory.git'), statePath: join(home, 'git-journal.sqlite'),
    ...(endpoint === undefined ? {} : { remote: 'origin' }) });
}

/** A newly initialized or restored journal must name the destination of the staged install. */
export function finalizeStagedGitStore(stage: string, destination: string, remote?: string): void {
  const db = new Database(join(stage, 'git-journal.sqlite'), { fileMustExist: true });
  const identity = (directory: string) => canonicalJson({
    format: 1, repositoryPath: join(directory, 'memory.git'), prefix: 'refs/heads/memory/', remote: remote === undefined ? null : 'origin',
  });
  try {
    const result = db.prepare("UPDATE metadata SET value=? WHERE key='identity' AND value=?")
      .run(identity(destination), identity(stage));
    if (result.changes !== 1) fail('integrity-error', 'Staged Git journal identity has changed');
  } finally { db.close(); }
}

function storeFor(home: string, config: Config): MemoryStore {
  return config.backend === 'sqlite' ? new SQLiteMemoryStore(join(home, 'memory.sqlite')) : openGitWorkspaceStore(home, config.gitRemote);
}

/** Local-owner bootstrap. Protect the entire directory from agent filesystem access. */
export async function initializeWorkspace(homeValue: string, value: Omit<InitializeWorkspace, 'projectId'> & { projectId?: string }): Promise<WorkspaceInitialization> {
  const input = InitializeWorkspace.parse({ ...value, projectId: value.projectId ?? randomUUID() }); const home = resolve(homeValue);
  mkdirSync(dirname(home), { recursive: true });
  try { mkdirSync(home, { mode: 0o700 }); } catch { return fail('conflict', 'Installation already exists'); }
  mkdirSync(join(home, 'credentials'), { mode: 0o700 });
  const db = new Database(join(home, 'application.sqlite'));
  try {
    db.pragma('journal_mode = WAL'); db.pragma('synchronous = FULL');
    db.exec(`CREATE TABLE metadata(key TEXT PRIMARY KEY,value TEXT NOT NULL);
      CREATE TABLE credentials(digest TEXT PRIMARY KEY,principal TEXT NOT NULL);
      CREATE TABLE drafts(id TEXT PRIMARY KEY,body TEXT NOT NULL);
      CREATE TABLE releases(id TEXT PRIMARY KEY,body TEXT NOT NULL);
      CREATE TABLE operations(id TEXT PRIMARY KEY,kind TEXT NOT NULL,body TEXT NOT NULL,receipt TEXT);
      CREATE TABLE sessions(subject TEXT NOT NULL,id TEXT NOT NULL,body TEXT NOT NULL,PRIMARY KEY(subject,id));
      CREATE TABLE traces(sequence INTEGER PRIMARY KEY AUTOINCREMENT,subject TEXT NOT NULL,session TEXT NOT NULL,body TEXT NOT NULL);
      CREATE TABLE audit(sequence INTEGER PRIMARY KEY AUTOINCREMENT,body TEXT NOT NULL);
      CREATE TABLE operation_lock(id INTEGER PRIMARY KEY CHECK(id=1),pid INTEGER NOT NULL,token TEXT NOT NULL);
      PRAGMA user_version=1;`);
    const config = WorkspaceConfig.parse({ schemaVersion: 1, projectId: input.projectId, backend: input.backend,
      policy: input.policy ?? DEFAULT_POLICY, ...(input.gitRemote === undefined ? {} : { gitRemote: input.gitRemote }) });
    const credentials = {} as WorkspaceInitialization['credentials'];
    db.transaction(() => {
      db.prepare('INSERT INTO metadata VALUES (?,?)').run('config', canonicalJson(config));
      for (const role of ['administrator', 'reviewer', 'agent'] as const) {
        const credential = randomBytes(32).toString('base64url');
        const principal = Principal.parse({ subject: `${role}_${randomUUID()}`, role, projects: [input.projectId] });
        db.prepare('INSERT INTO credentials VALUES (?,?)').run(digest(credential), canonicalJson(principal));
        const path = join(home, 'credentials', `${role}.token`);
        writeFileSync(path, credential + '\n', { mode: 0o600, flag: 'wx' }); credentials[role] = path;
      }
    }).immediate();
    if (input.backend === 'git') initializeGitRepository(home, config.gitRemote);
    const store = storeFor(home, config); await store.close();
    chmodSync(join(home, 'application.sqlite'), 0o600);
    db.prepare('INSERT INTO metadata VALUES (?,?)').run('ready', '1');
    return { workspace: home, projectId: input.projectId, backend: input.backend, credentials };
  } finally { db.close(); }
}

// A server-owned observer may attach operational provenance in the draft's SQLite transaction.
type DraftObserver = (db: Database.Database, draft: DraftRecord, principal: Principal) => void;
// Only the in-process local dashboard route can supply this value. Wire credentials are strings.
export const localDashboardReviewer = Symbol('local-dashboard-reviewer');
export type WorkspaceAccess = string | typeof localDashboardReviewer;
interface LocalApplication extends WorkspaceApplication {
  execute(access: WorkspaceAccess, command: ApplicationCommand): Promise<unknown>;
}

export async function openWorkspace(homeValue: string, onDraftSubmitted?: DraftObserver): Promise<LocalApplication> {
  const home = resolve(homeValue);
  let db: Database.Database;
  try { db = new Database(join(home, 'application.sqlite'), { fileMustExist: true, timeout: 1000 }); }
  catch { return fail('not-found', 'Memnote is not initialized'); }
  try {
    if (db.pragma('user_version', { simple: true }) !== 1) fail('integrity-error', 'Unsupported installation storage version');
    const row = db.prepare('SELECT value FROM metadata WHERE key=?').get('config') as { value: string } | undefined;
    if (!row) fail('integrity-error', 'Repository configuration missing');
    const config = WorkspaceConfig.parse(JSON.parse(row!.value));
    const ready = db.prepare('SELECT value FROM metadata WHERE key=?').get('ready') as { value: string } | undefined;
    if (ready?.value !== '1') fail('integrity-error', 'Initialization did not complete');
    const required = config.backend === 'sqlite' ? [join(home, 'memory.sqlite')] : [join(home, 'memory.git', 'HEAD'), join(home, 'git-journal.sqlite')];
    if (required.some(path => !existsSync(path))) fail('integrity-error', 'Initialized authoritative storage is missing; restore a complete installation backup');
    db.pragma('journal_mode = WAL'); db.pragma('synchronous = FULL');
    return new Application(db, storeFor(home, config), config, home, onDraftSubmitted);
  } catch (error) { db.close(); throw error; }
}

export function authenticateWorkspace(db: Database.Database, projectId: string, token: WorkspaceAccess) {
  if (token === localDashboardReviewer) {
    const rows = db.prepare("SELECT DISTINCT principal FROM credentials WHERE json_extract(principal,'$.role')='reviewer'").pluck().all() as string[];
    const reviewers = rows.map(row => Principal.parse(JSON.parse(row))).filter(principal => principal.projects.includes(projectId));
    if (reviewers.length !== 1) return fail('forbidden', 'Local dashboard requires one reviewer');
    return reviewers[0]!;
  }
  if (typeof token !== 'string' || token.length < 20 || token.length > 200) return fail('unauthenticated', 'Valid credential required');
  const row = db.prepare('SELECT principal FROM credentials WHERE digest=?').get(digest(token.trim())) as { principal: string } | undefined;
  if (!row) return fail('unauthenticated', 'Valid credential required');
  const principal = Principal.parse(JSON.parse(row.principal));
  if (!principal.projects.includes(projectId)) return fail('forbidden', 'Installation access denied');
  return principal;
}

class Application implements WorkspaceApplication {
  private active = false;
  private dashboardAction = false;
  constructor(private readonly db: Database.Database, private readonly store: MemoryStore, private readonly config: Config, private readonly home: string, private readonly onDraftSubmitted?: DraftObserver) {}
  private require(principal: Principal, roles: Principal['role'][]) { if (!roles.includes(principal.role)) fail('forbidden', 'This operation requires a separate authorized credential'); }
  private acquire(): string {
    const token = randomUUID();
    this.db.transaction(() => {
      const row = this.db.prepare('SELECT pid,token FROM operation_lock WHERE id=1').get() as { pid: number; token: string } | undefined;
      if (row) {
        let alive = true;
        try { process.kill(row.pid, 0); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ESRCH') alive = false; }
        if (alive) fail('conflict', 'Another operation is active. Retry after it completes');
        this.db.prepare('DELETE FROM operation_lock WHERE id=1 AND token=?').run(row.token);
      }
      this.db.prepare('INSERT INTO operation_lock VALUES (1,?,?)').run(process.pid, token);
    }).immediate();
    return token;
  }
  private audit(principal: Principal, command: string, detail: unknown) { this.db.prepare('INSERT INTO audit(body) VALUES (?)').run(canonicalJson({ subject: principal.subject, ...(this.dashboardAction ? { access: 'local-dashboard' } : {}), command, at: now(), detail })); }
  private getDraft(id: string): DraftRecord {
    const row = this.db.prepare('SELECT body FROM drafts WHERE id=?').get(id) as { body: string } | undefined;
    if (!row) return fail('not-found', 'Draft not found');
    const record = JSON.parse(row.body) as DraftRecord;
    Candidate.parse(record.candidate); record.candidate.revisions.forEach(validateRevision);
    if ((record.candidate.projectId !== undefined && record.candidate.projectId !== this.config.projectId) || record.candidate.candidateId !== id) fail('integrity-error', 'Draft identity mismatch');
    if (record.status === 'publishing') {
      const intent = this.db.prepare(`SELECT id FROM operations WHERE kind='publish' AND receipt IS NULL
        AND json_extract(body,'$.binding.candidateId')=? AND json_extract(body,'$.binding.expectedVersion')=?`)
        .get(id, record.candidate.version) as { id: string } | undefined;
      if (intent) record.pendingPublicationRequestId = intent.id;
    }
    return record;
  }
  private saveDraft(record: DraftRecord) { this.db.prepare('INSERT INTO drafts VALUES (?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body').run(record.candidate.candidateId, canonicalJson(record)); }
  private editable(id: string, version: number): DraftRecord {
    const draft = this.getDraft(id);
    if (draft.candidate.version !== version) return fail('conflict', 'Draft version changed');
    if (['publishing', 'published', 'rejected'].includes(draft.status)) return fail('conflict', 'Draft is no longer editable');
    return draft;
  }
  private invalidate(draft: DraftRecord) { draft.plan = null; draft.report = null; draft.approval = null; draft.attestation = null; draft.status = 'draft'; }
  private revision(command: Extract<ApplicationCommand, { command: 'draft.submit' | 'draft.edit' }>, principal: Principal, previous?: Revision): Revision {
    const { projectId, sessionEvidence: claimed, ...wording } = NoteContent.parse(command.content);
    if (projectId !== undefined && projectId !== this.config.projectId) return fail('forbidden', 'Draft belongs to another installation');
    const inherited = previous?.content.sessionEvidence;
    if ((command.source === undefined) !== (command.drafter === undefined)) return fail('invalid-input', 'Supply both the session source and the drafting agent');
    const supplied = command.source && command.drafter ? { source: captureSessionSource(command.source), drafter: command.drafter } : undefined;
    const sessionEvidence = inherited ?? supplied;
    if (!sessionEvidence) return fail('invalid-input', 'A draft requires a session passage and the agent or model that drafted the lesson');
    if ((claimed && canonicalJson(claimed) !== canonicalJson(sessionEvidence)) ||
        (inherited && supplied && canonicalJson(inherited) !== canonicalJson(supplied))) {
      return fail('invalid-input', 'The submitted citation differs from the original session evidence');
    }
    const content = { ...wording, sessionEvidence };
    const payload = { schemaVersion: 1 as const, content, createdAt: now(), author: principal.subject };
    return { ...payload, revisionId: revisionDigest(payload) };
  }
  private async head(): Promise<Head> { return result(await this.store.activeHead(this.config.projectId)); }
  private async currentClosure(head: Head): Promise<Revision[]> {
    if (head.releaseId === null) return [];
    await this.approvedRelease(head.releaseId);
    const release = result(await this.store.getRelease(this.config.projectId, head.releaseId));
    return Promise.all(release.manifest.notes.map(async note => result(await this.store.getRevision(this.config.projectId, note.revisionId))));
  }
  private async approvedRelease(id: string): Promise<Release> {
    const row = this.db.prepare('SELECT body FROM releases WHERE id=?').get(id) as { body: string } | undefined;
    if (!row) return fail('not-found', 'Release was not approved for this installation');
    const release = validateRelease(JSON.parse(row.body));
    const stored = result(await this.store.getRelease(this.config.projectId, id));
    if (canonicalJson(stored) !== canonicalJson(release)) fail('integrity-error', 'Approved release differs from storage');
    return release;
  }
  private async report(draft: DraftRecord): Promise<Report> {
    if (!draft.plan || !draft.report) return fail('evidence-insufficient', 'Record a complete evaluation for this candidate');
    const plan = validateEvaluationPlan(draft.plan);
    await this.checkEvaluationSources(draft, plan.suite.tasks);
    if (digest(plan.candidate) !== digest(draft.candidate) || digest(plan.policy) !== digest(this.config.policy)) return fail('approval-invalid', 'Evaluation does not match the current candidate or policy');
    const computed = recomputeStoredReport(plan, draft.report);
    if (!computed.eligibleForApproval) return fail('evidence-insufficient', 'Evaluation is simulated, incomplete, inconclusive or fails publication policy');
    if (!draft.attestation) return fail('evidence-insufficient', 'Measured evidence requires reviewer attestation');
    return computed;
  }
  private async publicationEvidence(draft: DraftRecord) {
    const report = await this.report(draft);
    const evaluationDigest = digest(report);
    const event = this.db.prepare(`SELECT body FROM audit WHERE json_extract(body,'$.command')='evaluation.record'
      AND json_extract(body,'$.detail.planDigest')=? ORDER BY sequence DESC LIMIT 1`).pluck().get(draft.plan!.planDigest);
    if (typeof event !== 'string') return fail('integrity-error', 'The recorded evaluation event is missing');
    const recorded = JSON.parse(event);
    if (recorded.subject !== draft.attestation!.reviewer || recorded.detail.reportDigest !== evaluationDigest ||
        canonicalJson(recorded.detail.attestation) !== canonicalJson(draft.attestation)) {
      return fail('integrity-error', 'The evaluation report or attestation differs from the recorded evaluation');
    }
    return { evaluationDigest, evaluationBinding: report.binding };
  }
  private async checkEvaluationSources(draft: DraftRecord, tasks: EvaluationPlan['suite']['tasks']) {
    if (!tasks.some(task => task.taskOrigin?.kind === 'observed-incident')) return;
    checkHeldOutSources(draft.candidate, tasks, await this.currentClosure(draft.baseHead));
  }
  private async unchangedHead(draft: DraftRecord) { if (canonicalJson(await this.head()) !== canonicalJson(draft.baseHead)) fail('conflict', 'Active release changed; create a new candidate against the current release'); }

  async execute(credential: WorkspaceAccess, value: ApplicationCommand): Promise<unknown> {
    let lock: string | undefined;
    try {
      if (!this.db.open) fail('storage-unavailable', 'Installation storage is closed');
      const principal = authenticateWorkspace(this.db, this.config.projectId, credential); const command = ApplicationCommand.parse(value);
      if (command.command === 'draft.generate') {
        this.require(principal, ['reviewer', 'administrator']);
        return await generateDraftProposals({ source: command.source, model: command.model, confirmPaid: command.confirmPaid });
      }
      lock = this.acquire(); this.active = true; this.dashboardAction = credential === localDashboardReviewer;
      if (this.config.gitRemote !== undefined) checkPublicationRemote(this.home, this.config.gitRemote);
      return await this.dispatch(principal, command);
    } catch (error) {
      if (error instanceof DomainError) throw error;
      if (error instanceof DraftingError) throw new DomainError('storage-unavailable', error.message);
      if (error instanceof z.ZodError || (error instanceof Error && error.name === 'EvaluationError')) throw new DomainError('invalid-input', 'Invalid command or evaluation input');
      throw new DomainError('storage-unavailable', 'Operation failed');
    } finally {
      if (lock) { this.db.prepare('DELETE FROM operation_lock WHERE id=1 AND token=?').run(lock); this.active = false; this.dashboardAction = false; }
    }
  }
  private async dispatch(principal: Principal, command: ApplicationCommand): Promise<unknown> {
    switch (command.command) {
      case 'status': return { projectId: this.config.projectId, backend: this.config.backend, principal: { subject: principal.subject, role: principal.role }, head: await this.head(), policy: this.config.policy };
      case 'draft.list': return (this.db.prepare('SELECT id FROM drafts ORDER BY rowid DESC').all() as { id: string }[]).map(row => this.getDraft(row.id));
      case 'draft.show': return this.getDraft(command.candidateId);
      case 'draft.submit': {
        this.require(principal, ['agent', 'reviewer']);
        const revision = this.revision(command, principal); const baseHead = await this.head(); const closure = await this.currentClosure(baseHead);
        const revisions = closure.filter(r => r.content.noteId !== revision.content.noteId); revisions.push(revision);
        const candidate = Candidate.parse({ schemaVersion: 1, candidateId: randomUUID(), version: 1, baseReleaseId: baseHead.releaseId, revisions, retiredNoteIds: [], createdAt: now() });
        const draft: DraftRecord = { candidate, baseHead, status: 'draft', plan: null, report: null, approval: null, receipt: null, rejection: null, attestation: null };
        this.db.transaction(() => { this.saveDraft(draft); this.onDraftSubmitted?.(this.db, draft, principal); this.audit(principal, command.command, { candidateId: candidate.candidateId }); }).immediate(); return draft;
      }
      case 'draft.edit': {
        this.require(principal, ['agent', 'reviewer']);
        const draft = this.editable(command.candidateId, command.expectedVersion);
        const previous = draft.candidate.revisions.find(r => r.content.noteId === command.content.noteId);
        const revision = this.revision(command, principal, previous);
        draft.candidate.revisions = draft.candidate.revisions.filter(r => r.content.noteId !== revision.content.noteId); draft.candidate.revisions.push(revision); draft.candidate.version++;
        this.invalidate(draft); this.db.transaction(() => { this.saveDraft(draft); this.audit(principal, command.command, { candidateId: command.candidateId, version: draft.candidate.version }); }).immediate(); return draft;
      }
      case 'draft.retire': {
        this.require(principal, ['reviewer']);
        const baseHead = await this.head();
        if (baseHead.releaseId === null) return fail('conflict', 'Retirement requires an approved active release');
        const release = await this.approvedRelease(baseHead.releaseId);
        const revisions = await this.currentClosure(baseHead);
        const draft = createRetirementDraft({ projectId: this.config.projectId, principal, baseHead, release, revisions, retiredNoteIds: command.retiredNoteIds });
        this.db.transaction(() => { this.saveDraft(draft); this.audit(principal, command.command, { candidateId: draft.candidate.candidateId, retiredNoteIds: draft.candidate.retiredNoteIds }); }).immediate();
        return draft;
      }
      case 'draft.reject': {
        this.require(principal, ['reviewer']); const draft = this.editable(command.candidateId, command.expectedVersion);
        this.invalidate(draft); draft.status = 'rejected'; draft.rejection = { reason: command.reason, reviewer: principal.subject, rejectedAt: now() };
        this.db.transaction(() => { this.saveDraft(draft); this.audit(principal, command.command, draft.rejection); }).immediate(); return draft;
      }
      case 'evaluation.plan': {
        this.require(principal, ['reviewer']); const draft = this.editable(command.candidateId, command.expectedVersion); await this.unchangedHead(draft);
        await this.checkEvaluationSources(draft, command.suite.tasks);
        const plan = createEvaluationPlan({ candidate: draft.candidate, suite: command.suite, runner: command.runner, policy: this.config.policy, simulated: command.simulated, plannedAt: now() });
        this.invalidate(draft); draft.plan = plan; this.db.transaction(() => { this.saveDraft(draft); this.audit(principal, command.command, { planDigest: plan.planDigest }); }).immediate(); return plan;
      }
      case 'evaluation.record': {
        this.require(principal, ['reviewer']); const draft = this.editable(command.candidateId, command.expectedVersion);
        if (!draft.plan || draft.plan.planDigest !== command.planDigest) return fail('conflict', 'Frozen evaluation plan changed or is missing');
        if (!draft.plan.simulated && !command.attestation) return fail('evidence-insufficient', 'Non-simulated evidence requires an explicit reviewer attestation');
        const report = evaluateMeasurements(draft.plan, command.measurements); draft.report = report; draft.approval = null; draft.status = 'evaluated';
        draft.attestation = command.attestation ? { statement: command.attestation, reviewer: principal.subject, recordedAt: now() } : null;
        this.db.transaction(() => { this.saveDraft(draft); this.audit(principal, command.command, { candidateId: command.candidateId, planDigest: command.planDigest, reportDigest: digest(report), attestation: draft.attestation }); }).immediate(); return report;
      }
      case 'review.approve': {
        this.require(principal, ['reviewer']); const draft = this.editable(command.candidateId, command.expectedVersion); await this.unchangedHead(draft); const report = await this.report(draft);
        const approval = Approval.parse({ reviewer: principal.subject, candidateDigest: digest(draft.candidate), evaluationDigest: digest(report), binding: report.binding, approvedAt: now(), reason: command.reason });
        draft.approval = approval; draft.status = 'approved'; this.db.transaction(() => { this.saveDraft(draft); this.audit(principal, command.command, approval); }).immediate(); return approval;
      }
      case 'publish': return this.publish(principal, command);
      case 'release.list': return Promise.all((this.db.prepare('SELECT id FROM releases ORDER BY rowid DESC').all() as { id: string }[]).map(row => this.approvedRelease(row.id)));
      case 'release.show': return this.approvedRelease(command.releaseId);
      case 'release.bundle': {
        const release = await this.approvedRelease(command.releaseId);
        const revisions = await Promise.all(release.manifest.notes.map(async note =>
          result(await this.store.getRevision(this.config.projectId, note.revisionId))));
        return { release, revisions };
      }
      case 'rollback': return this.rollback(principal, command);
      case 'session.pin': {
        this.require(principal, ['agent', 'reviewer']);
        const row = this.db.prepare('SELECT body FROM sessions WHERE subject=? AND id=?').get(principal.subject, command.sessionId) as { body: string } | undefined;
        const previous = row ? SessionPin.parse(JSON.parse(row.body)) : null;
        if (previous && !command.refresh) return previous;
        const head = await this.head(); if (head.releaseId !== null) await this.approvedRelease(head.releaseId);
        const pin = SessionPin.parse({ projectId: this.config.projectId, sessionId: command.sessionId, releaseId: head.releaseId, previousReleaseId: previous?.releaseId ?? null, pinnedAt: now(), reason: previous ? 'explicit-refresh' : 'start' });
        this.db.transaction(() => { this.db.prepare('INSERT INTO sessions VALUES (?,?,?) ON CONFLICT(subject,id) DO UPDATE SET body=excluded.body').run(principal.subject, command.sessionId, canonicalJson(pin)); this.trace(principal, command.sessionId, pin); }).immediate(); return pin;
      }
      case 'retrieve': this.require(principal, ['agent', 'reviewer']); return this.retrieve(principal, command);
      case 'trace.list': return (this.db.prepare('SELECT body FROM traces WHERE subject=? AND session=? ORDER BY sequence').all(principal.subject, command.sessionId) as { body: string }[]).map(row => JSON.parse(row.body));
    }
  }
  private async publish(principal: Principal, command: Extract<ApplicationCommand, { command: 'publish' }>) {
    this.require(principal, ['reviewer']); let draft = this.getDraft(command.candidateId);
    if (draft.candidate.version !== command.expectedVersion) return fail('conflict', 'Draft version changed');
    const row = this.db.prepare('SELECT kind,body,receipt FROM operations WHERE id=?').get(command.requestId) as { kind: string; body: string; receipt: string | null } | undefined;
    let request: PublishRequest;
    const binding = { candidateId: command.candidateId, expectedVersion: command.expectedVersion, reviewer: principal.subject };
    if (row) {
      const saved = JSON.parse(row.body) as { binding: typeof binding; request: PublishRequest };
      if (row.kind !== 'publish' || canonicalJson(saved.binding) !== canonicalJson(binding)) return fail('conflict', 'Request identifier already used');
      request = validatePublication(saved.request);
      if (request.requestId !== command.requestId || request.projectId !== this.config.projectId || canonicalJson(request.expectedHead) !== canonicalJson(draft.baseHead) || request.release.manifest.candidateDigest !== digest(draft.candidate)) return fail('integrity-error', 'Publication intent differs from current candidate identity');
      if (row.receipt) return this.confirmReceipt(row.receipt, request.requestId, request.release.releaseId, request.expectedHead.generation + 1);
      const expectedNotes = draft.candidate.revisions.map(revision => ({ noteId: revision.content.noteId, revisionId: revision.revisionId }));
      if (draft.status !== 'publishing' || canonicalJson(request.revisions) !== canonicalJson(draft.candidate.revisions) ||
          canonicalJson(request.release.manifest.notes) !== canonicalJson(expectedNotes)) {
        return fail('integrity-error', 'Pending publication differs from the saved candidate');
      }
      const manifest = request.release.manifest;
      const evidence = await this.publicationEvidence(draft);
      const evaluationBinding = manifest.schemaVersion !== 1 ? manifest.evaluationBinding : manifest.approval.binding;
      if (manifest.evaluationDigest !== evidence.evaluationDigest ||
          canonicalJson(evaluationBinding) !== canonicalJson(evidence.evaluationBinding)) {
        return fail('integrity-error', 'Pending publication differs from the recorded evaluation');
      }
      if (manifest.schemaVersion === 1) {
        const approval = manifest.approval;
        const recordedApproval = this.db.prepare(`SELECT 1 FROM audit WHERE json_extract(body,'$.command')='review.approve'
          AND json_extract(body,'$.subject')=? AND json_extract(body,'$.detail')=? LIMIT 1`).get(approval.reviewer, canonicalJson(approval));
        if (!recordedApproval || canonicalJson(approval) !== canonicalJson(draft.approval) || manifest.createdAt !== approval.approvedAt) {
          return fail('integrity-error', 'Historical publication differs from the recorded approval');
        }
      }
    } else {
      draft = this.editable(command.candidateId, command.expectedVersion); await this.unchangedHead(draft); const evidence = await this.publicationEvidence(draft);
      if (draft.status !== 'evaluated' && draft.status !== 'approved') return fail('evidence-insufficient', 'Publication requires an evaluated candidate');
      const manifest = { schemaVersion: 3 as const, parentReleaseId: draft.candidate.baseReleaseId,
        candidateDigest: digest(draft.candidate), ...evidence, notes: draft.candidate.revisions.map(r => ({ noteId: r.content.noteId, revisionId: r.revisionId })), createdAt: now() };
      request = validatePublication({ requestId: command.requestId, projectId: this.config.projectId, expectedHead: draft.baseHead, release: { releaseId: digest(manifest), manifest }, revisions: draft.candidate.revisions });
      draft.status = 'publishing';
      this.db.transaction(() => { this.saveDraft(draft); this.db.prepare('INSERT INTO operations VALUES (?,?,?,NULL)').run(command.requestId, 'publish', canonicalJson({ binding, request })); }).immediate();
    }
    const receipt = result(await this.store.publish(request));
    draft.status = 'published'; draft.receipt = receipt; delete draft.pendingPublicationRequestId;
    this.db.transaction(() => { this.db.prepare('INSERT OR IGNORE INTO releases VALUES (?,?)').run(request.release.releaseId, canonicalJson(request.release)); this.saveDraft(draft); this.db.prepare('UPDATE operations SET receipt=? WHERE id=?').run(canonicalJson(receipt), command.requestId); this.audit(principal, 'publish', receipt); }).immediate();
    return receipt;
  }
  private async confirmReceipt(body: string, requestId: string, releaseId: string, generation: number): Promise<Receipt> {
    let receipt: Receipt;
    try { receipt = PublishReceipt.parse(JSON.parse(body)); } catch { return fail('integrity-error', 'Invalid operational publication receipt'); }
    if (receipt.requestId !== requestId || (receipt.projectId !== undefined && receipt.projectId !== this.config.projectId) || receipt.releaseId !== releaseId || receipt.generation !== generation || receipt.backend !== this.config.backend) return fail('integrity-error', 'Operational receipt identity differs from its request');
    const authoritative = result(await this.store.publicationStatus(this.config.projectId, requestId));
    if (authoritative === null || canonicalJson(authoritative) !== canonicalJson(receipt)) return fail('integrity-error', 'Operational receipt differs from authoritative storage');
    return authoritative;
  }
  private async rollback(principal: Principal, command: Extract<ApplicationCommand, { command: 'rollback' }>) {
    this.require(principal, ['reviewer']); await this.approvedRelease(command.targetReleaseId);
    const { command: _command, ...request } = command;
    const activation = { ...request, projectId: this.config.projectId };
    const body = canonicalJson({ activation, reviewer: principal });
    const existing = this.db.prepare('SELECT kind,body,receipt FROM operations WHERE id=?').get(command.requestId) as { kind: string; body: string; receipt: string | null } | undefined;
    if (existing && (existing.kind !== 'rollback' || existing.body !== body)) return fail('conflict', 'Request identifier already used');
    if (existing?.receipt) return this.confirmReceipt(existing.receipt, command.requestId, command.targetReleaseId, command.expectedHead.generation + 1);
    if (!existing) this.db.prepare('INSERT INTO operations VALUES (?,?,?,NULL)').run(command.requestId, 'rollback', body);
    const receipt = result(await this.store.activate(activation, principal));
    this.db.transaction(() => { this.db.prepare('UPDATE operations SET receipt=? WHERE id=?').run(canonicalJson(receipt), command.requestId); this.audit(principal, 'rollback', receipt); }).immediate(); return receipt;
  }
  private trace(principal: Principal, session: string, value: unknown) { this.db.prepare('INSERT INTO traces(subject,session,body) VALUES (?,?,?)').run(principal.subject, session, canonicalJson(value)); }
  private async retrieve(principal: Principal, command: Extract<ApplicationCommand, { command: 'retrieve' }>) {
    const row = this.db.prepare('SELECT body FROM sessions WHERE subject=? AND id=?').get(principal.subject, command.sessionId) as { body: string } | undefined;
    if (!row) return fail('not-found', 'Pin a session before retrieving memory');
    const pin = SessionPin.parse(JSON.parse(row.body));
    const release = pin.releaseId === null ? null : await this.approvedRelease(pin.releaseId);
    const context = new Set(command.applicabilityContext); const terms = [...new Set(command.query.toLocaleLowerCase('en').match(/[\p{L}\p{N}_]+/gu) ?? [])];
    const ranked: { revision: Revision; score: number; explanation: { relevance: number; reliability: number; usefulness: number; freshness: number } }[] = [];
    for (const note of release?.manifest.notes ?? []) {
      const revision = result(await this.store.getRevision(this.config.projectId, note.revisionId)); const content = revision.content;
      if ((content.projectId !== undefined && content.projectId !== this.config.projectId) || (content.expiresAt !== null && Date.parse(content.expiresAt) <= Date.now())) continue;
      if (!context.has(content.applicability.scope) || content.applicability.prerequisites.some(item => !context.has(item)) || content.applicability.exceptions.some(item => context.has(item))) continue;
      const text = `${content.title} ${content.lesson}`.toLocaleLowerCase('en');
      const relevance = terms.length ? terms.filter(term => text.includes(term)).length / terms.length : 0;
      if (!relevance) continue;
      const reliability = content.evidence.filter(e => e.verification === 'verified').length / content.evidence.length;
      const explanation = { relevance, reliability, usefulness: 0.5, freshness: 0.5 };
      const score = Object.entries(DEFAULT_RANKING).reduce((sum, [key, weight]) => sum + explanation[key as keyof typeof explanation] * weight, 0);
      ranked.push({ revision, score, explanation });
    }
    ranked.sort((a, b) => b.score - a.score || a.revision.revisionId.localeCompare(b.revision.revisionId));
    const response = { sessionId: command.sessionId, releaseId: pin.releaseId, tokenizer: 'utf8-byte-v1', policyDigest: digest({ weights: DEFAULT_RANKING, tokenizer: 'utf8-byte-v1', applicability: 'exact-context-v1' }), evidenceKind: 'delivery' as const, referenceOnly: true, totalTokens: 0, notes: [] as typeof ranked, omitted: ranked.map(item => ({ noteId: item.revision.content.noteId, revisionId: item.revision.revisionId })) };
    const size = () => { for (let i = 0; i < 4; i++) { const bytes = Buffer.byteLength(canonicalJson(response), 'utf8'); if (bytes === response.totalTokens) break; response.totalTokens = bytes; } return response.totalTokens; };
    if (size() > command.tokenBudget) return fail('invalid-input', 'Token budget is too small for retrieval metadata and omission pointers');
    for (const item of ranked) {
      const index = response.omitted.findIndex(pointer => pointer.revisionId === item.revision.revisionId);
      const [pointer] = response.omitted.splice(index, 1); response.notes.push(item);
      if (size() > command.tokenBudget) { response.notes.pop(); response.omitted.splice(index, 0, pointer!); }
    }
    size();
    if (pin.releaseId !== null) this.trace(principal, command.sessionId, DeliveryTrace.parse({ projectId: this.config.projectId, sessionId: command.sessionId, releaseId: pin.releaseId, revisionIds: response.notes.map(n => n.revision.revisionId), tokenizer: response.tokenizer, policyDigest: response.policyDigest, totalTokens: response.totalTokens, deliveredAt: now(), evidenceKind: 'delivery' }));
    return response;
  }
  async close(): Promise<void> { if (this.active) fail('conflict', 'Publisher operation is still active'); await this.store.close(); if (this.db.open) this.db.close(); }
}
