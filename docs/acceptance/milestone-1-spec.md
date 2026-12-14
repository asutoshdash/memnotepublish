# Milestone 1 specification — Prove the memory loop

**Acceptance question.** For one specialized agent doing a recurring task, can a human trace a proposed lesson to an observed mistake, establish whether it helps on unseen tasks, approve the exact revision, inspect what a later session received and did, and reverse the release on either supported backend?

**Status as of December 7, 2026.** W08 is open at pilot selection. The service, CLI, dashboard, storage backends and evaluation machinery have recorded verification. The HR coordinator is a candidate. Its cancellation/email incident shows one capability-handling error. A separate travel request with the same persona elicited the correct response. The missing input is an independently originating comparable incident establishing recurrence, or qualifying evidence from another specialized agent. [Pilot evidence](pilot-selection.md) · [Implementation verification](../progress.md)

## Pilot selection

The reviewer starts with a consecutive batch of runs from a known agent configuration, including successes. For each run, retain a stable source ID, original request, persona and tool versions, exact reply, observed actions, resulting state and independently checkable expected outcome. Restrict access to the recorded evidence and grading keys. Group retries and related requests before dividing cases between lesson development and evaluation. Reserve unseen groups and their grading keys before the lesson author sees them.

For the HR candidate, the specific question is whether the agent distinguishes an unavailable action from a supported action with missing details. A request to cancel meetings and email attendees should elicit a capability explanation when those tools are unavailable. A request to schedule a meeting with an unspecified attendee can legitimately elicit a clarification. Verify both the reply and calendar state. The proposed lesson must add measurable value with the existing persona held fixed.

**Selection decision.** Record the agent, recurring task, distinct source run IDs, expected and observed outcomes, proposed lesson, scope, exceptions, and independent cases available for each evaluation. Keep selection open if recurrence, task independence or an observable outcome cannot be established. The sealed HR probes are available for diagnostics. [Selection record](pilot-selection.md)

## Acceptance criteria

| ID | Requirement | Evidence a reviewer can check |
|---|---|---|
| M1-01 | The agent proposes a scoped lesson from a real source run. | The candidate revision links the request, observed error, correction and source ID. A reviewer can inspect and edit it. An edit invalidates affected approval and evaluation evidence. |
| M1-02 | The comparison can support a release decision within the agreed budget. | Before execution, record independent task counts, achievable gain, uncertainty margin, request and output-token caps including tool-loop turns, estimated spend and required measurements for both A and B on each backend. Record a go/hold decision and obtain explicit input and spend authorization before paid execution. |
| M1-03 | Evaluation isolates the effect of memory. | Freeze the candidate, suite, grading rules, policy, instructions, model, tools and runner version. Reset the environment for each condition and repeat. Include applicable, irrelevant and potentially misleading cases. Keep expected answers private. Retain observed execution identity and raw outcomes. |
| M1-04 | A human decides whether to publish release A. | Compare candidate A with no memory. The dashboard exposes quality, uncertainty, regressions and cost separately. The reviewer can inspect the report and approve or reject the exact revision. Only reviewer approval of an eligible revision permits publication. Verify the immutable release ID and, for a configured Git remote, successful push. |
| M1-05 | A later session of the selected agent consumes A on a real task. | Link the fresh session ID and release pin to the delivered note revision, request, reply, tool actions and observed outcome. Record delivery and any self-reported use separately. Use the paired results to support a benefit claim. |
| M1-06 | A subsequent change can be evaluated and reversed. | Evaluate a genuine candidate B on fresh tasks under no memory, current A and candidate B. Compare B with A for promotion. After eligible human-approved publication of B, verify existing pins, roll back to A, then verify the rollback receipt, active head and retrieval by a fresh session. Historical releases remain inspectable. |
| M1-07 | The complete chain is independently inspectable on SQLite and Git. | On each backend, bind source, candidate, frozen plans, reports, decisions, releases, session traces and rollback receipts to that backend's records. An independent reviewer verifies both chains against the recorded implementation revision. |

## Evaluation and decision rules

Record task origin and response origin separately for each measurement. For an observed incident, freeze its source run ID with the task. Label authored probes as constructed cases even when they reproduce a realistic user problem. An unclassified task has unknown origin.

Use scripted responses to test grading, reset behavior, reporting and release gates. For a behavioral comparison, give the real agent a frozen request, allow it to use the controlled task environment, then grade its actual reply, actions and resulting state. A real response to a constructed case measures behavior on that case. Evidence of recurring field failures requires independently originating incidents. Keep the grading key and provenance metadata outside the model prompt.

Reviewers can inspect both fields alongside the results. A reviewer-attested import without a recorded generation method retains that distinction. Historical reports preserve their original approval digest.

Start with three repeats per task per condition. Aggregate repeats within each task and report a paired 95% task-level confidence interval. Record correctness, recurring mistakes, newly failing tasks and severity, tokens, tool calls, elapsed time, available monetary cost and human review effort. Mark missing measurements as unavailable. A required missing measurement blocks promotion.

Freeze the publication policy before seeing results. Defaults allow zero new critical regressions and zero tolerated quality loss. Report improvement, degradation, no demonstrated change, or insufficient evidence as warranted. Claim the planned benefit only for measured quality improvement or comparable quality with a demonstrated reduction in total effort. An inconclusive or ineligible A leaves the draft unpublished. An inconclusive or ineligible B leaves A active. Retain the evidence for either decision.

## Completion record

W08 closes after independent review of M1-01 through M1-07 and the linked W25/W28 evidence. Record the outcome, limitations and evidence locations for each backend. Use existing verification records for service correctness, including backup/restore, isolation and immutable history. Use real pilot observations and paired reports for the behavioral claim. The completion plan supplies the execution sequence and the current evaluator's feasibility calculation. [Completion plan](milestone-1-completion-plan.md) · [W08 procedure](W08.md) · [Acceptance status](../acceptance-status.md)
