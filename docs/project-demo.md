# Guided project demo

Run from the Memnote checkout:

```sh
npm run demo:project
```

Prerequisites: Node.js 22.13.1, npm 11.13.0, Git, and write access to this checkout. The command builds the service, creates a fresh ignored `.local/demoformemnote-*` folder, and starts a loopback-only dashboard. It seeds one clearly synthetic draft and two sample checks. It makes no model calls, installs no hooks, and publishes nothing. Press Ctrl+C to stop; the run is retained for inspection.

| Step | Prerequisite | Verify success | If it fails |
| --- | --- | --- | --- |
| Create sample repository | Node and Git available; checkout writable | The printed project folder contains a committed `package.json` | Check the error and filesystem/Git access; partial run path is printed. Rerun for a fresh folder. |
| Initialize workspace | Sample repository created | `project.json` exists; doctor confirms the repository binding; reviewer and agent credentials exist | Inspect the printed workspace. The script will not reuse an existing run. |
| Seed note and checks | Workspace initialized | Dashboard review queue contains one `unverified` synthetic proposal; `checks.json` references only `package.json` | Confirm the printed paths belong to the same run. Demo content is not real evidence. |
| Connect dashboard | Browser available; local server running | Open printed URL, select printed `reviewer.token`, connect, then inspect the draft under Review | On Ubuntu, use Ctrl+L in the picker and paste the full reviewer-token path. Ensure it is from this run. |
| Inspect evaluation example | Read the sample draft and checks first | Two questions distinguish full verification from type-check-only; no request has been sent | Edit checks for independent held-out tasks from your real project. Do not treat these sample checks as benefit evidence. |
| Optional real evaluation | Actual lesson, held-out checks, API key, explicit input and budget consent | Inspect a frozen plan first; after a run, inspect the report. Publication remains separately gated by evidence and reviewer approval. | If preparation or evaluation fails or is inconclusive, keep the draft unpublished. Do not loosen thresholds after seeing results. |

The `reviewer.token` file is the credential the dashboard uses to authenticate you for review actions, such as inspecting and deciding on proposals. Select the token file itself in the dashboard; the browser reads it locally and keeps its contents in tab memory rather than saving them in browser storage. Use the reviewer token from this demo's printed workspace path, and keep it private. The separate `agent.token` is for agent-side operations and should not be used to connect as a reviewer.

The sample folder, note and expected answers demonstrate setup mechanics only. For a real project, continue with the [step-by-step tryout guide](real-project-guide.md), replace the sample lesson and checks with actual experience and held-out tasks, and review the frozen model inputs before consenting to any model call.
