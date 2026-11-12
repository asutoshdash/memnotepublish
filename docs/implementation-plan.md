# Implementation work packages

The authoritative task/dependency board is [orchestration/tasks.json](../orchestration/tasks.json). W00–W03 are implemented, independently reviewed and verified. W04 is the next domain increment. See docs/progress.md for the tested checkpoint and limitations. These libraries alone are not application completion.

Use `node scripts/orchestration.mjs status` for state and `ready` for dispatchable work. The root alone updates the board. Task packets provide paths and acceptance criteria.

| Wave | Packages | Parallelism |
| --- | --- | --- |
| Foundation | W00 scaffold and contracts | Root implementation; read-only specialist research may run alongside it |
| Storage/evidence | W01 SQLite, W02 Git, W03 evaluation | Three independent writers after W00 is integrated |
| Domain | W04 memory lifecycle | Shared semantics integrated serially |
| Transports | W05 HTTP/CLI/MCP | Follow completed domain contracts |
| User/agent workflows | W06 dashboard, W07 Codex | Two independent writers; reserve a reviewer slot |
| First acceptance | W08 | Root integrates and verifies milestone one |
| Maintenance | W09 sleep processing, W10 weighting | Separate writers after W08 |
| Governance | W11 | Agent registry and external adapter |
| Final acceptance | W12 | Root coordinates cross-layer follow-ups and verifies all milestones |

The root must split task-owned integration follow-ups before delegation, including dashboard extensions for agent governance. Never treat a worker's completion report as proof that dependent features are integrated.

## Executable verification gate

After installing the locked dependencies with `npm ci`, run `npm run verify` before completing each implementation package. This executable package script runs board validation, typecheck, unit/storage/evaluation tests, integration tests and build in order, stopping on failure. Record the tested revision, commands, results and limitations in the board and progress record. Targeted checks support development but do not replace this integration gate.

| Packages | Required evidence beyond the shared verification command |
| --- | --- |
| W01–W03 | Native storage/recovery tests, both-backend parity/import/export tests, synthetic evaluation gate tests; already runnable |
| W04–W05 | Add domain authorization/lifecycle and transport tests to the existing test suites |
| W06 | Replace the explicit unavailable E2E script with real browser workflow tests and add `npm run test:e2e` to `verify` |
| W07–W08 | Keep runner protocol tests synthetic; separately document and run an explicitly authorized real-model acceptance procedure with exact configuration and evidence artifacts |
| W09–W12 | Add scheduler, weighting and governance regression tests; extend browser acceptance and demonstrate the applicable milestone story |

`verify` currently verifies libraries, not a complete application or demonstrated model benefit. Do not silently skip a required future gate to obtain a green result. Real model evaluations must remain separate from the default verification command. See [testing instructions](testing.md).
