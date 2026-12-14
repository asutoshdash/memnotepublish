# MemnotePublish — publish versioned notes from AI agent sessions

AI agents often lose useful corrections when a session ends, rediscover established knowledge, or repeat an earlier mistake. Saving every transcript does not solve that problem: a future agent still cannot tell which lesson is correct, where it applies, or whether following it actually helps.

MemnotePublish publishes lessons grounded in agent sessions as **immutable, versioned notes**. Each note carries its source and conditions of use. Publication is complete when the release ID resolves to the exact note revisions in the evaluated candidate. Each user or calling service decides how to use those notes. [Product specification](docs/product-spec.md)

## How notes are published

The diagrams show the target workflow. An eligible evaluation makes a candidate ready to publish. A reviewer explicitly requests publication.

```mermaid
flowchart TD
    live["Selected turns in an ongoing agent session"] --> source["Identify the session evidence available now"]
    file["Saved session artifact, such as a Markdown transcript"] --> source
    source --> writer["Original agent or a separate drafting model reads the evidence"]
    writer --> lesson{"Any supported lessons?"}
    lesson -->|None| finish["Finish without creating a note"]
    lesson -->|One or more| propose["Cite the passage and record source agent and drafting author"]
    propose --> draft["Accept each draft to create its note and first revision"]
    draft --> evaluate["Evaluate the exact candidate version"]
    evaluate --> gate{"Does the report meet publication policy?"}
    gate -->|No| hold["Record the reasons and keep the active release"]
    gate -->|Yes| ready["Reviewer inspects the eligible candidate"]
    ready -->|Edit| revise["Create a revision and invalidate prior evaluation"]
    revise --> evaluate
    ready -->|Publish| publish["Recheck the version and eligibility, then store the release"]
    publish --> receipt["Return the receipt after storage confirms"]
    receipt --> verify["Verify exact notes and citations by release ID"]
```

1. **Draft from a session.** Give the original agent or a separate model the relevant turns or transcript passage. Save a supported lesson with its citation, scope, prerequisites and exceptions. The note is created when Memnote accepts the draft.
2. **Evaluate the candidate.** Freeze the candidate version, held-out tasks, grading rules, policy and agent configuration. An edit creates a new version that needs its own evaluation.
3. **Request publication.** Identify the eligible candidate version and supply a stable request ID. Memnote checks the evidence and expected active release before writing to SQLite or Git. A configured Git remote must confirm the push.
4. **Verify the release.** Repeat the same request to recover the original receipt. Use its release ID to compare the manifest and stored revisions with the evaluated snapshot, including provenance and applicability. [Publication acceptance](docs/product-spec.md#publication-acceptance)

## Use a published release

A caller with a release ID and an agent credential can read the evaluated notes from that Memnote installation. On the host, set `AGENT_FILE` to the credential path and `RELEASE_ID` to the ID on the publication receipt.

```sh
memnote releases bundle --credential-file "$AGENT_FILE" --release "$RELEASE_ID" --json
```

The bundle includes the manifest and each note’s exact text, sources and conditions of use. An application can read the same data through the loopback HTTP service or stdio MCP, then decide which notes apply to its task. [HTTP and MCP interfaces](docs/transports.md)

## What works today

Create a draft from selected live turns or lines in a saved Markdown session. Review prepared wording or ask a separate model for suggestions. Saving a suggestion creates its first revision with the source citation, drafting identity and authenticated submitter. [Note creation acceptance](docs/product-spec.md#note-creation-acceptance)

The service and dashboard publish an eligible candidate on explicit request and verify its release by ID. Existing releases retain their original identifiers.

The local TypeScript implementation includes:

- authoritative **SQLite and Git** memory backends with immutable revisions and releases;
- an authenticated domain for drafting, evaluation, review, publication, retrieval, tracing, and rollback;
- a CLI, loopback HTTP service, agent-only stdio MCP server, and guarded Codex hook adapter;
- a React review dashboard with SQLite and Git browser acceptance coverage;
- frozen paired evaluations, a separately gated Responses API runner, and explicit cost/input consent;
- persistent onboarding for a real Git repository, including repository diagnostics and hook proposals.

A live OpenAI Responses API run generated a lesson from a synthetic repository’s passing tests and failing build. Memnote saved the lesson as a SQLite draft, and the reviewer CLI read it back. Evaluation and publication are still pending for this draft. [Sandbox run record](docs/progress.md#current-state)

## Try the Maple Street Library desk

Run `npm run demo:library` after `npm ci`. A scripted desk agent handles a renewal request, overlooks a cancelled hold, and records its answer. The reference checker identifies the mistake. The demo saves a draft that links the lesson to that run and its policy revision. Add `-- --backend git` to use Git storage. [Run a task with your own agent](examples/maple-library-desk/README.md)

## Open the publication dashboard

Start the dashboard and open the printed URL to review the publication queue. Each instance opens one history. To open a saved history, point `MEMNOTE_HOME` at its original store directory before starting Memnote. [Open an existing history](docs/publisher-guide.md#open-an-existing-history)

```sh
npm run dashboard -- --port 43126
```

Select a proposal to inspect its source, evaluate the candidate, and publish an eligible version. Use the receipt to verify the release. [Dashboard walkthrough](docs/dashboard-walkthrough.md)

## Try Memnote with your own notes

The local demo captures a lesson, evaluates a candidate and exercises publication with synthetic evidence. Use a low-risk repository to try the same steps with your own notes.

An early exploratory filesystem benchmark showed higher observed correctness with candidate memory (**32/36**, compared with **6/36** without memory) and no new critical regressions. Its conservative task-level interval still included possible quality loss, so this is encouraging early evidence—not proof that memory benefits every task or repository. Memnote keeps uncertain candidates unpublished.

Backup/restore, credential rotation, and reviewed note retirement are implemented. See [implementation progress](docs/progress.md) and the detailed [acceptance record](docs/acceptance-status.md) for the verified state and limitations.

## See the whole journey locally

Use the pinned Node **22.13.1** and npm **11.13.0** versions, then run:

```sh
npm ci
npm run demo:cuj
```

Add `-- --backend git` to exercise Git instead of SQLite. The demo runs one isolated journey from capture through review, publication, later delivery, revision, refresh, and rollback. It uses synthetic evidence in an isolated test installation, makes no model calls, installs no hooks, and does not prove memory benefit.

The sequence below follows one eligible candidate through the specified publication and verification steps.

```mermaid
sequenceDiagram
    participant A as Source agent session
    participant D as Drafter (source agent or another model)
    participant M as Memnote
    participant R as Human reviewer
    participant S as SQLite or Git
    alt Ongoing session
        A-->>D: Selected turns and observed results so far
    else Saved session artifact
        R->>D: Provide transcript snapshot and relevant passage
    end
    loop For each supported lesson (zero or more)
        D->>M: Submit wording, citation, authorship and conditions of use
        M->>M: Validate session source and accept draft
        M-->>R: Note ID, revision ID, candidate ID and version
    end
    Note over R,S: For one accepted candidate
    R->>M: Freeze comparison and record paired results
    M-->>R: Report for the exact candidate version
    R->>M: Request publication with stable request ID
    alt Stale version or ineligible report
        M-->>R: Return reason and keep active release
    else Eligible version and current release head
        M->>M: Persist publication intent
        M->>S: Store manifest and exact note revisions
        S-->>M: Confirm write and any configured Git push
        M-->>R: Return receipt with release ID
        R->>M: Retry identical publication request
        M-->>R: Return original receipt
        R->>M: Verify release by ID against evaluated snapshot
        M->>S: Read manifest and revisions
        S-->>M: Return stored release contents
        M-->>R: Return comparison result
    end
```

To explore the review UI:

```sh
npm exec -- playwright install chromium
npm run demo:dashboard
```

For a shorter command-line tour, use `npm run demo:cli`. To see one note pass through the CLI, HTTP API, and MCP server, use `npm run demo:transports`.

## Use Memnote with your repository

Start with the [step-by-step tryout guide](docs/publisher-guide.md). Its first path runs `npm run demo:publisher`, which creates a disposable Git repository, initializes SQLite storage, seeds an explicitly synthetic draft and checks, and starts the dashboard. It makes no model calls and publishes nothing. The guide then covers the complete synthetic lifecycle and an optional real-repository workflow.

The real workflow is intentionally different from the synthetic demos:

```sh
npm ci
npm run build
npm link

memnote setup --repo /absolute/path/to/my-repo \
  --backend sqlite \
  --context repository-policy

# Set AGENT_FILE to the agent credential file reported by initialization.
memnote doctor --credential-file "$AGENT_FILE"
```

Initialization creates separate agent/reviewer/admin credentials, a Codex hook proposal, and an empty evaluation template. It does not scan repository contents, install trusted hooks, make model calls, or publish memory.

Continue in the same [step-by-step guide](docs/publisher-guide.md) to:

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
npm run test:publisher
```

Read the [testing guide](docs/testing.md) for exact coverage and environment requirements. Architecture-specific details are documented for the [domain](src/domain/README.md), [SQLite backend](src/storage/sqlite/README.md), [Git backend](src/storage/git/README.md), [evaluation engine](src/evaluation/README.md), [Codex adapter](src/adapters/codex/README.md), and [Responses runner](src/adapters/responses/README.md).

Keep real transcripts, private memory, credentials, SQLite files, and evaluation outputs out of source control.

### Run the SQLite acceptance environment in Docker

From the repository root, build the image and prepare a new experiment once per fresh evidence volume. These commands initialize SQLite and freeze the evaluation inputs without submitting a model turn.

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

The `evidence` volume holds the SQLite database, credentials, frozen manifest and run evidence. The `codex-home` volume retains the container's Codex instructions and login across runs and rebuilds. Keep both volumes private. Removing volumes with `docker compose down -v` deletes this state.

A future authorized live probe requires a container login. Use `docker compose run --rm memnote codex login --device-auth` and follow the sign-in prompt. Check the account and resolved model configuration before starting a live turn. [Codex headless sign-in](https://learn.chatgpt.com/docs/auth#login-on-headless-devices)

## License

Memnote is available under the [MIT License](LICENSE).
