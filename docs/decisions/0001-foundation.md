# W00 foundation and boundary decisions

Status: foundation contract v1; adapters and authorization service are not implemented.

## Runtime and package scope

Pin the verified local Node 22.13.1 and npm 11.13.0 in `.nvmrc`, engines and packageManager. Use exact dependency versions and the committed npm lockfile. TypeScript 5.9.3, Zod 4.6.7, Vitest 5.1.0 and Vite 8.3.8 meet their inspected engine requirements. [Zod requires strict TypeScript 5.5+](https://zod.dev/); [Vitest requires Node 22.12+ and Vite 6.4+](https://vitest.dev/guide/). Vite is presently test tooling, not a dashboard build. `npm run build` emits the Node ESM contracts and declarations. React/Vite UI and Playwright configuration belong to W06; no empty dashboard or passing placeholder E2E suite is supplied.

Select better-sqlite3 12.11.1, with application-owned transactional migrations. Native compatibility, FTS5, rollback and backup are checked by the foundation smoke test, not inferred from its engine declaration. The initially selected 13.1.1 crashed with SIGSEGV even opening an in-memory database on this runtime; 12.11.1 loads successfully (SQLite 3.53.2). Its install reports a deprecated transitive prebuild-install package; revisit the native driver/runtime pairing before upgrades. Full concurrency, recovery and backend parity remain W01/W02. See [storage research](../research/storage.md).

The [official MCP SDK v2 docs](https://ts.sdk.modelcontextprotocol.io/v2/) use separate server/client packages and Zod v4. W05 must verify and pin the exact SDK then; no SDK is installed before a transport needs it. Codex runner/hook behavior remains W07 and requires official OpenAI documentation and installed-client verification. W00 neither invokes a model nor changes Codex trust configuration.

## Identity, immutability and concurrency

`src/contracts/index.ts` is the source of truth for runtime schemas and inferred types. All objects reject unknown fields. IDs use a bounded path-safe alphabet. Text is bounded and trimmed at parse time; hashes must be computed over parsed canonical values. Canonical JSON v1 recursively sorts object keys by JavaScript code-unit ordering, preserves array order, uses JSON number/string encoding, rejects non-finite/non-JSON values, and encodes UTF-8 before SHA-256. This is a project format, not a claim of RFC 8785 compliance. Revision hashes exclude revisionId; release hashes exclude releaseId and backend receipts. Metadata changes produce new identities. Arrays are ordered; callers must retain their order across retries.

Publish requests include the full revision closure of the manifest. Adapters call `validatePublication`, enforce immutable byte equality and atomically compare both expected release ID and generation. Generation prevents stale A→B→A rollback races. First publication expects `{releaseId:null,generation:0}`. Each activation increments generation; immutable release bytes never change. A request ID is unique per project and bound to the canonical request digest. An identical retry returns the original receipt without reactivating an old release; reuse with different bytes fails `conflict`.

`publicationStatus` returns null only when no attempt exists. Pending/unknown outcomes return `publication-pending`; confirmed success returns the original receipt. SQLite publication atomically inserts revisions, manifest, receipt, audit and active head. Git must persist intent, check branch concurrency and confirm configured remote acceptance before success. Git OIDs stay in receipts; ordinary commits and working-tree files confer no approval. Never force-push. Index rebuilding uses validated approved manifests. Both adapters must test these semantics against disposable stores.

Portable snapshots validate graph closure and same-project identities through `validateSnapshot`. Import archives validated history without activating it or treating embedded reviewer labels as authenticated approval. Activation is an explicit authorized domain operation. Backup/restore additionally preserves operational candidates, evaluations, audit and journal state, and requires administrative authorization and quiesced/recoverable restore. Storage interfaces are internal capabilities, never remotely exposed directly.

## Credentials and authorization

Authentication creates `Principal`; clients cannot choose their own principal or role in mutation bodies. Agents may propose and retrieve; reviewers may review, publish and rollback; administrators configure projects and backups. Administrator status does not implicitly grant publication rights. Credentials are separate random secrets stored outside the repository; only secret digests should be persisted. HTTP binds loopback, validates Host/Origin, limits request sizes, and requires protected browser mutations. W05 selects and tests the concrete session/CSRF mechanism. CLI and MCP use the same W04 domain policy and error envelope. No transport may call storage mutation directly.

A schema-valid Approval is a record, not authorization. W04 rechecks authenticated reviewer/project, current candidate version and digest, evaluation digest, suite, policy and fixed agent configuration, and current active head immediately before publication. Candidate edits invalidate approval and affected evidence. W03 recomputes eligibility from frozen tasks and measurements; client-supplied `eligibleForApproval` is never trusted. W00 schemas only reject certain structurally impossible reports.

## Evidence and retrieval

Freeze suite inputs and graders before evaluations. Record runner/model, instructions, tools, input and agent configuration identity. Three repeats and at least two tasks are the initial policy; paired task-level confidence intervals, critical regressions, quality and cost remain separate. Missing numbers stay null. Mock evidence cannot authorize promotion. First release uses no-memory baseline. Candidate measurements identify candidateDigest with releaseId null; current measurements identify an approved release with candidateDigest null; no-memory has both null. This avoids a circular dependency between evaluation digests, approval and final release identity. W03 must validate the complete task × repeat × condition matrix, exact baseline/candidate releases, runner consistency, policy, cost requirements and confidence interval computation; W00 does not implement statistical release gates.

Session pins record explicit refreshes. Delivery and self-reported use are separate schemas, neither proves causal benefit. Eligibility precedes 50/25/15/10 ranking; unknown usefulness is neutral and retrieval frequency is not a reward. The 2,000-token default includes serialized metadata and content. W04 must select a pinned tokenizer and record its name/version, preserve qualifications and return pointers when content does not fit. W00 does not claim token-budget enforcement or retrieval implementation.

## Failures and extension rules

Shared Result envelopes distinguish malformed input, unauthenticated/forbidden, not-found, stale conflicts, invalid approvals, insufficient evidence, unavailable storage, pending publication and integrity failure. Error messages must be safe for clients, without secrets or local stacks. Retryable is advice, not permission to replay a mutation with different bytes. Storage/HTTP mapping and bounded retry policies are W01–W05 responsibilities.

Root owns contract changes. Any later incompatible change requires impact review, schema-version/migration decisions, and reopening affected tasks. Storage and evaluation workers may propose additions but cannot silently diverge from shared schemas.
