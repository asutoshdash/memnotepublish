# Authenticated local memory domain

`initializeWorkspace` creates a private installation with one release history and refuses an existing path. `openWorkspace(home)` returns the shared
application used by the CLI. Its `execute(credential, command)` validates the frozen
command schema, authenticates a random credential digest and enforces the credential’s role and access to the installation. Agents can propose/edit and consume; reviewers can record evidence,
review, publish and roll back. Administrator credentials do not publish. Bootstrap
returns file paths, never credential values. The owner must protect the entire
workspace and distribute only the intended credential; credentials do not protect
against a process that can directly read every local file under the same OS account.

Operational SQLite schema v1 stores draft versions, frozen plans, recomputed reports,
attestations, approvals, publication intents, release receipts, session pins and audit
records. All commands take a short SQLite ownership-lock transaction, then release
the transaction while retaining an advisory ownership record. Backend Git work never
runs inside that SQL transaction. Concurrent callers receive a retryable-by-caller
conflict. Dead-process owners are reclaimed conservatively; a reused live PID stays
locked rather than allowing concurrent mutation. This is local single-host locking,
not distributed coordination.

Draft edits clear plans, reports and approvals. Evaluation policy is fixed at workspace
initialization. Suites/runners are frozen before intake, and supplied measurements are
recomputed by W03. Non-simulated imports require an explicit authenticated reviewer
attestation. This attestation is a trusted human statement, not verification of actual
model execution; W07 must capture actual runtime provenance. Synthetic or insufficient
reports cannot qualify for publication. Tests using artificial numbers with the non-simulated
flag exercise the trusted intake path only and are not product/model evidence.

Publication rechecks the exact candidate, recomputed report, recorded evaluation event and active generation, then
persists a deterministic backend request before calling storage. The candidate freezes
in `publishing` until the identical request succeeds; edits cannot race an outstanding
publication. New manifests bind the candidate to its evaluation directly. Version 1 manifests retain their original contents and identifiers. After an interrupted receipt finalization, retry the original candidate,
version and request ID to reconcile backend success. A different request ID cannot
silently replace pending work. Rollback also uses stable request IDs and is restricted
to releases approved through this workspace. Storage imports are not exposed as an
approval bypass. A known storage conflict can require administrative inspection; no
automatic merge or abandonment of uncertain publication occurs.

Sessions are scoped to credential subject plus session ID. Starting an existing session
retains its pin; refresh is explicit and traced. Retrieval verifies membership in the pinned release, expiry and applicability before scoring. Applicability v1 requires
exact scope and prerequisite strings in the supplied context; a matching exception
excludes a note. It does not claim natural-language applicability inference. Ranking
uses 50/25/15/10 weights, lexical relevance, verified-source ratio, neutral usefulness
and neutral freshness. Frequency never increases rank. Full qualifications/provenance
remain attached to delivered revisions; excluded content is never scored.

The initial deterministic tokenizer is `utf8-byte-v1`: one UTF-8 byte per budget unit,
counted over canonical JSON including metadata, full notes and omission pointers. It
is a conservative byte budget, not an estimate of a particular model's tokenizer.
The default is 2,000 units. Space for all eligible omission pointers is reserved before
fitting whole notes. Budgets too small even for metadata/pointers fail explicitly.
Delivery traces record exact release/revisions and budget count; they do not claim use
or causal benefit. Tokenizer and applicability policy are included in the policy hash.

This increment does not expose operational backup/restore commands: storage-only
backups omit domain records and credentials. A future administrative backup operation
must snapshot both operational and authoritative storage consistently. HTTP/MCP,
credential rotation, note retirement commands, real Codex execution and automated
consolidation remain outside this CLI-oriented domain increment.
