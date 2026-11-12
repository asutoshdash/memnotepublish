# Testing the current implementation

Run from the repository root with Node 22.13.1, npm 11.13.0 and Git available. If using nvm, `nvm use` selects the repository's Node version. On a fresh checkout, install the locked dependencies first:

```sh
npm ci
npm run verify
```

On an existing checkout with dependencies installed, only `npm run verify` is needed. It stops at the first failing command and returns nonzero. It runs:

1. Task-board validation.
2. TypeScript checking.
3. The Node ESM library and CLI build.
4. Orchestration, contract, SQLite, Git, evaluation and domain tests.
5. Integration tests, including cross-backend lifecycle, portable transfer, backup restoration and separate CLI processes.

The W01–W03 baseline has 15 orchestration checks, 81 Vitest tests and 9 integration tests. Counts will grow; zero failures and all required commands completing are the success criteria. Tests use synthetic notes, disposable databases and local bare Git remotes. No GitHub credentials, service startup, product-memory publication or model calls are needed. The build writes ignored output to `dist/`.

## Focused commands

| Command | What it checks |
| --- | --- |
| `npm run test:storage` | SQLite and Git unit/recovery tests; run integration separately for shared backend parity |
| `npm run test:evaluation` | Frozen plans, paired uncertainty, critical/cost gates, missing/simulated evidence, cancellation and timeouts |
| `npm run test:cli` | Builds the CLI and tests actual command processes on both storage backends |
| `npm run demo:cli` | End-user walkthrough using a retained fresh local workspace; no real model calls or publication |
| `npm run test:integration` | Native driver, serialization, backend parity and cross-backend transfer/restore |
| `npm test` | All current unit/storage/evaluation tests plus orchestration checks |
| `npm run typecheck` | TypeScript correctness |
| `npm run build` | Compilable ESM libraries and declarations |

The detailed scenarios are executable tests under `tests/storage/`, `tests/evaluation/`, `tests/domain/` and `tests/cli/`. They include rejected Git pushes, crash recovery, stale writers, corrupt backups, immutable history and rollback. For hands-on commands rather than automated tests, follow the [end-user CLI walkthrough](cli-walkthrough.md). The dashboard does not exist yet.

## Limitations and troubleshooting

`npm run test:e2e` deliberately fails with an unavailable message until W06 implements the dashboard. The current `verify` command excludes that unavailable gate and must not be described as full-product acceptance. W06 must replace the placeholder and include browser acceptance in `verify`.

Synthetic evaluation tests establish bookkeeping and statistical gate behavior, not model improvement. The actual Codex runner arrives in W07 and the complete memory-loop acceptance in W08. Real-model evaluation requires a separately authorized run and recorded evidence; it is never implicit in `npm run verify`.

Git tests launch local subprocesses, and SQLite recovery tests kill a disposable writer process. Run these from a normal local terminal. If an agent sandbox reports `spawnSync git EPERM` or prevents the child-process test from progressing, use the platform's permission flow for the same test command; do not disable or skip the tests. For native SQLite load errors, verify the pinned Node version and reinstall with `npm ci` before changing dependencies.
