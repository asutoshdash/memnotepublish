# Progress

## Current state

- Latest filesystem experiment: all 73 real GPT-4.1 mini calls completed; observed scores 6/36 without memory and 32/36 with memory, zero critical regressions. The unchanged interval [-0.061878, 1] leaves approval ineligible; no publication. Estimated spend $0.01317. W39 explicit training layout and isolated filesystem grader passed 222 checks/tests and both CUJ demos; implementation committed at `9b99798f02e87f693d9d5d072dee45634cf42a20`. See [latest evidence](acceptance-status.md#explicit-filesystem-run--2026-11-13).

- Latest structured-output run completed 73 real GPT-4.1 mini requests with zero execution failures. Both conditions scored 6/36; all 30 candidate fixture paths used `../_samples` versus the frozen `./_samples` expectation. Evidence remains insufficient; no publication. Estimated API spend: $0.0126164. W37 strict JSON/schema binding passed 217 checks/tests and both 43-stage CUJ demos; W38 independent audit found no evidence-integrity mismatch. Implementation committed at `824a962ed64246dc5eb047c750955725e821b58f`. See [latest evidence](acceptance-status.md#structured-output-real-run--2026-11-13).

- Conservative v2 follow-up: exact output schema and bounded path equivalence implemented; 207 verification checks/tests and both CUJ demos passed. Pinned GPT-4.1 mini capture stopped after one real call because it returned Markdown-fenced JSON; no candidate or evaluation was created, no retries. Estimated call cost $0.000312. This earlier experiment used the reviewed working tree; executable digest and full evidence are in [acceptance status](acceptance-status.md#conservative-v2-attempt--2026-11-13).

- Latest real Responses API experiment completed all 73 bounded requests (capture + 72 paired cells), with verified `gpt-6.1-sol` response identity. Both conditions scored 6/36 under the frozen grader; evidence is insufficient and costs unavailable, so approval is ineligible. No memory was published. See [latest acceptance result](acceptance-status.md#first-real-responses-evaluation--2026-11-13). Historical verification sections below describe their respective increments.

- W00 foundation remains complete at `6fc39f543e6094a01e941045fd52a20c39c251ad`.
- W01 SQLite storage, W02 Git storage and W03 paired evaluation are implemented and independently reviewed. W15 found no blocking issues in W01/W03. W16 reproduced a Git restore-integrity defect; the fix and eight additional regressions passed independent re-review with no remaining blocking findings.
- W01–W03 verified implementation revision: `8c2e5fbead93a0c2168be41189db04e3b47ebac2`. Its subsequent bookkeeping commit changed records only. The newer W04/W17 increment is described below.
- Both stores implement immutable publication, generation CAS, original receipt replay, rollback activation, archival import/export, backup/restore and derived indexing. Cross-backend tests cover portable history transfer and matching lifecycle semantics.
- Evaluation freezes candidate/suite/policy/runner identity, validates the complete measurement matrix, computes conservative paired task-level uncertainty and separate quality/critical/cost gates, and provides bounded runner orchestration. Simulated evidence cannot permit approval.
- Public ESM exports expose both stores and the evaluation engine. The pinned runtime and dependencies are unchanged.
- The user subsequently requested a usable CLI. W04 authenticated domain workflows and W17 CLI are implemented, verified and independently reviewed by W18 with no blocking findings; W05 HTTP/MCP is now implemented and independently reviewed; W06 dashboard and W07 guarded Codex adapter are now implemented and reviewed, with real-runtime limitations below. The CLI intake of real measurements relies on explicit reviewer attestation, not verified runtime execution.

## Verification

- W06/W07/W22 verified implementation revision: `36e0394a3827fa1504ebcb1be53e1c5cf5eee568`. The subsequent bookkeeping commit changes completion records only.

- W06/W07/W22: clean `npm ci --offline --no-audit` passed. The integrated `npm run verify` passed board validation, typecheck, service/frontend production builds, 15 orchestration checks, 95 unit tests, 51 integration tests and 4 actual Playwright tests (165 total checks/tests). Browser readiness waits for both fixture backends and metadata.
- All four demos passed with both SQLite and Git: `demo:cli`, `demo:transports`, `demo:codex`, and `demo:dashboard:check` (eight backend/demo combinations). Browser smoke opens the full persisted note and saves a screenshot; desktop and narrow screenshots were inspected. Demo workspaces remain ignored and synthetic.
- W23 independently passed 4 browser tests and 14 adapter integration tests. Review reproduced a closed-session resume defect and mutable runner identity that could mislabel measurements. Both were fixed with regressions; synthetic mode now requires an explicit fixture executable instead of defaulting to Codex. Re-review found no remaining blocking findings.

- W05/W19/W20 verified implementation revision: `0e4f0ae28de8e77e60b6e4b39e370b149cb8a796`. The subsequent bookkeeping commit changes completion records only.

- W05/W19/W20: clean `npm ci --offline --no-audit` succeeded. `npm run verify` passed with 15 orchestration checks, 95 unit tests and 35 integration tests, plus board validation, typecheck and build. `npm run demo:transports` and `npm run demo:transports -- --backend git` both passed and printed actual saved synthetic notes. W21 independently passed all 20 transport tests and reported no blocking findings.
- The sandboxed integration run stalled on process/socket restrictions; final verification used approved execution. Earlier loaded-host runs hit the old five-second deadline in existing Git lifecycle tests. Both test configs now allow a bounded 30 seconds; assertions and application deadlines are unchanged. Independent review accepted this adjustment.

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
- `test:e2e` is now real Playwright acceptance and part of `verify`. No real model evaluation has run.

## Decisions and limitations

See [storage/evaluation decisions](decisions/0002-storage-and-evaluation.md), the [domain boundary](../src/domain/README.md), and the [CLI walkthrough](cli-walkthrough.md). W04 authenticates credentials, persists authoritative plans/results and rechecks approval bindings before publishing. Reviewer-attested imported measurements remain trusted human statements. W07 implements a bounded text-task runner, but real measurements require observed runtime model identity; current official exec documentation does not guarantee that field. The local owner must protect the workspace and reviewer credentials from agents with broad filesystem access.

Git uses administrator-owned dedicated refs, confirmed history and a durable journal. It never force-pushes or adopts ordinary branch content. External branch divergence requires administrative reconciliation. Restore requires quiesced application workflows; Git restore cannot rewind a remote. Full Git snapshots and repeated validation favor correctness over large-history throughput.

The fixed 95% Hoeffding task interval is conservative and assumes independent representative tasks; extra repeats cannot inflate the independent task count. Cost limits apply to total measured candidate-condition cost, with all raw conditions retained for experiment accounting. Missing costs remain unavailable. Synthetic numerical tests are not evidence of model improvement.

The CLI increment uses an exact `utf8-byte-v1` budget over canonical retrieval payloads, not a model-specific BPE count. It requires exact scope/prerequisite context and preserves exceptions. Operational workspace backup/restore, credential rotation and retirement commands remain future work; do not treat a storage-only backup as a complete CLI workspace backup. The dashboard is implemented. Actual model execution remains explicitly opt-in and has not been run; missing observed model identity refuses a real measurement rather than guessing an alias. HTTP/MCP share the authenticated domain. HTTP is loopback-only with protected bearer JSON requests; MCP accepts only agent credentials. SDK validation errors use native sanitized MCP errors; domain errors use the common transport envelope. See [transport instructions](transports.md).

## Latest increment

W06 supplies Overview, Review, Memory and Agents views using the authenticated HTTP domain, including complete note editing, evidence/diffs, evaluation intake, review/publication/rejection, release history/rollback and trace inspection. W22 serves only snapshotted build assets with a restrictive CSP on the existing loopback service. Browser credentials stay in tab memory, and stale decisions retain version checks. The later agent governance registry remains unimplemented.

W07 supplies agent-only Codex capture, direct pinned startup retrieval, durable per-turn guards, session closure/resume, proposed hook definitions and bounded text-task runner execution. No hooks were installed or trusted automatically. The observed installed client is `codex-cli 0.167.1`. Fake executables validate protocol behavior; no real model execution, quality improvement or installed-hook acceptance is claimed. Runtime model metadata must be verified before real evaluation measurements are eligible. The adapter guard database must be included in future complete workspace backups.

See [dashboard instructions](dashboard-walkthrough.md) and [Codex adapter guide](../src/adapters/codex/README.md). Tests and demos are part of the [executable plan](implementation-plan.md).

## Active W08 acceptance

The user authorized the bounded real scenario. Exactly one live SQLite training/capture call completed with Codex CLI 0.167.1 and requested model `gpt-6.1-sol`. Its scoped note response was preserved, but executed-model identity was unavailable, so the adapter refused a measurement and stopped before draft submission/evaluation. W08/W24 remain blocked; W25 supplies a partial frozen harness, not complete acceptance. See [acceptance-status.md](acceptance-status.md). No approval/publication, global hook activation or further model calls occurred. Review fixes invalidate this historical experiment's continuation; artifacts remain ignored under `.local/w08-real-20261112/`.

W26 full operational workspace backup/restore and W27 retirement/credential rotation are recorded as remaining milestone-one work, not silently treated as implemented. W08 outcomes must distinguish plumbing acceptance, model evidence, publication authorization and full milestone completion.

W08 increment verification: `npm run verify` passed typecheck, production builds, 15 orchestration checks, 95 unit tests, 60 integration tests and 4 browser tests (174 total). All nine new synthetic acceptance tests passed. `demo:codex` passed on SQLite and Git. W28 independently reproduced candidate/plan binding gaps and reviewed their fixes plus expanded executable/dependency fingerprint coverage; no blocking source findings remain. The corrected CLI rejects inspection/continuation of the old live experiment with an implementation mismatch, as expected. No further live calls were made. W08, W24 and W25 remain incomplete; W28 full acceptance signoff is blocked while its partial code review is complete.

## W29 continuous CUJ automation

The user requested automation of the critical user journey after the separate synthetic suites passed. W29 adds one isolated, repeatable CLI/adapter fixture for capture, evaluation gates, reviewer intake, publication, later exact-release delivery, revision, refresh and rollback. It accepts no existing workspace and makes no model calls. Automated reviewer decisions are fixture actions only; real human gates and the W08 execution-identity blocker remain unchanged. Root integrates package commands/documentation; the automation worker owns the script, tests and walkthrough. Both `demo:cuj` backends passed all 43 stages in fresh workspaces. `test:cuj` passed five tests; the integrated `npm run verify` passed typecheck/build, 15 orchestration checks, 95 unit tests, 65 integration tests and four browser tests (179 total). A final typecheck also passed after the test-only diagnostic cleanup fix. W30 independently reviewed the same-workspace chain and isolation; its only minor finding (failed assertions deleting artifacts) was fixed and re-reviewed. No remaining findings. Retained root demo reports: `.local/cuj-demo-sqlite-keT456/summary.json` and `.local/cuj-demo-git-ywI4Yy/summary.json`; these are ignored synthetic artifacts, never model evidence.

W29/W30 verified implementation revision: `11e4d2e7a3dde3c1ddc4ecebfd84eca3ae736899`. Subsequent completion bookkeeping changes records only. W08/W24/W25 remain blocked; this fixture does not close real-model acceptance.

## W31/W32 separate Responses API runner

The user authorized building a separate API runner while explicitly withholding real calls until credentials and budget are confirmed. The repeated W24 audit found no new identity source in Codex0.167.1; root's local mock-provider experiment proved telemetry retains requested model despite a different response model. W24 remains blocked. W31 owns the gated Responses runner and synthetic protocol tests; W32 integrates explicit adapter selection and frozen API budgets into the acceptance CLI. API keys remain runtime-only, no network calls occur in preparation, and no real API/model calls occur in verification. Real evaluation, human approval/publication and later acceptance remain pending.

W31/W32 verification: integrated `npm run verify` passed typecheck, service/dashboard builds, 15 orchestration checks, 95 unit tests, 89 integration tests and four browser tests (203 total). Focused results: `test:responses` 21 mocked tests, acceptance 12 tests. W33 re-review accepted fixes for mutable invocation metadata and credentials on the synthetic transport path; no remaining blockers. Both CUJ demos passed 43 stages; private reports remain at `.local/cuj-demo-sqlite-T11or3/summary.json` and `.local/cuj-demo-git-wJ3lzk/summary.json`. Built CLI preparation/inspection and missing-consent capture refusal left `.local/responses-gate-check-20261112/` at zero attempts. No live API calls occurred. W08 remains blocked pending API credential/model/budget confirmation and subsequent real evidence/human acceptance; Codex CLI's identity limitation remains unresolved.

W31/W32/W33 verified implementation revision: `572c8a7f9f0a81f6c26232942062fab775dddf28`. Subsequent completion bookkeeping changes records only. No paid API execution or product-memory publication was authorized or performed in this increment.

W35–W38 completion records reference implementation revision `824a962ed64246dc5eb047c750955725e821b58f`. The executable fingerprint matches the final verified run. The following bookkeeping commit updates records only; W08 remains blocked on insufficient evidence and incomplete real lifecycle acceptance.

W39/W40 verified implementation revision: `9b99798f02e87f693d9d5d072dee45634cf42a20`. Executable fingerprint unchanged from the verified filesystem experiment; subsequent completion bookkeeping changes records only. W08 remains incomplete and no memory was published.
