# Trusted Agent Memory

Local, human-governed agent memory with immutable Git and SQLite releases, comparative evaluation and rollback. See [PLAN.md](PLAN.md) for the product plan and [docs/progress.md](docs/progress.md) for the actual implementation state.

The current libraries include runtime-validated shared contracts, authoritative SQLite and Git memory stores, and a paired evaluation engine. There is no running service or dashboard yet; authenticated review/publication is the next domain increment.

## Development

Use Node **22.13.1** (`nvm use`) and npm **11.13.0**. Then:

```sh
npm ci
npm run verify
```

`verify` runs board validation, typecheck, all current unit/storage/evaluation tests, integration tests and the library build, stopping at the first failure. For focused checks, use `npm run test:storage` or `npm run test:evaluation`. See the [testing guide](docs/testing.md) for expected results, limitations and future acceptance gates.

`npm test` runs orchestration, contract, storage and evaluation tests. Storage tests use disposable databases and Git repositories, including local bare remotes. Integration tests exercise portable serialization, the native SQLite driver, shared backend semantics, backup/restore, and transfer between Git and SQLite. `npm run build` emits Node ESM plus declarations in `dist/`. These checks need no credentials or model calls and provide no evidence of model benefit.

`npm run test:e2e` deliberately exits nonzero until the W06 dashboard suite exists. React, the UI build and Playwright will be configured with that increment; no browser acceptance is claimed now. No credentials or model calls are needed for foundation checks.

Read [foundation decisions](docs/decisions/0001-foundation.md) and [storage/evaluation boundaries](docs/decisions/0002-storage-and-evaluation.md) before integrating these libraries. The storage interfaces are trusted internal capabilities; the future domain service must authenticate reviewers and bind approval to exact evaluation evidence. Keep real transcripts, private notes, credentials, SQLite files and model outputs out of Git.

Implementation details and API boundaries: [SQLite](src/storage/sqlite/README.md), [Git](src/storage/git/README.md), [evaluation](src/evaluation/README.md).
