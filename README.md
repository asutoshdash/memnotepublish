# Memnote — trusted memory for AI agents

AI agents often lose useful corrections when a session ends, rediscover established knowledge, or repeat an earlier mistake. Saving every transcript does not solve that problem: a future agent still cannot tell which lesson is correct, where it applies, or whether following it actually helps.

Memnote publishes lessons from agent runs as **immutable, versioned notes**. Each note carries its source and conditions of use. Publication is complete when the release ID resolves to the exact note revisions in the evaluated candidate. Each user or calling service decides how to use those notes. [Product specification](docs/product-spec.md)

## How notes are published

The diagrams show the target workflow. An eligible evaluation makes a candidate ready to publish. Publication starts only when a caller requests it.

```mermaid
flowchart TD
    run["Record the task, actual reply and outcome"] --> lesson{"A lesson worth saving?"}
    lesson -->|No| finish["Finish the run"]
    lesson -->|Yes| draft["Save a versioned draft with its source and scope"]
    draft --> evaluate["Evaluate this version on frozen held-out tasks"]
    evaluate --> gate{"Does the report meet project policy?"}
    gate -->|No| hold["Record the reasons and keep the current release"]
    gate -->|Yes| ready["Candidate ready to publish"]
    ready -->|Edit| draft
    ready -->|Explicit publish request| publish["Recheck the version and eligibility, then publish"]
    publish --> receipt["Return a receipt after storage confirms"]
    receipt --> verify["Read by release ID and verify the exact note revisions"]
```

1. **Capture a lesson.** Keep the source run, observed outcome, scope, prerequisites and exceptions with the draft. A run can finish without producing a note.
2. **Evaluate the candidate.** Freeze the candidate version, held-out tasks, grading rules, policy and agent configuration. An edit creates a new version that needs its own evaluation.
3. **Request publication.** Identify the eligible candidate version and supply a stable request ID. Memnote checks the evidence and expected active release before writing to SQLite or Git. A configured Git remote must confirm the push.
4. **Verify the release.** Repeat the same request to recover the original receipt. Use its release ID to compare the manifest and stored revisions with the evaluated snapshot, including provenance and applicability. [Publication acceptance](docs/product-spec.md#publication-acceptance)

## What works today

**Implementation status.** The current service and dashboard still require a separate approval before publication. Removing that gate is pending. The diagrams describe the revised specification.

The local TypeScript implementation includes:

- authoritative **SQLite and Git** memory backends with immutable revisions and releases;
- an authenticated domain for drafting, evaluation, review, publication, retrieval, tracing, and rollback;
- a CLI, loopback HTTP service, agent-only stdio MCP server, and guarded Codex hook adapter;
- a React review dashboard with SQLite and Git browser acceptance coverage;
- frozen paired evaluations, a separately gated Responses API runner, and explicit cost/input consent;
- persistent onboarding for a real Git repository, including project diagnostics and hook proposals.

A live OpenAI Responses API run generated a lesson from a synthetic repository’s passing tests and failing build. Memnote saved the lesson as a SQLite draft, and the reviewer CLI read it back. Evaluation and publication are still pending for this draft. [Sandbox run record](docs/progress.md#current-state)

## Try the Maple Street Library desk

Run `npm run demo:library` after `npm ci`. A scripted desk agent handles a renewal request, overlooks a cancelled hold, and records its answer. The reference checker identifies the mistake. The demo saves a draft that links the lesson to that run and its policy revision. Add `-- --backend git` to use Git storage. [Run a task with your own agent](examples/maple-library-desk/README.md)

## Run the HR scheduling sandbox

Start the local dashboard for the selected workspace and open its printed URL. The target dashboard opens directly to the publication queue. Builds that show a connection screen require the workspace credential file.

```sh
npm run dashboard -- --workspace "$MEMNOTE_WORKSPACE" --port 43126
```

Open **Agents → Runs** in the local dashboard. Choose **Dashboard request** or **Employee onboarding event**, and launch the preset assignment. The scripted demo runs offline. Each run gets its own synthetic calendar. After a booking conflict, watch the next availability check, inspect the booked event, and follow the captured note into Review.

To use a real OpenAI model with the same tools, start the dashboard for an initialized workspace with the API key in `OPENAI_API_KEY`:

```sh
npm run build
npm run dashboard -- --workspace "$MEMNOTE_WORKSPACE" --port 43123 --hr-openai
```

Alternatively, pass `--hr-openai-key-file /path/to/private/key`. Select **OpenAI Responses API** and confirm the task and budget in the dashboard before starting a run. A live session allows up to eight requests, 512 output tokens per request, and 90 seconds in total. The model receives the task and synthetic tool results. Calendar changes stay in the sandbox. Captured notes enter the workspace as reviewable drafts. Run detail shows the agent’s reply alongside the recorded calendar outcome. A request for more information and a request outside the sandbox’s capabilities have distinct statuses.

## Try Memnote on a real project

The local demo captures a lesson, evaluates a candidate and exercises publication with synthetic evidence. Use a low-risk repository to try the same steps with your own project.

An early exploratory filesystem benchmark showed higher observed correctness with candidate memory (**32/36**, compared with **6/36** without memory) and no new critical regressions. Its conservative task-level interval still included possible quality loss, so this is encouraging early evidence—not proof that memory benefits every task or repository. Memnote keeps uncertain candidates unpublished.

Operational workspace backup/restore, credential rotation, and reviewed note retirement are implemented. See [implementation progress](docs/progress.md) and the detailed [acceptance record](docs/acceptance-status.md) for the verified state and limitations.

## See the whole journey locally

Use the pinned Node **22.13.1** and npm **11.13.0** versions, then run:

```sh
npm ci
npm run demo:cuj
```

Add `-- --backend git` to exercise Git instead of SQLite. The demo runs one isolated journey from capture through review, publication, later delivery, revision, refresh, and rollback. It uses synthetic evidence in a disposable private workspace, makes no model calls, installs no hooks, and does not prove memory benefit.

The sequence below follows one eligible candidate through the specified publication and verification steps.

```mermaid
sequenceDiagram
    participant C as Caller
    participant M as Memnote
    participant S as SQLite or Git
    C->>M: Submit lesson with source run and scope
    M-->>C: Candidate ID and version
    C->>M: Freeze comparison and record paired results
    M-->>C: Evaluation report for this version
    C->>M: Publish candidate ID and version with request ID
    M->>M: Recheck candidate, report and expected active release
    alt Stale version or ineligible report
        M-->>C: Return reason and leave release unchanged
    else Eligible version
        M->>M: Persist publication intent
        M->>S: Store manifest and exact note revisions
        S-->>M: Confirm publication including any configured Git push
        M-->>C: Return receipt with release ID
        C->>M: Retry identical request with same ID
        M-->>C: Return original receipt
        C->>M: Verify release by ID against evaluated snapshot
        M->>S: Read manifest and note revisions
        S-->>M: Return stored release contents
        M-->>C: Return comparison result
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

- **Publication is explicit.** A qualifying report makes its candidate version eligible for a publish request.
- **Evidence binds to exact content.** Editing a candidate invalidates its evaluation plan and report.
- **Published history is immutable.** Releases use deterministic identities and retain provenance.
- **Git publication is not an ordinary commit.** Published manifests identify the exact revisions, and configured pushes must succeed before publication succeeds.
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
