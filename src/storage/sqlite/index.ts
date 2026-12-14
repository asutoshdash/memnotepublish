import Database from 'better-sqlite3';
import { resolve } from 'node:path';
import { existsSync, statSync } from 'node:fs';
import { z } from 'zod';
import { ActiveHead, ActivationRequest, Digest, Id, Principal, PublishReceipt, canonicalJson, digest, validatePublication, validateRelease, validateRevision, validateSnapshot } from '../../contracts/index.js';
import type { MemoryStore, PortableSnapshot, PublishRequest, Release, Result, Revision } from '../../contracts/index.js';

type Head = z.infer<typeof ActiveHead>;
type Receipt = z.infer<typeof PublishReceipt>;
class StoreError extends Error {
  constructor(readonly code: 'conflict' | 'not-found' | 'forbidden' | 'integrity-error' | 'invalid-input', message: string) { super(message); }
}
type ReceiptRow = { project: string; request: string; digest: string; body: string };
const tables = ['revisions', 'releases', 'heads', 'receipts', 'audit'] as const;
/** Internal storage capability. Caller must authorize publication, backup and restore. */
export class SQLiteMemoryStore implements MemoryStore {
  readonly backend = 'sqlite' as const;
  private db: Database.Database;
  private maintenance = false;
  constructor(readonly filename: string, options: { timeoutMs?: number } = {}) {
    this.db = new Database(filename, { timeout: options.timeoutMs ?? 1000 });
    try {
      this.db.pragma('foreign_keys = ON');
      this.db.pragma('journal_mode = WAL');
      this.db.pragma('synchronous = FULL');
      this.db.transaction(() => {
        const version = this.db.pragma('user_version', { simple: true });
        if (version !== 0 && version !== 1) throw new StoreError('integrity-error', 'Unsupported database version');
        if (version === 0) {
          this.db.exec(`
            CREATE TABLE revisions(project TEXT NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(project,id));
            CREATE TABLE releases(project TEXT NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(project,id));
            CREATE TABLE heads(project TEXT PRIMARY KEY, release TEXT NOT NULL, generation INTEGER NOT NULL CHECK(generation>0), FOREIGN KEY(project,release) REFERENCES releases(project,id));
            CREATE TABLE receipts(project TEXT NOT NULL, request TEXT NOT NULL, digest TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(project,request));
            CREATE TABLE audit(project TEXT NOT NULL, request TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(project,request), FOREIGN KEY(project,request) REFERENCES receipts(project,request));
            CREATE VIRTUAL TABLE memory_fts USING fts5(project UNINDEXED, release UNINDEXED, revision UNINDEXED, title, lesson);
            PRAGMA user_version = 1;
          `);
        }
      }).immediate();
    } catch (error) { this.db.close(); throw error; }
  }
  private run<T>(requestId: string, fn: () => T): Result<T> {
    try {
      if (this.maintenance || !this.db.open) throw new Error('Unavailable');
      return { ok: true, value: fn() };
    } catch (error) {
      const code = error instanceof StoreError ? error.code : error instanceof z.ZodError ? 'invalid-input' : 'storage-unavailable';
      return { ok: false, error: { code, message: error instanceof StoreError ? error.message : code === 'invalid-input' ? 'Invalid storage input' : 'Storage operation unavailable', retryable: code === 'storage-unavailable', requestId: Id.safeParse(requestId).success ? requestId : 'storage' } };
    }
  }
  private parse<T>(fn: () => T): T { try { return fn(); } catch { throw new StoreError('invalid-input', 'Invalid content or identity'); } }
  private head(project: string): Head {
    const row = this.db.prepare('SELECT release AS releaseId,generation FROM heads WHERE project=?').get(project);
    return row ? ActiveHead.parse(row) : { releaseId: null, generation: 0 };
  }
  private read<T>(table: 'revisions' | 'releases', project: string, id: string, validate: (value: unknown) => T): T {
    const row = this.db.prepare(`SELECT body FROM ${table} WHERE project=? AND id=?`).get(project, id) as { body: string } | undefined;
    if (!row) throw new StoreError('not-found', 'Stored object not found');
    try {
      const value = validate(JSON.parse(row.body));
      const object = value as Release | Revision;
      const metadata = 'manifest' in object ? object.manifest : object.content;
      const scope = 'projectId' in metadata ? metadata.projectId : undefined;
      const storedId = 'manifest' in object ? object.releaseId : object.revisionId;
      if (storedId !== id || (scope !== undefined && scope !== project)) throw new Error('Key mismatch');
      return value;
    } catch { throw new StoreError('integrity-error', 'Stored object integrity failed'); }
  }
  private insert(table: 'revisions' | 'releases', project: string, id: string, value: unknown) {
    const body = canonicalJson(value);
    const old = this.db.prepare(`SELECT body FROM ${table} WHERE project=? AND id=?`).get(project, id) as { body: string } | undefined;
    if (old && old.body !== body) throw new StoreError('integrity-error', 'Immutable object differs');
    if (!old) this.db.prepare(`INSERT INTO ${table} VALUES(?,?,?)`).run(project, id, body);
  }
  private retry(project: string, request: string, hash: string): Receipt | undefined {
    const row = this.db.prepare('SELECT digest,body FROM receipts WHERE project=? AND request=?').get(project, request) as { digest: string; body: string } | undefined;
    if (!row) return undefined;
    if (row.digest !== hash) throw new StoreError('conflict', 'Request identity already used');
    return this.receipt(row.body, project, request);
  }
  private receipt(body: string, project: string, request: string): Receipt {
    try {
      const receipt = PublishReceipt.parse(JSON.parse(body));
      if ((receipt.projectId !== undefined && receipt.projectId !== project) || receipt.requestId !== request || receipt.backend !== 'sqlite') throw new Error('Receipt key mismatch');
      return receipt;
    } catch { throw new StoreError('integrity-error', 'Stored receipt integrity failed'); }
  }
  private cas(project: string, expected: Head) {
    if (canonicalJson(this.head(project)) !== canonicalJson(expected)) throw new StoreError('conflict', 'Active release changed');
  }
  private finish(project: string, request: string, hash: string, release: Release, expected: Head, event: unknown): Receipt {
    const receipt = PublishReceipt.parse({ requestId: request, ...(release.manifest.schemaVersion === 3 ? {} : { projectId: project }), releaseId: release.releaseId, backend: 'sqlite', gitCommit: null, committedAt: new Date().toISOString(), generation: expected.generation + 1 });
    this.db.prepare('INSERT INTO heads VALUES(?,?,?) ON CONFLICT(project) DO UPDATE SET release=excluded.release,generation=excluded.generation').run(project, release.releaseId, receipt.generation);
    this.db.prepare('INSERT INTO receipts VALUES(?,?,?,?)').run(project, request, hash, canonicalJson(receipt));
    this.db.prepare('INSERT INTO audit VALUES(?,?,?)').run(project, request, canonicalJson(event));
    return receipt;
  }
  async publish(value: PublishRequest): Promise<Result<Receipt>> {
    return this.run(value?.requestId, () => {
      const request = this.parse(() => validatePublication(value));
      return this.db.transaction(() => {
        const hash = digest({ operation: 'publish', request });
        const previous = this.retry(request.projectId, request.requestId, hash);
        if (previous) return previous;
        this.cas(request.projectId, request.expectedHead);
        for (const revision of request.revisions) this.insert('revisions', request.projectId, revision.revisionId, revision);
        this.insert('releases', request.projectId, request.release.releaseId, request.release);
        this.indexRelease(request.projectId, request.release, request.revisions);
        return this.finish(request.projectId, request.requestId, hash, request.release, request.expectedHead, { operation: 'publish', request });
      }).immediate();
    });
  }
  async publicationStatus(projectId: string, requestId: string): Promise<Result<Receipt | null>> {
    return this.run(requestId, () => {
      Id.parse(projectId); Id.parse(requestId);
      const row = this.db.prepare('SELECT body FROM receipts WHERE project=? AND request=?').get(projectId, requestId) as { body: string } | undefined;
      return row ? this.receipt(row.body, projectId, requestId) : null;
    });
  }
  async activeHead(projectId: string): Promise<Result<Head>> { return this.run('active-head', () => this.head(Id.parse(projectId))); }
  async getRelease(projectId: string, releaseId: string): Promise<Result<Release>> { return this.run('read-release', () => this.read('releases', Id.parse(projectId), Digest.parse(releaseId), validateRelease)); }
  async getRevision(projectId: string, revisionId: string): Promise<Result<Revision>> { return this.run('read-revision', () => this.read('revisions', Id.parse(projectId), Digest.parse(revisionId), validateRevision)); }
  async activate(value: z.infer<typeof ActivationRequest>, principal: z.infer<typeof Principal>): Promise<Result<Receipt>> {
    return this.run(value?.requestId, () => {
      const request = ActivationRequest.parse(value); const reviewer = Principal.parse(principal);
      if (reviewer.role !== 'reviewer' || !reviewer.projects.includes(request.projectId)) throw new StoreError('forbidden', 'Reviewer access required');
      return this.db.transaction(() => {
        const hash = digest({ operation: 'activate', request, reviewer });
        const previous = this.retry(request.projectId, request.requestId, hash);
        if (previous) return previous;
        this.cas(request.projectId, request.expectedHead);
        const target = this.read('releases', request.projectId, request.targetReleaseId, validateRelease);
        this.indexRelease(request.projectId, target, target.manifest.notes.map(n => this.read('revisions', request.projectId, n.revisionId, validateRevision)));
        return this.finish(request.projectId, request.requestId, hash, target, request.expectedHead, { operation: 'activate', request, reviewer });
      }).immediate();
    });
  }
  private snapshot(project: string): PortableSnapshot {
    const readAll = (table: 'releases' | 'revisions') => (this.db.prepare(`SELECT id FROM ${table} WHERE project=? ORDER BY id`).all(project) as { id: string }[]).map(r => table === 'releases' ? this.read(table, project, r.id, validateRelease) : this.read(table, project, r.id, validateRevision));
    try { return validateSnapshot({ schemaVersion: 1, projectId: project, activeReleaseId: this.head(project).releaseId, releases: readAll('releases'), revisions: readAll('revisions') }); }
    catch { throw new StoreError('integrity-error', 'Stored history integrity failed'); }
  }
  async exportProject(projectId: string): Promise<Result<PortableSnapshot>> { return this.run('export', () => this.db.transaction(() => this.snapshot(Id.parse(projectId)))()); }
  async importProject(value: PortableSnapshot): Promise<Result<void>> {
    return this.run('import', () => {
      const snapshot = this.parse(() => validateSnapshot(value));
      this.db.transaction(() => {
        for (const revision of snapshot.revisions) this.insert('revisions', snapshot.projectId, revision.revisionId, revision);
        for (const release of snapshot.releases) this.insert('releases', snapshot.projectId, release.releaseId, release);
        // Archived imports are intentionally not indexed until explicitly activated/published.
      }).immediate();
    });
  }
  private indexRelease(project: string, release: Release, revisions: Revision[]) {
    this.db.prepare('DELETE FROM memory_fts WHERE project=? AND release=?').run(project, release.releaseId);
    const insert = this.db.prepare('INSERT INTO memory_fts(project,release,revision,title,lesson) VALUES(?,?,?,?,?)');
    for (const revision of revisions) insert.run(project, release.releaseId, revision.revisionId, revision.content.title, revision.content.lesson);
  }
  async rebuildIndex(projectId: string): Promise<Result<void>> {
    return this.run('rebuild-index', () => this.db.transaction(() => {
      const project = Id.parse(projectId); const snapshot = this.snapshot(project);
      this.db.prepare('DELETE FROM memory_fts WHERE project=?').run(project);
      const published = new Set((this.db.prepare('SELECT body FROM receipts WHERE project=?').all(project) as { body: string }[]).map(row => PublishReceipt.parse(JSON.parse(row.body)).releaseId));
      for (const release of snapshot.releases.filter(r => published.has(r.releaseId))) this.indexRelease(project, release, release.manifest.notes.map(n => this.read('revisions', project, n.revisionId, validateRevision)));
    }).immediate());
  }
  private sameFile(path: string): boolean {
    if (resolve(path) === resolve(this.filename)) return true;
    if (!existsSync(path) || !existsSync(this.filename)) return false;
    const a = statSync(path); const b = statSync(this.filename);
    return a.dev === b.dev && a.ino === b.ino;
  }
  async backup(destination: string): Promise<Result<void>> {
    const check = this.run('backup', () => { if (!destination || this.sameFile(destination)) throw new StoreError('invalid-input', 'Backup requires a separate path'); });
    if (!check.ok) return check;
    this.maintenance = true;
    try { await this.db.backup(destination); return { ok: true, value: undefined }; }
    catch { return { ok: false, error: { code: 'storage-unavailable', message: 'Backup unavailable', retryable: true, requestId: 'backup' } }; }
    finally { this.maintenance = false; }
  }
  /** Transactional restore keeps the live inode and serializes against other connections.
   * This restores all v1 authoritative/operational tables; indexes are derived afterwards.
   */
  async restore(source: string): Promise<Result<void>> {
    return this.run('restore', () => {
      if (!source || this.sameFile(source)) throw new StoreError('invalid-input', 'Restore requires a separate path');
      const backup = new Database(source, { readonly: true, fileMustExist: true });
      let data: Record<string, unknown[]>;
      try {
        data = backup.transaction(() => {
          if (backup.pragma('user_version', { simple: true }) !== 1 || backup.pragma('integrity_check', { simple: true }) !== 'ok' || (backup.pragma('foreign_key_check') as unknown[]).length !== 0) throw new StoreError('integrity-error', 'Invalid backup');
          const result: Record<string, unknown[]> = {};
          for (const table of tables) result[table] = backup.prepare(`SELECT * FROM ${table}`).all();
          return result;
        })();
      } finally { backup.close(); }
      this.db.transaction(() => {
        this.db.exec('DELETE FROM audit; DELETE FROM receipts; DELETE FROM heads; DELETE FROM releases; DELETE FROM revisions; DELETE FROM memory_fts;');
        for (const table of tables) {
          const columns = table === 'revisions' || table === 'releases' ? ['project','id','body'] : table === 'heads' ? ['project','release','generation'] : table === 'receipts' ? ['project','request','digest','body'] : ['project','request','body'];
          const insert = this.db.prepare(`INSERT INTO ${table} VALUES(${columns.map(() => '?').join(',')})`);
          for (const raw of data[table]!) { const row = raw as Record<string, string | number>; insert.run(...columns.map(c => row[c])); }
        }
        const receipts = (data.receipts! as ReceiptRow[]).map(row => ({
          row,
          receipt: this.receipt(row.body, row.project, row.request),
        }));
        const projects = this.db.prepare('SELECT project FROM releases UNION SELECT project FROM revisions UNION SELECT project FROM heads').all() as { project: string }[];
        for (const { project } of projects) {
          Id.parse(project); const snapshot = this.snapshot(project);
          const published = new Set(receipts.filter(item => item.row.project === project).map(item => item.receipt.releaseId));
          for (const release of snapshot.releases.filter(r => published.has(r.releaseId))) this.indexRelease(project, release, release.manifest.notes.map(n => this.read('revisions', project, n.revisionId, validateRevision)));
        }
        for (const { row, receipt } of receipts) {
          Digest.parse(row.digest);
          const release = this.read('releases', row.project, receipt.releaseId, validateRelease);
          if ((release.manifest.schemaVersion === 3) !== (receipt.projectId === undefined)) {
            throw new StoreError('integrity-error', 'Backup receipt differs from its release format');
          }
          const audit = this.db.prepare('SELECT body FROM audit WHERE project=? AND request=?').get(row.project, row.request) as { body: string } | undefined;
          if (!audit) throw new StoreError('integrity-error', 'Missing backup audit');
          const event = JSON.parse(audit.body) as { operation: string; request: unknown; reviewer?: unknown };
          const request = event.operation === 'publish' ? validatePublication(event.request) : event.operation === 'activate' ? ActivationRequest.parse(event.request) : null;
          if (!request || digest(event) !== row.digest || request.projectId !== row.project || request.requestId !== row.request || receipt.generation !== request.expectedHead.generation + 1 || receipt.releaseId !== ('release' in request ? request.release.releaseId : request.targetReleaseId)) throw new StoreError('integrity-error', 'Invalid backup audit');
          if (event.operation === 'activate') {
            const actor = Principal.parse(event.reviewer);
            if (actor.role !== 'reviewer' || !actor.projects.includes(row.project)) throw new StoreError('integrity-error', 'Invalid backup reviewer');
          }
          if (this.head(row.project).generation < receipt.generation) throw new StoreError('integrity-error', 'Invalid backup head');
        }
        for (const raw of data.heads!) {
          const row = raw as { project: string; release: string; generation: number };
          const matching = receipts.filter(({ row: key, receipt }) => key.project === row.project && receipt.generation === row.generation && receipt.releaseId === row.release);
          if (matching.length !== 1) throw new StoreError('integrity-error', 'Unconfirmed backup head');
        }
      }).immediate();
    });
  }
  async close(): Promise<void> { if (this.maintenance) throw new Error('Storage maintenance in progress'); if (this.db.open) this.db.close(); }
}
