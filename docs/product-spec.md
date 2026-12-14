# Memnote product specification

**Status** Target behavior.

## Critical user journey (CUJ)

A team that runs a library desk agent wants to turn a mistake into guidance it can reuse. The agent refused a book renewal because it saw a hold that another reader had already cancelled. The team uses MemnotePublish to decide whether a lesson from that incident is ready to share. A second application can pick up the journey at step 5 if the team has already published a release.

1. **Open MemnotePublish.** Start the local dashboard with `npm run dashboard`. It opens the publication queue for this installation. One running instance serves one independent release history. The first dashboard launch initializes SQLite. Run `memnote init` to obtain the credential file paths. To use Git storage, run `memnote init --backend git` before that first launch. A source repository is optional for submitting notes. [Setup and credentials](publisher-guide.md)
2. **Draft from an agent session.** Select the relevant turns in the ongoing desk session, or supply a saved session record such as `renewal-session.md`. The desk agent or a separate frontier model can draft a lesson from the reader’s request, the agent’s reply, and the checker’s finding. The lesson says to check whether the hold is still active and whether the borrower has a renewal left. The reviewer opens the candidate from the publication queue and can edit the wording or scope. The candidate ID and version identify the draft under review.
3. **Decide whether the evidence supports publication.** The reviewer freezes the candidate and a set of unseen cases, including active holds and exhausted renewal allowances. For a first release, the comparison runs with and without the candidate notes. The reviewer inspects quality, regressions, cost, and uncertainty. A paid run requires explicit consent. If the report is inconclusive, the candidate stays unpublished. Editing it requires a fresh evaluation.
4. **Publish and verify.** With an eligible report, the reviewer selects **Publish** for the evaluated version and keeps the receipt. **Check published notes** reads the release by its ID and compares the stored revisions with the candidate. After an interruption, retrying the same publication request ID recovers the original receipt. The team can now hand a consumer access to the local publisher and the verified release ID. This readback completes the publisher's journey.
5. **Use a release in another application.** The consumer obtains a credential for the publisher and the release ID from the receipt. On the machine hosting the installation, read that release using the CLI.

   ```sh
   memnote releases bundle \
     --credential-file "$AGENT_FILE" --release "$RELEASE_ID" --json
   ```

   The result contains `release` (including the manifest) and `revisions` (the exact note contents, sources, and conditions of use). A service can request the same bundle with the HTTP command `release.bundle` or the MCP tool `memory_release_bundle`. The library application could display the scoped lesson to a desk worker when a renewal involves a cancelled hold. The application decides when it applies. Keeping the release ID lets the application read those same revisions after the team publishes a correction or rolls back the active release. [HTTP and MCP interfaces](transports.md)

**Try the journey locally.** After installing the repository prerequisites, run `npm run demo:publisher` to open a dashboard with a synthetic draft, or `npm run demo:cuj` to exercise the full lifecycle with synthetic evidence. [Step-by-step tryout](publisher-guide.md)

## Goal

**Publish evaluated notes in an immutable, versioned release.** Publication is complete when the release ID resolves to the exact revisions of the eligible candidate named in the publication request, with their sources and conditions of use intact.

Memnote’s responsibility ends at publication. Each user or calling service decides whether and how to use the published notes.

## What a note is and how it changes

A **note** (or **memnote**) is a first-class content object. Its stable `noteId` identifies the lesson across corrections. A `revisionId` identifies one exact version, including its wording, evidence, applicability, author, and creation time. Review and evaluation apply to a **candidate**, which can contain several notes. Each published **release** records the exact revision of each note it includes. This lets a consumer answer both “Which lesson is this?” and “Which version did I read?”

The diagram shows the target lifecycle. Current adapters accept prepared draft content and can record source runs. Session artifact import, separate-model drafting inside Memnote, and the required source check at draft creation remain to be implemented.

```mermaid
flowchart TD
    live["Ongoing session: cite selected turns"] --> draft["Original agent or another model drafts from the source"]
    artifact["Saved session: cite a passage in a fixed artifact"] --> draft
    draft -->|No supported lesson| finish["Finish with zero notes"]
    draft -->|For each supported lesson| accept["Accept session-backed draft: create note ID and first revision"]
    accept --> compare["Evaluate the candidate version"]
    compare -->|Insufficient evidence| hold["Keep candidate unpublished"]
    compare -->|Eligible report| review["Human reviews exact version"]
    review -->|Edit| edit["Save a new revision under the same note ID"]
    edit --> compare
    review -->|Publish| release["Publish release and verify by release ID"]
    release -->|Correct or retire| next["Propose a revised note or its removal"]
    next --> compare
```

| Lifecycle step | What happens to the note |
| --- | --- |
| Supply the source session | For an ongoing session, identify the session and the turns observed so far. For a saved session, supply an artifact such as a Markdown transcript or session log. Capture the artifact digest and the relevant passage so later edits to the file cannot change the cited evidence. |
| Draft a lesson | The original agent or another model reads the selected material and proposes a scoped lesson with citations to the supporting turns or passages. Record which agent produced the session when known and which model drafted the lesson. A session can yield zero, one, or several notes. |
| Save the draft | A note is created when Memnote accepts a session-backed draft and assigns or records its note ID and first revision. Supplying a session or generating suggested wording alone leaves the note count unchanged. |
| Edit and evaluate | Editing the lesson creates a revision under the same note ID and advances the candidate version. The edit invalidates earlier evaluation evidence for that candidate. A reviewer can reject the proposal. An inconclusive evaluation leaves the active release in place. |
| Publish | A reviewer explicitly publishes an eligible candidate. The release manifest pairs each note ID with its revision ID. A consumer can read those exact revisions using the release ID on the receipt. |
| Correct | Submit a new revision under the same note ID, evaluate the candidate, and publish it. The earlier release still returns the earlier wording and sources. |
| Retire | A reviewer proposes removing the note. Once that candidate qualifies and is published, the new release omits the note. Earlier releases still contain it. |

**Expiry** affects retrieval: once a revision reaches its optional expiry time, task-based retrieval skips it. Reading its published release by ID still returns the revision. **Rollback** acts on the whole release: restoring an earlier release makes its recorded set of note revisions active again.

## Implementation

Use the following dependency order when building or changing the publisher.

1. **Define the records.** Bind each initial revision to the observed session turns or to the artifact digest and cited passage. Record the source agent when known and the drafter’s identity, including the model used for model-authored text. Track the authenticated submitter separately so a reviewer can submit wording drafted by another model without being attributed as its author. Preserve these references through edits and release readback. A candidate ID identifies a proposal across edits. Its version and content digest identify the snapshot evaluated for publication. The release manifest lists the complete set of note and revision IDs, the parent release, and the candidate and evaluation digests. Hash the canonical manifest to obtain the release ID. The publication request ID is a separate identifier that the caller reuses for retries. [Record schemas](../src/contracts/index.ts)
2. **Check publication eligibility in the service.** Check the caller’s credential and expected candidate version. Bind the evaluation to the frozen candidate, suite, policy, and runner. An eligible report makes that candidate version ready to publish. Recheck eligibility on an explicit publish request. Editing the candidate invalidates its plan and report and returns it to draft. The CLI and dashboard use the same service operation.
3. **Make publication recoverable.** Verify the expected active release and generation, then persist the publication intent before calling the selected backend. After storage confirms success, save the receipt and mark the candidate published. If interrupted between those writes, recover using the original request ID. Reusing that ID for a different request must fail. Both backends expose the same publication contract. [SQLite storage](../src/storage/sqlite/README.md) · [Git storage](../src/storage/git/README.md)
4. **Verify the published result independently.** Given a receipt’s release ID, read the frozen evaluation artifacts, recompute the report, match it to the candidate digest and publication request, and compare every candidate revision with authoritative storage. The check must work after a newer release becomes active. [Authoritative readback](../src/storage/verify-publication.ts) · [Backend readback tests](../tests/storage/publication-readback.test.ts)

### Example capture workflow

A reader at the fictional Maple Street Library asks, “Can I keep this book for another week?” The desk record shows that another reader placed a hold yesterday and cancelled it this morning. The reference checker compares the agent’s answer with the expected decision under the written policy and current loan record.

**Example note from the renewal task**

> Before refusing a print-book renewal because someone is waiting, check whether their hold is still active. A cancelled hold clears that reason for refusal. Renew the book only if the borrower also has a renewal left.

The renewal session provides the evidence. For example, a reviewer can give a separate drafting model a Markdown export containing the request, reply, and checker result. The model cites the refusal and the checker’s correction in its proposed lesson. If the live session has only reached the refusal, the checker’s outcome is still unknown. The draft links to the run ID and the policy revision used during that task. A correct answer or a mismatch can both be recorded without creating a draft. The example above illustrates possible wording.

### Product requirements

| User action | Required behavior |
| --- | --- |
| Create a note from a session | Require a reference to an observed session segment or a supplied session artifact before saving the first revision. Show the supporting passage and its provenance, the drafting model, the observed outcome and any correction, applicability, prerequisites, and exceptions. Preserve unknowns where the session is incomplete. |
| Inspect or edit a draft | Show the exact text alongside its provenance and evaluation evidence. An edit creates a new candidate version and invalidates the previous evaluation. |
| Evaluate a candidate | Freeze the revision, held-out tasks, grading rules, publication policy, and agent configuration before execution. Keep answer keys out of agent inputs. Record task origin, response origin, actual runner and model, and observed outcomes. |
| Publish a candidate | Require an explicit publish request and an eligible report bound to the requested candidate version. Recheck the binding at publication. Create an immutable release with a stable ID so a retry can recover the same result. |
| Correct a publication | Evaluate and publish a new version or restore an earlier published release as active. Preserve the earlier releases and their provenance. |

### Evidence for publication

Compare the first candidate with no memory. For a subsequent release, compare the candidate with current memory and retain a no-memory baseline. Run paired conditions in isolated sessions with the same model, instructions, tools, and runner. Begin with three repeats per task per condition and report a paired 95% confidence interval across tasks. Include applicable, irrelevant, and potentially misleading cases.

Show quality, new regressions and their severity, costs, and uncertainty separately. Display improvement, degradation, no demonstrated change, or insufficient evidence as the results warrant. Freeze required measurements and cost limits before running the comparison. Defaults allow zero new critical regressions and zero tolerated quality loss. Missing required measurements or inconclusive results keep the current release active. Scripted runs can verify the workflow. A claim that memory helped requires behavioral evidence from real agent responses. [Evaluation and decision rules](acceptance/milestone-1-spec.md#evaluation-and-decision-rules)

### Published releases and storage

Memnote manages persistence for each installation using its configured SQLite or Git backend. Reviewers identify proposals by candidate ID and version, and publications by release ID. Each running instance opens one history. Operators can point `MEMNOTE_HOME` at the absolute storage directory of an existing history and start a separate instance for another history. Each history keeps its credentials, active release, and original release IDs. New releases use manifest schema version 3. The manifest, new note revisions and publication receipts omit the former storage identifier. Readback preserves the original bytes of earlier manifests and revisions, and retrying a historical request returns its original receipt. Both backends must support publication, retrieval, rollback, portable export/import, and backup/restore. Git publication checks for concurrent changes and requires any configured remote push to succeed before acknowledging success. Its search index must be rebuildable from published manifests. Retirement removes a note from future releases while retaining inspectable history. [Storage decisions](decisions/0002-storage-and-evaluation.md)

### Interfaces

Opening the dashboard shows the publication queue immediately. Opening or reloading the page only reads the queue and its supporting records. The target capture flow accepts selected live turns or a supplied session artifact and lets the submitter inspect the cited material and proposed wording before saving a draft. The dashboard and CLI expose draft inspection, candidate evaluation, explicit publication and release verification by ID. Keep loopback, host, origin, and request validation on dashboard commands. Paid evaluations require explicit consent for the inputs and spend.

## Validation

Run `npm run verify` for automated coverage. The real-publication procedure below supplies the separate evidence needed to sign off on each backend.

### Note creation acceptance

Exercise both input paths with the same library incident. In the live case, draft from a specific turn while the session continues. In the artifact case, have a different model draft from a saved Markdown transcript. In both cases the reviewer can trace each saved note to the material available at drafting time and identify its author. A submission with no session source must be refused. Supplying an artifact with no reusable lesson must succeed without creating a note.

### Publication acceptance

On each supported backend, start with a candidate and an eligible evaluation. Request publication of that exact candidate version. Use the release ID in the publication receipt to read back the manifest and verify that it identifies the requested revision, with its provenance and applicability intact. A retry of the same publication must resolve to the same release. An ineligible report, stale candidate version, or failed configured Git push must never produce a successful publication receipt.

This check must pass with zero downstream sessions. Reading the release back verifies publisher output. A caller may later retrieve a note, ignore it, or use it in a workflow of its own. Any decision to track adoption or measure the outcome belongs to that caller.

### Real-publication signoff plan

**Current decision, December 10, 2026: hold paid execution.** All six saved experiments are still at preparation. Each has two or three tasks and zero tolerated quality loss. Even perfect responses would leave the lower confidence bound below zero. The reference repository now supports offline development capture. A feasible independent held-out comparison is still needed. An existing user or production repository is optional. [Execution record](progress.md#current-state)

#### Maple Street Library reference repository

Run `npm run demo:library` to create a private Git repository named `maple-library-desk` from the [reference repository](../examples/maple-library-desk/README.md). It answers whether a print-book loan can be renewed using a short circulation policy, fictional loan and hold records, and a deterministic checker with tests. Under this library’s policy, an active hold from another reader blocks renewal. A cancelled hold has no effect. A borrower who has used every renewal must return the book. If both restrictions apply, the desk reports the active hold first.

| Example loan record | Expected desk decision | Reason |
| --- | --- | --- |
| Another reader has an active hold. One renewal remains. | Decline | Someone is waiting. |
| The only hold was cancelled. One renewal remains. | Renew | The hold is cleared and the borrower has a renewal left. |
| The only hold was cancelled. No renewals remain. | Decline | The borrower has reached the renewal limit. |

Commit the policy, checker, and development cases together. Use the cancelled-hold example for the first development run. Give the agent the reader’s question, the loan record, and the relevant policy context. Ask for a structured answer such as `{"decision":"renew","reason":"eligible"}`. The other reason codes are `active_hold` and `renewal_limit`, both paired with `decline`. Run the reference checker separately, retain its result, and compare it with the agent’s actual reply. These public examples are development cases and stay out of the held-out suite.

The case is deliberately constructed. Label authored evaluation tasks `constructed-case`, retain the actual response origin, and keep the grading keys private. A release verified here demonstrates publication for this reference repository. Claims about recurring production failures require separate field evidence.

#### Execution order

1. **Capture the development run.** Use the reference repository above and obtain authorization before any paid capture call. Retain the relevant turns or a fixed session export containing the reader’s request, loan record, actual reply, policy revision, and checker result. Record the source reference and the identity of the agent or model that drafts the lesson. Draft a scoped lesson only if the run supports one. For example, if the agent refused a renewal solely because a cancelled hold appeared in the record, propose the scoped hold-status note above. If the agent handled the case correctly, retain that outcome and record whether there is any lesson worth proposing.
2. **Design the comparison offline.** Reserve unseen tasks and private grading keys before exposing the tasks to the lesson author. Include cases where the hold-status lesson matters and cases decided by the renewal limit. Changing a book title, reader name, or date on the same loan scenario does not create an independent case. If this narrow policy yields too few independent cases, record a hold at the feasibility step. Group retries and related requests, exclude incidents disclosed in candidate or baseline notes, and include controls where the lesson is irrelevant or misleading. Freeze the same lesson, suite, model settings, policy, and graders for both backend runs before inspecting either result. Retain the candidate, frozen plan, and evidence separately for each backend run.
3. **Check feasibility before spending.** As a planning example, 12 independent tasks × 3 repeats × 2 conditions (candidate notes versus no memory for a first release) require **72 requests per backend**, or **144 evaluation requests** if both runs proceed. Budget any development capture separately. At zero tolerated quality loss, 8 tasks are the mathematical minimum for a perfect result to qualify. At 12 tasks the observed mean paired gain must reach about 0.784 on the 0–1 quality scale. Estimate the achievable gain including controls where both conditions should succeed. If the representative suite cannot plausibly reach that bound, record a hold. Keep the frozen thresholds and the representative controls. [Feasibility calculation](../src/evaluation/feasibility.ts) · [Interval calculation](../src/evaluation/index.ts)
4. **Inspect both frozen plans.** For each backend, begin with an empty release history and run `evaluate prepare` and `evaluate inspect`. Record each plan digest, `feasibility.possible`, exact model-visible inputs, request count, output-token cap, estimated spend, and any Git destination. Proceed only with a feasible plan and explicit consent for those inputs and spend. A policy requiring measured dollar cost remains on hold with the current Responses runner. [Preparation and consent commands](publisher-guide.md#9-freeze-and-inspect-without-making-a-call)
5. **Execute SQLite first, then Git.** Follow the evidence procedure below in SQLite. An ineligible report, failed publication, or failed readback leaves that backend open. Record the reason and pause before spending on Git. After SQLite passes, run the independently frozen Git experiment within its authorized budget. If the Git report qualifies, publish that candidate and verify its receipt. If the candidate, suite, or policy changes, identify the new attempt explicitly and retain the previous results.

**Signoff record.** Keep a private row per backend with the implementation revision, session reference and citation, drafting author, candidate ID and version, plan and report digests, publication request and release IDs, retry receipt, and verifier output. Include the Git commit for the Git row. Mark a row **verified** only after the retry returns the same receipt and the verifier confirms exact readback. Otherwise mark it **on hold** with the failed step and the evidence or decision needed to resume. Product signoff requires two verified rows and ends at publication readback.

### Dashboard publication workflow

The Overview queue groups candidates by their next action. Opening a candidate shows its source session or artifact passage, drafting authorship, exact revisions, evaluation status and any publication receipt. Before freezing a suite, estimate its feasibility and request count using the publication policy. A qualifying report enables **Publish** for that candidate version. An ineligible report displays the reasons publication is blocked. After publication, use the receipt to confirm an identical retry and read the exact revision contents.

### Verifying a real publication

**Open verification item.** Automated tests cover the publication mechanism with artificial measurements. To close the real-publication item, retain a private record of the following evidence chain for each backend. Start with an empty release history so the first comparison and manifest have an unambiguous baseline.

| Step | Action | Evidence to retain |
| --- | --- | --- |
| 1. Capture a supported candidate | Derive a lesson from a recorded development run in the reference repository or another repository. Compare the actual response with the checkable outcome. Submit the draft with its source, scope, prerequisites, and exceptions. | Live session and turn references or artifact digest and cited passage, source agent when known, drafting author, backend, implementation revision, candidate ID and version, and proposed revisions. |
| 2. Freeze a feasible comparison | Reserve independent held-out tasks and grading keys. Check that the task count and budget allow a passing result under the existing policy. Run `evaluate prepare` and `evaluate inspect`. Inspect the exact model inputs and confirm the budget before execution. | Frozen plan digest, candidate binding, no-memory baseline, runner configuration, grading rules, request and token bounds, and spend consent. |
| 3. Run and inspect the evaluation | Execute the authorized real comparison. Inspect the recorded measurements and report. Advance only if the report for this candidate version is eligible for publication. If evidence is insufficient or the candidate fails, record the outcome and stop. | Actual model and response provenance, results for each condition, required cost measurements, uncertainty, regressions, report digest, and eligibility decision. |
| 4. Publish | From the local dashboard or CLI, publish the eligible candidate ID and version using a stable request ID. On Git, require confirmation of any configured push. Verify that an identical retry returns the original receipt. | Publication request ID, original and retry receipts, release ID, and Git commit when applicable. |
| 5. Verify by release ID | Read the release using the ID from the receipt. Compare its manifest entries and revision contents with the evaluated candidate snapshot, including source references and applicability. Confirm that every revision in the candidate is present and that the first release contains no extra revisions. | Returned manifest and revisions, comparison result, and the backend on which the check passed. |

For repository evaluations, both prepare and inspect report whether the frozen task count and the runner’s available measurements give the candidate any chance of qualifying. This is an upper bound assuming ideal results. The setup guide provides the commands and input and budget controls. [Real evaluation procedure](publisher-guide.md#9-freeze-and-inspect-without-making-a-call)

Read the manifest and revision contents using the release ID from the receipt. For a publication evaluated with the Responses runner, run the read-only verifier for each backend using that run’s receipt and frozen evidence. A successful check reports the backend, candidate version, plan and evaluation digests, and note and revision IDs. Retain the result with the private acceptance record. [Verification command](publisher-guide.md#11-review-publish-retrieve-and-roll-back) · [Release readback over HTTP](transports.md)

The verifier regrades the saved observations, matches the recomputed report to the requested candidate version, and reads the published revisions from authoritative storage. Step 4 exercises the publication retry separately. Verification ends at readback and requires zero model calls or consumer sessions.

Record **verified** for a backend only when all five steps are linked by the same candidate version, evaluation binding, and resulting release ID. Record a stopped attempt with its reason. Product-level verification requires a completed record for both SQLite and Git. The last observation is the publisher’s release readback.
