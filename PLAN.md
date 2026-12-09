# Trusted Agent Memory: Learn, Prove, Publish

**Scope update.** Memnote’s product goal ends at publishing reviewed notes. The user or service calling Memnote owns all downstream use. The pilot and agent-governance work described below explore integrations. Their downstream outcomes are separate from the publisher’s acceptance criteria. [Current product specification](docs/product-spec.md)

## Vision and first user

**Turn agent experience into trusted, reusable memory—with evidence that each release improves future work and a way to reverse harmful changes.**

The product supports a memory workflow for specialized agents across domains. For Milestone 1, select one agent and one recurring task with observable outcomes. For example, a reviewer evaluating an HR scheduling agent could compare a request and reply with the resulting calendar events. The human reviewer owns promotion decisions; agents propose lessons, retrieve approved knowledge, and supply outcome evidence.

The first product must demonstrate this story:

> An agent encounters a recurring problem, proposes an evidence-backed lesson, and a human approves it after reviewing comparative results. A later session retrieves that lesson and avoids repeating the mistake.

Success means fewer repeated mistakes and less repeated discovery, at acceptable total cost—including model usage and human review time. Note counts, retrieval frequency, and shorter prompts are supporting metrics, not proof of learning.

## Why memory notes matter

### Problem and unmet need

An agent's useful discoveries can remain trapped in the session where they occurred. When later work does not receive that context, the agent may repeat an unsuccessful approach, rediscover a project constraint, or require the human to explain the same decision again. This is the recurring-work problem the selected pilot will measure; its size is a hypothesis until we collect baseline results.

Persisting session history alone does not establish which lesson is correct, when it applies, or whether it helps a future task. Teams need a manageable way to turn selected experiences into reviewed knowledge, deliver it to the right task, and correct or withdraw it when evidence changes.

### Research and product foundations

- Anthropic describes memory as experience retained between sessions and documents a hierarchy of transcripts, notes, organized representations, and injected context. Its evaluations illustrate learning loops that capture corrections and validated rules; it also describes background consolidation. These findings motivate our design but do not establish results for Codex or this product. [The components of agent memory, November 6, 2026](https://www.anthropic.com/research/components-of-agent-memory)
- Anthropic's context-engineering guidance treats context as a constrained resource requiring deliberate selection. This supports evaluating selective retrieval instead of assuming that supplying more history is always beneficial. [Effective context engineering for AI agents, September 29, 2025](https://www.anthropic.com/research/effective-context-engineering-for-ai-agents)
- Google documents Gemini Enterprise memory derived from conversations, connected sources, and explicitly saved information, with controls to review, update, and remove saved memories. This is a related product capability, not evidence of a universal memory format, interoperability, or improvement from our implementation. [Configure personalization and memory](https://docs.cloud.google.com/gemini/enterprise/docs/configure-personalization)

### Benefits we intend to demonstrate

| Need | Memory capability | Evidence of benefit |
| --- | --- | --- |
| Avoid repeating known mistakes | Evidence-backed lessons and known pitfalls with applicability boundaries | Lower recurring-mistake rate on later held-out tasks |
| Preserve continuity between sessions | Persistent, versioned project decisions and validated procedures | Fewer repeated explanations and less rediscovery at comparable quality |
| Spend context efficiently | Task-relevant retrieval within a token budget | Equal or better correctness with measured total token, tool-call and latency costs |
| Reuse knowledge across participating agents | Shared API/MCP consumption and portable approved releases | Successful reuse by each validated adapter; no assumed cross-agent transfer |
| Keep accumulated knowledge trustworthy | Provenance, human review, evaluation, correction, expiry and rollback | Fewer harmful releases, traceable decisions and demonstrated recovery |
| Improve memory between interactive sessions | Sleep-time consolidation of new experience and outcomes | Candidate releases improve or preserve quality at acceptable consolidation/review cost |

These are intended benefits, not guaranteed savings or accuracy claims. An agent must retrieve and correctly apply relevant memory to benefit. Incorrect, stale, overgeneralized or malicious notes can make performance worse. Memory also has production, evaluation and human-review costs.

### Our product contribution

Provide a provider-independent publishing and consumption workflow in which a human can answer: what was learned, what evidence supports it, where it applies, which release an agent consumed, and whether outcomes improved. Git or SQLite stores approved knowledge; release evaluation and rollback govern its use. Agent capability changes through improved working context, without model-weight training.

The pilot succeeds when held-out recurring work shows improved quality, or comparable quality with lower total effort, within the project's critical-regression and cost limits. Report failed and inconclusive experiments alongside successes. Collect the no-memory and current-memory baselines before claiming improvement.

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

Acceptance: a reviewer can trace a lesson scoped to the selected agent and task from an observed run through evaluation and approval to use in a later session of that agent, inspect the task outcome, and reverse the release on SQLite and Git.

**2. Automate memory maintenance**

Add scheduled sleep processing, proposal grouping, outcome feedback, stale/conflicting-note detection, and explainable weighting.

Acceptance: background processing produces useful review candidates without changing approved memory, increasing reliability through repetition, or disrupting active sessions.

**3. Extend agent governance**

Version candidate model settings, instructions, and tool configurations. Evaluate memory-only changes, agent-only changes, and their combination separately. Approve operating releases binding agent configuration, memory release, and evaluation suite.

Provide a Codex runner and external-adapter contract. External agents report the version actually loaded; registry approval does not imply deployment.

Across all increments, test project isolation, concurrent publication, failed Git pushes, index rebuilding, approval invalidation, misleading notes, token limits, hook recursion, restart recovery, and dashboard review flows.

The first release remains local and human-governed. Hosted multi-user identity, general agent hosting, native ChatGPT/Gemini integrations, automatic promotion, and model-weight training are deferred.

**The governing product question is: “What did the agent learn, why should I trust it, where does it apply, and did it help?”**
