# Implementation work packages

The authoritative task/dependency board is [orchestration/tasks.json](../orchestration/tasks.json). W00–W03 are implemented, independently reviewed and verified. W04 is the next domain increment. See docs/progress.md for the tested checkpoint and limitations. These libraries alone are not application completion.

Use `node scripts/orchestration.mjs status` for state and `ready` for dispatchable work. The root alone updates the board. Task packets provide paths and acceptance criteria.

| Wave | Packages | Parallelism |
| --- | --- | --- |
| Foundation | W00 scaffold and contracts | Root implementation; read-only specialist research may run alongside it |
| Storage/evidence | W01 SQLite, W02 Git, W03 evaluation | Three independent writers after W00 is integrated |
| Domain | W04 memory lifecycle | Shared semantics integrated serially |
| Transports | W05 HTTP/CLI/MCP | Follow completed domain contracts |
| User/agent workflows | W06 dashboard, W07 Codex | Two independent writers; reserve a reviewer slot |
| First acceptance | W08 | Root integrates and verifies milestone one |
| Maintenance | W09 sleep processing, W10 weighting | Separate writers after W08 |
| Governance | W11 | Agent registry and external adapter |
| Final acceptance | W12 | Root coordinates cross-layer follow-ups and verifies all milestones |

The root must split task-owned integration follow-ups before delegation, including dashboard extensions for agent governance. Never treat a worker's completion report as proof that dependent features are integrated.
