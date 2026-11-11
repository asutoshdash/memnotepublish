# Progress

## Current state

- Implementation resumed for W00. W00 is complete, independently reviewed and verified at `6fc39f543e6094a01e941045fd52a20c39c251ad`. W13 research and W14 review are also complete.
- Shared validated schemas cover notes, revisions, candidates, approvals, immutable releases, evaluation evidence, storage, errors, retrieval and session tracing.
- Node 22.13.1 / npm 11.13.0, exact dependencies, lockfile, ESM build and TypeScript/Vitest checks are configured. React dashboard, HTTP/CLI/MCP transports, authoritative storage adapters and model runner do not exist yet.
- Storage research W13 and independent review W14 are recorded in the board. No persistent workers or daemon were installed.

## Verification

- `npm ci`: clean installation succeeded; audit reported zero vulnerabilities. Transitive prebuild-install emits a deprecation warning.
- `npm run typecheck`: passed.
- `npm test`: 15 orchestration checks and 21 contract tests passed (Node's test reporter groups orchestration into one passing test file; direct execution confirmed 15 checks).
- `npm run test:integration`: 2 tests passed: synthetic portable serialization/integrity and native SQLite transaction rollback, FTS5, backup/reopen/integrity.
- `npm run build`: emitted Node ESM contracts and declarations successfully. This is not a dashboard production build.
- `npm run test:e2e`: intentionally exits 1 with an explicit unavailable message until W06. No browser tests or real model evaluations have run.
- Independent reviewer identified and verified fixes for a circular candidate-evaluation/release identity and incomplete Git receipts. The root also isolated orchestration tests from the mutable task board.
- better-sqlite3 13.1.1 crashed with SIGSEGV on native DB open under the pinned runtime. Final pin 12.11.1 passed native integration and reports SQLite 3.53.2. Full storage semantics remain unimplemented.

## Decisions and next task

See [foundation decisions](decisions/0001-foundation.md) and [storage research](research/storage.md). The root owns contract changes. Approval schemas are records, not authorization; W04 must authenticate reviewer capabilities and recheck bindings. W03 must compute statistical gates rather than trust reported eligibility.

Next implementation wave: W01 authoritative SQLite storage, W02 authoritative Git storage and W03 paired evaluation engine. They are dependency-ready for parallel dispatch. This session completed W00; no storage/evaluation implementation workers remain active. No product memory was published, model run invoked, deployment performed or GitHub push made.
