# Codex adapter

This adapter adds agent-only capture and approved-memory startup delivery. It does not install hooks, change your Codex settings, start paid jobs, or publish notes. The local owner must protect reviewer credentials from agents with broad filesystem access.

## Hook setup

Build first, then generate a proposal with absolute paths:

```sh
node dist/adapters/codex/main.js hooks-config \
  --workspace /absolute/memory/workspace \
  --credential-file /absolute/memory/workspace/credentials/agent.token \
  --context repository-tests --query 'fixture paths'
```

The output is a `hooks.json` proposal, not an installed configuration. Inspect its commands and merge it into the project's `.codex/hooks.json` without overwriting existing hooks. Start Codex in the trusted project and use `/hooks` to review and trust the exact definitions. Changes require renewed trust. Never use a hook-trust bypass to skip this review. The generated command quoting targets POSIX shells; Windows needs a reviewed `commandWindows` equivalent.

Set applicable context explicitly. Retrieval requires exact scope and prerequisite strings; startup without context can pin the release but deliver no notes. No transcript file is read. The startup query defaults to `core repository conventions`; this is a compact query-based index, not an assertion that every note is relevant.

- `SessionStart` pins once and retrieves approved memory directly from the domain, so MCP startup timing is irrelevant. Resume/compaction preserve the pin. Context labels notes as untrusted reference data and keeps the payload under the 2,000-byte budget including the wrapper.
- `Stop` records `(credential subject, session, turn)` before requesting at most one drafting continuation. `stop_hook_active` and repeated events suppress further requests. The agent may finish with no durable lesson. This is a turn boundary, not a session boundary.
- `SessionEnd` records a closure marker and never continues reasoning. Its hook timeout is three seconds. A successful subsequent `SessionStart` reopens that lifecycle while preserving all per-turn continuation guards and the exact memory pin.

The adapter keeps its guards in the workspace's `codex-hooks.sqlite`, alongside existing operational storage. Include this file in future complete workspace backups. `MEMNOTE_CAPTURE_DISABLED=1` or `MEMNOTE_JOB_KIND=evaluation|consolidation` disables all lifecycle hooks and direct capture. Runner invocations always set both safeguards and disable Codex hooks explicitly.

## Capture

```sh
node dist/adapters/codex/main.js capture \
  --workspace /absolute/memory/workspace \
  --credential-file /absolute/memory/workspace/credentials/agent.token \
  --session session_id --turn turn_id --note /path/to/note.json
```

The JSON follows the shared `NoteContent` contract. Capture adds session/turn provenance and records supplied evidence as unverified. It returns the persisted draft for inspection. Reviewer/admin tokens are rejected. Repeating the same capture returns its existing draft; a changed note for the same turn conflicts. A reservation made before a process interruption is not retried automatically: inspect drafts and reconcile manually. This avoids duplicate proposals while honestly admitting an uncertain capture outcome. Agents can use the existing authenticated MCP draft tools instead when those are already configured.

Hook CLI input is bounded to 1 MiB and a two-second stdin deadline. Malformed inputs and storage/auth failures emit a generic warning and allow the user's primary task to continue. Credential contents, transcript text and unexpected exceptions are not printed. Hook subprocess timeouts are specified in the proposal.

## Evaluation runner and frozen runtime identity

`createCodexRunner(options)` implements W03's `EvaluationRunner` for text tasks. Provide a model, fixed instructions, held-out tasks with grader functions, a private artifact directory, and the exact candidate/current release closure. `taskFingerprint(task)` returns frozen input/grader digests. Freeze a plan using the returned `identity`, then pass the runner to `runEvaluation` with an explicit invocation budget. Graders execute in the parent and are never placed in the task prompt or temporary directory. Current and candidate memory are digest-bound, and no-memory runs receive neither bundle.

Real execution requires both `simulated: false` and `allowRealExecution: true`; the caller must first obtain explicit authorization for the model run. Synthetic mode requires an explicit absolute fixture executable path and never defaults to `codex`. Select real execution mode for a Codex-named executable. Synthetic mode records responses as scripted fixtures. Fixture paths are trusted local-owner configuration, not an executable attestation or sandbox. Synthetic tests use a fake executable with `simulated: true`. No command in the default verification gate calls a model. Public and internal runner identity snapshots are frozen against caller mutation.

The runner uses the documented app-server v2 JSON-RPC protocol with one fresh ephemeral thread per cell. It requires explicit frozen model provider, service tier, reasoning effort and an ordered list of absolute instruction-source paths plus content digests. Those values are included in `agentConfigDigest`. The runner validates source bytes at construction and again after thread creation but before each turn, and requires app-server to return the same ordered source list. Missing, extra, reordered, unreadable or changed sources fail closed.

Before each turn, the runner reads the effective MCP server names, disables those servers in the thread configuration and checks the complete inventory for the exact thread. Each configured server must appear once with disabled status and empty tool and resource catalogs. An inconsistent inventory or a startup notification stops the run before the task can proceed.

Threads use read-only sandboxing, disabled network, `never` approval policy, disabled hooks/tools/features and a restricted inherited environment. Any server request, tool item, reroute, mismatched thread/turn ID, incomplete turn or unexpected output item refuses the measurement. Only bounded assistant message, reasoning and plan items are accepted. Saved CLI login is reused normally; login tokens are neither copied nor printed. This is local text-task isolation, not an OS-level container or an override of administrator-managed capabilities.

Each invocation has a timeout (default 60 seconds, maximum 15 minutes) and combined stdout/stderr cap of 1 MiB. Cancellation kills the process group on POSIX. No automatic retries occur. Temporary task directories are removed, while private observation artifacts retain the answer, exact input/config digests, runtime version, requested/configured model, an explicit null observed model, token usage, tool count and elapsed time. Artifacts are written once with mode 0600; keep their directory out of source control. Cost remains `null` without actual billing data.

The app-server `thread/start` response is treated as resolved runtime configuration and must exactly match the frozen model, provider, tier, effort, working directory, instruction sources and controls. It is not per-turn execution telemetry. Codex CLI 0.169 exposes no supported executed-model field for a completed turn, so non-simulated invocations preserve an unattested observation and refuse to return a measurement. Agent-authored answer text is never identity evidence. A no-turn probe resolved `gpt-6.1-sol`, provider `openai`, null tier, medium reasoning, and the global instruction source; that was configuration evidence only, not inference, entitlement or model-benefit evidence.

## Validation and sources

`npm run build:service` and the actual subprocess tests under `tests/adapters/codex/` cover SQLite/Git guards, capture/readback, role denial, malformed/oversized inputs, missing/mismatched model metadata, digests, usage, timeout and process failures. These tests prove protocol behavior only.

Contracts were checked against [official hook documentation](https://learn.chatgpt.com/docs/hooks), the [app-server protocol](https://learn.chatgpt.com/docs/app-server), installed `codex app-server --help`, and generated v2 schemas. The documented hook trust flow remains a human step; this adapter does not activate it during tests or demos.

## W24 readiness status

W24 replaced the earlier exec-stream runner with an app-server v2 client and now distinguishes configuration from execution identity. Synthetic regressions cover resolved configuration, instruction-source changes, settings drift, complete item lifecycles, tool/request refusal, rerouting, thread/turn identity and bounded failures. The installed 0.169 protocol still lacks per-turn executed-model attestation, so W24 and real Codex acceptance remain blocked. These checks do not demonstrate memory benefit or authorize publication.
