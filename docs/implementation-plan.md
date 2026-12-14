# Implementation work packages

Current delivery ends at [publication acceptance](product-spec.md#publication-acceptance). W08, W25 and W28 track the historical pilot separately. W09–W12 have been cancelled.

Current installations each open one independent history. The publisher workflow and compatibility behavior are defined in the [consumer journey](product-spec.md#critical-user-journey-cuj). Earlier delivery records below describe the interfaces available at the time.

## Publisher implementation

Upcoming capture work starts with two inputs: a bounded segment of a live session or a saved session artifact. Preserve a stable citation, allow the original agent or a separate model to draft, and validate the source before creating the first revision. Extend review and release readback to show that provenance. The existing prepared-draft and Codex turn-capture paths provide the starting point. [Capture acceptance](product-spec.md#note-creation-acceptance)

W67–W69 cover read-only publication verification against the frozen Responses experiment and authoritative storage. W70–W72 cover publication to a configured remote, evaluation feasibility and independent review. The CLI and MCP can return a complete release by ID. Use the [product specification](product-spec.md#validation) for real acceptance and [progress](progress.md) for verification results.

W73–W75 cover the Maple Street Library reference checker, task capture, optional source-linked draft submission, and independent review. The [reference project](../examples/maple-library-desk/README.md) documents the runnable example and the conditions for a real evaluation.

W76–W78 add the dashboard publication queue, candidate workflow, offline feasibility planner, receipt confirmation, and exact release readback.

W87 implements project selection by ID across the dashboard, CLI, HTTP service and agent adapters. Existing installations can register their records in place. Evaluations have IDs for inspection, execution and verification.

## Original work packages

The authoritative task/dependency board is [orchestration/tasks.json](../orchestration/tasks.json). W00–W07 and W17 are implemented with independent review. W19/W20 decomposed transports, W22 integrated dashboard serving/builds/demos, and W23 reviewed W06/W07/W22. The current working tree implements the remaining workspace administration and complete W08 v4 harness. Codex CLI 0.169's generated schema now supplies thread-scoped backend usage grouped by executed model; the adapter binds that evidence to a fresh one-turn thread, exact model/configuration and matching positive token totals. This source path is reviewed but has not been exercised by a real turn. W08 remains incomplete pending separately authorized SQLite/Git evidence and human publication/rollback gates. Synthetic checks do not demonstrate model benefit. See docs/progress.md for the tested checkpoint and limitations.

Use `node scripts/orchestration.mjs status` for state and `ready` for dispatchable work. The root alone updates the board. Task packets provide paths and acceptance criteria.

| Wave | Packages | Parallelism |
| --- | --- | --- |
| Foundation | W00 scaffold and contracts | Root implementation; read-only specialist research may run alongside it |
| Storage/evidence | W01 SQLite, W02 Git, W03 evaluation | Three independent writers after W00 is integrated |
| Domain and CLI | W04 memory lifecycle, W17 CLI | Separate domain/CLI ownership against a frozen command contract; integrate and review together |
| Remaining transports | W19 HTTP, W20 MCP, W05 integration | Disjoint transport workers; root cross-interface acceptance and independent review |
| User/agent workflows | W06 dashboard, W07 Codex | Two independent writers; reserve a reviewer slot |
| First acceptance | W08 | Root integrates and verifies milestone one |
| Maintenance | W09 sleep processing, W10 weighting | Separate writers after W08 |
| Governance | W11 | Agent registry and external adapter |
| Final acceptance | W12 | Root coordinates cross-layer follow-ups and verifies all milestones |

The root must split task-owned integration follow-ups before delegation, including dashboard extensions for agent governance. Never treat a worker's completion report as proof that dependent features are integrated.

## HR scheduling sandbox

The December 2 increment adds a local HR coordinator before paired evaluation. W51 implements the bounded Responses tool loop and offline demo, W52 the synthetic calendar, W53 the dashboard launch and inspection flows, and W54 independent review. The HTTP service stores persona and task snapshots, source, tool activity, meetings, and captured draft links in the workspace application database. The existing approval and publication workflow governs each draft. Paired evaluation remains a separate step.

## Executable verification gate

After installing the locked dependencies with `npm ci`, run `npm run verify` before completing each implementation package. This executable package script runs board validation, typecheck, build, unit tests and integration tests in order, stopping on failure. Build precedes integration so CLI acceptance executes the current compiled entry point. Record the tested revision, commands, results and limitations in the board and progress record. Targeted checks support development but do not replace this integration gate.

| Packages | Required evidence beyond the shared verification command |
| --- | --- |
| W01–W03 | Native storage/recovery tests, both-backend parity/import/export tests, synthetic evaluation gate tests; already runnable |
| W04/W17 | Persistent authenticated lifecycle tests and actual CLI command processes on both backends; `npm run test:cli`; hands-on `npm run demo:cli` and `npm run demo:cli -- --backend git` |
| W05/W19/W20 | `npm run test:transports`, `npm run demo:transports`, and `npm run demo:transports -- --backend git`; preserve CLI tests, test actual loopback/stdio processes and shared persistent notes |
| W06/W22 | `npm run test:e2e` included in `verify`; `npm run demo:dashboard:check` on both backends; static asset isolation tests |
| W07 | `npm run test:codex`, `npm run demo:codex` on both backends; documented hook trust, isolation and missing runtime-model metadata limits |
| W31/W32 | `test:responses` and acceptance integration cover the separate API path, frozen request/token budgets and explicit runtime gates; no API calls without separately confirmed credentials and budget |
| W29 | `npm run demo:cuj` on SQLite and Git; continuous synthetic protocol fixture with report/readback, plus `test:cuj` included in integration; does not satisfy W08 real-model acceptance |
| W08 | Separately authorize and record independent SQLite/Git lifecycle-v4 runs (147 turns each maximum) with exact app-server configuration and instruction-source binding; inspect and explicitly approve each eligible stage before publication and rollback |
| W09–W12 | Add scheduler, weighting and governance regression tests; extend browser acceptance and demonstrate the applicable milestone story |

`verify` verifies the implemented libraries, domain, CLI, transports, dashboard and synthetic adapter protocols, not demonstrated model benefit. Do not silently skip a required future gate to obtain a green result. Real model evaluations must remain separate from the default verification command. The [end-user CLI walkthrough](cli-walkthrough.md) is part of acceptance: it must remain runnable and must never turn synthetic examples into publication-eligible evidence. See [testing instructions](testing.md).

## W35 benchmark format clarification and conservative rerun

The user authorized a newly frozen experiment using a conservative model and budget. Suite `w08_fixture_paths_v2` explicitly requires string keys `base`/`path`; its grader accepts only one optional leading `./`, retaining strict base, filename, directory and extra-field checks. Four regression tests join `test:acceptance` and the integrated verification gate. Preserve the original v1 artifacts and scores; changing the model and output contract prevents a direct before/after model-quality comparison.

Selected model: pinned `gpt-4.1-mini-2025-04-14`, with 73 total requests (one capture plus 72 evaluation cells), 512 output tokens per request, no tools and no retries. Three repeats, critical/quality thresholds and the correlated 12-task scenario remain unchanged. A private execution wrapper checks all planned serialized request bodies against 12,000 bytes, plus a 256-token framing allowance for conservative cost planning. Standard text rates checked 2026-11-13 are $0.40/million input and $1.60/million output; the conservative envelope is $0.4176768, below the chosen $0.50 planning ceiling. This is an estimated planning bound, not an account billing cap or measured invoice cost. Freeze this budget before capture and verify candidate request sizes before evaluation. Stop on failure; no fallback model or additional paid run is authorized by this procedure.

Sources: [model snapshot and Responses support](https://developers.openai.com/api/docs/models/gpt-4.1-mini), [standard pricing](https://developers.openai.com/api/docs/pricing). Capture is the readiness check; no extra probe is needed. New artifacts belong under `.local/w08-responses-mini-v2-20261113/`, separate from the unchanged first experiment. Human publication and full W08 acceptance remain separate gates.

## W37 strict structured-output follow-up

The user authorized enforcing structured JSON and another fresh conservative experiment. The Responses runner accepts a bounded subset of JSON Schema: strict objects with required string/number fields and optional string enums. Acceptance supplies answer-neutral schemas for capture, path tasks and the numeric control through `text.format` (`json_schema`, `strict:true`). The complete schema map is snapshotted and bound to runner controls, scenario digest and manifest; requests bind the selected schema. Capture and evaluation share the full map so durable request-budget identity stays fixed. Local validation still rejects malformed, fenced, refused or incomplete output; there is no output repair or automatic retry.

Validation must include the full simulated capture plus 72-cell matrix, schema immutability/binding, malformed-schema rejection and wrong-output rejection, followed by `npm run verify` and independent review. Freeze new artifacts under `.local/w08-responses-mini-structured-20261113/`; never resume or regrade the failed v2 capture. Retain the same pinned GPT-4.1 mini model, 73-request/512-output-token limits, request-size preflight and $0.50 estimated planning ceiling. Reconstruct preflight bodies including `text.format`; capture remains the only readiness call. Record actual usage and estimates separately from unavailable billed monetary costs. Human publication remains a separate gate.

Protocol source: [official Structured Outputs guide](https://developers.openai.com/api/docs/guides/structured-outputs). Schema conformance constrains format, not answer correctness or memory benefit.

## W39 explicit filesystem benchmark

The user authorized replacing ambiguous fixture-location wording with a concrete training-only directory tree, executable fixture-path checks, and a fresh conservative run. The tree places `tests/training-example.test.ts` beside the `tests/_samples/` directory. Define `base:module` as the directory containing the test module. Held-out prompts may name their module file and define base semantics, but must not reveal the fixture directory or filename convention; capture sees only the training incident.

Version the suite and freeze the filesystem layout and grader. Grading resolves validated relative paths against isolated temporary fixture files under two representative runner working directories, checks the intended file/content, and cleans up. It never executes model-generated code or accesses files outside the temporary workspace. Keep critical controls, three repeats, quality thresholds, strict output schemas and immutable historical evidence unchanged. Infrastructure errors must remain failures rather than being silently scored as incorrect model answers.

Before paid execution, pass focused filesystem/acceptance tests, the integrated verification gate and independent review. Use a fresh `.local/w08-responses-mini-filesystem-20261113/` experiment with pinned `gpt-4.1-mini-2025-04-14`, at most 73 requests, 512 output tokens each, no retries, and the same $0.50 estimated planning ceiling and request-size preflight. This is an exploratory follow-up informed by previous outputs, using the same correlated task family; it is not an independent confirmatory benchmark. Report any positive result only within this constructed scenario. Publication remains a separate human gate.

## W41–W43 real repository workflow

Connect a chosen existing Git repository to a persistent private Git or SQLite workspace with `project init`; inspect health with `project doctor`, submit manual experience with `note add`, and propose/apply Codex hooks without bypassing human trust. Preserve existing hooks and refuse unsafe or unignored workspace locations before writing credentials.

`project evaluate prepare/run/inspect` evaluates existing candidates using declarative flat-JSON questions and explicitly selected tracked files. Freeze repository, context, candidate/current release, policy, runner and executable identity. Preparation makes no API calls. Real execution requires all three explicit execution/budget/input confirmations, retains bounded attempts, and records evidence without approving or publishing. Expected answers stay outside model requests. This text-question workflow does not execute generated code or establish general engineering benefit.

Executable acceptance: `npm run test:publisher`, relevant Codex/Responses and domain tests, integrated `npm run verify`, both synthetic `demo:cuj` backends, and independent W43 review. Follow [the real-project guide](publisher-guide.md). Use this repository for the first persistent local setup; keep all private artifacts ignored. Paid evaluation and human publication remain separate explicit steps. W08 and operational backup/rotation work remain incomplete.
