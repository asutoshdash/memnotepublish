#!/usr/bin/env bash
set -euo pipefail
repo_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
node "$repo_root/scripts/orchestration.mjs" validate
command -v codex >/dev/null || { echo 'Codex CLI is required.' >&2; exit 1; }
exec codex -C "$repo_root" 'Act as the root orchestrator. Read WORKFLOW.md and follow its workflow. This invocation resumes product implementation. Inspect the task board and existing work, then implement the next ready work packages using bounded specialist subagents. Preserve user changes, inherit permissions, and do not start an unattended daemon.'
