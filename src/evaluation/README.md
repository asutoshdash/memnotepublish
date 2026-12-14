# Paired evaluation engine (W03)

`createEvaluationPlan` parses, copies, hashes and deeply freezes the candidate,
suite, publication policy, runner identity and simulation mode before any execution.
Persist that plan with the execution artifact. `validateEvaluationPlan` checks its
digest when loading it; this protects integrity, not authenticity. The future
domain service must keep authoritative plans and authenticate result submitters.
Never rebuild a plan from today's policy when evaluating yesterday's evidence.

`evaluateMeasurements(plan, measurements)` recomputes the report from the frozen
plan and raw measurements. It does not accept a supplied eligibility decision.
Missing cells produce insufficient evidence; unknown, duplicate, altered-input,
wrong-release, changed-runner and malformed cells are rejected. A first release
requires no-memory and candidate conditions. Later releases require no-memory,
current and candidate, with current as the paired comparison baseline. The entire
matrix must be present; absent quality or critical-failure values prevent approval.

Each newly recorded measurement carries two independent provenance fields.
`taskOrigin` comes from the frozen suite. An observed incident has a source
run ID, a constructed case is labelled as such, and an unspecified source is
recorded as unknown. `responseOrigin` identifies a scripted fixture or a
reported real agent run (adapter observation or reviewer attestation). A non-simulated measurement with unspecified
generation is labelled reviewer-attested. The domain requires a reviewer
attestation for non-simulated imports. A real response on a constructed case
measures performance on that case. Establishing recurrence in practice
requires independent source incidents. Stored reports predating these fields
retain their original approval digests during verification.

## Analysis and policy semantics

Method `paired-task-hoeffding-95-v1` averages candidate-minus-baseline quality
differences within each task before constructing a two-sided 95% Hoeffding
interval. With differences bounded by [-1, 1], the radius is
`sqrt(2 * log(40) / numberOfTasks)`, clipped to the feasible [-1, 1] mean range.
This follows the bounded independent-sum inequality in
[Hoeffding (1963)](https://www.tandfonline.com/doi/abs/10.1080/01621459.1963.10500830).
It makes no normality assumption and deliberately stays wide on tiny suites,
including identical observations. Extra correlated repeats do not increase the
number of tasks. It assumes independent, representative tasks: software cannot
establish those sampling properties. Exact input/grader duplicates under different
task IDs are rejected, but semantic duplication still requires human suite review.
It is a fixed-sample interval, not an anytime-valid sequential testing policy;
do not repeatedly inspect results and stop opportunistically when a gate passes.

Positive lower bounds mean improvement; negative upper bounds mean degradation.
A zero-crossing interval whose lower bound satisfies the precommitted quality-loss
tolerance means no demonstrated change. Otherwise evidence is insufficient.
Degradation is ineligible even if within a nonzero tolerance, as required by the
shared report contract. Simulated evidence can describe synthetic numerical
results, but can never authorize approval.

New critical regressions count tasks with at least one paired repeat whose
candidate critical-failure count exceeds baseline. Gains on other tasks do not
cancel them. This is an observed task count, not a claim about unseen risk.
`maxCostUsd` limits total candidate-condition measured cost over the fixed matrix;
`costDeltaUsd` sums candidate-minus-comparison-baseline costs. It does not include
no-memory control costs when current is the baseline. All raw conditions remain
in the report for total experiment accounting. Missing cost stays null; it blocks
approval when measured costs or a cost cap are required. Token/tool/latency nulls
also remain null and are never fabricated. Consolidation and human-review costs
are not represented by this measurement contract and are not included in this cap.

## Runner boundary

`runEvaluation` requires an explicit invocation budget and executes one attempt
per cell, sequentially, with rotating condition order, deterministic invocation
IDs, capture disabled and independent sessions requested. Each invocation supplies
frozen input and grader digests; the adapter resolves and verifies the artifacts,
runs the grader separately, and must not expose held-out answers to the agent.
The engine verifies returned task/repeat/condition and full runner/memory identity.
Failure messages are reduced to safe categories; failed cells remain missing.

Per-call timeout defaults to 60 seconds and can be set between 1 ms and 15 minutes.
Timeout or cancellation aborts the adapter signal and ends the matrix, including
when an adapter ignores cancellation. It cannot itself kill an external process:
the adapter must enforce process termination. No later invocation launches after
an interruption, and there are no implicit retries. Ordinary failed calls leave
missing cells and allow the bounded remaining matrix to run.

This is an internal trusted adapter interface, not an authentication boundary.
The adapter must honestly attest simulation status, actual consumed configuration,
model and usage, session isolation and grader results. Runtime isolation, actual
Codex execution, persistence, authentication and publication gates are subsequent
work packages. These tests use only synthetic fixtures and fake runner callbacks;
they provide no evidence that memory improves a real model.
