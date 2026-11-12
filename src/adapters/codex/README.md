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

## Evaluation runner and honest identity limits

`createCodexRunner(options)` implements W03's `EvaluationRunner` for text tasks. Provide a model, fixed instructions, held-out tasks with grader functions, a private artifact directory, and the exact candidate/current release closure. `taskFingerprint(task)` returns frozen input/grader digests. Freeze a plan using the returned `identity`, then pass the runner to `runEvaluation` with an explicit invocation budget. Graders execute in the parent and are never placed in the task prompt or temporary directory. Current and candidate memory are digest-bound, and no-memory runs receive neither bundle.

Real execution requires both `simulated: false` and `allowRealExecution: true`; the caller must first obtain explicit authorization for the model run. Synthetic mode requires an explicit absolute fixture executable path and never defaults to `codex`. A Codex-named executable also requires real-execution opt-in, even when its results are marked simulated. Fixture paths are trusted local-owner configuration, not an executable attestation or sandbox. Synthetic tests use a fake executable with `simulated: true`. No command in the default verification gate calls a model. Public and internal runner identity snapshots are frozen against caller mutation.

The runner uses argument arrays with `codex exec --json`, a fresh temporary directory for each cell, a read-only sandbox, ephemeral sessions, disabled hooks, ignored user config/rules, and restricted inherited environment. It disables optional shell, app/plugin, browser/computer, multi-agent and memory features. It does not bypass sandbox approvals or hook trust. Saved CLI login is reused via the normal home location; no login tokens are copied or printed. This is local text-task isolation, not an OS-level container or a promise to override administrator-managed capabilities. Run under an appropriately restricted account for stronger host isolation. Unexpected observed tools cause the measurement to be refused.

Each invocation has a timeout (default 60 seconds, maximum 15 minutes) and combined stdout/stderr cap of 1 MiB. Cancellation kills the process group on POSIX. No automatic retries occur. Temporary task directories are removed, while private observation artifacts retain the answer, exact input/config digests, runtime version, requested and observed model, token usage, tool count and elapsed time. Artifacts are written once with mode 0600; keep their directory out of source control. Cost remains `null` without actual billing data.

**Current protocol limitation:** official `codex exec --json` documentation does not guarantee a resolved model field. The installed CLI's help and version were checked (`codex-cli 0.167.1`); the root's single real W08 training capture completed without observed model metadata, as recorded below. The adapter records `observedModel: null` when unavailable and refuses a real measurement instead of treating the requested alias as verified identity. A runtime-provided model on `thread.started` is supported only when present; agent-authored answer text is never identity evidence. Synthetic fixtures exercise that branch and do not prove the installed runtime emits it. Thus automatic publication-grade Codex evaluation remains blocked on verified runtime model metadata; imported human-attested measurements remain a separate existing trust path.

## Validation and sources

`npm run build:service` and the actual subprocess tests under `tests/adapters/codex/` cover SQLite/Git guards, capture/readback, role denial, malformed/oversized inputs, missing/mismatched model metadata, digests, usage, timeout and process failures. These tests prove protocol behavior only.

Contracts were checked against [official hook documentation](https://learn.chatgpt.com/docs/hooks), [non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode), installed `codex exec --help`, and `codex features list`. The documented hook trust flow remains a human step; this adapter does not activate it during tests or demos.

## W24 runtime identity readiness

W24 investigation on 2026-11-12, installed `codex-cli 0.167.1`:

- Consulted the [official app-server protocol](https://learn.chatgpt.com/docs/app-server), then `codex app-server --help`, `codex exec --help`, and generated the installed schema with `codex app-server generate-ts --out /tmp/memnote-w24-schema --experimental`.
- `v2/ThreadStartResponse.ts` exposes `model` and `modelProvider`. These describe the resolved thread configuration. `model/rerouted` notifications carry thread/turn IDs and the routing change; agent-authored output is not runtime identity evidence.
- `v2/Thread.ts` explicitly documents `model` as the current configured or latest persisted model, **not per-turn execution telemetry**. Consequently, a post-execution `thread/read` does not attest which model executed the turn. `v2/Turn.ts` has no model field. Internal-only `v2/RawResponseCompletedNotification.ts` contains response ID and usage, but no model field.
- App-server help does not expose exec's `--ignore-user-config` or `--ignore-rules`. Switching protocols while retaining the existing runner's isolation claims would be inaccurate. No such switch was implemented.
- A bounded, read-only app-server `initialize` followed by `model/list` (`includeHidden:false`, `limit:100`) returned `gpt-6.1-sol` with `isDefault:true` and no next page. No thread or turn was started. This catalog observation establishes neither successful inference nor account entitlement.

The existing runner retains observations and refuses real measurements if the execution stream has no observed model or its model differs from the frozen identity. Cost remains unavailable. A successful text response alone does not close this evidence gap.

### Completed root-owned readiness check

The root orchestrator used the W08 training capture as the single real readiness call. Codex CLI `0.167.1` completed with requested model `gpt-6.1-sol`, `observedModel:null`, 12,312 tokens, 8,370 ms elapsed, and zero observed tool calls. The runner retained the observation and refused a real measurement because runtime model identity was unavailable. W24 remains blocked; this response is not evidence of memory benefit. Cost remains unavailable.

See the [acceptance status](../../../docs/acceptance-status.md) for the recorded outcome. This training capture consumed the readiness call; no additional READY probe is recommended.

Validation before this documentation-only addition: `npm run test:codex` passed 14 tests, including service compilation and missing/mismatched identity refusal. No real model call was made by the W24 worker.

### Attempt 2 protocol audit

On 2026-11-12, a fresh `codex app-server generate-ts --out /tmp/memnote-w24-attempt2-schema --experimental` still reported the installed `codex-cli 0.167.1` protocol. The generated `Thread.ts` was byte-identical to the earlier audit. `Turn`, `ThreadReadResponse`, and `RawResponseCompletedNotification` still provide no per-turn executed-model field. The model-related getter requests remain `model/list` and `modelProvider/capabilities/read`, which describe catalogs/capabilities. The documented `model/rerouted` and `model/safetyBuffering/updated` notifications apply to routing changes and transient safety buffering; neither establishes an identity record for every ordinary completed turn. No supported universal execution-identity getter was found in this audit.

The root also tested the installed CLI against a synthetic localhost Responses provider: the request selected `gpt-6.1-sol`, while the fixture's completed response reported `model:"fixture-executed-model"`. The CLI completed the fixture, but its exec JSON had no model and its OpenTelemetry model attributes continued to report `gpt-6.1-sol`. Thus those observed telemetry attributes describe the requested/configured model in this test, not the fixture response's model. This experiment made zero real model calls and is protocol evidence only; it does not establish any real service's routing behavior. It does not justify relaxing the runner's identity check or isolation controls.
