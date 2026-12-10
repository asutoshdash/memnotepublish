# Memnote product specification

**Status** Draft for review.

## Goal

**Publish human-approved notes in an immutable, versioned release.** Publication is complete when the release ID resolves to the exact revisions the reviewer approved, with their sources and conditions of use intact.

Memnote’s responsibility ends at publication. Each user or calling service decides whether and how to use the published notes.

## Implementation

Use the following dependency order when building or changing the publisher.

1. **Define the records.** A candidate ID identifies a proposal across edits. Its version and content digest identify the snapshot under review. The release manifest lists the complete set of note and revision IDs, the parent release, the candidate and evaluation digests, and the reviewer approval. Hash the canonical manifest to obtain the release ID. The publication request ID is a separate identifier that the caller reuses for retries. [Record schemas](../src/contracts/index.ts)
2. **Enforce review in the service.** Authenticate the caller and check the project, role, and expected candidate version. Bind the evaluation to the frozen candidate, suite, policy, and runner. Recompute eligibility before approval and publication. Editing an eligible or approved draft returns it to draft state and clears its plan, report, and approval. The CLI and dashboard invoke these service operations. [Domain implementation](../src/domain/index.ts) · [Command schemas](../src/contracts/application.ts)
3. **Make publication recoverable.** Verify the expected active release and generation, then persist the publication intent before calling the selected backend. After storage confirms success, save the receipt and mark the candidate published. If interrupted between those writes, recover using the original request ID. Reusing that ID for a different request must fail. Both backends expose the same publication contract. [SQLite storage](../src/storage/sqlite/README.md) · [Git storage](../src/storage/git/README.md)
4. **Verify the published result independently.** Given a receipt’s release ID, read the frozen evaluation artifacts, recompute the report, match it to the recorded approval and publication request, and compare every approved revision with authoritative storage. The check must work after a newer release becomes active. [Verifier implementation](../src/project/verify-publication.ts) · [Backend readback tests](../tests/storage/publication-readback.test.ts)

### Example review workflow

A reader at the fictional Maple Street Library asks, “Can I keep this book for another week?” The desk record shows that another reader placed a hold yesterday and cancelled it this morning. The reviewer checks the agent’s answer against the library’s written renewal policy and the current loan record.

**Example note a librarian could review**

> Before refusing a print-book renewal because someone is waiting, check whether their hold is still active. A cancelled hold clears that reason for refusal. Renew the book only if the borrower also has a renewal left.

The renewal task produces the evidence. At the end of the task or afterward, the agent may propose a lesson from the recorded request, actual reply, and checker result. The draft links to the run ID and the policy revision used during that task. A correct answer or a mismatch can both be recorded without creating a draft. The example above illustrates possible wording. Human review and publication happen separately.

### Product requirements

| User action | Required behavior |
| --- | --- |
| An agent proposes a lesson | Save a project-scoped draft with its source run, observed outcome, correction, applicability, prerequisites, and exceptions. Allow the agent to finish a run without proposing a lesson. |
| A reviewer inspects or edits a draft | Show the exact text alongside its provenance and evaluation evidence. An edit invalidates the prior approval and affected evidence. Record the review decision and reason. |
| A reviewer evaluates a candidate | Freeze the revision, held-out tasks, grading rules, project policy, and agent configuration before execution. Keep answer keys out of agent inputs. Record task origin, response origin, actual runner and model, and observed outcomes. |
| A reviewer publishes | Require an eligible report and human approval bound to the exact revision. Recheck both at publication. Create an immutable release with a stable ID so a retry can recover the same result. |
| A reviewer corrects a publication | Publish a reviewed revision or restore a previously approved release as active. Preserve the earlier releases and their provenance. |

### Evidence for publication

Compare the first candidate with no memory. For a subsequent release, compare the candidate with current memory and retain a no-memory baseline. Run paired conditions in isolated sessions with the same model, instructions, tools, and runner. Begin with three repeats per task per condition and report a paired 95% confidence interval across tasks. Include applicable, irrelevant, and potentially misleading cases.

The reviewer must see quality, new regressions and their severity, costs, and uncertainty separately. Display improvement, degradation, no demonstrated change, or insufficient evidence as the results warrant. Freeze required measurements and cost limits before running the comparison. Defaults allow zero new critical regressions and zero tolerated quality loss. Missing required measurements or inconclusive results keep the current release active. Scripted runs can verify the workflow. A claim that memory helped requires behavioral evidence from real agent responses. [Evaluation and decision rules](acceptance/milestone-1-spec.md#evaluation-and-decision-rules)

### Published releases and storage

Each project selects SQLite or Git as its authoritative memory backend. Both must support publication, retrieval, rollback, portable export/import, and backup/restore. Git publication checks for concurrent changes and requires any configured remote push to succeed before acknowledging success. Its search index must be rebuildable from approved manifests. Retirement removes a note from future releases while retaining inspectable history. [Storage decisions](decisions/0002-storage-and-evaluation.md)

### Interfaces and authority

The local React dashboard and CLI support human review. The loopback HTTP service and agent-facing stdio MCP adapter share backend authorization rules. Agents can draft and consume. Reviewers can approve, publish, and roll back. Administrators manage the workspace and project policy. Protect browser mutations, validate origins and inputs, and keep credentials and private evidence outside source control. Paid evaluations require explicit input and spend authorization.

## Validation

Run `npm run verify` for automated coverage. The real-publication procedure below supplies the separate evidence needed to sign off on each backend.

### Publication acceptance

On each supported backend, start with a project-scoped candidate and an eligible evaluation. Have a reviewer approve and publish the exact revision. Use the release ID in the publication receipt to read back the manifest and verify that it identifies the approved revision, with its provenance and applicability intact. A retry of the same publication must resolve to the same release. A rejected candidate, stale approval, or failed configured Git push must never produce a successful publication receipt.

This check must pass with zero downstream sessions. Reading the release back verifies publisher output. A caller may later retrieve a note, ignore it, or use it in a workflow of its own. Any decision to track adoption or measure the outcome belongs to that caller.

### Real-publication signoff plan

**Current decision, December 10, 2026: hold paid execution.** All six saved project experiments are still at preparation. Each has two or three tasks and zero tolerated quality loss. Even perfect responses would leave the lower confidence bound below zero. The reference project now supports offline development capture. A reviewer still needs to design a feasible independent held-out comparison. An existing user or production project is optional. [Execution record](progress.md#current-state)

#### Maple Street Library reference project

Run `npm run demo:library` to create a private Git repository named `maple-library-desk` from the [reference project](../examples/maple-library-desk/README.md). It answers whether a print-book loan can be renewed using a short circulation policy, fictional loan and hold records, and a deterministic checker with tests. Under this library’s policy, an active hold from another reader blocks renewal. A cancelled hold has no effect. A borrower who has used every renewal must return the book. If both restrictions apply, the desk reports the active hold first.

| Example loan record | Expected desk decision | Reason |
| --- | --- | --- |
| Another reader has an active hold. One renewal remains. | Decline | Someone is waiting. |
| The only hold was cancelled. One renewal remains. | Renew | The hold is cleared and the borrower has a renewal left. |
| The only hold was cancelled. No renewals remain. | Decline | The borrower has reached the renewal limit. |

Commit the policy, checker, and development cases together. Use the cancelled-hold example for the first development run. Give the agent the reader’s question, the loan record, and the relevant policy context. Ask for a structured answer such as `{"decision":"renew","reason":"eligible"}`. The other reason codes are `active_hold` and `renewal_limit`, both paired with `decline`. Run the reference checker separately, retain its result, and compare it with the agent’s actual reply. These public examples are development cases and stay out of the held-out suite.

The case is deliberately constructed. Label authored evaluation tasks `constructed-case`, retain the actual response origin, and keep the grading keys private. A release verified here demonstrates publication for this reference project. Claims about recurring production failures require separate field evidence.

#### Execution order

1. **Owner captures the development run.** Use the reference project above and obtain authorization before any paid capture call. Save the reader’s request, loan record, actual reply, policy revision, checker result, and source run ID. Draft a scoped lesson only if the run supports one. For example, if the agent refused a renewal solely because a cancelled hold appeared in the record, propose the scoped hold-status note above. If the agent handled the case correctly, retain that outcome and record whether there is any lesson worth proposing.
2. **Reviewer designs the comparison offline.** Reserve unseen tasks and private grading keys before exposing the tasks to the lesson author. Include cases where the hold-status lesson matters and cases decided by the renewal limit. Changing a book title, reader name, or date on the same loan scenario does not create an independent case. If this narrow policy yields too few independent cases, record a hold at the feasibility step. Group retries and related requests, exclude incidents disclosed in candidate or baseline notes, and include controls where the lesson is irrelevant or misleading. Freeze the same lesson, suite, model settings, policy, and graders for both backend runs before inspecting either result. Each workspace retains its own candidate, plan, and evidence.
3. **Owner makes a go/hold decision before spending.** As a planning example, 12 independent tasks × 3 repeats × 2 conditions (candidate notes versus no memory for a first release) require **72 requests per backend**, or **144 evaluation requests** if both runs proceed. Budget any development capture separately. At zero tolerated quality loss, 8 tasks are the mathematical minimum for a perfect result to qualify. At 12 tasks the observed mean paired gain must reach about 0.784 on the 0–1 quality scale. Estimate the achievable gain including controls where both conditions should succeed. If the representative suite cannot plausibly reach that bound, record a hold. Keep the frozen thresholds and the representative controls. [Feasibility calculation](../src/evaluation/feasibility.ts) · [Interval calculation](../src/evaluation/index.ts)
4. **Reviewer and owner inspect both frozen plans.** In fresh private SQLite and Git workspaces, run `project evaluate prepare` and `project evaluate inspect`. Record each plan digest, `feasibility.possible`, exact model-visible inputs, request count, output-token cap, estimated spend, and any Git destination. Proceed only with a feasible plan and explicit owner authorization for those inputs and spend. A policy requiring measured dollar cost remains on hold with the current Responses runner. [Preparation and consent commands](real-project-guide.md#9-freeze-and-inspect-without-making-a-call)
5. **Execute SQLite first, then Git.** Follow the evidence procedure below in SQLite. An ineligible report, rejected candidate, or failed readback leaves that backend open. Record the reason and pause before spending on Git. After SQLite passes, run the independently frozen Git experiment within its authorized budget. Obtain a human decision on the Git report and verify its own receipt. If the candidate, suite, or policy changes, identify the new attempt explicitly and retain the previous results.

**Signoff record.** Keep a private row per backend with the implementation revision, source run ID, candidate ID and version, plan and report digests, reviewer decision and reason, publication request and release IDs, retry receipt, and verifier output. Include the Git commit for the Git row. Mark a row **verified** only after the retry returns the same receipt and the verifier confirms exact readback. Otherwise mark it **on hold** with the failed step and the evidence or decision needed to resume. Product signoff requires two verified rows and ends at publication readback.

### Verifying a real publication

**Open verification item.** Automated tests cover the publication mechanism with artificial measurements. To close the real-publication item, retain the following evidence chain in a private workspace for each backend. Start with an empty release history so the first comparison and manifest have an unambiguous baseline.

| Step | Action | Evidence to retain |
| --- | --- | --- |
| 1. Capture a supported candidate | Derive a lesson from a recorded development run in the reference project or an existing project. Compare the actual response with the checkable outcome. Submit the draft with its source, scope, prerequisites, and exceptions. | Source run ID, project, backend, implementation revision, candidate ID and version, and the proposed note revisions. |
| 2. Freeze a feasible comparison | Reserve independent held-out tasks and grading keys. Check that the task count and budget allow a passing result under the existing policy. Run `project evaluate prepare` and `project evaluate inspect`. Have the owner inspect the exact model inputs and authorize the spend before execution. | Frozen plan digest, candidate binding, no-memory baseline, runner configuration, grading rules, request and token bounds, and owner's decision. |
| 3. Run and inspect the evaluation | Execute the authorized real comparison. Inspect the recorded measurements and report. Advance only if the report for this candidate version is eligible for approval. If evidence is insufficient or the candidate fails, record the outcome and stop. | Actual model and response provenance, results for each condition, required cost measurements, uncertainty, regressions, report digest, and eligibility decision. |
| 4. Obtain human approval | Present the human reviewer with the exact note text, provenance, applicability, and eligible report. Record their decision and reason. Rejection ends this attempt. An edit requires fresh evaluation and approval of the edited version. | Reviewer identity, approval bound to the candidate and evaluation digests, and the exact approved revisions for comparison. |
| 5. Publish | With reviewer credentials, publish the approved candidate ID and version using a stable request ID. On Git, require confirmation of any configured push. Verify that an identical retry returns the original receipt. | Publication request ID, original and retry receipts, release ID, and Git commit when applicable. |
| 6. Verify by release ID | Read the release using the ID from the receipt. Compare its manifest entries and revision contents with the approved snapshot, including source references and applicability. Confirm that every approved revision is present and that the first release contains no extra revisions. | Returned manifest and revisions, comparison result, and the backend on which the check passed. |

For repository evaluations, both prepare and inspect report whether the frozen task count and the runner’s available measurements give the candidate any chance of qualifying. This is an upper bound assuming ideal results. The real-project guide provides the commands and input and budget controls. [Real evaluation procedure](real-project-guide.md#9-freeze-and-inspect-without-making-a-call)

For readback, `memnote releases show --release <release-id>` returns the manifest when supplied with the workspace and credential file. For the full revision contents with the same credentials, use `memnote releases bundle --release <release-id>`. HTTP clients can send `{"command":"release.bundle","releaseId":"<release-id>"}` to the authenticated local HTTP command endpoint. The response contains the release and its revisions. Neither operation requires a consumer session. [HTTP request and authentication example](transports.md)

For a publication evaluated with the project Responses runner, run the read-only verifier from the built checkout. Use the original workspace and frozen evaluation directory, and take the release ID from the publication receipt.

```sh
npm run build:service
npm run --silent cli -- project verify-publication \
  --workspace "$MEMNOTE_WORKSPACE" \
  --credential-file "$MEMNOTE_WORKSPACE/credentials/reviewer.token" \
  --directory "$MEMNOTE_WORKSPACE/evaluation-001" \
  --release "$RELEASE_ID" --json
```

A successful check exits zero and returns `value.verified`, the backend, receipt, candidate version, plan and evaluation digests, reviewer identity, approval time, and note/revision IDs. Run it once per backend with that workspace’s own receipt and evidence. A nonzero exit means the chain could not be verified. Keep the output with the private acceptance record.

The command regrades the saved runner observations, checks the recorded reviewer approval, and reads the approved revisions from authoritative storage. It makes no model calls, issues no publication retry, and starts no consumer session. Step 5 covers the actual retry. The verifier trusts the local workspace and runner records. The reviewer checks the recorded source run against the actual project outcome and confirms who approved the revision.

Record **verified** for a backend only when all six steps are linked by the same candidate version, evaluation binding, and resulting release ID. Record a stopped attempt with its reason. Product-level verification requires a completed record for both SQLite and Git. The last observation is the publisher’s release readback.
