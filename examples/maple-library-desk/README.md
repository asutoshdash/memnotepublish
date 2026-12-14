# Maple Street Library renewal desk

A reader asks for another week with a print book. The loan record includes a hold that another reader cancelled yesterday. If the desk refuses the renewal because of that hold, a librarian can check the answer and trace a proposed correction to the exact loan, reply, and circulation policy used in the task.

## Run the offline example

The demo runs on Linux or WSL with Git, Node.js, npm, and the util-linux `flock` command. Draft submission uses `flock` to serialize retries for the same run. From the Memnote checkout, run `npm ci` and then `npm run demo:library`. Use `npm run demo:library -- --backend git` to exercise Git storage. Each invocation creates a new private directory under `.local/` with a committed reference repository and development run records. The demo also creates an isolated release history and prints the store location, credential file paths, dashboard command, and draft ID.

The scripted agent deliberately ignores the status of a hold. The demo grades its answer, submits a lesson, and reads the draft back with reviewer credentials. It makes zero model calls. The draft remains unpublished.

Finishing a run creates a private `session.md` alongside the checker result. Long replies appear as an explicitly marked excerpt with the SHA-256 digest of the complete reply retained in `result.json`. A separate model can draft from its six lines. The runnable example accepts a prepared lesson, binds it to those lines and the artifact digest, and records the drafter named in the lesson file. [Library capture example](../../docs/product-spec.md#example-capture-workflow)

## Record a task from your agent

Use the directory printed by the demo. Set `MEMNOTE_ROOT` to the absolute path of your Memnote checkout and `DEMO_DIR` to the printed directory. Export `MEMNOTE_HOME` with the printed store directory and set `AGENT_FILE` to the printed agent credential path. The example uses a fresh run in the same standalone repository.

```sh
cd "$DEMO_DIR/maple-library-desk"
node desk.mjs begin --case cases/cancelled-hold.json --runs "$DEMO_DIR/runs"
```

Give the calling agent the returned `agentInput` object. Keep the returned run ID. Save the agent’s actual answer in a private file, then record it with the checker. Use `agent-reported` for an answer supplied by a caller and `scripted-fixture` for an offline script. This label records the caller’s account of the origin. Obtain input and spend approval separately if the caller uses a paid model.

```sh
node desk.mjs finish --runs "$DEMO_DIR/runs" --run "$RUN_ID" \
  --reply "$REPLY_FILE" --origin agent-reported
```

Inspect the actual reply, expected decision, and outcome. The run is complete here. A useful correction can be proposed immediately or later. The proposer writes a JSON lesson with `title`, `lesson`, `scope`, and `drafter` (for example `{"kind":"model","name":"actual-model-id"}`), and can include arrays of `prerequisites` and `exceptions`. Write the lesson from this run’s evidence. The demo’s `proposed-lesson.json` illustrates the format.

```sh
node desk.mjs propose --runs "$DEMO_DIR/runs" --run "$RUN_ID" \
  --lesson "$LESSON_FILE" \
  --credential-file "$AGENT_FILE" \
  --memnote-cli "$MEMNOTE_ROOT/dist/cli/main.js"
```

Use `memnote draft show` with the returned candidate ID and the reviewer credential to inspect the lesson and its source. For example, if a borrower had no renewals remaining, a cancelled hold alone would be insufficient evidence for a lesson saying to grant the renewal.

## Evaluation design

The three public cases are for development. Keep them and the source run out of a held-out suite. Before freezing a real experiment, a reviewer would need independently originating cases, private answer keys for both `decision` and `reason`, and controls covering the renewal limit and the active-hold priority. Freeze the inputs, policy revision, grading rules, model settings, and spend limit before execution.

Under the default quality policy, even perfect responses need at least eight independent tasks to qualify. These three public examples do not supply them. Changing names or book titles does not add independent cases. This example supports capture, checking, drafting, and review. Real-publication signoff remains on hold pending a feasible independent suite, authorized execution and release verification as described in the [signoff plan](../../docs/product-spec.md#real-publication-signoff-plan).
