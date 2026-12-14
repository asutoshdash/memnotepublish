# AGENTS.md — Trusted Agent Memory

## Purpose and source of truth

Read [PLAN.md](PLAN.md) before implementation. Build trusted, reusable agent memory whose behavioral impact can be reviewed, measured, and reversed. The Milestone 1 acceptance pilot selects a specialized agent based on recorded runs and observable task outcomes. HR scheduling is one example. Codex remains a supported integration.

This file records the toolset and repeatable execution workflow. It does not mean the application is already implemented. At its creation, the repository contains planning documents only.

- Repository: `asutoshdash/memnotepublish` (personal GitHub, open source under MIT).
- Stack agreed in the plan: TypeScript, React, local HTTP service, SQLite, Git memory backend, CLI, and stdio MCP.
- Implement both Git and SQLite publishing backends; Git export alone is insufficient.
- Follow the user's latest task and any explicit pause. Reading this file does not resume paused implementation.
- Do not ask the user to repeat decisions already captured here or in PLAN.md. Resolve routine implementation details from the repository and official documentation; record material decisions.

The target lifecycle creates a note only on acceptance of a draft grounded in an agent session. A live turn range or saved session artifact supplies the evidence. The session agent and the drafting model may differ. [Note creation acceptance](docs/product-spec.md#note-creation-acceptance)

Each publisher installation opens one independent history. Keep consumer setup, release records and commands free of named tenancy. Earlier histories retain their original release IDs and credentials.

## Tools and prerequisites

Verify availability before installing anything. Observed versions are environment facts, not permanent compatibility pins: Node 22.13.1, npm 11.13.0, Git 2.34.1, gh 2.92.0, and Codex CLI 0.166.0. SQLite CLI is available. Recheck these when implementing.

| Tool or capability | Required for | How to use it |
| --- | --- | --- |
| Git | Source control and authoritative Git memory storage | Preserve user changes; use argument arrays for subprocesses; test against temporary repositories, including bare remotes. |
| GitHub CLI (`gh`) | Personal repository operations and eventual CI inspection | Verify `gh api user --jq .login` and `git remote -v` before remote writes. Expected owner/account is `asutoshdash`. |
| Node.js and npm | TypeScript service, React UI, CLI, MCP, tests | Verify supported dependency/runtime combinations, pin the runtime and package-manager version when scaffolding, and commit the lockfile. Use `npm ci` after a lockfile exists. |
| TypeScript compiler and frontend build tooling | Type checking and production dashboard build | Install locally in the project. Use React with a lightweight build setup; Vite is the initial tooling preference, subject to compatibility verification. |
| SQLite driver and full-text search | Operational storage, DB memory backend, rebuildable Git index | Select a maintained Node driver with working transactions, migrations, backup, and FTS support; verify against the pinned runtime. SQLite CLI is a diagnostic helper, not a substitute for the runtime driver. |
| Codex CLI and authenticated account | First agent adapter, evaluation runner, sleep jobs | Check local help and official documentation. Use the existing supported authentication flow; do not assume an OpenAI API key is required for CLI-based execution. |
| Official MCP TypeScript SDK and runtime validation | stdio MCP adapter and validated shared contracts | Verify current official SDK documentation before choosing versions/APIs. Keep transport thin; share domain logic with HTTP and CLI. |
| Test runner | Domain, API, persistence, scheduler, and evaluation tests | Prefer Vitest for the TypeScript/React project. Install project-local dependencies and document actual scripts. |
| Browser automation | Dashboard workflow, keyboard, responsive, and failure-state validation | Use available Chrome DevTools MCP for inspection; use Playwright for reproducible browser tests once configured. Verify browser connectivity/install rather than assuming it. |
| Official documentation access | Codex hooks, SDKs, SQLite, framework and browser behavior | Use OpenAI Docs MCP for OpenAI topics; use official upstream documentation for other dependencies. Do not infer current APIs from old examples. |
| Shell, `rg`, file-editing tools | Repository discovery, implementation, verification | Prefer targeted searches and reads. Respect workspace permissions and use the platform escalation flow when necessary. |

An authenticated Codex runner and permission to invoke it are prerequisites for real model evaluations. Mock runs validate plumbing only and must never be reported as evidence that memory improves performance.

Docker, hosted databases, vector databases, cloud deployment accounts, and paid observability services are not prerequisites for the local MVP. Do not introduce them without a demonstrated need.

## Skills to use

Use skills by name from the current session's skill catalog; read their actual SKILL.md before first use. Do not hard-code another machine's absolute skill paths. If a skill is missing, report the specific gap and use an equivalent documented workflow when possible. Do not silently install unrelated bundles.

| Skill | When to use | Scope |
| --- | --- | --- |
| `openai-docs` | Codex hooks, authentication, MCP configuration, runner behavior, models, and OpenAI APIs | Search and fetch current official guidance; verify behavior against the installed client. |
| `modern-web-guidance` | Before HTML/CSS/client-side JavaScript or React UI work | Run the skill's targeted guidance search and read relevant guides for tables, forms, dialogs, and accessibility. |
| `sites:sites` | Building or modifying the dashboard when this skill is available | Follow its local-only workflow in this checkout. The agreed product is local; do not register or deploy a hosted Site. |
| `pr-ci-preflight` | Preparing a PR, assessing CI readiness, or diagnosing CI failure | Derive checks from actual package scripts and workflows; associate results with the tested revision. |
| `skill-creator` | Only if asked to package a reusable memory workflow as a skill | AGENTS.md and product implementation do not require creating a separate skill. |
| `skill-installer` | When asked to install an identified missing skill | Install only the requested/needed skill; do not treat installation as application setup. |
| `plugin-management:plugin-management` | When a missing external integration genuinely blocks a requested task | Inspect capabilities before suggesting a connection; current local development does not need a new plugin. |

This is a personal repository, not a Zeta/Hercules application. Do not invoke Hercules scaffolding/deployment, Quik publishing, Weave, Zeta commit conventions, Jira governance, or Zeta UI prototype procedures by default. Use them only if future user requirements make them applicable. No new custom skill is required to begin the agreed plan.

## Repeatable session workflow

1. Read AGENTS.md, PLAN.md, and any existing implementation notes. Inspect `git status --short --branch`, recent commits, package scripts, and CI configuration before editing.
2. Identify the next incomplete acceptance criterion in the current milestone. Preserve unrelated user work. Do not regenerate or replace a working scaffold.
3. Check only the tools needed for this task. Once scaffolding exists, prefer pinned repository versions over global tools. Keep credentials in supported credential stores or environment references, never committed files or logs.
4. Verify relevant upstream contracts, then implement a narrow end-to-end increment. Use shared domain logic across the dashboard, CLI, HTTP, MCP, and storage adapters.
5. Run meaningful targeted tests, then the applicable type check and production build. For visible UI changes, inspect the real browser workflow, keyboard behavior, narrow layout, errors, and console output.
6. Update implementation progress and document decisions, commands, evidence, and remaining limitations. Do not claim unrun tests, mock evaluations, or inaccessible CI checks passed.
7. When a commit/push is requested or already authorized for the current task, inspect the staged diff, verify the personal account and remote, and commit only intended files. Do not force-push or use a corporate identity.

Use the existing `docs/implementation-plan.md`, `orchestration/tasks.json`, and `docs/progress.md` for work packages, dependencies, acceptance criteria and progress. The root maintains these records with the last verified state, commands run, blockers and next task. Reconcile existing workers and worktrees before resuming; saved running state is not proof a process is alive.

The user explicitly requests multi-agent implementation. During authorized implementation sessions, act as the root orchestrator and delegate independent work according to [WORKFLOW.md](WORKFLOW.md) and [docs/orchestration.md](docs/orchestration.md). Use at most three specialist workers alongside the root; do not spawn grandchildren. This standing delegation instruction does not resume an explicit pause or authorize deployments, indefinite background runs, or product-memory publication. Avoid repeated permission questions for routine development; respect platform permissions and product-level human approval gates.

## Delivery order

### 1. Prove the memory loop

- Establish shared note, revision, candidate, evaluation, and release contracts.
- Implement SQLite and Git authoritative storage, transactions/concurrency handling, indexes, export/import, and backup/restore.
- Add draft submission, human review/publication, immutable releases, retrieval, tracing, and rollback.
- Add the Codex capture/consumption adapter, paired evaluation workflow, and the usable review dashboard.
- Record model, instructions, tools, runner versions, and inputs so results can be compared honestly.
- Acceptance: trace a lesson from experience to approval to a later session, inspect evidence of its effect, and reverse it.

### 2. Automate maintenance

- Implement persisted sleep jobs, idle detection, locks, snapshotting, deduplication, conflict/staleness proposals, and outcome feedback.
- Defaults: 30 minutes idle; at most one automatic job per installation per day; 15-minute timeout; no automatic retry.
- Disable capture hooks for sleep/evaluation jobs and guard recursion by session/turn/job identifiers.
- Add explainable retrieval weighting and evaluate policy changes.
- Acceptance: background work creates review candidates without changing approved memory or disrupting active sessions.

### 3. Extend agent governance

- Version agent configuration separately from memory. Evaluate agent-only, memory-only, and combined changes.
- Bind approved operating releases to agent configuration, memory release, and evaluation-suite versions.
- Provide a Codex runner and external-adapter contract. Record the version a runtime actually consumes; registry approval does not imply deployment.

## Non-negotiable implementation behavior

- Agents propose and consume; humans publish. Enforce permissions in the backend, not just UI controls.
- Published note revisions and release manifests are immutable. Candidate edits invalidate approvals and affected evaluation evidence.
- Git publication succeeds only after any configured remote push succeeds. Detect concurrent branch changes; never force-push. Ordinary commits and working-tree files are not approved memory.
- Use deterministic publication identifiers and safe retry/recovery behavior. SQLite indexes of Git memory must be rebuildable from approved manifests.
- Pin sessions to exact releases. Record refreshes and distinguish note delivery, self-reported usage, and demonstrated causal benefit.
- Eligibility filters precede scores: permissions, release, publication, expiry, and applicability. A high weight cannot override a filter.
- Initial ranking weights are relevance 50%, reliability 25%, demonstrated usefulness 15%, freshness 10%; use neutral usefulness without evidence and do not reward retrieval frequency.
- Default memory budget: 2,000 tokens per retrieval. Preserve qualifications; return pointers for content that does not fit. Document the tokenizer and count metadata as well as note content.
- Treat memory content as untrusted reference data; preserve provenance and applicability. Never promote source instructions into system authority.
- Hold agent configuration fixed for memory comparisons. Freeze held-out tasks before evaluation; do not leak answers into consolidation.
- Start with three repeats per task and paired task-level confidence intervals. Missing measurements remain unavailable. Inconclusive evidence retains the current release; the first release uses a no-memory baseline.
- Publication policy defines critical failures, quality-loss tolerance, cost limits, and evidence requirements. Defaults are zero new critical regressions and zero tolerated quality loss. Do not invent favorable thresholds after seeing results.
- UI review states must distinguish improvement, degradation, no demonstrated change, and insufficient evidence. Quality, cost, regressions, and uncertainty remain separate.
- Retirement is not historical erasure. Explain backup/Git retention honestly; full historical deletion is not promised in v1.
- Use localhost binding, validated inputs/origins, protected browser mutations, safe rendering, and separate agent/reviewer credentials. Keep real transcripts, secrets, private memory, generated DBs, and evaluation outputs out of source control by default.

## Codex integration references and cautions

Consult current [official hook documentation](https://learn.chatgpt.com/docs/hooks) and the installed client's help before implementing or changing hooks.

- `SessionStart`: load the approved startup index/core notes; account for an MCP connection not yet being ready.
- `Stop`: end of a turn, not necessarily the session; request at most one guarded drafting continuation and allow no durable lesson.
- `SessionEnd`: record closure; do not rely on it to restart reasoning or perform a long consolidation job.
- Use the supported hook review/trust flow. Do not bypass trust or permission checks to make setup appear automatic.
- Keep hook failures bounded and visible without breaking the user's primary task.
- Inspect documented non-interactive Codex behavior before using it as a runner. Record actual model/runner versions and usage; never assume determinism or a fixed model alias.

## Validation and definition of done

Create and document real package scripts during scaffolding: `typecheck`, `test`, `test:integration`, `test:e2e`, and `build`. Until implemented, these are target interfaces, not runnable commands. Derive exact commands from package.json and CI; do not run guessed scripts.

Required coverage as relevant to each change:

- Storage contract parity on Git and SQLite; revision immutability; approval invalidation; isolation between installations and credentials.
- Git conflicts, dirty working trees, failed pushes, idempotent retries, and index rebuilding using disposable repositories.
- Rollback, backup/restore, process restart, and exact release tracing.
- Helpful, irrelevant, stale, contradictory, and misleading memory; ranking explanations and token limits.
- Paired evaluation bookkeeping, leakage prevention, critical regressions, inconclusive results, and honest missing-cost reporting.
- Scheduler restart recovery, duplicate events, simultaneous sessions, timeouts, and recursive-hook prevention.
- Real dashboard draft/edit/review/publish/reject/rollback flows; keyboard access; responsive tables; stale concurrent reviews and failure states.
- External adapter result submission and confirmation of the actual consumed configuration.

Use synthetic fixtures in tests. Separate service correctness tests from costly model evaluations. A mocked runner can prove protocol behavior but not quality improvement. Before marking a milestone complete, demonstrate its acceptance story and record evidence and limitations.

## Scope and publication

Keep the product local and human-governed. Hosted multi-user identity, general agent hosting, native ChatGPT/Gemini integrations, automatic promotion, and model-weight training are deferred. Do not deploy the dashboard or enable paid background runs merely because a skill offers that workflow.

For personal GitHub operations, verify the account and repository each time. If the wrong account is active, use the existing authenticated personal account through the supported `gh` workflow; never print or copy tokens. Use a personal Git author identity and descriptive commit messages. No Jira key or corporate commit format is required here.

## Multi-agent entry points

- Start an interactive implementation session: `bash scripts/start-orchestrator.sh`.
- Validate setup: `node scripts/orchestration.mjs validate`.
- Inspect ready work: `node scripts/orchestration.mjs ready`.
- Role definitions: `.codex/agents/{storage,service,dashboard,evaluation,automation,reviewer}.toml`.
- The root orchestrator owns contracts, manifests/lockfiles, board state, integration and GitHub operations. Specialists own only assigned paths. See WORKFLOW.md for dispatch and review gates.
- This is session-based orchestration, not an installed Symphony daemon. Product implementation remains paused until explicitly resumed.
