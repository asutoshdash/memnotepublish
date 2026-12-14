import { execFileSync } from 'node:child_process';
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import Database from 'better-sqlite3';
import { z } from 'zod';
import { ActiveHead, ActivationRequest, Digest, Id, Principal, PublishReceipt, canonicalJson, digest, validatePublication, validateRelease, validateRevision, validateSnapshot } from '../../contracts/index.js';
import type { MemoryStore, PortableSnapshot, PublishRequest, Release, Result, Revision } from '../../contracts/index.js';

const Oid = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/);
// Historical events reconstruct the original receipt byte-for-byte. Version 2 receipts omit the storage namespace.
const Event = z.strictObject({ receiptVersion: z.literal(2).optional(), requestId: Id, requestDigest: Digest, operation: z.enum(['publish', 'activate', 'import']), committedAt: z.iso.datetime(), releaseId: Digest.nullable(), generation: z.number().int().nonnegative() });
const State = z.strictObject({ format: z.literal('trusted-memory-git-v1'), snapshot: z.unknown(), head: ActiveHead, approved: z.array(Digest), event: Event });
type GitState = Omit<z.infer<typeof State>, 'snapshot'> & { snapshot: PortableSnapshot };
type Journal = { project: string; request: string; digest: string; commit_oid: string; old_oid: string | null; event: string; status: string };
type RefMap = Record<string, string>;
const JournalRecord = z.strictObject({ project: Id, request: Id, digest: Digest, commit_oid: Oid, old_oid: Oid.nullable(), event: z.string(), status: z.literal('confirmed') });
const RestoreRecord = z.strictObject({ from: z.record(z.string(), Oid), to: z.record(z.string(), Oid), journal: z.array(JournalRecord) });
type Code = 'invalid-input' | 'conflict' | 'not-found' | 'forbidden' | 'integrity-error' | 'publication-pending' | 'storage-unavailable';
class StoreError extends Error { constructor(readonly code: Code, message: string) { super(message); } }
const fail = (code: Code, message: string): never => { throw new StoreError(code, message); };

export interface GitMemoryStoreOptions {
  repositoryPath: string;
  statePath: string;
  remote?: string;
  /** Must be an exclusive heads namespace; never use a checked-out branch. */
  branchPrefix?: string;
  /** Test-only crash boundary injection. Production callers omit this. */
  faultInjector?: (point: 'before-prepare' | 'after-intent' | 'after-local-ref' | 'after-push' | 'after-confirmed-ref') => void;
}

/** Internal storage capability. W04 must authenticate approval before publish/import/backup.
 * The dedicated Git refs and journal are administrator-owned, not an input surface for agents.
 * All subprocesses use argument arrays, a bounded timeout and an isolated index-free tree.
 */
export class GitMemoryStore implements MemoryStore {
  readonly backend = 'git' as const;
  private db: Database.Database;
  private readonly repositoryPath: string;
  private readonly statePath: string;
  private readonly prefix: string;
  private readonly remote: string | undefined;
  private readonly fault: GitMemoryStoreOptions['faultInjector'];
  private closed = false;

  constructor(options: GitMemoryStoreOptions) {
    this.repositoryPath = resolve(options.repositoryPath);
    this.statePath = resolve(options.statePath);
    this.prefix = options.branchPrefix ?? 'refs/heads/memory/';
    this.remote = options.remote;
    this.fault = options.faultInjector;
    if (!/^refs\/heads\/[A-Za-z0-9_-]+\/$/.test(this.prefix)) throw new Error('Use an exclusive memory branch namespace');
    if (this.remote !== undefined && !/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(this.remote)) throw new Error('Remote must be a configured remote name');
    this.git(['rev-parse', '--git-dir']);
    if (this.remote) {
      const fetchUrls = this.git(['remote', 'get-url', '--all', this.remote]).split('\n');
      const pushUrls = this.git(['remote', 'get-url', '--push', '--all', this.remote]).split('\n');
      if (fetchUrls.length !== 1 || pushUrls.length !== 1 || fetchUrls[0] !== pushUrls[0]) throw new Error('Remote must have one identical fetch and push endpoint');
    }
    mkdirSync(dirname(this.statePath), { recursive: true });
    this.db = new Database(this.statePath, { timeout: 1000 });
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('synchronous = FULL');
    this.db.pragma('foreign_keys = ON');
    this.db.exec(`CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS journal (project TEXT NOT NULL, request TEXT NOT NULL, digest TEXT NOT NULL, commit_oid TEXT NOT NULL, old_oid TEXT, event TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('pending','confirmed')), PRIMARY KEY(project,request));
      CREATE UNIQUE INDEX IF NOT EXISTS one_pending ON journal(project) WHERE status='pending';
      CREATE VIRTUAL TABLE IF NOT EXISTS memory_index USING fts5(project UNINDEXED, release_id UNINDEXED, revision_id UNINDEXED, title, lesson);`);
    const identity = canonicalJson({ format: 1, repositoryPath: this.repositoryPath, prefix: this.prefix, remote: this.remote ?? null });
    const prior = this.db.prepare('SELECT value FROM metadata WHERE key=?').get('identity') as { value: string } | undefined;
    if (prior && prior.value !== identity) { this.db.close(); throw new Error('Git journal belongs to another repository or configuration'); }
    this.db.prepare('INSERT OR IGNORE INTO metadata VALUES (?,?)').run('identity', identity);
    try { this.recoverRestore(); } catch (error) { this.db.close(); throw error; }
  }

  private git(args: string[], input?: string | Buffer): string {
    return execFileSync('git', ['-C', this.repositoryPath, ...args], {
      encoding: 'utf8', ...(input === undefined ? {} : { input }), timeout: 15000, maxBuffer: 64 * 1024 * 1024,
      stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_AUTHOR_NAME: 'Trusted Memory', GIT_AUTHOR_EMAIL: 'memory@localhost', GIT_COMMITTER_NAME: 'Trusted Memory', GIT_COMMITTER_EMAIL: 'memory@localhost' },
    }).trimEnd();
  }
  private ref(project: string) { return this.prefix + Id.parse(project); }
  private confirmedRef(project: string) { return 'refs/tam/confirmed/' + Id.parse(project); }
  private oid(ref: string): string | null {
    const out = this.git(['for-each-ref', '--format=%(objectname)', ref]);
    return out ? Oid.parse(out) : null;
  }
  private remoteOid(project: string): string | null {
    if (!this.remote) return this.oid(this.ref(project));
    const out = this.git(['ls-remote', '--refs', this.remote, this.ref(project)]);
    return out ? Oid.parse(out.split(/\s/)[0]) : null;
  }
  private parseState(raw: string, project: string): GitState {
    const state = State.parse(JSON.parse(raw));
    const snapshot = validateSnapshot(state.snapshot);
    if (snapshot.projectId !== project || snapshot.activeReleaseId !== state.head.releaseId || new Set(state.approved).size !== state.approved.length || state.approved.some(id => !snapshot.releases.some(r => r.releaseId === id)) || (state.head.releaseId !== null && !state.approved.includes(state.head.releaseId))) fail('integrity-error', 'Invalid Git memory state');
    if (state.event.operation !== 'import') {
      const target = snapshot.releases.find(release => release.releaseId === state.event.releaseId);
      if (!target || (target.manifest.schemaVersion === 3) !== (state.event.receiptVersion === 2)) {
        fail('integrity-error', 'Git event differs from its release format');
      }
    }
    return { ...state, snapshot };
  }
  private readState(oid: string, project: string): GitState {
    Oid.parse(oid);
    const state = this.parseState(this.git(['show', `${oid}:state.json`]), project);
    // The portable snapshot and human-readable files must agree; no mutable index is authoritative.
    for (const release of state.snapshot.releases) if (this.git(['show', `${oid}:releases/${release.releaseId}.json`]) !== canonicalJson(release)) fail('integrity-error', 'Manifest bytes differ from approved snapshot');
    for (const revision of state.snapshot.revisions) if (this.git(['show', `${oid}:notes/${revision.revisionId}.md`]) !== this.markdown(revision).trimEnd()) fail('integrity-error', 'Revision bytes differ from approved snapshot');
    return state;
  }
  private markdown(revision: Revision): string { return `---\n${canonicalJson(revision)}\n---\n\n# ${revision.content.title}\n\n${revision.content.lesson}\n`; }
  private empty(project: string): GitState {
    return { format: 'trusted-memory-git-v1', snapshot: { schemaVersion: 1, projectId: project, activeReleaseId: null, releases: [], revisions: [] }, head: { releaseId: null, generation: 0 }, approved: [], event: { requestId: 'empty', requestDigest: digest(null), operation: 'import', committedAt: '1970-01-01T00:00:00.000Z', releaseId: null, generation: 0 } };
  }
  private state(project: string): GitState {
    const oid = this.oid(this.confirmedRef(project));
    return oid ? this.readState(oid, project) : this.empty(project);
  }
  private receipt(project: string, oid: string, event: z.infer<typeof Event>): PublishReceipt {
    if (event.operation === 'import' || event.releaseId === null) fail('integrity-error', 'Archive is not a publication');
    return PublishReceipt.parse({ requestId: event.requestId, ...(event.receiptVersion === 2 ? {} : { projectId: project }), releaseId: event.releaseId, backend: 'git', gitCommit: oid, committedAt: event.committedAt, generation: event.generation });
  }
  private journal(project: string, request: string): Journal | undefined { return this.db.prepare('SELECT * FROM journal WHERE project=? AND request=?').get(project, request) as Journal | undefined; }
  private pending(project: string): Journal | undefined { return this.db.prepare("SELECT * FROM journal WHERE project=? AND status='pending'").get(project) as Journal | undefined; }
  private findEvent(project: string, request: string): { oid: string; event: z.infer<typeof Event> } | undefined {
    const head = this.oid(this.confirmedRef(project));
    if (!head) return undefined;
    for (const oid of this.git(['rev-list', '--first-parent', head]).split('\n')) {
      const state = this.readState(oid, project);
      if (state.event.requestId === request) return { oid, event: state.event };
    }
    return undefined;
  }
  private checkHead(state: GitState, expected: z.infer<typeof ActiveHead>) {
    if (canonicalJson(state.head) !== canonicalJson(expected)) fail('conflict', 'Active release or generation changed');
  }
  private merge(state: GitState, snapshot: PortableSnapshot) {
    for (const [items, additions, key] of [[state.snapshot.releases, snapshot.releases, 'releaseId'], [state.snapshot.revisions, snapshot.revisions, 'revisionId']] as const) {
      for (const item of additions) {
        const existing = (items as (Release | Revision)[]).find(old => ('releaseId' in old ? old.releaseId : old.revisionId) === ('releaseId' in item ? item.releaseId : item.revisionId));
        if (existing && canonicalJson(existing) !== canonicalJson(item)) fail('integrity-error', `Immutable ${key} changed`);
        if (!existing) (items as (Release | Revision)[]).push(item);
      }
    }
    validateSnapshot(state.snapshot);
  }
  private commit(state: GitState, parent: string | null): string {
    const blob = (value: string) => this.git(['hash-object', '-w', '--stdin'], value);
    const tree = (entries: [string, string, string][]) => this.git(['mktree'], entries.map(([mode, oid, name]) => `${mode} ${mode === '040000' ? 'tree' : 'blob'} ${oid}\t${name}\n`).join(''));
    const releases = tree(state.snapshot.releases.map(r => ['100644', blob(canonicalJson(r)), r.releaseId + '.json']));
    const notes = tree(state.snapshot.revisions.map(r => ['100644', blob(this.markdown(r)), r.revisionId + '.md']));
    const root = tree([['100644', blob(canonicalJson(state)), 'state.json'], ['040000', releases, 'releases'], ['040000', notes, 'notes']]);
    return this.git(['commit-tree', root, ...(parent ? ['-p', parent] : []), '-m', `Trusted memory ${state.event.operation} ${state.event.requestId}`]);
  }
  private prepare(project: string, state: GitState, expectedStateDigest: string): Journal {
    this.fault?.('before-prepare');
    return this.db.transaction(() => {
      if (this.pending(project)) fail('publication-pending', 'A publication requires reconciliation');
      if (digest(this.state(project)) !== expectedStateDigest) fail('conflict', 'Confirmed state changed during preparation');
      if (this.git(['worktree', 'list', '--porcelain']).split('\n').includes('branch ' + this.ref(project))) fail('conflict', 'Memory branch must not be checked out');
      const old = this.oid(this.confirmedRef(project));
      if (this.oid(this.ref(project)) !== old || this.remoteOid(project) !== old) fail('conflict', 'Memory branch changed; reconcile before publishing');
      const oid = this.commit(state, old);
      const row: Journal = { project, request: state.event.requestId, digest: state.event.requestDigest, commit_oid: oid, old_oid: old, event: canonicalJson(state.event), status: 'pending' };
      this.db.prepare('INSERT INTO journal VALUES (@project,@request,@digest,@commit_oid,@old_oid,@event,@status)').run(row);
      return row;
    }).immediate();
  }
  private finish(row: Journal, push: boolean): void {
    const recorded = this.readState(row.commit_oid, row.project).event;
    if (canonicalJson(recorded) !== row.event || recorded.requestDigest !== row.digest || recorded.requestId !== row.request) fail('integrity-error', 'Journal differs from authoritative Git event');
    if (row.status === 'confirmed') {
      const confirmed = this.oid(this.confirmedRef(row.project));
      if (!confirmed || !this.isAncestor(row.commit_oid, confirmed)) fail('integrity-error', 'Receipt is outside confirmed Git history');
      return;
    }
    const local = this.oid(this.ref(row.project));
    if (local === row.old_oid) {
      if (this.git(['worktree', 'list', '--porcelain']).split('\n').includes('branch ' + this.ref(row.project))) fail('conflict', 'Memory branch must not be checked out');
      this.git(['update-ref', this.ref(row.project), row.commit_oid, row.old_oid ?? '0'.repeat(row.commit_oid.length)]);
    } else if (local !== row.commit_oid) fail('conflict', 'Memory branch changed during publication');
    this.fault?.('after-local-ref');
    if (this.remote) {
      let remote: string | null;
      try { remote = this.remoteOid(row.project); } catch { return fail('publication-pending', 'Remote acceptance cannot currently be determined'); }
      if (!this.remoteContains(row, remote)) {
        if (remote !== row.old_oid) fail('conflict', 'Remote memory branch changed during publication');
        if (!push) fail('publication-pending', 'Remote acceptance is not confirmed');
        try { this.git(['push', '--porcelain', this.remote, `${row.commit_oid}:${this.ref(row.project)}`]); } catch { /* A lost acknowledgment is resolved by reading the remote ref. */ }
        try { remote = this.remoteOid(row.project); } catch { return fail('publication-pending', 'Remote acceptance cannot currently be determined'); }
        if (!this.remoteContains(row, remote)) fail('publication-pending', 'Remote acceptance is not confirmed');
      }
    }
    this.fault?.('after-push');
    this.readState(row.commit_oid, row.project);
    const confirmed = this.oid(this.confirmedRef(row.project));
    if (confirmed !== row.commit_oid) {
      if (confirmed !== row.old_oid) fail('conflict', 'Confirmed memory head changed');
      this.git(['update-ref', this.confirmedRef(row.project), row.commit_oid, row.old_oid ?? '0'.repeat(row.commit_oid.length)]);
    }
    this.fault?.('after-confirmed-ref');
    this.db.prepare("UPDATE journal SET status='confirmed' WHERE project=? AND request=?").run(row.project, row.request);
  }
  private isAncestor(ancestor: string, descendant: string): boolean {
    try { this.git(['merge-base', '--is-ancestor', ancestor, descendant]); return true; } catch { return false; }
  }
  private remoteContains(row: Journal, remote: string | null): boolean {
    if (remote === row.commit_oid) return true;
    if (!remote || remote === row.old_oid || !this.remote) return false;
    // Fetch objects only: never update a tracking ref, checkout, index, or FETCH_HEAD.
    try { this.git(['fetch', '--no-tags', '--no-write-fetch-head', '--refmap=', this.remote, this.ref(row.project)]); }
    catch { return fail('publication-pending', 'Remote ancestry cannot currently be determined'); }
    return this.isAncestor(row.commit_oid, remote);
  }
  private reconcile(project: string) { const row = this.pending(project); if (row) this.finish(row, false); }
  private retry(project: string, request: string, requestDigest: string): PublishReceipt | undefined {
    const row = this.journal(project, request);
    if (row) {
      if (row.digest !== requestDigest) fail('conflict', 'Request identifier was already used with different content');
      this.finish(row, true);
      return this.receipt(project, row.commit_oid, Event.parse(JSON.parse(row.event)));
    }
    const found = this.findEvent(project, request);
    if (found) {
      if (found.event.requestDigest !== requestDigest) fail('conflict', 'Request identifier was already used with different content');
      return this.receipt(project, found.oid, found.event);
    }
    return undefined;
  }
  private result<T>(requestId: string, fn: () => T): Result<T> {
    try {
      if (this.closed) fail('storage-unavailable', 'Git memory store is closed');
      return { ok: true, value: fn() };
    } catch (error) {
      const code = error instanceof StoreError ? error.code : error instanceof z.ZodError ? 'invalid-input' : 'storage-unavailable';
      return { ok: false, error: { code, message: error instanceof StoreError ? error.message : code === 'invalid-input' ? 'Invalid storage input' : 'Git memory operation failed', retryable: code === 'publication-pending' || code === 'storage-unavailable', requestId: Id.safeParse(requestId).success ? requestId : 'storage' } };
    }
  }
  async publish(value: PublishRequest): Promise<Result<PublishReceipt>> {
    return this.result(value?.requestId ?? 'publish', () => {
      let request: PublishRequest;
      try { request = validatePublication(value); } catch { return fail('invalid-input', 'Invalid publication closure or identity'); }
      const requestDigest = digest({ operation: 'publish', request });
      const prior = this.retry(request.projectId, request.requestId, requestDigest);
      if (prior) return prior;
      this.reconcile(request.projectId);
      const state = this.state(request.projectId);
      const expectedStateDigest = digest(state);
      this.checkHead(state, request.expectedHead);
      this.merge(state, { schemaVersion: 1, projectId: request.projectId, activeReleaseId: null, releases: [request.release], revisions: request.revisions });
      state.head = { releaseId: request.release.releaseId, generation: state.head.generation + 1 };
      state.snapshot.activeReleaseId = state.head.releaseId;
      if (!state.approved.includes(request.release.releaseId)) state.approved.push(request.release.releaseId);
      state.event = { ...(request.release.manifest.schemaVersion === 3 ? { receiptVersion: 2 } as const : {}), operation: 'publish', requestId: request.requestId, requestDigest, committedAt: new Date().toISOString(), releaseId: state.head.releaseId, generation: state.head.generation };
      const row = this.prepare(request.projectId, state, expectedStateDigest);
      this.fault?.('after-intent');
      this.finish(row, true);
      return this.receipt(request.projectId, row.commit_oid, state.event);
    });
  }
  async publicationStatus(projectId: string, requestId: string): Promise<Result<PublishReceipt | null>> {
    return this.result(requestId, () => {
      Id.parse(projectId); Id.parse(requestId);
      const row = this.journal(projectId, requestId);
      if (row) {
        this.finish(row, false);
        return Event.parse(JSON.parse(row.event)).operation === 'import' ? null : this.receipt(projectId, row.commit_oid, Event.parse(JSON.parse(row.event)));
      }
      const found = this.findEvent(projectId, requestId);
      return found && found.event.operation !== 'import' ? this.receipt(projectId, found.oid, found.event) : null;
    });
  }
  async activeHead(projectId: string): Promise<Result<z.infer<typeof ActiveHead>>> { return this.result('active-head', () => { Id.parse(projectId); this.reconcile(projectId); return this.state(projectId).head; }); }
  async getRelease(projectId: string, releaseId: string): Promise<Result<Release>> {
    return this.result('get-release', () => { Id.parse(projectId); Digest.parse(releaseId); this.reconcile(projectId); const release = this.state(projectId).snapshot.releases.find(r => r.releaseId === releaseId); return release ? validateRelease(release) : fail('not-found', 'Release not found'); });
  }
  async getRevision(projectId: string, revisionId: string): Promise<Result<Revision>> {
    return this.result('get-revision', () => { Id.parse(projectId); Digest.parse(revisionId); this.reconcile(projectId); const revision = this.state(projectId).snapshot.revisions.find(r => r.revisionId === revisionId); return revision ? validateRevision(revision) : fail('not-found', 'Revision not found'); });
  }
  async activate(value: z.infer<typeof ActivationRequest>, reviewerValue: Principal): Promise<Result<PublishReceipt>> {
    return this.result(value?.requestId ?? 'activate', () => {
      const request = ActivationRequest.parse(value); const reviewer = Principal.parse(reviewerValue);
      if (reviewer.role !== 'reviewer' || !reviewer.projects.includes(request.projectId)) fail('forbidden', 'Reviewer access required');
      const requestDigest = digest({ operation: 'activate', request, reviewer });
      const prior = this.retry(request.projectId, request.requestId, requestDigest); if (prior) return prior;
      this.reconcile(request.projectId);
      const state = this.state(request.projectId); const expectedStateDigest = digest(state); this.checkHead(state, request.expectedHead);
      const target = state.snapshot.releases.find(r => r.releaseId === request.targetReleaseId);
      if (!target) return fail('not-found', 'Release not found');
      state.head = { releaseId: request.targetReleaseId, generation: state.head.generation + 1 };
      state.snapshot.activeReleaseId = state.head.releaseId;
      if (!state.approved.includes(request.targetReleaseId)) state.approved.push(request.targetReleaseId);
      state.event = { ...(target.manifest.schemaVersion === 3 ? { receiptVersion: 2 } as const : {}), operation: 'activate', requestId: request.requestId, requestDigest, committedAt: new Date().toISOString(), releaseId: state.head.releaseId, generation: state.head.generation };
      const row = this.prepare(request.projectId, state, expectedStateDigest); this.fault?.('after-intent'); this.finish(row, true);
      return this.receipt(request.projectId, row.commit_oid, state.event);
    });
  }
  async exportProject(projectId: string): Promise<Result<PortableSnapshot>> { return this.result('export', () => { Id.parse(projectId); this.reconcile(projectId); return validateSnapshot(this.state(projectId).snapshot); }); }
  async importProject(value: PortableSnapshot): Promise<Result<void>> {
    return this.result('import', () => {
      let snapshot: PortableSnapshot;
      try { snapshot = validateSnapshot(value); } catch { return fail('invalid-input', 'Invalid snapshot closure or identity'); }
      const requestDigest = digest({ operation: 'import', snapshot }); const requestId = 'import_' + requestDigest;
      const row = this.journal(snapshot.projectId, requestId);
      if (row) { this.finish(row, true); return; }
      if (this.findEvent(snapshot.projectId, requestId)) return;
      this.reconcile(snapshot.projectId);
      const state = this.state(snapshot.projectId); const expectedStateDigest = digest(state); this.merge(state, snapshot);
      state.event = { operation: 'import', requestId, requestDigest, committedAt: new Date().toISOString(), releaseId: state.head.releaseId, generation: state.head.generation };
      const prepared = this.prepare(snapshot.projectId, state, expectedStateDigest); this.fault?.('after-intent'); this.finish(prepared, true);
    });
  }
  async rebuildIndex(projectId: string): Promise<Result<void>> {
    return this.result('rebuild-index', () => {
      Id.parse(projectId); this.reconcile(projectId); const state = this.state(projectId);
      this.indexState(projectId, state);
    });
  }
  private indexState(projectId: string, state: GitState) {
    this.db.transaction(() => {
        this.db.prepare('DELETE FROM memory_index WHERE project=?').run(projectId);
        const insert = this.db.prepare('INSERT INTO memory_index VALUES (?,?,?,?,?)');
        for (const release of state.snapshot.releases.filter(r => state.approved.includes(r.releaseId))) for (const note of release.manifest.notes) {
          const revision = state.snapshot.revisions.find(r => r.revisionId === note.revisionId)!;
          insert.run(projectId, release.releaseId, revision.revisionId, revision.content.title, revision.content.lesson);
        }
    }).immediate();
  }
  async searchIndex(projectId: string, query: string): Promise<Result<{ releaseId: string; revisionId: string }[]>> {
    return this.result('search', () => {
      Id.parse(projectId); z.string().min(1).max(1000).parse(query); this.reconcile(projectId);
      const state = this.state(projectId);
      this.indexState(projectId, state);
      const rows = this.db.prepare('SELECT release_id AS releaseId, revision_id AS revisionId FROM memory_index WHERE project=? AND memory_index MATCH ? ORDER BY rank LIMIT 100').all(projectId, '"' + query.replaceAll('"', '""') + '"') as { releaseId: string; revisionId: string }[];
      return rows.filter(row => state.approved.includes(row.releaseId) && state.snapshot.releases.some(r => r.releaseId === row.releaseId && r.manifest.notes.some(n => n.revisionId === row.revisionId)));
    });
  }

  private memoryRefs(): RefMap {
    const result: RefMap = {};
    for (const prefix of [this.prefix, 'refs/tam/confirmed/']) {
      const output = this.git(['for-each-ref', '--format=%(refname) %(objectname)', prefix]);
      for (const line of output ? output.split('\n') : []) { const [ref, oid] = line.split(' '); if (ref && oid) result[ref] = Oid.parse(oid); }
    }
    return result;
  }
  private durableFile(path: string, contents: string | Buffer) {
    const fd = openSync(path, 'wx', 0o600);
    try { writeFileSync(fd, contents); fsyncSync(fd); } finally { closeSync(fd); }
    const dir = openSync(dirname(path), 'r'); try { fsyncSync(dir); } finally { closeSync(dir); }
  }
  async backup(destination: string): Promise<Result<void>> {
    return this.result('backup', () => this.db.transaction(() => {
      if (this.db.prepare("SELECT 1 FROM journal WHERE status='pending'").get()) fail('publication-pending', 'Reconcile pending publications before backup');
      const target = resolve(destination);
      if (existsSync(target)) fail('conflict', 'Backup destination must not exist');
      mkdirSync(target, { recursive: true, mode: 0o700 });
      const refs = this.memoryRefs();
      for (const [ref, oid] of Object.entries(refs)) if (ref.startsWith('refs/tam/confirmed/')) this.readState(oid, ref.slice('refs/tam/confirmed/'.length));
      this.durableFile(resolve(target, 'journal.sqlite'), this.db.serialize());
      if (Object.keys(refs).length) { this.git(['bundle', 'create', resolve(target, 'memory.bundle'), ...Object.keys(refs)]); const fd = openSync(resolve(target, 'memory.bundle'), 'r'); try { fsyncSync(fd); } finally { closeSync(fd); } }
      this.durableFile(resolve(target, 'backup.json'), canonicalJson({ format: 1, prefix: this.prefix, remote: this.remote ?? null, refs }));
    }).immediate());
  }
  private assertRestoreRefs(from: RefMap, to: RefMap) {
    const checkedOut = this.git(['worktree', 'list', '--porcelain']).split('\n').filter(line => line.startsWith('branch ')).map(line => line.slice(7));
    for (const ref of new Set([...Object.keys(from), ...Object.keys(to)])) {
      const current = this.oid(ref); const expected = from[ref] ?? null; const target = to[ref] ?? null;
      if (current === target) continue;
      if (checkedOut.includes(ref)) fail('conflict', 'Restore cannot change a checked-out memory branch');
      if (current !== expected) fail('conflict', 'Memory refs changed during restore');
    }
  }
  private applyRefs(from: RefMap, to: RefMap) {
    this.assertRestoreRefs(from, to);
    const commands = ['start'];
    for (const ref of new Set([...Object.keys(from), ...Object.keys(to)])) {
      const current = this.oid(ref); const expected = from[ref] ?? null; const target = to[ref] ?? null;
      if (current === target) continue;
      if (current !== expected) fail('conflict', 'Memory refs changed during restore');
      if (target) commands.push(`update ${ref} ${target} ${current ?? '0'.repeat(target.length)}`);
      else if (current) commands.push(`delete ${ref} ${current}`);
    }
    commands.push('prepare', 'commit'); this.git(['update-ref', '--stdin'], commands.join('\n') + '\n');
  }
  private recoverRestore() {
    const path = this.statePath + '.restore.json';
    if (!existsSync(path)) return;
    const record = RestoreRecord.parse(JSON.parse(readFileSync(path, 'utf8')));
    this.db.transaction(() => {
      this.applyRefs(record.from, record.to);
      this.db.prepare('DELETE FROM journal').run();
      for (const row of record.journal) this.db.prepare('INSERT INTO journal VALUES (@project,@request,@digest,@commit_oid,@old_oid,@event,@status)').run(row);
      this.db.prepare('DELETE FROM memory_index').run();
    }).immediate();
    unlinkSync(path);
    const dir = openSync(dirname(path), 'r'); try { fsyncSync(dir); } finally { closeSync(dir); }
  }
  /** Administrator must quiesce other store instances during restore. No remote is rewound. */
  async restore(source: string): Promise<Result<void>> {
    return this.result('restore', () => {
      if (this.db.prepare("SELECT 1 FROM journal WHERE status='pending'").get()) fail('publication-pending', 'Reconcile pending publications before restore');
      const target = resolve(source);
      const manifest = z.strictObject({ format: z.literal(1), prefix: z.string(), remote: z.string().nullable(), refs: z.record(z.string(), Oid) }).parse(JSON.parse(readFileSync(resolve(target, 'backup.json'), 'utf8')));
      if (manifest.prefix !== this.prefix || manifest.remote !== (this.remote ?? null)) fail('conflict', 'Backup configuration differs');
      for (const ref of Object.keys(manifest.refs)) {
        const prefix = ref.startsWith(this.prefix) ? this.prefix : ref.startsWith('refs/tam/confirmed/') ? 'refs/tam/confirmed/' : fail('integrity-error', 'Unexpected backup ref');
        Id.parse(ref.slice(prefix.length));
      }
      const db = new Database(resolve(target, 'journal.sqlite'), { readonly: true, fileMustExist: true });
      let journal: z.infer<typeof JournalRecord>[];
      try {
        if (db.pragma('integrity_check', { simple: true }) !== 'ok') fail('integrity-error', 'Backup database integrity failed');
        journal = z.array(JournalRecord).parse(db.prepare('SELECT * FROM journal').all());
        if (new Set(journal.map(row => row.project + '/' + row.request)).size !== journal.length) fail('integrity-error', 'Backup contains duplicate journal identities');
      } finally { db.close(); }
      if (Object.keys(manifest.refs).length) { this.git(['bundle', 'verify', resolve(target, 'memory.bundle')]); this.git(['bundle', 'unbundle', resolve(target, 'memory.bundle')]); }
      for (const [ref, oid] of Object.entries(manifest.refs)) {
        if (ref.startsWith(this.prefix) && manifest.refs[this.confirmedRef(ref.slice(this.prefix.length))] !== oid) fail('integrity-error', 'Backup branch has no matching confirmed ref');
        if (ref.startsWith('refs/tam/confirmed/')) {
          const project = ref.slice('refs/tam/confirmed/'.length); this.readState(oid, project);
          if (manifest.refs[this.ref(project)] !== oid) fail('integrity-error', 'Backup refs are not confirmed');
          if (this.remote && this.remoteOid(project) !== oid) fail('conflict', 'Remote differs from backup; restore never rewinds remote history');
        }
      }
      for (const row of journal) {
        const confirmed = manifest.refs[this.confirmedRef(row.project)];
        if (!confirmed || !this.isAncestor(row.commit_oid, confirmed)) fail('integrity-error', 'Backup journal is outside confirmed history');
        const parents = this.git(['rev-list', '--parents', '-n', '1', row.commit_oid]).split(' ').slice(1);
        if (parents.length !== (row.old_oid === null ? 0 : 1) || (row.old_oid !== null && parents[0] !== row.old_oid)) fail('integrity-error', 'Backup journal parent differs from Git');
        const state = this.readState(row.commit_oid, row.project);
        if (canonicalJson(state.event) !== row.event || state.event.requestDigest !== row.digest || state.event.requestId !== row.request) fail('integrity-error', 'Backup journal differs from Git');
      }
      const from = this.memoryRefs();
      if (this.remote && Object.keys(from).some(ref => !(ref in manifest.refs))) fail('conflict', 'Restore would remove newer remote history');
      const record = RestoreRecord.parse({ from, to: manifest.refs, journal });
      this.assertRestoreRefs(record.from, record.to);
      this.durableFile(this.statePath + '.restore.json', canonicalJson(record));
      this.recoverRestore();
    });
  }
  async close(): Promise<void> { if (!this.closed) { this.db.close(); this.closed = true; } }
}
