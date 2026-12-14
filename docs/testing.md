# Testing the current implementation

Run from the repository root with Node 22.13.1, npm 11.13.0 and Git available. If using nvm, `nvm use` selects the repository's Node version. On a fresh checkout, install the locked dependencies first:

```sh
npm ci
npm exec -- playwright install chromium
npm run verify
```

On an existing checkout with dependencies installed, only `npm run verify` is needed. It stops at the first failing command and returns nonzero. It runs:

1. Task-board validation.
2. TypeScript checking.
3. The Node ESM service/CLI build and production React dashboard build.
4. Orchestration, contract, SQLite, Git, evaluation and domain tests.
5. Integration tests, including cross-backend lifecycle, portable transfer, backup restoration, CLI/HTTP/MCP, static asset isolation and synthetic Codex hook/runner subprocesses.
6. Playwright acceptance against the built dashboard and actual local API on both storage backends.

The default test deadline is 30 seconds to accommodate real Git subprocesses on busy hosts; individual end-to-end scenarios may declare a longer bound. This does not change application request deadlines or evaluation timeouts.

The W01–W03 baseline has 15 orchestration checks, 81 Vitest tests and 9 integration tests. Counts will grow; zero failures and all required commands completing are the success criteria. Tests use synthetic notes, disposable databases and local bare Git remotes. No GitHub credentials or model calls are needed. Transport tests start and stop local loopback servers and child processes using disposable workspaces. The build writes ignored output to `dist/`.

The [note creation acceptance criteria](product-spec.md#note-creation-acceptance) describe pending coverage for both session inputs, citation and author readback, refusal of an unsourced draft, and a session yielding no notes. The existing CLI and browser suites exercise submission of prepared drafts.

## Focused commands

| Command | What it checks |
| --- | --- |
| `npm run test:storage` | SQLite and Git unit/recovery tests; run integration separately for shared backend parity |
| `npm run test:evaluation` | Frozen plans, paired uncertainty, critical/cost gates, missing/simulated evidence, cancellation and timeouts |
| `npm run test:cli` | Builds the CLI and tests actual command processes on both storage backends |
| `npm run test:publisher` | Builds the CLI and verifies persistent repository onboarding, hook preservation, manual notes, explicit context selection and frozen evaluation/consent/cache gates with synthetic responses |
| `npm run demo:cli` | End-user walkthrough using a retained fresh local workspace; no real model calls or publication |
| `npm run test:transports` | Builds and tests HTTP security, agent-only stdio MCP and CLI/HTTP/MCP persistence on both backends |
| `npm run demo:transports` | Shows the full sample note moving through CLI, HTTP and MCP; retains the workspace and stops adapters |
| `npm run test:e2e` | Actual browser review/edit/evaluate/publish/reject/rollback, stale state, responsive and keyboard checks; build first |
| `npm run demo:cuj` | Continuous isolated CUJ protocol fixture, full note, releases, later delivery, refresh and rollback; artificial reviewer intake only |
| `npm run test:cuj` | Builds and verifies the continuous CUJ fixture on SQLite and Git, including safety gates and persisted report |
| `npm run test:responses` | Builds the separate Responses API runner and checks credential/consent gates, model identity, durable budgets, cancellation and artifacts with synthetic responses only |
| `npm run test:codex` | Builds the adapter and checks hook guards, capture, frozen identity and synthetic runner failures |
| `npm run demo:dashboard:check` | Creates a retained workspace, logs in through a real browser, opens the saved note and stops the server |
| `npm run demo:codex` | Synthetic lifecycle events, full captured-note readback and guards; no model calls or hook installation |
| `npm run test:integration` | Native driver, serialization, backend parity and cross-backend transfer/restore |
| `npm test` | All current unit/storage/evaluation tests plus orchestration checks |
| `npm run typecheck` | TypeScript correctness |
| `npm run build` | Compilable ESM libraries and declarations |

The detailed scenarios are executable tests under `tests/storage/`, `tests/evaluation/`, `tests/domain/`, `tests/cli/` and `tests/transports/`. They include rejected Git pushes, crash recovery, stale writers, corrupt backups, immutable history and rollback. For hands-on commands rather than automated tests, follow the [end-user CLI walkthrough](cli-walkthrough.md). The [dashboard walkthrough](dashboard-walkthrough.md) covers browser use.

## Limitations and troubleshooting

`npm run verify` includes actual browser acceptance. `npm run test:e2e` starts its own disposable servers on ports 43124/43125 and refuses to reuse existing servers. The fixture metadata and screenshots are ignored local files. No browser test connects to a real user workspace.

Synthetic evaluation tests establish bookkeeping and statistical gate behavior, not model improvement. The W07 adapter tests use fake executables. Real measurements are refused when the runtime omits observed model identity; see [adapter limits](../src/adapters/codex/README.md). Complete memory-loop evidence remains W08 work. Real-model evaluation requires a separately authorized run and recorded evidence; it is never implicit in `npm run verify`.

Git tests launch local subprocesses, and SQLite recovery tests kill a disposable writer process. Run these from a normal local terminal. If an agent sandbox reports `spawnSync git EPERM`, prevents a loopback listener from binding, or prevents the child-process test from progressing, use the platform's permission flow for the same test command; do not disable or skip the tests. For native SQLite load errors, verify the pinned Node version and reinstall with `npm ci` before changing dependencies.
