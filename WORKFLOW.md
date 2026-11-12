# Implementation orchestration workflow

This is a repository-native Codex session workflow inspired by Symphony. It is not a Symphony daemon configuration and does not poll Linear or GitHub Issues. Saving this file does not start agents.

## Start

Read AGENTS.md, PLAN.md, docs/orchestration.md, docs/implementation-plan.md, and docs/progress.md. Run `node scripts/orchestration.mjs validate` and `node scripts/orchestration.mjs status`.

The primary Codex thread is the orchestrator. During an authorized implementation session, delegate independent tasks to at most three active specialists. Use the configured storage, service, dashboard, evaluation, automation and reviewer roles. When the current tool interface cannot select custom role names, read the matching TOML instructions and include them explicitly in the worker prompt. Do not assume new configuration has hot-loaded into an existing session.

Select dependency-ready work from orchestration/tasks.json. Claim tasks by recording owner and running state before spawning. Send each worker the complete packet from `node scripts/orchestration.mjs packet TASK_ID`, plus current base SHA, exact checkout and test commands. Freeze shared contracts before parallel writers start. The root owns shared files, task state and integration.

Use separate worktrees for overlapping or uncertain write ownership; otherwise use disjoint assigned directories in the shared checkout. Do not give two agents the shared Git index. Reserve one of the three worker slots for independent review whenever completed changes are waiting.

Wait for bounded handoffs, inspect real diffs, review, integrate, run combined checks, and only then mark a task done with verification evidence. Recompute readiness after every completion. On blockers, preserve evidence and progress on independent tasks. On a user pause, stop dispatch and interrupt active workers promptly.

The shared executable check is `npm run verify`; run it against the integrated implementation before completion and record its result. Follow the additional package-specific gates in docs/implementation-plan.md and the commands in docs/testing.md. Browser acceptance joins this command when W06 implements it; real model evaluations remain separate and explicitly authorized.

End with exact completed work, verification, limitations, current revision, and next task. Persist task state and docs/progress.md so the next session can resume. Do not silently deploy, run indefinite jobs, or publish product memory.
