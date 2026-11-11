# Trusted Agent Memory

Local, human-governed agent memory with immutable Git and SQLite releases, comparative evaluation and rollback. See [PLAN.md](PLAN.md) for the product plan and [docs/progress.md](docs/progress.md) for the actual implementation state.

The current increment is the W00 foundation: runtime-validated shared contracts and build/test tooling. There is no running service or dashboard yet.

## Development

Use Node **22.13.1** (`nvm use`) and npm **11.13.0**. Then:

```sh
npm ci
npm run typecheck
npm test
npm run test:integration
npm run build
node scripts/orchestration.mjs validate
```

`npm test` runs orchestration and contract unit tests. Integration tests exercise synthetic serialization and the selected SQLite driver's native transactions, full-text search and backup; they do not prove a memory backend or model benefit. `npm run build` emits Node ESM plus declarations in `dist/`.

`npm run test:e2e` deliberately exits nonzero until the W06 dashboard suite exists. React, the UI build and Playwright will be configured with that increment; no browser acceptance is claimed now. No credentials or model calls are needed for foundation checks.

Read [foundation decisions](docs/decisions/0001-foundation.md) before implementing adapters. The schema validators do not replace authenticated domain authorization or a statistical release gate. Keep real transcripts, private notes, credentials, SQLite files and model outputs out of Git.
