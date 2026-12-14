# Guided publisher demo

Run from the Memnote checkout:

```sh
npm run demo:publisher
```

Prerequisites: Node.js 22.13.1, npm 11.13.0, Git, and write access to this checkout. The command builds the service, creates a fresh ignored `.local/demoformemnote-*` folder, and starts a loopback-only dashboard. It seeds one clearly synthetic draft and two sample checks. It makes no model calls, installs no hooks, and publishes nothing. Press Ctrl+C to stop; the run is retained for inspection.

| Step | Prerequisite | Verify success | If it fails |
| --- | --- | --- | --- |
| Create sample repository | Node and Git available; checkout writable | The printed repository folder contains a committed `package.json` | Check the error and filesystem/Git access; partial run path is printed. Rerun for a fresh folder. |
| Initialize Memnote | Sample repository created | Doctor confirms the repository binding and setup reports the reviewer and agent credential files | Inspect the setup error. The script will not reuse an existing run. |
| Seed note and checks | Setup complete | Dashboard review queue contains one `unverified` synthetic proposal; `checks.json` references only `package.json` | Confirm the printed paths belong to the same run. Demo content is not real evidence. |
| Open dashboard | Browser available; local server running | Open the printed URL and inspect the draft under Review | Check the URL and keep the demo process running. |
| Inspect evaluation example | Read the sample draft and checks first | Two questions distinguish full verification from type-check-only; no request has been sent | Edit checks for independent held-out tasks from your own repository. Do not treat these sample checks as benefit evidence. |
| Optional real evaluation | Actual lesson, held-out checks, API key, explicit input and budget consent | Inspect a frozen plan first; after a run, inspect the report. An eligible report enables a reviewer to request publication of the evaluated version. | If preparation or evaluation fails or is inconclusive, keep the draft unpublished. Do not loosen thresholds after seeing results. |

The dashboard opens directly to the publication queue. The demo prints credential file paths for separate CLI and API access. Give agent processes only the agent credential.

The sample folder, note and expected answers demonstrate setup mechanics only. To use your own repository, continue with the [step-by-step tryout guide](publisher-guide.md), replace the sample lesson and checks with actual experience and held-out tasks, and review the frozen model inputs before consenting to any model call.
