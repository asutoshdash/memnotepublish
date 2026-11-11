# Trusted Agent Memory: Learn, Prove, Publish

## Vision and first user

**Turn agent experience into trusted, reusable memory—with evidence that each release improves future work and a way to reverse harmful changes.**

Start with an engineering team using Codex repeatedly on the same repository. The human reviewer owns promotion decisions; agents propose lessons, retrieve approved knowledge, and supply outcome evidence.

The first product must demonstrate this story:

> An agent encounters a recurring problem, proposes an evidence-backed lesson, and a human approves it after reviewing comparative results. A later session retrieves that lesson and avoids repeating the mistake.

Success means fewer repeated mistakes and less repeated discovery, at acceptable total cost—including model usage and human review time. Note counts, retrieval frequency, and shorter prompts are supporting metrics, not proof of learning.

## The learning contract

The primary review object is a **proposed memory improvement**, comprising:

- **Experience:** what was attempted, the observed outcome, and any correction.
- **Lesson:** what should be remembered and why.
- **Evidence:** source references and verification status.
- **Applicability:** where the lesson applies, prerequisites, and known exceptions.
- **Impact:** evaluation results, regressions, cost, and uncertainty.

Distinguish reusable lessons, validated procedures, decisions, and known pitfalls from temporary session state and ordinary reference documents. Do not publish transcript summaries merely because they are available.

A single successful incident can support a narrow lesson; broader applicability requires additional evidence. Agent confidence and repeated assertions do not constitute verification.

Preserve provenance and treat retrieved content as reference material. Notes cannot override permissions or higher-priority instructions.

## Product lifecycle

**Capture → propose → consolidate → evaluate → review → publish → consume → observe → correct or retire.**

**Capture and consolidation**

- Accept agent drafts on demand and through guarded Codex end-of-turn hooks.
- Allow “no durable lesson”; avoid forcing every interaction into memory.
- During sleep time, examine new evidence and relevant existing memory for duplicates, contradictions, corrections, and reusable guidance.
- Run after 30 minutes of project inactivity, at most once per project per day, with a 15-minute timeout.
- Use frozen snapshots, persistent job state, and per-project locking. Disable recursive capture during consolidation.
- Produce reviewable proposals; never automatically publish or silently resolve conflicting claims.

**Human review**

- Group duplicate proposals and prioritize candidates by likely impact and severity of potential mistakes.
- Show what changed, why it is supported, where it applies, and what happened in evaluation.
- Support editing, requesting more evidence, approval, rejection, retirement, and rollback.
- Bind approval to exact candidate content and evaluation configuration. Edits invalidate approval and require relevant re-evaluation.
- Record reviewer decisions and reasons. Track review time and queue age.

**Consumption and outcomes**

- At startup, provide a compact project index and approved core notes. Retrieve task-specific lessons when the task is known.
- Pin sessions to an exact memory release; record explicit refreshes.
- Record notes delivered separately from agent-reported use and experimentally demonstrated benefit.
- Capture subsequent corrections and failures as evidence for the next improvement cycle.

## Evidence and release decisions

Evaluate on frozen, held-out tasks in isolated sessions. Compare no memory, current memory, and candidate memory while holding agent configuration fixed. Include tasks where memory helps, is irrelevant, or could mislead.

Measure:

- Task correctness and recurring-mistake rate.
- Newly failing tasks and their severity.
- Incorrect application of stale, conflicting, or inapplicable lessons.
- Tokens, tool calls, elapsed time, consolidation expense, and human review effort.
- Coverage, sample size, and uncertainty.

Before promotion, each project defines critical failures, tolerated quality loss, cost limits, and required evidence. Defaults are zero new critical regressions and zero tolerated quality loss; missing or inconclusive evidence keeps the current release active. First-release evaluation uses the no-memory baseline.

Use three repeats per task initially, report paired task-level confidence intervals, and support additional runs when evidence is insufficient. Never describe statistical non-degradation as proven improvement.

When a note is suspected of causing a regression, replay the task with and without that note. Attribute bundle results to bundles until isolated evidence supports note-level conclusions.

Maintain separate indicators for quality, regressions, cost, and uncertainty. Do not collapse them into a single “memory health” score.

## Architecture, storage, and dashboard

Build a local TypeScript service with SQLite operational storage, a React dashboard, CLI, HTTP API, and stdio MCP adapter.

**Two authoritative memory backends**

- **SQLite, default:** immutable note revisions and approved release manifests.
- **Git:** Markdown notes with structured metadata and versioned release manifests; SQLite supplies a rebuildable index and stores drafts, evaluations, jobs, and audit events.

Choose the backend per project. Keep retrieval and publication contracts identical. Git publication must detect concurrent branch changes, avoid force-pushes, and complete any configured remote push before reporting success. Ordinary commits are not approved releases.

Provide backup/restore and portable export/import. Distinguish retirement from deletion: retirement prevents future retrieval while preserving history. Full historical erasure, particularly from Git and backups, is a separate administrative operation and is not promised by v1.

**Weighted retrieval**

Apply access, publication, release, expiry, and applicability filters before ranking. Begin with relevance 50%, reliability 25%, demonstrated usefulness 15%, and freshness 10%.

Use neutral usefulness without evidence, preserve durable facts without arbitrary age penalties, and record score explanations. Frequency does not increase reliability. Default to a 2,000-token retrieval budget, with pointers to omitted notes. Version scoring policies and evaluate policy changes like memory changes.

**Dashboard**

- **Overview:** active versions, pending decisions, regressions, and job status.
- **Review:** changes, evidence, applicability, comparisons, and publication actions.
- **Memory:** search, draft editing, provenance, history, and retrieval explanations.
- **Agents:** recorded configurations, approved operating versions, and evaluations.

Use accessible tables and forms, keyboard navigation, and explicit empty, error, and insufficient-evidence states.

Administrators configure storage and project policy; reviewers publish; agents submit drafts and consume approved memory. Enforce this separation in API credentials, not only the UI.

## Delivery sequence and acceptance

**1. Prove the memory loop**

Deliver both storage backends, Codex capture and retrieval, immutable releases, the review dashboard, paired evaluations, rollback, and backup/restore. Record model, instructions, tools, and runner versions for reproducibility.

Acceptance: a reviewer can trace a lesson from experience through approval to later consumption, inspect comparative outcomes, and reverse the release.

**2. Automate memory maintenance**

Add scheduled sleep processing, proposal grouping, outcome feedback, stale/conflicting-note detection, and explainable weighting.

Acceptance: background processing produces useful review candidates without changing approved memory, increasing reliability through repetition, or disrupting active sessions.

**3. Extend agent governance**

Version candidate model settings, instructions, and tool configurations. Evaluate memory-only changes, agent-only changes, and their combination separately. Approve operating releases binding agent configuration, memory release, and evaluation suite.

Provide a Codex runner and external-adapter contract. External agents report the version actually loaded; registry approval does not imply deployment.

Across all increments, test project isolation, concurrent publication, failed Git pushes, index rebuilding, approval invalidation, misleading notes, token limits, hook recursion, restart recovery, and dashboard review flows.

The first release remains local and human-governed. Hosted multi-user identity, general agent hosting, native ChatGPT/Gemini integrations, automatic promotion, and model-weight training are deferred.

**The governing product question is: “What did the agent learn, why should I trust it, where does it apply, and did it help?”**
