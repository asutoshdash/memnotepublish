# Storage contract research for W00

Scope: recommendations for the shared contracts, not implemented adapters. Research uses the W13 base `4c8693ef3e054d9e5c2d04a42ff0171996f70f72` and the local Node `22.13.1`. W01/W02 must prove behavior against the final pinned dependencies.

## Driver recommendation and evidence

Use `better-sqlite3` for operational SQLite and the authoritative SQLite backend, subject to an exact-version runtime smoke test. `npm view better-sqlite3@13.1.1 version engines --json` verified `13.1.1` with Node `>=22` (the sandbox DNS attempt failed; the permitted escalated read succeeded). The upstream master [package manifest](https://github.com/WiseLibs/better-sqlite3/blob/master/package.json) inspected during research instead declares `13.1.0` and Node `>=22`. These establish a compatible engine range, not a successful native-addon load on this machine. The versioned `v13.1.1` source was unavailable through the documentation fetcher; do not silently present master as that release.

The [driver API](https://github.com/WiseLibs/better-sqlite3/blob/master/docs/api.md) provides synchronous transaction wrappers, immediate transactions, prepared statements, a bounded busy timeout, and asynchronous backup completion. Transaction callbacks must not be async: an await would outlive the synchronous transaction. Backup creates an ordinary SQLite file; concurrent changes can affect or restart its work. The upstream [build definitions](https://github.com/WiseLibs/better-sqlite3/blob/master/deps/defines.gypi) enable FTS5, but the installed binary still needs a create/query smoke test.

Application-owned numbered SQL migrations are required; the driver is not a migration framework. Record migration versions transactionally. Explicitly enable foreign keys. Select WAL and `synchronous=FULL` for acknowledged publication durability, then verify the actual PRAGMA values. Keep write transactions short and do not await Git or runner work inside them. SQLite permits a single concurrent writer; `BEGIN IMMEDIATE` can fail with busy contention and requires a bounded application error policy. See [SQLite transactions](https://sqlite.org/lang_transaction.html).

Before W01 completion, test native import, rollback, FTS5 search, migration/reopen, concurrent writers, backup/reopen, and integrity checks on a temporary database. No native compatibility or storage acceptance test was run in this research task.

## Proposed backend-neutral boundary

These are product design recommendations derived from PLAN.md, not claims that upstream libraries enforce application policy.

- Every operation takes a project identity. Composite keys and foreign keys must prevent revisions, manifests, credentials and receipts crossing project boundaries.
- `publish` takes a deterministic request ID, exact expected active generation, immutable manifest and revisions, and a reference to the exact reviewed approval/evaluation binding. Its successful receipt includes the release identity and durable backend location; Git locations contain the exact commit OID.
- `publicationStatus(projectId, requestId)` distinguishes absent, pending, committed, and failed attempts. Persist the request digest. Reusing an ID with different bytes is a conflict; retrying identical content returns its original result, without reactivating a superseded release.
- `readRelease` resolves exact immutable bytes. `getActive` returns a generation plus release ID; use the generation for compare-and-swap, since A → B → A must not make a stale writer valid again.
- `activateExisting` performs audited rollback with expected generation and reviewer authorization. It never edits the old release. Session pins remain explicit; rollback does not silently rewrite historical traces.
- `export` emits a versioned portable bundle containing manifests and all referenced revisions. `import` validates identifiers, hashes, referential integrity and project scope before atomic insertion. Importing data does not approve it or silently activate a release.
- Backup/restore is a separate administrative capability. Rebuildable search indexes are derived state; they are never evidence that a release was approved.

Canonical JSON serialization and SHA-256 content IDs should be specified once in shared code. Manifest hashes exclude their own IDs and the Git commit OID to avoid circular identities. Reject unknown schema versions. Keep timestamps and reviewer/evaluation bindings stable across retries. Distinguish absent values from null in canonicalization.

Storage is an internal capability behind the authenticated domain service. A caller-supplied `role: reviewer` field is not authorization. The service resolves credentials, verifies project access and binds approval to candidate content, policy, suite, configuration and evaluation evidence before storage mutation. SQLite publication should atomically recheck the binding, insert immutable rows, write the receipt/audit and advance the active generation. Unique constraints and explicit byte equality handle duplicate IDs; never use an upsert that can overwrite published content.

## Git publication and recovery

Use a dedicated repository/ref and isolated staging area. Preserve a caller's dirty checkout and index; never reset them to make publication succeed. Read only validated approved manifests for memory retrieval, not arbitrary commits or Markdown files.

Capture the exact branch head before preparing a commit, and compare it again at publication. Local [git update-ref](https://git-scm.com/docs/git-update-ref/2.30.0) supports an expected old OID, including an absent-ref precondition. Construct the new commit as a child of the expected head. Use an explicit ordinary push refspec, never `--force`, `--force-with-lease`, or a leading `+`. [Git push](https://git-scm.com/docs/git-push) normally rejects non-fast-forward updates and exposes per-ref machine-readable status with `--porcelain`.

When a remote is configured, local commit creation is pending work: publish success requires confirmed remote acceptance. A transport error can mean the acknowledgment was lost after acceptance. Persist the intended commit and request identity before pushing, then reconcile remote ancestry and the exact manifest before retrying. Do not create a second release or roll the remote backward. A concurrent branch change is a conflict requiring a new review where the approved baseline changes.

There is no atomic transaction spanning Git and SQLite. Keep a durable publication journal, reconcile incomplete attempts before serving newly active memory, and fail closed on unknown remote outcome. The Git receipt plus approved manifest is authoritative; a local index or pending journal row cannot turn an unpushed commit into a release. After a crash following successful push, recovery may complete the same receipt and index update. Test this boundary explicitly with disposable bare remotes.

## Backup, restore and index rebuilding

Use the driver's completed backup API for SQLite, not an unlocked copy of the main file while WAL writes are active. SQLite's [online backup documentation](https://sqlite.org/backup.html) describes snapshot copying and contrasts it with unsafe file-copy situations. To restore, stop writers, validate the backup in a separate location, check schema/integrity, then replace the closed store with a recoverable previous copy retained. Reopen and verify the active generation and referenced immutable rows before serving requests.

For Git-backed projects, backup must preserve authoritative objects/refs and operational SQLite data, with a recorded consistent publication boundary; an exported note bundle alone does not preserve drafts, evaluations or audit history. Rebuild search by traversing validated approved manifests and verifying all referenced hashes at exact commits into a replacement index, then switch indexes only after validation. Exclude pending attempts and arbitrary commits. Retirement removes future eligibility; neither rollback nor retirement promises historical erasure from Git or backups.

## Root integration result

The exact 13.1.1 package installed, but opening even an in-memory database exited with SIGSEGV on Node 22.13.1. Root selected and pinned 12.11.1 instead, whose registry engine range includes Node 22 and whose native load reports SQLite 3.53.2. See the foundation integration tests and progress record for the actual runtime verification; the research above remains the pre-test recommendation, not the final selection.
