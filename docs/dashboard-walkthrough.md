# Try the local review dashboard

Use the pinned Node/npm versions, install dependencies, and build:

```sh
npm ci
npm exec -- playwright install chromium
npm run demo:dashboard
```

The demo creates a new demo project and prints its localhost URL. Open the URL to see the publication queue with local reviewer access. The demo stops with Ctrl+C and retains its synthetic draft for inspection.

For Git storage, use `npm run demo:dashboard -- --backend git`. For a bounded browser smoke check that closes automatically and saves a screenshot, use:

```sh
npm run demo:dashboard:check
npm run demo:dashboard:check -- --backend git
```

## Review a note

1. **Overview** shows the review queue, current release and separate evidence eligibility.
2. **Review** shows the complete lesson, source evidence, applicability, qualifications and provenance. Open the proposal and edit its content. Saving a change requires a fresh evaluation of the edited candidate.
3. Under **Prepare evaluation**, paste the frozen suite and runner JSON from the demo's printed examples directory. Leave **Simulated protocol check** selected. Freeze the plan, then record the simulated measurement matrix. The result must remain ineligible for publication.
4. Inspect quality, new critical regressions, cost and uncertainty separately. Missing measurements remain unavailable. You can reject the draft with a reason.
5. For actual evidence, use a real frozen suite and runner identity and import the complete measurement matrix with an explicit truthful attestation. The dashboard is an intake/review interface, not an independent verifier of imported measurements. Follow the [evaluation and publication CLI procedure](cli-walkthrough.md) for the underlying requirements.
6. After qualifying evidence, explicitly publish the exact saved candidate. Keep the displayed publication request ID if a connection is lost. **Memory** provides release history and rollback with a reason; old releases remain immutable.

**Agents** exposes recorded evaluation configurations and session traces. Agent configuration deployment and the later governance registry are not implemented here. Delivery traces do not establish that a note was used or improved an outcome.

Stale edits or review actions report a conflict rather than overwriting a newer candidate. Review your retained edit, then reload the saved proposal before retrying. Never retry publication with a new request ID merely because its response was lost.

## Open a project

Run `npm run dashboard` to open the default project. To inspect previously saved records from an older installation, adopt the project with its original administrator credential before opening the dashboard. [Upgrade instructions](real-project-guide.md#open-a-project-created-with-an-earlier-version)

For a named project, run the following commands.

```sh
npm run build
npm run dashboard -- --project my-project --port 43123
```

Open `http://127.0.0.1:43123`. The dashboard serves the selected project on loopback. Anyone able to reach the dashboard can review its proposals. Approval and publication remain explicit decisions. The standalone command API uses bearer credentials.

For frontend development, start the built dashboard on port 43123, run `npm run dev:dashboard`, and open `http://127.0.0.1:5173`.

## Verification

`npm run verify` includes production frontend/service builds, unit/integration tests and `npm run test:e2e`. Browser tests use disposable synthetic SQLite/Git projects and exercise human review, publication, rollback, stale actions, permission failures, keyboard access and narrow layouts. Numerical publication fixtures are artificial protocol tests, never evidence of model benefit. Install the matching Playwright Chromium before running browser tests. The browser tests and demos require local socket/subprocess permissions.

## Follow a proposal to publication

1. Start the dashboard for the project containing the draft. The library demo prints the project ID and dashboard command. Open the URL printed by the server.
2. On **Overview**, select the proposal in **Publication queue**. **Publication workflow** shows the next action from the saved candidate version. Open **Source draft** to inspect the lesson and its evidence.
3. Open **Evaluation** and expand **Plan a held-out comparison**. Enter an independent task count to see the best-case feasibility and requests for this backend. For a real comparison, use the candidate-specific CLI instructions to prepare and inspect the actual project experiment. The planner runs locally and makes no model calls.
4. After the eligible report arrives, select **Refresh** in the dashboard. Inspect the evidence and publish the eligible version with a stable request ID.
5. Use **Check published notes** to read the release identified by its receipt and compare it with the evaluated candidate. Use **Confirm original receipt** to repeat the same publication request and check that the receipt is identical. Keep it for the real-experiment verification steps in the [signoff plan](product-spec.md#real-publication-signoff-plan).
