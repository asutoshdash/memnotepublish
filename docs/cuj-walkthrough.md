# Continuous CLI user journey

Run `npm run demo:cuj` for SQLite or `npm run demo:cuj -- --backend git` for Git. The command builds the service and runs the actual CLI and Codex adapter in a fresh private `.local/cuj-demo-{backend}-*` directory. It accepts only `--backend sqlite|git`; it always uses a new history. No Codex model is called, no hooks are installed, and no remote is configured.

This **synthetic protocol fixture** begins with prepared note content and a Codex turn reference. Live evidence selection, Markdown import and drafting by a separate model are target capture paths. [Target consumer journey](product-spec.md#critical-user-journey-cuj)

The fixture exercises these steps:

1. Start an empty session, capture a sample lesson through the Codex adapter, then read and print the full saved note through the CLI.
2. Demonstrate that agents cannot approve and simulated evidence cannot approve or publish. Confirm unpublished content remains excluded.
3. Submit clearly labelled artificial numbers through the reviewer intake API, require its attestation, approve and publish the same captured candidate as release 1.
4. Verify a new SessionStart delivers release 1 and its lesson, while the old empty session remains empty.
5. Capture a second revision of that note, use another artificial intake fixture, and publish release 2. Confirm the existing session retains release 1 until explicit refresh.
6. Roll back to release 1. New sessions consume release 1; existing release-2 sessions retain their pins. Verify full retrieved notes, exact release IDs and delivery traces.

The positive branch deliberately sets the intake protocol's `simulated:false`, just as the existing CLI integration tests do, to test the trusted reviewer boundary using artificial measurements. This flag is **not** a claim that a model ran. The script owns reviewer credentials only inside its disposable fixture. It does not weaken application gates or use simulation output as approved evidence. Artificial improvements, token counts and costs in these intake files are fabricated test inputs and must never be reused as product evidence.

The printed artifact directory contains `summary.json`, numbered stage responses, `first-full-note.json`, `second-full-note.json`, artificial measurement files, and the disposable store. Both the data and report carry a synthetic-only marker; the summary explicitly reports `synthetic:true`, `noRealModelEvidence:true`, and `modelCalls:0`. Directories are private and files use mode 0600. Credential contents are never printed. Delete the retained directory when finished; do not publish its contents as real evaluation evidence.

The script asserts the chain, bounds each subprocess to 20 seconds and the whole journey to two minutes, exits nonzero on failure, and retains failure artifacts. It creates an isolated installation on every run. Use `npm run test:cuj` for both-backend integration coverage and invalid-input checks; successful test fixtures are removed, failed ones retained.

This demonstrates delivery and persistence only, not model consumption or causal benefit. The [W08 real-model identity blocker](acceptance-status.md) remains unchanged.
