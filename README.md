# Memnote — trusted memory for AI agents

AI agents often lose useful corrections when a session ends, rediscover established knowledge, or repeat an earlier mistake. Saving every transcript does not solve that problem: a future agent still cannot tell which lesson is correct, where it applies, or whether following it actually helps.

Memnote is a provider-independent system that turns experience into **reviewed, versioned memory for AI agents**. Agents can propose lessons and consume approved releases. Humans decide what is published. Comparative evaluation, immutable history, delivery traces, and rollback make published memory changes inspectable and reversible. The first supported use case is coding agents working repeatedly on a software repository.

The governing question is:

> What did the agent learn, why should I trust it, where does it apply, and did it help?

## The learning loop

```mermaid
flowchart TD
    experience["Agent proposes a lesson from a run"] --> draft["Save a draft with its source and scope"]
    draft --> evals["Compare baseline and candidate on frozen tasks"]
    evals --> gate{"Does the evidence meet project policy?"}
    gate -->|No| hold["Keep the current release"]
    gate -->|Yes| review{"Does the reviewer approve this version?"}
    review -->|Request edits| draft
    review -->|Reject| hold
    review -->|Approve| publish["Reviewer publishes an immutable release"]
    publish --> deliver["Later session pins the release and retrieves applicable notes"]
    deliver --> trace["Record which revisions the session received"]
```

1. **Capture an experience.** An agent records what happened, the lesson, its source, scope, prerequisites, and exceptions.
2. **Evaluate the candidate.** The same frozen tasks run without the candidate and with it while the agent configuration stays fixed.
3. **Review the evidence.** A human sees correctness, regressions, cost, uncertainty, provenance, and the exact proposed text.
4. **Publish an immutable release.** Only reviewer credentials can approve and publish. Agent credentials cannot.
5. **Deliver the right memory.** Later sessions retrieve applicable notes from an exact pinned release within a token budget.
6. **Observe and reverse.** Delivery, reported use, and demonstrated benefit remain separate. A reviewer can roll back without erasing history.

Memnote treats retrieved notes as untrusted reference data. Memory never outranks the user's request, repository instructions, permissions, or system policy.

## What works today

The repository contains a local TypeScript implementation with:

- authoritative **SQLite and Git** memory backends with immutable revisions and releases;
- an authenticated domain for drafting, evaluation, review, publication, retrieval, tracing, and rollback;
- a CLI, loopback HTTP service, agent-only stdio MCP server, and guarded Codex hook adapter;
- a React review dashboard with SQLite and Git browser acceptance coverage;
- frozen paired evaluations, a separately gated Responses API runner, and explicit cost/input consent;
- persistent onboarding for a real Git repository, including project diagnostics and hook proposals.

A live OpenAI Responses API run generated a lesson from a synthetic repository’s passing tests and failing build. Memnote saved the lesson as a SQLite draft, and the reviewer CLI read it back. Evaluation, publication, and later-session use are still pending for this draft. [Sandbox run record](docs/progress.md#current-state)

## Run the HR scheduling sandbox

For automatic dashboard sign-in, start the local server with the workspace credential file:

```sh
npm run dashboard -- --workspace "$MEMNOTE_WORKSPACE" --port 43126 \
  --dashboard-credential-file "$MEMNOTE_WORKSPACE/credentials/reviewer.token"
```

On Windows with WSL, add `--dashboard-windows-confirm` to the command to connect from the dashboard URL. In a fresh browser, click **Connect this browser** and enter the six digits from the page into the Windows confirmation dialog. That browser remembers the workspace.

Alternatively, open the private `open-dashboard.html` file generated in that workspace. The browser remembers this workspace connection for refreshes and new tabs at the same address. **Disconnect** forgets the pairing in that browser. Treat the launcher file as private because it grants the selected credential’s permissions.

Open **Agents → Runs** in the local dashboard. Choose **Dashboard request** or **Employee onboarding event**, and launch the preset assignment. The scripted demo runs offline. Each run gets its own synthetic calendar. After a booking conflict, watch the next availability check, inspect the booked event, and follow the captured note into Review.

To use a real OpenAI model with the same tools, start the dashboard for an initialized workspace with the API key in `OPENAI_API_KEY`:

```sh
npm run build
npm run dashboard -- --workspace "$MEMNOTE_WORKSPACE" --port 43123 --hr-openai
```

Alternatively, pass `--hr-openai-key-file /path/to/private/key`. Select **OpenAI Responses API** and confirm the task and budget in the dashboard before starting a run. A live session allows up to eight requests, 512 output tokens per request, and 90 seconds in total. The model receives the task and synthetic tool results. Calendar changes stay in the sandbox. Captured notes enter the workspace as reviewable drafts. Run detail shows the agent’s reply alongside the recorded calendar outcome. A request for more information and a request outside the sandbox’s capabilities have distinct statuses.

## Try Memnote on a real project

The local workflow is ready to explore: capture project knowledge, review it, evaluate it, publish an approved release, and retrieve it in a later session. Start with the demo below to see how the workflow fits together, then connect a low-risk repository and decide which lessons are useful for your team.

An early exploratory filesystem benchmark showed higher observed correctness with candidate memory (**32/36**, compared with **6/36** without memory) and no new critical regressions. Its conservative task-level interval still included possible quality loss, so this is encouraging early evidence—not proof that memory benefits every task or repository. Memnote keeps uncertain candidates unpublished.

Operational workspace backup/restore, credential rotation, and reviewed note retirement are implemented. Automated sleep-time consolidation, explainable outcome feedback, and agent-configuration governance remain planned work. See [implementation progress](docs/progress.md) and the detailed [acceptance record](docs/acceptance-status.md) for the verified state and limitations.

## See the whole journey locally

Use the pinned Node **22.13.1** and npm **11.13.0** versions, then run:

```sh
npm ci
npm run demo:cuj
```

Add `-- --backend git` to exercise Git instead of SQLite. The demo runs one isolated journey from capture through review, publication, later delivery, revision, refresh, and rollback. It uses synthetic evidence in a disposable private workspace, makes no model calls, installs no hooks, and does not prove memory benefit.

The sequence below follows one lesson across two agent sessions.

```mermaid
sequenceDiagram
    participant A as First agent session
    participant M as Local Memnote service
    participant R as Human reviewer
    participant S as Memory backend (SQLite or Git)
    participant B as Later agent session
    A->>M: Submit lesson with provenance and scope
    R->>M: Freeze the evaluation plan for this draft
    R->>M: Submit paired results for the frozen tasks
    M-->>R: Show evidence and exact draft version
    R->>M: Approve the version and request publication
    M->>S: Publish approved revisions and release manifest
    S-->>M: Confirm publication
    B->>M: Start session
    M-->>B: Return pinned release ID
    B->>M: Retrieve notes for the current task
    M->>M: Filter by scope, apply budget, and record delivery
    M-->>B: Return applicable notes with their provenance
    opt Reviewer rolls back to an earlier release
        R->>M: Select a previously approved release
        M->>S: Restore it as the active release
        Note over M,B: The open session keeps its pin until an explicit refresh.
    end
```

To explore the review UI:

```sh
npm exec -- playwright install chromium
npm run demo:dashboard
```

For a shorter command-line tour, use `npm run demo:cli`. To see one note pass through the CLI, HTTP API, and MCP server, use `npm run demo:transports`.

## Use Memnote with your repository

Start with the [step-by-step tryout guide](docs/real-project-guide.md). Its first path runs `npm run demo:project`, which creates a disposable Git project, initializes a private SQLite workspace, seeds an explicitly synthetic draft and checks, and starts the dashboard. It makes no model calls and publishes nothing. The guide then covers the complete synthetic lifecycle and an optional real-repository workflow.

The real workflow is intentionally different from the synthetic demos:

```sh
npm ci
npm run build
npm link

MEMNOTE_WORKSPACE="$HOME/.local/share/memnote/my-repo"
memnote project init --repo /absolute/path/to/my-repo \
  --workspace "$MEMNOTE_WORKSPACE" \
  --project my-repo \
  --backend sqlite \
  --context repository-policy

memnote project doctor --workspace "$MEMNOTE_WORKSPACE" \
  --credential-file "$MEMNOTE_WORKSPACE/credentials/agent.token"
```

Initialization creates a private workspace, separate agent/reviewer/admin credentials, a Codex hook proposal, and an empty evaluation template. It does not scan repository contents, install trusted hooks, make model calls, or publish memory.

Continue in the same [step-by-step guide](docs/real-project-guide.md) to:

- submit a lesson without hand-writing internal JSON;
- inspect and explicitly trust proposed Codex hooks;
- define repository-specific checks over selected tracked files;
- freeze and inspect model inputs before any paid call;
- evaluate, review, publish, retrieve, and roll back a release.

## Why the design is cautious

- **Agents propose; humans publish.** The backend enforces role and project boundaries.
- **Evidence binds to exact content.** Editing a candidate invalidates approval and affected evaluation evidence.
- **Published history is immutable.** Releases use deterministic identities and retain provenance.
- **Git publication is not an ordinary commit.** Approved manifests define memory; configured pushes must succeed before publication succeeds.
- **Inconclusive means no change.** Missing costs remain unavailable, thresholds are fixed before results, and synthetic runs are never reported as model benefit.
- **Sessions consume exact releases.** Refreshes are explicit, retrieval is budgeted, and delivery is traced separately from use or causal benefit.

## Research foundations

- Anthropic's [The components of agent memory](https://www.anthropic.com/research/components-of-agent-memory) informed the distinction between raw experience, reviewed notes, organized memory, and context delivered to an agent.
- Anthropic's [Effective context engineering for AI agents](https://www.anthropic.com/research/effective-context-engineering-for-ai-agents) motivates selective retrieval within a measured context budget instead of treating more history as inherently better.

These sources motivate Memnote's design hypotheses; they are not evidence that Memnote improves Codex or AI agents generally. The full product rationale, additional foundations, threat boundaries, evaluation policy, and delivery sequence live in [PLAN.md](PLAN.md).

## Development and verification

```sh
npm ci
npm exec -- playwright install chromium
npm run verify
```

`verify` validates orchestration state, type-checks, builds the service and dashboard, runs unit and integration suites, and exercises the production dashboard in a real browser. These checks prove implementation behavior; they do not make model calls or establish that memory improves agent performance.

Focused commands include:

```sh
npm run test:storage
npm run test:evaluation
npm run test:cli
npm run test:transports
npm run test:project
```

Read the [testing guide](docs/testing.md) for exact coverage and environment requirements. Architecture-specific details are documented for the [domain](src/domain/README.md), [SQLite backend](src/storage/sqlite/README.md), [Git backend](src/storage/git/README.md), [evaluation engine](src/evaluation/README.md), [Codex adapter](src/adapters/codex/README.md), and [Responses runner](src/adapters/responses/README.md).

Keep real transcripts, private memory, credentials, SQLite files, and evaluation outputs out of source control.

### Run the SQLite acceptance environment in Docker

From the repository root, build the image and prepare a new experiment once per fresh evidence volume. These commands create the SQLite workspace and freeze its evaluation inputs without submitting a model turn.

```sh
docker compose build
docker compose run --rm memnote node dist/acceptance/main.js lifecycle-prepare \
  --directory /data/sqlite-v4-retry-01 --backend sqlite --model gpt-6.1-sol \
  --model-provider openai --service-tier default --reasoning-effort medium \
  --instruction-source /home/node/.codex/AGENTS.md
```

To inspect the existing experiment from a new container, run:

```sh
docker compose run --rm memnote
```

The `evidence` volume holds the SQLite workspace, workspace credentials, frozen manifest and run evidence. The `codex-home` volume retains the container's Codex instructions and login across runs and rebuilds. Keep both volumes private. Removing volumes with `docker compose down -v` deletes this state.

A future authorized live probe requires a container login. Use `docker compose run --rm memnote codex login --device-auth` and follow the sign-in prompt. Check the account and resolved model configuration before starting a live turn. [Codex headless sign-in](https://learn.chatgpt.com/docs/auth#login-on-headless-devices)

## License

Memnote is available under the [MIT License](LICENSE).
