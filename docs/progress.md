# Progress

## Current state

- W00 foundation remains complete at `6fc39f543e6094a01e941045fd52a20c39c251ad`.
- W01 SQLite storage, W02 Git storage and W03 paired evaluation are implemented and independently reviewed. W15 found no blocking issues in W01/W03. W16 reproduced a Git restore-integrity defect; the fix and eight additional regressions passed independent re-review with no remaining blocking findings.
- W01–W03 verified implementation revision: `8c2e5fbead93a0c2168be41189db04e3b47ebac2`. Its subsequent bookkeeping commit changed records only. The newer W04/W17 increment is described below.
- Both stores implement immutable publication, generation CAS, original receipt replay, rollback activation, archival import/export, backup/restore and derived indexing. Cross-backend tests cover portable history transfer and matching lifecycle semantics.
- Evaluation freezes candidate/suite/policy/runner identity, validates the complete measurement matrix, computes conservative paired task-level uncertainty and separate quality/critical/cost gates, and provides bounded runner orchestration. Simulated evidence cannot permit approval.
- Public ESM exports expose both stores and the evaluation engine. The pinned runtime and dependencies are unchanged.
- The user subsequently requested a usable CLI. W04 authenticated domain workflows and W17 CLI are implemented, verified and independently reviewed by W18 with no blocking findings; HTTP/MCP, dashboard and the automatic Codex runner remain upcoming. The CLI intake of real measurements relies on explicit reviewer attestation, not verified runtime execution.

## Verification

- Demo visibility follow-up: the walkthrough now prints the full sample, reads back and compares saved/edited notes through the CLI, displays evaluation/error/review/session/retrieval/trace details, and supplies draft inspection commands. Both `npm run demo:cli` and `npm run demo:cli -- --backend git` passed after this script-only change, including their builds. Samples remain explicitly synthetic and in ignored workspaces.
- W04/W17 verified implementation revision: `4442eb71a2636aaecce2578600fc185de3aec179`. The following bookkeeping commit changes completion records only.
- W04/W17 verification: `npm run verify` passed with 15 orchestration checks, 93 unit tests (including 12 domain tests) and 15 integration tests (including 6 actual CLI process tests), plus board validation, typecheck and build. Fresh `npm run demo:cli` and `npm run demo:cli -- --backend git` both passed with retained ignored synthetic workspaces. W18 independently verified the domain/CLI tests and found no blocking issues; these results are not real-model evidence.
- Testing workflow follow-up after `c511a67`: added `npm run verify`, `test:storage` and `test:evaluation`, plus [testing instructions](testing.md) and explicit package completion gates in the execution plan. `npm run verify` passed on this working tree: 15 orchestration checks, 81 Vitest tests, 9 integration tests, board validation, typecheck and build. This follow-up changes scripts/documentation only; W04 remains unstarted.
- `npm run typecheck`: passed.
- `npm test`: 15 orchestration checks and 81 Vitest tests passed (21 contracts, 12 SQLite, 24 Git, 24 evaluation).
- `npm run test:integration`: 9 passed, including native SQLite/serialization and 7 shared-backend/portable/restore checks.
- `npm run build`: passed; Node ESM libraries and declarations emitted. Built public exports loaded successfully. This is not a dashboard production build.
- `node scripts/orchestration.mjs validate` and `git diff --check`: passed.
- Native child-process and Git tests required approved execution outside the sandbox: sandbox Git subprocesses returned EPERM, and the SQLite process-crash test stalled under sandboxing. Disposable fixtures were used throughout.
- `test:e2e` remains deliberately unavailable until W06; no browser tests or real model evaluation have run.

## Decisions and limitations

See [storage/evaluation decisions](decisions/0002-storage-and-evaluation.md), the [domain boundary](../src/domain/README.md), and the [CLI walkthrough](cli-walkthrough.md). W04 authenticates credentials, persists authoritative plans/results and rechecks approval bindings before publishing. Reviewer-attested imported measurements remain trusted human statements until W07 implements and verifies the actual runner. The local owner must protect the workspace and reviewer credentials from agents with broad filesystem access.

Git uses administrator-owned dedicated refs, confirmed history and a durable journal. It never force-pushes or adopts ordinary branch content. External branch divergence requires administrative reconciliation. Restore requires quiesced application workflows; Git restore cannot rewind a remote. Full Git snapshots and repeated validation favor correctness over large-history throughput.

The fixed 95% Hoeffding task interval is conservative and assumes independent representative tasks; extra repeats cannot inflate the independent task count. Cost limits apply to total measured candidate-condition cost, with all raw conditions retained for experiment accounting. Missing costs remain unavailable. Synthetic numerical tests are not evidence of model improvement.

The CLI increment uses an exact `utf8-byte-v1` budget over canonical retrieval payloads, not a model-specific BPE count. It requires exact scope/prerequisite context and preserves exceptions. Operational workspace backup/restore, credential rotation and retirement commands remain future work; do not treat a storage-only backup as a complete CLI workspace backup. HTTP/MCP, browser UI and automatic model execution remain unimplemented.

## Next task

W05 HTTP/MCP adapters, reusing the domain and preserving CLI acceptance. The user authorized the CLI implementation; W05, browser UI and real model runs have not been started. No implementation workers or background jobs remain active. Before milestone-one completion, the root must also assign follow-ups for complete operational workspace backup and retirement rather than treating storage-only capabilities as complete application features.
