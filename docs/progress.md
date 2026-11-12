# Progress

## Current state

- W00 foundation remains complete at `6fc39f543e6094a01e941045fd52a20c39c251ad`.
- W01 SQLite storage, W02 Git storage and W03 paired evaluation are implemented and independently reviewed. W15 found no blocking issues in W01/W03. W16 reproduced a Git restore-integrity defect; the fix and eight additional regressions passed independent re-review with no remaining blocking findings.
- Verified implementation revision: `8c2e5fbead93a0c2168be41189db04e3b47ebac2`. The subsequent bookkeeping commit records completion against this revision; no source or test changes followed verification.
- Both stores implement immutable publication, generation CAS, original receipt replay, rollback activation, archival import/export, backup/restore and derived indexing. Cross-backend tests cover portable history transfer and matching lifecycle semantics.
- Evaluation freezes candidate/suite/policy/runner identity, validates the complete measurement matrix, computes conservative paired task-level uncertainty and separate quality/critical/cost gates, and provides bounded runner orchestration. Simulated evidence cannot permit approval.
- Public ESM exports expose both stores and the evaluation engine. The pinned runtime and dependencies are unchanged.
- HTTP/CLI/MCP transports, authenticated domain workflows, dashboard and real Codex runner do not exist yet. No product memory, model invocation, deployment or GitHub push occurred.

## Verification

- Testing workflow follow-up after `c511a67`: added `npm run verify`, `test:storage` and `test:evaluation`, plus [testing instructions](testing.md) and explicit package completion gates in the execution plan. `npm run verify` passed on this working tree: 15 orchestration checks, 81 Vitest tests, 9 integration tests, board validation, typecheck and build. This follow-up changes scripts/documentation only; W04 remains unstarted.
- `npm run typecheck`: passed.
- `npm test`: 15 orchestration checks and 81 Vitest tests passed (21 contracts, 12 SQLite, 24 Git, 24 evaluation).
- `npm run test:integration`: 9 passed, including native SQLite/serialization and 7 shared-backend/portable/restore checks.
- `npm run build`: passed; Node ESM libraries and declarations emitted. Built public exports loaded successfully. This is not a dashboard production build.
- `node scripts/orchestration.mjs validate` and `git diff --check`: passed.
- Native child-process and Git tests required approved execution outside the sandbox: sandbox Git subprocesses returned EPERM, and the SQLite process-crash test stalled under sandboxing. Disposable fixtures were used throughout.
- `test:e2e` remains deliberately unavailable until W06; no browser tests or real model evaluation have run.

## Decisions and limitations

See [storage/evaluation decisions](decisions/0002-storage-and-evaluation.md) and module READMEs under `src/storage/` and `src/evaluation/`. These are internal capabilities: W04 must authenticate reviewers, preserve authoritative plans/results, and recheck approval bindings before publishing. Adapter-supplied simulation/runtime attestations are trusted until W07 implements and verifies the actual runner.

Git uses administrator-owned dedicated refs, confirmed history and a durable journal. It never force-pushes or adopts ordinary branch content. External branch divergence requires administrative reconciliation. Restore requires quiesced application workflows; Git restore cannot rewind a remote. Full Git snapshots and repeated validation favor correctness over large-history throughput.

The fixed 95% Hoeffding task interval is conservative and assumes independent representative tasks; extra repeats cannot inflate the independent task count. Cost limits apply to total measured candidate-condition cost, with all raw conditions retained for experiment accounting. Missing costs remain unavailable. Synthetic numerical tests are not evidence of model improvement.

## Next task

W04: shared review/publication/retrieval/rollback domain integrating both stores and the evaluation gate. The user authorized W01–W03 only; W04 has not been started. No implementation workers or background jobs remain active.
