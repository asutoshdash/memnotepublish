# Trusted Agent Memory

Local, human-governed agent memory with immutable Git and SQLite releases, comparative evaluation and rollback. See [PLAN.md](PLAN.md) for the product plan and [docs/progress.md](docs/progress.md) for the actual implementation state.

The current implementation includes a local CLI, authenticated memory lifecycle, authoritative SQLite and Git stores, and a paired evaluation engine. Loopback HTTP and agent-only stdio MCP adapters share this domain. A React review dashboard and guarded Codex adapter extend these interfaces. Actual model execution remains an explicit separate step; see the adapter’s model-identity limitation.

## Use your own repository

Follow the [real-project guide](docs/real-project-guide.md) for persistent setup, manual lesson capture, Codex hook review, repository-specific evaluation, and human publication. `memnote project init` connects a Git repository; `memnote note add` creates a draft without hand-written note JSON. `memnote project evaluate prepare/run/inspect` runs declarative JSON checks against explicitly selected tracked files and the existing candidate. Preparation makes no model calls; execution requires explicit input and budget confirmation. This text-task workflow does not execute model-generated patches or arbitrary shell commands.

## Try the CLI

```sh
npm ci
npm run demo:cli
```

The walkthrough creates a new local workspace, exercises actual CLI commands, and verifies that agent credentials and simulated evidence cannot publish memory. Try Git storage with `npm run demo:cli -- --backend git`. For manual use, run `npm run build` and `npm run cli -- --help`. The [CLI walkthrough](docs/cli-walkthrough.md) covers drafts, evaluation intake, review, publication, pinned retrieval and rollback.

## Simulate the complete user journey

Run `npm run demo:cuj` (or `npm run demo:cuj -- --backend git`) for one continuous, isolated protocol fixture: capture a note, inspect it, exercise evaluation/review/publication, deliver it to a later session, publish a revision, refresh and roll back. It prints the saved note and retains a machine-readable report. See the [CUJ walkthrough](docs/cuj-walkthrough.md).

This command automates reviewer actions only inside a newly created synthetic test workspace. Positive publication uses artificial reviewer-intake fixtures, as the integration tests do; ordinary simulated evidence is still rejected. It makes no model calls and does not establish real memory benefit or complete W08.

## Try HTTP and MCP

Run `npm run demo:transports` (or add `-- --backend git`) to pass an actual note through CLI, HTTP and MCP and print its saved contents. See the [transport guide](docs/transports.md) for server commands, credentials and tool names.

The [W08 acceptance harness](docs/acceptance/W08.md) provides the separate constructed benchmark used during development. Its [recorded experiments](docs/acceptance-status.md) include both the historical Codex identity failure and completed Responses evaluations. Full end-to-end acceptance remains incomplete. Run `npm run test:acceptance` for its synthetic checks; use the real-project guide for your own repository.

A separate [Responses API runner](src/adapters/responses/README.md) uses API response model metadata and does not fix or replace the Codex CLI runner. Real calls require an API credential, explicit real-execution opt-in and confirmation of the frozen request/output-token limits. Bounded development experiments are recorded in acceptance status; installing or testing the product starts no paid calls. `npm run test:responses` verifies the protocol with synthetic responses, and `npm run test:project` covers repository onboarding and evaluation.

## Try the dashboard and Codex adapter

```sh
npm exec -- playwright install chromium
npm run demo:dashboard
npm run demo:codex
```

The dashboard demo prints a localhost URL and credential file to select. Use `npm run demo:dashboard:check` for an automated browser smoke check that closes when finished. The Codex demo uses synthetic hook events, prints the actual captured note and checks recursion guards without calling a model or installing hooks. Both accept `-- --backend git`. See the [dashboard walkthrough](docs/dashboard-walkthrough.md) and [Codex adapter guide](src/adapters/codex/README.md).

## Development

Use Node **22.13.1** (`nvm use`) and npm **11.13.0**. Then:

```sh
npm ci
npm exec -- playwright install chromium
npm run verify
```

`verify` runs board validation, typecheck, service/frontend builds, unit/integration tests and actual browser acceptance, stopping at the first failure. For focused checks, use `npm run test:storage`, `npm run test:evaluation`, `npm run test:cli` or `npm run test:transports`. See the [testing guide](docs/testing.md) for expected results, limitations and future acceptance gates.

`npm test` runs orchestration, contract, storage and evaluation tests. Storage tests use disposable databases and Git repositories, including local bare remotes. Integration tests exercise portable serialization, the native SQLite driver, shared backend semantics, backup/restore, and transfer between Git and SQLite. `npm run build` emits Node ESM plus declarations in `dist/`. These checks need no credentials or model calls and provide no evidence of model benefit.

`npm run test:e2e` runs the production dashboard against disposable workspaces through Playwright. Build first when running it alone. Synthetic test credentials are generated locally; no model calls run in verification.

Read [foundation decisions](docs/decisions/0001-foundation.md) and [storage/evaluation boundaries](docs/decisions/0002-storage-and-evaluation.md) before integrating these libraries. The storage interfaces remain trusted internal capabilities; use the domain layer for credential checks and approval/evaluation binding. Real measurement import requires a reviewer attestation and does not verify an external runner's honesty. Keep real transcripts, private notes, credentials, SQLite files and model outputs out of Git.

Implementation details and API boundaries: [SQLite](src/storage/sqlite/README.md), [Git](src/storage/git/README.md), [evaluation](src/evaluation/README.md).
