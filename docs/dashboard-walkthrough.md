# Try the local review dashboard

Use the pinned Node/npm versions, install dependencies, and build:

```sh
npm ci
npm exec -- playwright install chromium
npm run demo:dashboard
```

The demo creates a fresh ignored workspace and prints its localhost URL, credential file paths and full synthetic note. Open that URL, select the **Credential file** ending in `reviewer.token`, and select **Connect**. The file contents stay in tab memory; they are not saved in browser storage. Reloading requires selecting the file again. The demo stops with Ctrl+C and retains the workspace so you can inspect it later. No hooks or model runs are activated.

For Git storage, use `npm run demo:dashboard -- --backend git`. For a bounded browser smoke check that closes automatically and saves a screenshot, use:

```sh
npm run demo:dashboard:check
npm run demo:dashboard:check -- --backend git
```

## Review a note

1. **Overview** shows the review queue, current release and separate evidence eligibility.
2. **Review** shows the complete lesson, source evidence, applicability, qualifications and provenance. Open the proposal and edit its content. Saving a change invalidates earlier evaluation and approval.
3. Under **Prepare evaluation**, paste the frozen suite and runner JSON from the demo's printed examples directory. Leave **Simulated protocol check** selected. Freeze the plan, then record the simulated measurement matrix. The result must remain ineligible for approval.
4. Inspect quality, new critical regressions, cost and uncertainty separately. Missing measurements remain unavailable. A reviewer can reject the draft with a reason. Agent credentials cannot approve, publish or roll back.
5. For actual evidence, use a real frozen suite and runner identity and import the complete measurement matrix with an explicit truthful attestation. The dashboard is an intake/review interface, not an independent verifier of imported measurements. Follow the [evaluation and publication CLI procedure](cli-walkthrough.md) for the underlying requirements.
6. After qualifying evidence, approve with a reason and then publish the exact saved candidate. Keep the displayed publication request ID if a connection is lost. **Memory** provides release history and rollback with a reason; old releases remain immutable.

**Agents** exposes recorded evaluation configurations and session traces. Agent configuration deployment and the later governance registry are not implemented here. Delivery traces do not establish that a note was used or improved an outcome.

Stale edits or review actions report a conflict rather than overwriting a newer candidate. Review your retained edit, then reload the saved proposal before retrying. Never retry publication with a new request ID merely because its response was lost.

## Open an existing workspace

```sh
npm run build
npm run dashboard -- --workspace /absolute/path/to/workspace --port 43123
```

Open `http://127.0.0.1:43123`. Both UI and API run on that exact origin. The service only exposes built frontend assets, not workspace files; credential selection happens in the browser. It binds to loopback and retains the existing protected JSON API.

For frontend development, start the API with `--allow-origin http://127.0.0.1:5173`, then run `npm run dev:dashboard`. Vite proxies command requests to port 43123. Production-style acceptance uses the built dashboard served directly by the HTTP service.

## Verification

`npm run verify` includes production frontend/service builds, unit/integration tests and `npm run test:e2e`. Browser tests use disposable synthetic SQLite/Git workspaces and exercise human review, publication, rollback, stale actions, permission failures, keyboard access and narrow layouts. Numerical publication fixtures are artificial protocol tests, never evidence of model benefit. Install the matching Playwright Chromium before running browser tests. The browser tests and demos require local socket/subprocess permissions.
