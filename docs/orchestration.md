# Multi-agent implementation operating model

## What is configured

The root Codex session orchestrates six reusable specialist roles in `.codex/agents/`. Project config caps spawned threads at three; actual host capacity can be lower. All roles inherit model, permissions and MCP connections. Custom role instructions are not access controls.

This setup provides role definitions, a dependency board, task packets, validation, and an interactive launcher. The Codex session performs scheduling and integration. No always-on daemon, issue tracker, automatic PR merger, or background implementation process is installed. Keep this construction workflow separate from the product's sleep-time consolidation worker.

References checked during setup:

- [Codex subagents and custom TOML roles](https://learn.chatgpt.com/docs/agent-configuration/subagents)
- [Manager-style orchestration](https://developers.openai.com/api/docs/guides/agents/orchestration)
- [Symphony specification](https://github.com/openai/symphony/blob/main/SPEC.md)

## Roles and authority

| Role | Responsibility | Default writable area |
| --- | --- | --- |
| Root orchestrator | Contracts, decomposition, task ownership, integration, final verification, GitHub operations | Shared contracts/configuration, board, docs and explicitly integrated changes |
| storage | SQLite or Git adapter, persistence and recovery tests | Assigned adapter directory and its tests |
| service | Domain lifecycle, authorization, retrieval, HTTP/CLI/MCP | Assigned domain/transport directory and tests |
| dashboard | Review workspace and browser validation | Dashboard and assigned browser tests |
| evaluation | Evaluation engine, metrics, reproducible evidence | Evaluation module and its tests |
| automation | Codex integration, sleep scheduler, runner adapters | Assigned adapter/scheduler directories and tests |
| reviewer | Independent correctness and acceptance review | None; report findings to root |

The board is the concrete authority for a task's paths. Roles do not grant permission to edit all of their typical area. The root owns `package.json`, package lockfiles, root build/test configs, `.github/`, `.codex/`, `src/contracts/`, `tests/contracts/`, board files and workflow documentation. Shared changes are requested from the root, never made independently by concurrent workers.

## Dispatch and state

1. Run the board validator; inspect Git state and existing workers before dispatch.
2. A todo task is ready only when every dependency is done and it conflicts with no running/review task's writable paths. `ready` is derived, not a persisted state.
3. Record `running`, owner/thread ID, start time, exact base SHA, workspace path and attempt before spawning. The root is the only board writer.
4. Worker returns `review` or a concrete blocker with evidence. Root sets the board state and commissions independent review.
5. Address findings, integrate, and run relevant combined checks. Only root sets `done`, attaching `verified_revision` and nonempty evidence of actual checks. This revision is the tested implementation commit, not the later bookkeeping-only commit.
6. `blocked` tasks require a blocker description. Resume to todo only after the cause changes. `cancelled` tasks do not satisfy dependencies.

Before commissioning an independent reviewer, root appends a uniquely numbered review task (for example W13) to the board with `role: reviewer`, `allowed_paths: []`, nonempty `read_paths`, and `review_targets` listing the implementation task IDs. Review targets must be frozen in review or done; they are not completion dependencies. Set depends_on to already-completed prerequisites. Reviewer threads count toward the same three-worker cap. Record findings/evidence on the review task and resolve them before completing the implementation target. On restart or changes to reviewed code, reconcile/reopen review tasks and invalidate stale evidence.

Allowed states: todo, running, review, done, blocked, cancelled. Edits to dependency contracts after completion require root impact analysis and reopening dependent work where needed; old green evidence does not cover new code.

For work done in the shared checkout, workers never commit or stage. For worktrees, root creates and assigns exact paths and branches, then cherry-picks/reconciles one reviewed change at a time. Stop rather than reset or overwrite user work on conflict. Keep worktrees until changes are integrated and confirmed preserved. Tests use isolated temporary DBs, repositories and ports.

## Task packet and handoff

A packet includes task ID, objective, milestone, dependencies, role, allowed/forbidden paths, acceptance criteria and completion fields. Root adds dependency/base revision, exact workspace, applicable commands and a time/checkpoint budget before assignment. `packet` refuses tasks that are not ready or running.

Required handoff:

- Task ID and review/blocked status.
- Base and implementation revision, or exact changed-file list for shared-checkout work.
- Summary and acceptance criteria satisfied/unsatisfied.
- Commands actually run with outcomes; tests not run and why.
- Findings, limitations and requested shared-contract/dependency changes.

A worker saying done is not sufficient evidence for board completion. Reviewers do not review their own authored changes. When only one worker slot is available, run implementation then an independent review serially.

## Bounds, pause and recovery

Use no more than three workers plus the root. Prefer 20-minute task checkpoints; split larger tasks. This is a root-supervised checkpoint, not a scheduler-enforced timeout. At a checkpoint, inspect status, ask for a bounded handoff, and interrupt stalled work before reassigning. Do not spawn grandchildren. One retry is allowed for a diagnosed transient tool failure; permission failures and repeat failures become blockers. New model runs consume usage; do not fan out expensive evaluation matrices implicitly.

The user can pause or cancel the root session; root stops dispatch, interrupts workers, and records partial progress. On restart, reconcile saved running/review states with actual live agents and worktrees. Never assume an old owner is still running or automatically duplicate its task. Preserve uncommitted work and reassign only after reconciliation. State records alone are not process locks or leases.

No token-spend cap is enforced by these files. Honor any user-supplied budget, record available usage, and report unavailable usage honestly. No overnight or external scheduler is authorized by this setup.

## Commands

```bash
node scripts/orchestration.mjs validate
node scripts/orchestration.mjs status
node scripts/orchestration.mjs ready
node scripts/orchestration.mjs packet W00
node --test tests/orchestration.test.mjs
bash scripts/start-orchestrator.sh
```

The first five commands are local checks with no model calls. The last opens an interactive Codex session and requests implementation through WORKFLOW.md. It uses existing authentication and permissions, never bypass flags. Open a fresh session after changing custom-agent configuration; inspect available roles in the client. If custom roles are unavailable, the root can delegate by explicitly supplying the saved role instructions.

For a current session, say: "Act as orchestrator, follow WORKFLOW.md, and implement the next ready work packages." The earlier product-implementation pause remains in force until that instruction or the launcher explicitly resumes it.
