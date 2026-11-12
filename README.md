# Trusted Agent Memory

Local, human-governed agent memory with immutable Git and SQLite releases, comparative evaluation and rollback. See [PLAN.md](PLAN.md) for the product plan and [docs/progress.md](docs/progress.md) for the actual implementation state.

The current implementation includes a local CLI, authenticated memory lifecycle, authoritative SQLite and Git stores, and a paired evaluation engine. Loopback HTTP and agent-only stdio MCP adapters share this domain. The dashboard and automatic Codex runner are still upcoming.

## Try the CLI

```sh
npm ci
npm run demo:cli
```

The walkthrough creates a new local workspace, exercises actual CLI commands, and verifies that agent credentials and simulated evidence cannot publish memory. Try Git storage with `npm run demo:cli -- --backend git`. For manual use, run `npm run build` and `npm run cli -- --help`. The [CLI walkthrough](docs/cli-walkthrough.md) covers drafts, evaluation intake, review, publication, pinned retrieval and rollback.

## Try HTTP and MCP

Run `npm run demo:transports` (or add `-- --backend git`) to pass an actual note through CLI, HTTP and MCP and print its saved contents. See the [transport guide](docs/transports.md) for server commands, credentials and tool names.

## Development

Use Node **22.13.1** (`nvm use`) and npm **11.13.0**. Then:

```sh
npm ci
npm run verify
```

`verify` runs board validation, typecheck, the library/CLI build, unit tests and integration tests (including the built CLI), stopping at the first failure. For focused checks, use `npm run test:storage`, `npm run test:evaluation`, `npm run test:cli` or `npm run test:transports`. See the [testing guide](docs/testing.md) for expected results, limitations and future acceptance gates.

`npm test` runs orchestration, contract, storage and evaluation tests. Storage tests use disposable databases and Git repositories, including local bare remotes. Integration tests exercise portable serialization, the native SQLite driver, shared backend semantics, backup/restore, and transfer between Git and SQLite. `npm run build` emits Node ESM plus declarations in `dist/`. These checks need no credentials or model calls and provide no evidence of model benefit.

`npm run test:e2e` deliberately exits nonzero until the W06 dashboard suite exists. React, the UI build and Playwright will be configured with that increment; no browser acceptance is claimed now. No credentials or model calls are needed for foundation checks.

Read [foundation decisions](docs/decisions/0001-foundation.md) and [storage/evaluation boundaries](docs/decisions/0002-storage-and-evaluation.md) before integrating these libraries. The storage interfaces remain trusted internal capabilities; use the domain layer for credential checks and approval/evaluation binding. Real measurement import requires a reviewer attestation and does not verify an external runner's honesty. Keep real transcripts, private notes, credentials, SQLite files and model outputs out of Git.

Implementation details and API boundaries: [SQLite](src/storage/sqlite/README.md), [Git](src/storage/git/README.md), [evaluation](src/evaluation/README.md).
