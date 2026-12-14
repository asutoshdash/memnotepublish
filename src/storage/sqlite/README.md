# SQLite authoritative memory adapter

`new SQLiteMemoryStore(filename, { timeoutMs: 1000 })` implements the internal
`MemoryStore` capability. Use a dedicated file outside the source checkout. The
domain layer must authenticate publication, import and administrative operations;
this class is not a public API. Activation additionally checks the supplied trusted
principal's reviewer role and access to this history.

Schema v1 uses application-owned transactional migration, WAL, FULL synchronous
writes and foreign keys. Publication uses an immediate transaction for immutable
objects, compare-and-swap head, receipt, audit and search entries. Request digests
include the operation type; retry returns the original receipt and never reactivates
an old release. Separate connections serialize writers with a bounded busy timeout.
Failed transactions leave no pending receipt. Exceptions are returned as safe Result
errors; constructor errors are setup failures and must be handled by the service.

Portable import archives history without activation, receipts or search eligibility.
Explicit reviewer activation or publication creates search eligibility. Rebuilding
FTS reads validated manifests with publication/activation receipts. The index is a
derived internal table, not an authorization or retrieval implementation.

Backup uses the completed better-sqlite3 backup API. Restore validates a read-only
snapshot, then replaces all v1 authoritative and operational rows in one live-file
transaction, validating object keys, hashes, graph closure, receipts, audits and
heads before commit. Any failure rolls back to the original state; concurrent
connections remain on the same inode. Administrative callers should quiesce their
workflows before restore because restoring intentionally changes active generations
and receipts. Restore recreates derived indexes. Schema v1 currently has no domain
candidate/job/evaluation tables; future migrations must explicitly extend restore.
Historical retention and deletion remain administrative concerns.

Upstream contracts checked for this implementation:
- https://github.com/WiseLibs/better-sqlite3/blob/master/docs/api.md — transaction rollback, immediate transactions, backup completion and bounded busy timeout.
- https://sqlite.org/lang_transaction.html — single-writer serialization and transaction rollback on connection close.

Tests use synthetic fixtures and disposable local databases, including fault
injection and a killed uncommitted writer process. They do not publish product memory.
