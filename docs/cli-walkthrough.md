# End-user CLI walkthrough

This CLI runs locally with persistent SQLite or Git memory. Commands share the authenticated domain layer with HTTP/MCP. There is no server to start for CLI use. For everyday use with your own repository, start with the [publisher guide](publisher-guide.md); the commands below also document the lower-level domain workflow and synthetic examples.

## Try it with one command

With Node 22.13.1, npm 11.13.0 and Git installed, run from the repository root:

```sh
npm ci
npm run demo:cli
npm run demo:cli -- --backend git
```

Each run creates a disposable installation, then calls the real CLI in separate processes. It displays the complete built-in example note, submits it and reads the saved draft back through `draft show`. You see the title, experience, lesson, evidence, provenance, applicability and exceptions. The example supplies prepared note JSON and a two-line synthetic session transcript. The service binds the selected lines and file digest to the note. [Session-backed note lifecycle](product-spec.md#what-a-note-is-and-how-it-changes)

The script also shows permission errors, evaluation quality/uncertainty/cost/reasons, the edited lesson before and after, the saved edited note and invalidated review state, final rejection, session pin, empty retrieval and traces. It checks each result and prints ready-to-run commands to inspect the saved draft afterward, plus both note-file paths. The recorded history is retained; a failing assertion returns a nonzero exit code.

**The expected outcome is no published release.** Simulated measurements cannot authorize publication. The walkthrough tests the product commands and rejection behavior; it does not claim real model improvement or disguise sample data as measured evidence.

## Use the CLI manually

Build once after source changes, then inspect the command help:

```sh
npm run build
npm run cli -- --help
```

The following commands use `node dist/cli/main.js` to avoid npm's extra output. `npm run cli --` is equivalent for interactive use. Add `--json` for machine-readable responses: success is `{ "ok": true, "value": ... }`; failures are nonzero with a safe error code and message on stderr.

Initialize the installation. Use `--backend git` instead to exercise the local Git store; initialization creates a dedicated repository, not a branch in this source checkout.

```sh
node dist/cli/main.js init --backend sqlite
node dist/cli/main.js example --out .local/my-examples
```

Initialization returns paths to separate administrator, reviewer and agent credential files. Files are private and raw credentials are not printed. The local filesystem owner controls the stored data; protect reviewer/administrator files and give an agent only its own credential. These logical roles are not isolation from an administrator who can read the entire filesystem.

Set `AGENT_FILE` and `REVIEWER_FILE` to the respective credential file paths reported by initialization. Pass the appropriate credential on each command, or set `MEMNOTE_CREDENTIAL_FILE`. All commands open the same local history. Use `MEMNOTE_HOME` to select a separate installation.

```sh
node dist/cli/main.js draft add --credential-file "$AGENT_FILE" --file .local/my-examples/note.json --artifact .local/my-examples/session.md --lines 1-2 --agent synthetic-example
node dist/cli/main.js draft list --credential-file "$REVIEWER_FILE"
```

Copy the returned candidate ID into `CANDIDATE` below. The initial version is 1. Review or change the generated note JSON before submitting your own content; it includes the lesson, experience, provenance, source evidence, applicability conditions and exceptions.

```sh
node dist/cli/main.js draft show --credential-file "$REVIEWER_FILE" --candidate CANDIDATE
node dist/cli/main.js evaluation plan --credential-file "$REVIEWER_FILE" --candidate CANDIDATE --version 1 --suite .local/my-examples/suite.json --runner .local/my-examples/runner.json --simulated
node dist/cli/main.js evaluation simulate --credential-file "$REVIEWER_FILE" --candidate CANDIDATE --version 1
node dist/cli/main.js publish --credential-file "$REVIEWER_FILE" --candidate CANDIDATE --version 1 --request simulate-example
```

The last command must fail with `evidence-insufficient`; an agent credential must fail publication with `forbidden`. Inspect the report with `draft show`. Quality, critical regressions, cost and uncertainty remain separate.

Edit the note JSON and resubmit it with `draft edit --candidate CANDIDATE --version 1 --file PATH` and the agent credential. Its version increases, and the old evaluation becomes invalid. Repeat an old version to check the stale-write conflict. The reviewer can reject a draft using `draft reject --candidate CANDIDATE --version 2 --reason "Needs better evidence"` with the reviewer credential.

## Publish with actual evaluation evidence

The evaluation commands can execute frozen repository text tasks through the Responses API and record their evidence directly. The Codex runner retains its documented execution-identity limitation. A reviewer may also import measurements from a separately executed evaluation and explicitly attest their provenance, as described below. Do not relabel synthetic measurements as real merely to make the gate pass.

1. Prepare the held-out suite and exact runner identity JSON. Freeze the plan using `evaluation plan ... --real` **before** collecting results. Keep agent instructions, tools and configuration fixed across memory conditions.
2. Execute the frozen matrix externally. The plan requires at least three repeats per task, no-memory/candidate for the first release, and no-memory/current/candidate for later releases. Record the exact input, runner, candidate/release identities and metrics; unknown costs stay null. The CLI cannot verify an external runner's honesty.
3. Save the raw `Measurement[]` JSON outside source control. Import it using the plan digest printed by the planning command:

```sh
node dist/cli/main.js evaluation record --credential-file "$REVIEWER_FILE" --candidate CANDIDATE --version 1 --plan PLAN_DIGEST --measurements /path/to/measured-results.json --attestation "Measured by our external runner; provenance recorded with the evaluation artifacts"
node dist/cli/main.js publish --credential-file "$REVIEWER_FILE" --candidate CANDIDATE --version 1 --request publish-001
```

The domain recomputes eligibility from measurements; a supplied report or approval flag is not accepted. Insufficient evidence or a stale baseline blocks publication. Retry an interrupted publish with the **same** candidate/version/request ID to reconcile its original durable intent. Save the returned release ID and generation.

## Consume and reverse a release

Use the ID from the publisher’s receipt to read exactly that version, including its sources and applicability.

```sh
node dist/cli/main.js releases bundle --release "$RELEASE_ID" --credential-file "$AGENT_FILE" --json
```

For task-specific retrieval from the current active release, open a session.

```sh
node dist/cli/main.js releases list --credential-file "$REVIEWER_FILE"
node dist/cli/main.js session start --credential-file "$AGENT_FILE" --session session-001
node dist/cli/main.js retrieve --credential-file "$AGENT_FILE" --session session-001 --query "fixture paths" --context "YOUR NOTE SCOPE" --budget 2000
node dist/cli/main.js traces --credential-file "$AGENT_FILE" --session session-001
```

Use the note's exact scope and prerequisites as repeated `--context` values. Retrieval is conservative about applicability and preserves qualifications. It uses a versioned UTF-8 byte tokenizer for an intentionally conservative budget, including response metadata; these counts are not model-specific BPE usage. Delivery traces show what was supplied, not whether it caused a better outcome.

After publishing a later release, roll back to an earlier approved release with its exact expected current head:

```sh
node dist/cli/main.js rollback --credential-file "$REVIEWER_FILE" --release PREVIOUS_RELEASE --expected-release CURRENT_RELEASE --generation CURRENT_GENERATION --request rollback-001 --reason "Reverting a reviewed regression"
```

Existing sessions retain their original release. Use `session refresh --session session-001` with the same agent credential to explicitly adopt the new active release. Rollback preserves historical revisions and traces.

## Repeatable acceptance checks

`npm run test:cli` builds and executes process-level CLI tests on disposable installations. `npm run verify` includes these in its integration phase. The test suite may use explicitly synthetic numerical records to exercise successful publication paths; they are test fixtures, not a recommended way to approve real memory. Browser acceptance and real-model benefit remain separate gates.
