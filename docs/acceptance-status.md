# W08 real memory-loop acceptance

W08 remains incomplete. The first real Responses API evaluation is now complete but ineligible for approval (see latest result below). The following opening gates describe the historical Codex attempt.  The user authorized a bounded real scenario after the synthetic service/browser acceptance passed. The first run is limited to 80 model calls, including readiness, training capture, paired evaluation and later consumption. No automatic retries, threshold changes or automatic publication are permitted.

The primary real run uses SQLite. Git has separate synthetic lifecycle coverage; real measurements cannot be rebound to a different backend's independently generated candidate digest. A separate real Git run is required before claiming real-model acceptance on both backends.

The fixed 12-task, three-repeat, two-condition matrix would require 72 model calls. It is a constructed text-task experiment, not evidence of general repository engineering benefit. Correlated variations limit statistical interpretation. Readiness must pass before the matrix begins; missing runtime model identity prevents a usable real evaluation measurement.

Current prerequisites and gates:

| Gate | Status |
| --- | --- |
| Existing synthetic Codex protocol regression tests | 14 passed during W24 investigation |
| Supported execution-model identity source | Unresolved; configured/persisted thread model is not per-turn execution telemetry |
| Frozen acceptance artifacts | Prepared before the live call; digest `673ba73218326cefa4104731f3bfd14def9b83646a235ecbb280f0c6cc52df4f` |
| Actual bounded readiness/capture call | One real call completed; proposal retained, measurement refused because observed model is unavailable |
| Paired real evaluation and report | Not run |
| Human approval of exact candidate/evidence | Not requested; no concrete eligible packet yet |
| Published release consumed by later real session | Not run |
| Reversal to a prior approved release | Not run; first release cannot roll back to a null head |

The Codex adapter retains its current isolation and refuses to label configured model metadata as execution evidence. No global hook configuration is changed. Real artifacts, prompts, model output and credential files remain in ignored local storage.

Full operational workspace backup/restore (W26) and retirement/credential rotation (W27) are tracked separately and remain prerequisites for complete milestone-one signoff. Passing a narrower W08 experiment would not silently complete those features.

## Recorded live attempt

The single SQLite capture attempt used Codex CLI 0.167.1 with requested model `gpt-6.1-sol`. It completed in 8,370 ms, reported 12,312 tokens and zero tool calls, and returned a scoped JSON note about resolving project fixtures relative to their test module. Actual execution model and dollar cost were unavailable. These are runtime observations, not evaluation evidence or proof of memory benefit. No candidate was submitted, no 72-cell matrix ran, and no approval, publication, later consumption or rollback occurred.

Private artifacts remain at `.local/w08-real-20261112/`; do not commit them. Independent review then identified candidate/plan binding and incomplete executable-digest coverage in the harness. Fixes invalidate continuation of this historical frozen run; preserve its artifacts rather than migrating them or rerunning capture. A future run needs a newly frozen experiment and a supported execution identity source.

## Verification of the corrected harness

`npm run verify` passed all 174 checks/tests: 15 orchestration, 95 unit, 60 integration (including nine new acceptance tests) and four real browser tests, plus typecheck and production builds. Both SQLite and Git `demo:codex` walkthroughs passed. Independent re-review found no remaining blocking source issues. Corrected code rejects the old frozen run with an implementation mismatch; no live call tested the revised fingerprint/binding code. Synthetic tests validate those fixes.

## Runtime identity audit and separate API path

A second audit at implementation base `42576b7bf250df110c8c121638292699e09abf4e` confirmed the installed Codex CLI is still 0.167.1. Its newly generated thread schema is unchanged, and no universal per-turn execution-model field was found. A bounded localhost-only mock Responses provider returned model `fixture-executed-model` while the client requested `gpt-6.1-sol`. The installed client completed successfully, omitted model from its JSON events, and continued reporting the requested model in OpenTelemetry. This is synthetic protocol evidence that telemetry cannot substitute for the missing response identity. No live model call occurred. The private reproduction and sanitized result are retained in `.local/runtime-identity-audit-1YGAM5/`.

Sources: [non-interactive JSON events](https://learn.chatgpt.com/docs/non-interactive-mode), [app-server turn events](https://learn.chatgpt.com/docs/app-server#turn-events), and [telemetry metadata](https://learn.chatgpt.com/docs/config-file/config-advanced#observability-and-telemetry). The telemetry conclusion above comes from the local mock experiment, not a claim that documentation promises a response-model field.

The user authorized building a **separate Responses API evaluation runner**, with real calls gated until credentials and budget are confirmed. This adapter validates the API response's model field against its frozen identity; it is a different execution path, not a fix to Codex CLI telemetry. It requires its own frozen experiment and cannot reuse the prior CLI evidence. Request/output-token bounds are not dollar billing caps; missing monetary cost remains unavailable. CLI login is not an API credential. No API credentials were found in the current process environment (presence checked only), and no actual API calls are authorized for this implementation increment. W08 remains incomplete.

W31/W32 implementation validation passed: `npm run verify` completed 15 orchestration checks, 95 unit tests, 89 integration tests and four browser tests (203 total), plus typecheck and production builds. The runner has 21 mocked protocol regressions, and the acceptance harness has 12 integration tests. W33 independently found a mutable-invocation race and synthetic-credential forwarding gap; both were fixed, regression-tested and re-reviewed with no remaining blockers. Both `demo:cuj` backends passed their 43-stage synthetic journeys.

The built CLI prepared `.local/responses-gate-check-20261112/` without a request, refused capture without both opt-in flags, and inspection confirmed `capture:unattempted`, `invocations:0`. Its one-request/128-output-token configuration is a guard-check fixture, not confirmation of a paid budget or account/model availability. No real API calls were made. Running a paid experiment still requires a configured credential, explicit model/budget confirmation, a fresh appropriate frozen experiment, and the separate human publication gate.

## First real Responses evaluation — 2026-11-13

Executed against code revision `86e3c6ae7c52434180d763f2e800093f5152d169` after successful API readiness and explicit bounded-run authorization. SQLite experiment `.local/w08-responses-real-20261113/` froze digest `67b7f4d3a7c57cac6a9115216c2582895ed5050f60b04218113e12b4d212ad37`. All 73 requests completed: one training capture and 72 paired cells (12 tasks, three repeats, two conditions), with a 1,000-output-token per-request cap and no retries. Returned model identity matched `gpt-6.1-sol`. This is a separate Responses API experiment, not proof of Codex hook/runtime acceptance.

Capture created a scoped draft lesson: resolve project test fixtures relative to the test module, preserving the exception for caller-provided runtime paths. The frozen exact-JSON grader scored both conditions 6/36; zero new critical regressions. The paired task interval was [-0.7841002756996854, 0.7841002756996854]. Result: **insufficient evidence**, **ineligible for approval**. Dollar costs are unavailable, not zero. Evaluation token totals were 11,251 without memory and 15,946 with the candidate (capture excluded).

The constructed fixture variants are correlated, so this result cannot establish general engineering benefit. The grader and policy remain unchanged. Private complete evidence is in `run-packet.json`, `capture-packet.json`, `cells/` and `runtime/` under the experiment directory. No human approval, publication, real later consumption, old-pin delivery or rollback occurred; no real Git-backend experiment ran. W08 remains incomplete, and the separate Codex identity blocker remains unresolved. No further paid calls are scheduled.

Independent W34 audit found no evidence-integrity mismatch: all 72 request-body digests and measurement bindings matched, 73 distinct accepted response observations matched durable attempts, and independent report recomputation was exact. The audit identified a benchmark limitation: prompts request a base and relative path without fixing JSON field names, while the grader demands exact keys `base`/`path` and literal `./_samples/...`. Candidate fixture outputs used `relative_path` (12), `relative` (7), `relativePath` (7), and `path` (4), often omitting `./`. These representation differences can score a semantically appropriate answer as zero. Do not interpret the 30 failed candidate fixture scores as 30 semantic errors or proof of no memory effect. Preserve this frozen result; specify the output schema and semantic path equivalence before freezing any future experiment. No post-hoc rescoring or paid rerun was performed.

## Conservative v2 attempt — 2026-11-13

User authorized a clarified benchmark, conservative model and budget. W35 specifies exact `base`/`path` output fields and accepts only optional leading `./` equivalence. Suite v2 retains the same training, 12 tasks, three repeats, zero quality-loss tolerance and zero new critical regressions. It is a follow-up to an observed formatting problem, not an independently designed benchmark or a direct comparison with the previous model. The original v1 evidence remains unchanged.

The new SQLite experiment at `.local/w08-responses-mini-v2-20261113/` froze digest `cf149d519fef00c25967e4c91031ef686e61accf6f383e40f00437ca01801bf6` and executable digest `b3a47a41edba8a54098b033f38ecfb0b56182778b3d9097532eaa421c4da4dab` against the reviewed working tree (base `86e3c6a`, uncommitted W35 source change). Model: `gpt-4.1-mini-2025-04-14`. Maximum allocation: 73 calls, 512 output tokens each, no retries. A private preflight checks all planned request bodies against 12,000 bytes and applies a 256-token framing allowance. At standard $0.40/million input and $1.60/million output, the planning envelope is $0.4176768 under a $0.50 planning ceiling; this is not an enforced dollar billing cap. Capture request body was 1,169 bytes.

**Stopped after one call.** The API returned the exact expected model and a note wrapped in Markdown JSON fences. The strict capture JSON parser rejected that response; the adapter recorded the generic `Responses protocol or transport failed` error. This is a formatting/protocol failure, not evidence of authentication or billing failure. The observation records 216 input tokens, 141 output tokens and 2,790 ms; estimated standard-rate cost is $0.000312, not a measured invoice charge. No candidate, evaluation cells, approval or publication were created. No retry or fallback model was used. Capture-format enforcement (for example, a separately reviewed structured-output contract) is the next prerequisite before another newly frozen paid attempt. Do not strip fences and resume this frozen failed attempt.

Validation before freezing: `npm run verify` passed typecheck/build, 15 orchestration checks, 95 unit tests, 93 integration tests and four browser tests (207 total). `test:acceptance` separately passed 16 tests including four new grader regressions. Both continuous CUJ demos passed all 43 stages using synthetic fixtures; initial direct demo attempts hit sandbox subprocess restrictions and were repeated with approved execution. Retained passing artifacts: `.local/cuj-demo-sqlite-w4Ar4B/summary.json` and `.local/cuj-demo-git-k7PNTt/summary.json`. W36 source/budget review found no pre-execution blockers. These tests establish implementation behavior, not model benefit. W08 remains incomplete.

W36 post-run audit independently verified the frozen/code/request/preflight bindings, single durable attempt, matching response model and strict parser failure on Markdown fences. It confirmed no candidate, evaluation or publication and the token-based estimate above. No integrity mismatch was found.

## Structured-output real run — 2026-11-13

W37 adds strict, answer-neutral Responses JSON schemas for capture, path tasks and the numeric control. The complete schema map is snapshotted, frozen in the manifest/scenario and bound to runner identity and durable budget; the selected task schema is bound into each request. Local validation still rejects malformed/fenced output without repair. All old artifacts and scoring remain unchanged.

Fresh SQLite directory: `.local/w08-responses-mini-structured-20261113/`. Frozen digest: `ade3f5457788f4f70dea0ae8f4687a8aa18362a581ad77ccec123d7ff1fd8ef2`. Executable digest: `9b4e87c61faeab5539d855d78bcf8baac376ae68e43cfabcb9acd4b71543d36d` (reviewed, uncommitted working tree based on `86e3c6a`). Model: `gpt-4.1-mini-2025-04-14`; maximum 73 requests, 512 output tokens each, no retries. Capture preflight 1,451 bytes; largest matrix body 2,677 bytes, below 12,000. The unchanged planning envelope is $0.4176768 under the $0.50 estimated ceiling, not an account billing cap.

**All 73 requests completed and were accepted**, including one capture and 72 paired cells. Both conditions scored 6/36 under the frozen v2 grader; new critical regressions 0; paired task interval [-0.7841002756996854,0.7841002756996854]. Report: insufficient evidence, ineligible for approval. API usage including capture: 26,937 input + 1,151 output tokens. Standard-rate estimate: $0.0126164 (input $0.40/million, output $1.60/million); report monetary cost remains unavailable rather than substituting an estimate for a billed measurement. Evaluation total tokens were 8,442 without memory and 19,266 with candidate.

Structured formatting is fixed. All 30 candidate fixture answers used `base:module` and `../_samples/<slug>.case.json`, while the frozen grader requires `./_samples/<slug>.case.json` (optional leading `./` only). Both exception and numeric controls passed all three repeats in both conditions. The training describes a “sibling _samples directory” without an explicit directory tree; this leaves the intended relative location ambiguous. The observed answers demonstrate a path-location disagreement, not another JSON formatting failure. Preserve the grades and interval; do not broaden normalization to accept traversal or rescore after observing results. A future benchmark should explicitly define the filesystem relationship before freezing, ideally with executable fixture checks. These correlated constructed tasks still do not establish general engineering benefit or note-level causality.

The candidate remains an unpublished draft. No human approval, later real consumption, old-pin delivery, rollback or real Git-backend experiment occurred. W08 remains incomplete. No further paid calls are scheduled.

Validation: `npm run verify` passed 217 checks/tests (15 orchestration, 95 unit, 103 integration, 4 browser), typecheck and production builds. Focused Responses 30 tests and acceptance 17 tests passed, including a complete 73-request mocked matrix. Initial focused acceptance was interrupted by sandbox Git restrictions and a concurrent root type-export edit invalidating the source fingerprint; the frozen-source approved rerun passed 17/17. Both final synthetic CUJ demos passed 43 stages, retained at `.local/cuj-demo-sqlite-oaHTZf/summary.json` and `.local/cuj-demo-git-M6Cti4/summary.json`. W38 pre-execution independent review found no blockers in schemas, isolation, answer neutrality or budget preflight. No tests or demos supply real model-quality evidence.

W38 final independent audit found no integrity mismatch: all 73 accepted response/attempt identities, 72 schema-inclusive request digests, cell/measurement bindings and recomputed grades/report matched. It confirmed the parent-directory mismatch and token-based estimate. “Sibling directory” ambiguity is a possible benchmark limitation, not a proven cause of the model’s choices. No publication or further model calls occurred during the audit.

The integrated W35/W37 implementation and W38-reviewed evidence are committed at `824a962ed64246dc5eb047c750955725e821b58f`. Executable digest matches the final verified structured-output run; later completion bookkeeping changes no executable code. Earlier frozen experiments retain their original code digests and are not replayed.
