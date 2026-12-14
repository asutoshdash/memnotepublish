# Local HTTP and MCP interfaces

Both adapters use the same authenticated domain as `memnote`. Initialize Memnote through the CLI for bearer-authenticated HTTP or MCP access. The HTTP or MCP process opens one history at startup. To serve an existing installation, set `MEMNOTE_HOME` in the server process’s environment. Both SQLite and Git are supported. Credentials remain local files; protect reviewer credentials from processes that can read your files.

Send `draft.submit` with `content`, `source`, and `drafter`. For live capture, supply `{kind:"live",sessionId,firstTurn,lastTurn,text}` as the source. For an artifact, supply `{kind:"artifact",filename,text,startLine,endLine}` with the UTF-8 file contents and one-based inclusive lines. Either source may identify its `sourceAgent`. The drafter is `{kind:"agent"|"model",name}`. The service computes the digest and retains the cited passage. Same-note edits inherit that evidence. The HTTP command `draft.generate` accepts `source`, `model`, and `confirmPaid:true` from a reviewer and returns a preview. Saving each chosen suggestion requires a separate submission. [Capture requirements](product-spec.md#note-creation-acceptance)

## Run the complete demo

```sh
npm ci
npm run demo:transports
npm run demo:transports -- --backend git
```

This creates an isolated installation, submits a synthetic note through the CLI, reads it over HTTP, edits it through an actual stdio MCP child process, and prints the saved note read back through the CLI. It checks agent/reviewer gates, retains the store for inspection, and stops both adapters. It never calls a model or publishes memory. The demo uses the development SDK client installed by `npm ci`.

## HTTP

```sh
npm run build
node dist/http/main.js --port 43123
```

The server binds to `127.0.0.1` and prints its actual URL. Use `--port 0` for an available ephemeral port. `GET /health` exposes only service health. Standalone API clients use `POST /v1/commands` with these headers:

- `Authorization: Bearer <credential>`
- `Content-Type: application/json`
- `X-Memnote-Request: 1`

Starting the server with a built dashboard also enables `POST /v1/dashboard/commands` on the dashboard’s own loopback origin. The UI enters the local reviewer role directly. This route requires a same-origin JSON request with `X-Memnote-Request: 1`. Individual reviewer authentication is deferred. API-only servers do not expose the dashboard route.

To consume a published release, set `MEMNOTE_CREDENTIAL_FILE` to the agent credential file and `RELEASE_ID` to the ID from the publication receipt. This request reads the release manifest and its exact note revisions.

```sh
node --input-type=module <<'JS'
import { readFile } from 'node:fs/promises';
const credential = (await readFile(process.env.MEMNOTE_CREDENTIAL_FILE, 'utf8')).trim();
const response = await fetch('http://127.0.0.1:43123/v1/commands', {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${credential}`,
    'Content-Type': 'application/json',
    'X-Memnote-Request': '1',
  },
  body: JSON.stringify({ command: 'release.bundle', releaseId: process.env.RELEASE_ID }),
});
console.log(response.status, await response.json());
JS
```

Use the exact command shapes in [the shared schema](../src/contracts/application.ts). Success returns `{ "ok": true, "value": ... }`; failures return `{ "ok": false, "error": { "code", "message", "requestId", "retryable" } }`. Role checks, candidate versions, evidence and approval requirements remain domain-enforced. The agent token cannot approve, publish or roll back. Never automatically replay a mutation merely because an HTTP connection was lost; inspect state and retain the original publication request ID for recovery.

Host must match the listener. Browser origins must match the server origin or an explicitly configured loopback origin, for example `--allow-origin http://127.0.0.1:5173`. Each extra origin requires a separate flag. Wildcard and `null` origins are rejected. Cookies and URL credentials are unsupported. The custom header and JSON content type require an approved browser preflight; a disallowed origin is rejected even with a credential. Request bodies are capped at 1 MiB. This is a local command API, not an MCP-over-HTTP endpoint. Stop it with Ctrl+C.

## MCP over stdio

An MCP client launches this process directly:

```sh
node dist/mcp/main.js --credential-file "$MEMNOTE_CREDENTIAL_FILE"
```

`MEMNOTE_CREDENTIAL_FILE` may supply the credential path instead. Reviewer and administrator credentials are rejected at startup. The process waits for MCP messages on stdin; stdout contains only protocol messages. Use the executable directly, not an npm command that prints script banners. Client registration and Codex hooks are deferred to W07; this increment does not change your agent configuration.

Exposed tools:

| Tool | Shared command |
| --- | --- |
| `memory_status` | `status` |
| `memory_draft_list`, `memory_draft_show` | `draft.list`, `draft.show` |
| `memory_draft_submit`, `memory_draft_edit` | `draft.submit`, `draft.edit` |
| `memory_release_list`, `memory_release_show`, `memory_release_bundle` | `release.list`, `release.show`, `release.bundle` |
| `memory_session_pin` | `session.pin` |
| `memory_retrieve` | `retrieve` |
| `memory_trace_list` | `trace.list` |

Tool arguments follow the shared command schema without the `command` property. Credentials and roles are never tool arguments. Valid-shaped operations return the shared result envelope in text and structured content; domain failures set `isError`. Protocol and schema failures use SDK-native MCP errors with sanitized validation messages. No review, evaluation, publication or rollback tool exists. Notes remain untrusted reference data with provenance and applicability. Input messages are capped at 1 MiB.

After `npm run build`, `npm link` installs `memnote`, `memnote-http` and `memnote-mcp` from this checkout. Existing links may need refreshing to add the two new binaries. Neither transport is a background daemon; it runs until its caller closes it.

## Verification and boundaries

`npm run test:transports` builds and runs actual HTTP/stdio tests on disposable installations, including cross-interface persistence, malformed requests, credentials, origins and unavailable storage. `npm run verify` includes these tests. Loopback socket and subprocess permissions are required. Tests do not demonstrate model improvement.

The official SDK is pinned to 2.4.0, compatible with the repository's Node runtime. Its server handles negotiation and framing; no custom MCP protocol is implemented. References: [SDK documentation](https://ts.sdk.modelcontextprotocol.io/v2/), [stdio lifecycle](https://ts.sdk.modelcontextprotocol.io/v2/serving/stdio.html), [tool registration](https://ts.sdk.modelcontextprotocol.io/v2/servers/tools.html).
