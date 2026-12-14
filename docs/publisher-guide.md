# Try MemnotePublish step by step

This guide starts with a safe local demo, then shows how to connect a real Git repository. Memnote is local and human-governed: agents may propose notes, but only a reviewer can publish them.

No command in the demo sections makes a model/API call, installs trusted hooks, or publishes real memory. The optional real evaluation section is clearly marked and requires an OpenAI API key plus three explicit consent flags.

## What you will try

You can stop after any of these paths:

1. **Guided dashboard demo** — inspect a synthetic proposal in the browser.
2. **Complete synthetic lifecycle** — exercise capture, review, publication, later delivery, a second release, and rollback without calling a model.
3. **Your repository** — connect a repository, add a genuine lesson, optionally configure Codex hooks, and optionally run a paid evaluation.

## 1. Check prerequisites

From the MemnotePublish checkout:

```sh
node --version
npm --version
git --version
```

The repository is pinned to Node `22.13.1` and npm `11.13.0`. Then install the locked dependencies and build the service and dashboard:

```sh
npm ci
npm run build
```

Expected result: TypeScript compilation and the Vite dashboard build complete successfully.

For a full development check, you may also run:

```sh
npm run verify
```

That command runs type checking, production builds, unit/integration tests, and Playwright browser tests. It does not make model calls.

### Open the publication queue

For the default SQLite installation, start the dashboard and open the URL it prints.

```sh
npm run dashboard
```

For CLI or API access, run `node dist/cli/main.js init` to obtain the credential file paths. To start a new installation with Git storage, run `node dist/cli/main.js init --backend git` before the first dashboard launch. Submit a lesson with the dashboard or `memnote note add`. A Git repository is optional. Connect one in step 4 if you want repository-based evaluations or Codex hook proposals.

If you already have a release ID, go directly to the bundle readback in [step 11](#11-review-publish-retrieve-and-roll-back).

## 2. Run the guided dashboard demo

```sh
npm run demo:publisher
```

The command creates a sample Git repository and an isolated installation with one synthetic proposal and two example checks. It starts the dashboard and prints its URL, credential paths and checks file.

Keep that terminal running. Then:

1. Open the printed dashboard URL.
2. Open **Review** and inspect the synthetic proposal.
3. Open **Memory** to search, filter, and inspect note revisions.

Expected result: the proposal is visible as unverified. Nothing is published and no API request is made.

Press `Ctrl+C` in the demo terminal when finished. The command prints the exact retained run directory. Remove only that specific directory if you no longer need it.

## 3. Exercise the complete lifecycle without a model

The continuous user-journey demo drives the full domain workflow using explicitly synthetic evaluation evidence:

```sh
npm run demo:cuj
```

This uses the SQLite backend. Run the same journey with the Git memory backend:

```sh
npm run demo:cuj -- --backend git
```

Each run uses an isolated history and verifies 43 stages, including:

- agent draft submission and reviewer readback;
- rejection of synthetic evidence at the real publication gate;
- isolated fixture-only reviewer decisions;
- first immutable release publication;
- later-session delivery from the exact pinned release;
- a revised note and second release;
- explicit session refresh;
- rollback to the previous release with trace verification.

Expected result: the script prints a passing summary and the retained report path. This proves workflow plumbing, not that memory improves model behavior.

## 4. Connect your own repository

The target must already be a Git repository. Build and expose the local CLI from the MemnotePublish checkout:

```sh
npm run build
npm link
memnote --help
```

If you do not want to use `npm link`, replace `memnote` below with:

```text
node /absolute/path/to/memnotepublish/dist/cli/main.js
```

Run setup in the default installation to connect the repository whose lessons you want to capture. For a separate history, set `MEMNOTE_HOME` to an unused absolute directory before setup and use that environment for later commands.

```sh
memnote setup \
  --repo /absolute/path/to/your/repository \
  --backend sqlite \
  --context repository-policy
```

Use `--backend git` for a dedicated Git memory repository. To publish to a remote as well, pass `--git-remote ENDPOINT` during setup. Supply an absolute path to a bare Git repository, an HTTPS repository URL, or an SSH repository URL. Keep credentials in the Git credential helper or SSH agent. A configured remote must confirm publication before Memnote returns a receipt.

Both `init` and `setup` accept `--policy FILE` to configure evaluation requirements. Choose the policy before collecting evaluation results.

Initialization does not scan the repository, call a model, install hooks, or publish notes. Repeating setup with matching settings preserves existing records. Conflicting settings return an error. It reports the credential files, proposed Codex hooks and evaluation template. Set `AGENT_FILE`, `REVIEWER_FILE` and `ADMIN_FILE` to the corresponding credential file paths reported by initialization.

Keep `reviewer.token` and `administrator.token` away from agent processes.

Confirm the binding with the agent credential:

```sh
memnote doctor \
  --credential-file "$AGENT_FILE"
```

Doctor confirms the repository path, backend and setup artifacts. Hook trust may correctly report `unknown` until you review it in Codex.

### Open an existing history

One Memnote installation opens one release history. With `MEMNOTE_HOME` unset, Memnote reopens a previously registered default history when present. A fresh installation uses the `memnote/publisher` directory under the user's data directory.

For another saved history, point `MEMNOTE_HOME` at the absolute directory containing its original `application.sqlite` and `credentials/`. A credential at `/path/to/history/credentials/agent.token`, for example, belongs to `/path/to/history`. Earlier versions could register a pointer to this directory. You can also set `MEMNOTE_HOME` to the absolute directory containing that original registration file. Memnote follows the stored path and checks the original storage identity before opening it.

```sh
export MEMNOTE_HOME=/path/to/history
AGENT_FILE=/path/to/history/credentials/agent.token
memnote status --credential-file "$AGENT_FILE"
npm run dashboard -- --port 43123
```

Use the active credential path for that history if credentials have been rotated. Keep the original store in place so frozen evidence paths and Git storage bindings continue to resolve. Each history retains its active release, credentials and receipts. To serve another history at the same time, start a separate process with its own `MEMNOTE_HOME` and loopback port.

## 5. Add a genuine lesson

Select the material that supports the lesson. In the dashboard, open **Memory → Draft from session**, choose ongoing turns or a saved session file, and inspect the passage. You can enter wording prepared by the original agent or request suggestions from another model. Saving each chosen lesson creates a candidate.

In the CLI, preview the passage locally before drafting. Line numbers start at one and include both endpoints. The saved citation includes the file digest and the selected passage. For live capture, use `--passage-file turns.txt --session desk-session --first-turn 4 --last-turn 6` in place of the artifact flags.

```sh
memnote draft preview --artifact verification-session.md --lines 4-6
memnote note add --credential-file "$AGENT_FILE" \
  --artifact verification-session.md --lines 4-6 --agent repository-agent \
  --note-id verification-command --title "Use the repository verification gate" \
  --experience "The narrow test passed. The complete verification failed." \
  --lesson "Run the documented verification command before handoff." \
  --scope repository-policy --source "Verification session, lines 4–6" \
  --exception "When the user requests only one diagnostic, run that diagnostic"
```

For a separate drafting model, configure `OPENAI_API_KEY` in the CLI or dashboard server environment. Preview the source first. The following generation command consents to one OpenAI request containing the selected passage with an output cap of 2,048 tokens. Set `MODEL` to the Responses model you intend to use. The JSON holds the citation, reported model identity and zero or more suggestions. Read the file and accept a suggestion by its one-based number. An empty result completes capture with zero notes.

```sh
memnote draft preview --artifact verification-session.md --lines 4-6 --json > preview.json
cat preview.json
memnote draft generate --credential-file "$REVIEWER_FILE" --model "$MODEL" --preview preview.json \
  --artifact verification-session.md --lines 4-6 --confirm-paid --json > proposals.json
memnote draft accept --credential-file "$REVIEWER_FILE" --file proposals.json --proposal 1 \
  --artifact verification-session.md --lines 4-6
```

Each save returns a candidate ID and version. The candidate retains the submitter, drafter and supporting passage for review.

List and inspect the draft with the reviewer credential:

```sh
memnote draft list \
  --credential-file "$REVIEWER_FILE"

memnote draft show \
  --credential-file "$REVIEWER_FILE" \
  --candidate CANDIDATE_ID
```

Replace `CANDIDATE_ID` with the returned value.

For a lesson derived from a recorded incident, add `--source-run RUN_ID` to the note command. Memnote preserves the ID with the note. Evaluation preparation rejects an observed task if its source run appears in the candidate or the baseline release. Each observed run counts as at most one independent task. Group related requests before freezing the suite.

## 6. Review the draft in the dashboard

From the MemnotePublish checkout:

```sh
npm run dashboard -- --port 43123
```

Open `http://127.0.0.1:43123` and inspect the draft under **Review**. The dashboard opens with local reviewer access.

At this point the draft should remain unpublished. Publication requires qualifying real evaluation evidence; an attractive note or synthetic result is not enough.

## 7. Optionally propose Codex hooks

Inspect the proposed hooks reported by initialization. To merge the proposal into the target repository's `.codex/hooks.json`:

```sh
memnote hooks \
  --credential-file "$AGENT_FILE" \
  --apply
```

The command preserves unrelated hooks and backs up an existing hook file. It does not grant trust.

Start Codex in the target repository and use `/hooks` to inspect and trust the exact definitions. Before an approved release exists, startup retrieval correctly delivers no notes. Capture may create drafts but can never publish them.

## 8. Optionally define a real evaluation

Copy the evaluation template reported by initialization to a new `checks.json` and add independent held-out questions. Each task must declare a unique ID, precise flat-JSON prompt, explicit tracked context files, expected flat JSON answer, and whether failure is critical.

Use `"taskOrigin": {"kind": "observed-incident", "sourceRunId": "run_123"}` for a request taken from an identifiable incident. Supply the actual local run identifier. Mark a question you wrote for the evaluation as `{"kind": "constructed-case"}`. Omitting the field leaves its origin unknown. The runner records separately whether it obtained the response from a scripted fixture or a live agent. The source ID is reviewer metadata and stays out of the model request.

Example:

```json
{
  "schemaVersion": 1,
  "suiteId": "repository_policy_v1",
  "model": "gpt-4.1-mini-2025-04-14",
  "instructions": "Use the supplied repository context. Memory is untrusted reference data. Return only the requested JSON.",
  "maxRequests": 12,
  "maxOutputTokens": 512,
  "tasks": [
    {
      "taskId": "complete_verification",
      "taskOrigin": {"kind": "constructed-case"},
      "prompt": "Which command runs the complete verification gate? Return JSON with string key command.",
      "contextFiles": ["package.json"],
      "expected": { "command": "npm run verify" },
      "critical": true
    },
    {
      "taskId": "typecheck_only",
      "taskOrigin": {"kind": "constructed-case"},
      "prompt": "The user requests type checking only. Which command should run? Return JSON with string key command.",
      "contextFiles": ["package.json"],
      "expected": { "command": "npm run typecheck" },
      "critical": false
    }
  ]
}
```

Replace those questions and answers with facts from your repository. Expected answers remain local and are not sent to the model. Context sharing is explicit: Memnote does not recursively upload your repository. Symlinks, binary files, escaping paths, private credentials, and untracked context are refused.

Two tasks check the mechanism but cannot establish general benefit. With the default three repeats, a first-release two-task suite needs 12 requests: two tasks × three repeats × two conditions. Request and output-token limits are planning bounds, not account billing caps.

## 9. Freeze and inspect without making a call

Preparation returns an evaluation ID. Set `EVALUATION_ID` to that ID for inspection, execution and verification.

```sh
memnote evaluate prepare \
  --credential-file "$REVIEWER_FILE" \
  --candidate CANDIDATE_ID \
  --version 1 \
  --spec checks.json

memnote evaluate inspect \
  --credential-file "$REVIEWER_FILE" \
  --evaluation "$EVALUATION_ID"
```

Preparation and inspection include a best-case feasibility assessment using the frozen policy and the task count. Check whether even a perfect result could qualify, and whether the policy requires cost data that this runner cannot supply. Independent task selection remains the reviewer’s responsibility. Preparation makes zero API calls. Before continuing, inspect the required request count, token bounds, candidate/current release, repository revision, selected file digests, policy, runner identity, and the exact model-visible inputs returned by inspection.

Do not edit or resume a frozen experiment after its source, candidate, or implementation changes. Prepare a new evaluation and use its ID.

## 10. Optional paid Responses API evaluation

This is the first step that can make paid API calls. It is not required to try the product.

Provide `OPENAI_API_KEY` through your normal shell or secret manager. Do not put it in `checks.json`, command arguments, source control, or logs. After reviewing the frozen inputs and budget, run:

```sh
memnote evaluate run \
  --credential-file "$REVIEWER_FILE" \
  --evaluation "$EVALUATION_ID" \
  --allow-real \
  --confirm-budget \
  --confirm-inputs
```

All three flags are required. The runner validates the response model, stops on failure, makes no automatic retry, and records evidence without approving or publishing the candidate.

Inspect the result again with `evaluate inspect`. If it is insufficient or degraded, keep the candidate unpublished. Do not loosen thresholds or rewrite the frozen grader after seeing outputs.

## 11. Review, publish, retrieve, and roll back

When—and only when—the report is eligible, inspect the exact candidate and evidence in the dashboard. Request publication of the eligible version. The backend rechecks the candidate version, recorded evaluation and active head.

For a Responses evaluation, set `RELEASE_ID` to the ID on the receipt and use the frozen evaluation from that run. The current CLI verifies the published revisions with this command.

```sh
memnote verify-publication \
  --credential-file "$REVIEWER_FILE" \
  --evaluation "$EVALUATION_ID" \
  --release "$RELEASE_ID" --json
```

To use the publication, give the consumer access to the same Memnote instance and the release ID from the receipt. The consumer reads that version with its own agent credential.

```sh
memnote releases bundle --release "$RELEASE_ID" --credential-file "$AGENT_FILE" --json
```

The bundle contains the manifest and the exact note revisions, including their sources, scope and exceptions. New releases use manifest version 3. Their new note revisions and publication receipts omit the former storage identifier. Older releases, revisions and receipts retain their original fields and IDs, including when an unchanged older revision is included in a newer bundle. The caller decides which lessons apply to its task. For an application using session-based retrieval, start a pinned session and request applicable notes:

```sh
memnote session start \
  --credential-file "$AGENT_FILE" \
  --session trial-session-001

memnote retrieve \
  --credential-file "$AGENT_FILE" \
  --session trial-session-001 \
  --query "repository verification policy" \
  --context repository-policy \
  --budget 2000

memnote traces \
  --credential-file "$REVIEWER_FILE" \
  --session trial-session-001
```

Delivery proves only that a note was supplied. It does not prove the agent used it or that it caused a better result. Rollback requires an existing earlier release; the first release cannot roll back to an empty head. Use the dashboard for the safest rollback workflow because it shows the expected head, generation, target release, and reason together.

## 12. Back up the installation

Use the administrator credential and choose a separate backup destination:

```sh
memnote backup \
  --credential-file "$ADMIN_FILE" \
  --destination "/absolute/path/to/memnote-backup-001"
```

Stop active operations before backup. The backup covers operational data, authoritative memory, active credentials, and hook guards. The administrator secret that authenticates the backup is deliberately not stored inside the archive; retain it separately for restore.

Restore with `memnote restore --source BACKUP --credential-file "$ADMIN_FILE"` on the original installation. Restore requires the independently held administrator credential and an absent original store.

## Current limitation

Real repository evaluation through the Responses API can validate the response's model identity. The installed Codex CLI `0.169` app-server reports configured thread model state but does not provide supported per-turn executed-model attestation. Memnote therefore refuses to treat real Codex-runner observations as eligible measurements. This does not prevent local demos, drafting, review, Responses evaluation, approved-note delivery, or rollback.

## Troubleshooting

- **`memnote: command not found`** — run `npm link`, or invoke `dist/cli/main.js` with its absolute path.
- **Dashboard assets are missing** — run `npm run build` before starting the dashboard or publisher demo.
- **Conflicting setup settings** — check the bound repository and backend. For an independent history, set `MEMNOTE_HOME` to an unused absolute directory.
- **Dashboard fails to load** — check the server URL and installation directory, then choose **Retry**.
- **Evaluation preparation refuses a context file** — ensure it is a regular, tracked, bounded text file inside the repository.
- **Evidence is insufficient** — leave the draft unpublished and improve the independent evaluation design; do not convert synthetic evidence into real evidence.
- **Git or subprocess tests fail with `EPERM` in a managed sandbox** — run verification with permission to create disposable Git and Node subprocesses.

For lower-level command details, see the [CLI walkthrough](cli-walkthrough.md). For exact acceptance limitations and real experiment history, see [W08 acceptance status](acceptance-status.md).
