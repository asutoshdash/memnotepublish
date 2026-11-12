# W08 real memory-loop acceptance

W08 is blocked, not complete. The user authorized a bounded real scenario after the synthetic service/browser acceptance passed. The first run is limited to 80 model calls, including readiness, training capture, paired evaluation and later consumption. No automatic retries, threshold changes or automatic publication are permitted.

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
