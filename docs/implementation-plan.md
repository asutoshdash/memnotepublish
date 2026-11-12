# Implementation work packages

The authoritative task/dependency board is [orchestration/tasks.json](../orchestration/tasks.json). W00–W07 and W17 are implemented with independent review. W19/W20 decomposed transports, W22 integrated dashboard serving/builds/demos, and W23 reviewed W06/W07/W22. W08 still requires real-loop evidence and remaining workspace-administration work; synthetic checks do not demonstrate model benefit. See docs/progress.md for the tested checkpoint and limitations.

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
| W08 | Separately authorize and record a real-model acceptance procedure with exact configuration and evidence artifacts; missing runtime identity prevents publication-grade measurements |
| W09–W12 | Add scheduler, weighting and governance regression tests; extend browser acceptance and demonstrate the applicable milestone story |

`verify` verifies the implemented libraries, domain, CLI, transports, dashboard and synthetic adapter protocols, not demonstrated model benefit. Do not silently skip a required future gate to obtain a green result. Real model evaluations must remain separate from the default verification command. The [end-user CLI walkthrough](cli-walkthrough.md) is part of acceptance: it must remain runnable and must never turn synthetic examples into publication-eligible evidence. See [testing instructions](testing.md).
