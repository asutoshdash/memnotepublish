# Memnote product specification

**Status** Draft for review.

## Goal

**Publish human-approved notes in an immutable, versioned release.** Publication is complete when the release ID resolves to the exact revisions the reviewer approved, with their sources and conditions of use intact.

Memnote’s responsibility ends at publication. Each user or calling service decides whether and how to use the published notes.

## The reviewer’s workflow

Consider an HR coordinator that can book meetings. A user asks it to cancel a meeting and email the attendees, but its tools support neither action. A reviewer can inspect the request, the agent’s reply, and the calendar state. If the agent asked for more details, a possible lesson is to explain the capability limit. The lesson needs an exception: when the requested action *is* supported and a required detail is missing, asking for clarification is appropriate.

The reviewer needs independent examples to establish recurrence and unseen cases to test both sides of that distinction. The HR coordinator remains a candidate for the pilot. The same workflow applies to a coding agent when its task has an independently checkable outcome. [Pilot selection record](acceptance/pilot-selection.md)

## Product requirements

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

## Publication acceptance

On each supported backend, start with a project-scoped candidate and an eligible evaluation. Have a reviewer approve and publish the exact revision. Use the release ID in the publication receipt to read back the manifest and verify that it identifies the approved revision, with its provenance and applicability intact. A retry of the same publication must resolve to the same release. A rejected candidate, stale approval, or failed configured Git push must never produce a successful publication receipt.

This check must pass with zero downstream sessions. Reading the release back verifies publisher output. A caller may later retrieve a note, ignore it, or use it in a workflow of its own. Any decision to track adoption or measure the outcome belongs to that caller.
