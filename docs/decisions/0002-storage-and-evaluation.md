# Storage and evaluation implementation boundaries

W01–W03 implement internal libraries. They do not expose a service, authenticate a human reviewer, configure Codex hooks, or run models. W04 must resolve authenticated principals and recheck candidate, evaluation and approval bindings before invoking storage. A storage adapter is a trusted capability, not a public API.

## Storage

Both adapters implement `MemoryStore` from the existing shared contracts. Publication requires the exact revision closure and expected active generation. Retrying an acknowledged request returns its original receipt without reactivating a superseded release. Rollback creates a new activation generation and preserves historical release bytes.

Portable import archives validated history and never changes the active head. Rebuilding a search index must not turn archived imports into approved memory. Backup/restore preserves backend state; it is distinct from portable export/import and requires administrative authorization in the future service.

SQLite uses short immediate transactions, foreign keys, WAL and full synchronous writes. Git uses dedicated publication refs and an isolated index, keeping the caller's checkout and index untouched. Git journals publication intent and confirms any configured remote push before reporting success. A remote error is not evidence that the push failed: an unresolved result remains pending until reconciliation.

## Evaluation

Freeze candidate, suite, runner identity and publication policy before collecting measurements. Validate every task/repeat/condition cell, reject inconsistent identities and recompute the report from measurements. A report's eligibility flag is an output, never an accepted authorization input.

The initial analysis method is `paired-task-hoeffding-95-v1`: average paired quality differences across repeats within each task, then construct a conservative two-sided 95% Hoeffding interval over bounded task differences in [-1, 1]. Repeats do not increase the independent task count. This method assumes independent, representative task sampling; software cannot prove that assumption. Small suites can remain inconclusive even when all observed differences are positive. The method is deliberately fixed before measurements, rather than selected for a favorable result.

Simulated measurements exercise protocol and statistical calculations only. They cannot authorize publication and are not evidence of improved model behavior. Real runner integration is W07, and the full learning-loop acceptance story remains W08.
