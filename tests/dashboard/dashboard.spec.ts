import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { digest } from '../../src/contracts/index.js';

type Fixture = { url: string; workspace: string; credentials: { reviewer: string; agent: string } };
const fixture = (backend: string): Fixture => JSON.parse(readFileSync('.local/dashboard-e2e.json', 'utf8'))[backend];
const runner = { adapter: 'synthetic-browser-fixture', runnerVersion: '1', model: 'not-a-model', instructionsDigest: digest('instructions'), toolsDigest: digest('tools'), agentConfigDigest: digest('config') };
const suite = { suiteId: 'synthetic_browser_suite', frozenAt: '2026-01-01T00:00:00.000Z', tasks: Array.from({ length: 40 }, (_, i) => ({ taskId: `task_${i}`, taskOrigin: { kind: 'constructed-case' }, inputDigest: digest(`input_${i}`), graderDigest: digest(`grader_${i}`) })) };
async function api(config: Fixture, command: object, role: 'reviewer' | 'agent' = 'reviewer'): Promise<any> {
  const response = await fetch(`${config.url}/v1/commands`, { method: 'POST', headers: { Authorization: `Bearer ${readFileSync(config.credentials[role], 'utf8').trim()}`, 'Content-Type': 'application/json', 'X-Memnote-Request': '1' }, body: JSON.stringify(command) });
  const result = await response.json(); expect(result.ok).toBe(true); return result.value;
}
async function connect(page: Page, config: Fixture, role: 'reviewer' | 'agent' = 'reviewer') {
  await page.goto(config.url); await page.getByLabel('Credential file').setInputFiles(config.credentials[role]); await page.getByRole('button', { name: 'Connect', exact: true }).click(); await expect(page.getByText('Connected as')).toBeVisible();
}
async function createNote(page: Page, noteId: string, title: string) {
  await page.getByRole('button', { name: 'Memory', exact: true }).click(); await page.getByRole('button', { name: 'Add a human note', exact: true }).click();
  const form = page.getByRole('form', { name: 'Create note' });
  await form.getByLabel('Note ID *', { exact: true }).fill(noteId); await form.getByLabel('Title *', { exact: true }).fill(title);
  await form.getByLabel('Experience *', { exact: true }).fill('A synthetic fixture path was resolved from the wrong directory.');
  await form.getByLabel('Lesson *', { exact: true }).fill('Resolve paths from the test file.');
  await form.getByLabel('Applicability scope *', { exact: true }).fill('repository-tests');
  await form.getByLabel('Provenance *', { exact: true }).fill('Synthetic browser fixture, not real model evidence.');
  await form.getByLabel('Evidence JSON *', { exact: true }).fill(JSON.stringify([{ source: 'synthetic:browser', digest: null, verification: 'unverified', observedAt: '2026-01-01T00:00:00.000Z' }]));
  await form.getByRole('button', { name: 'Submit draft' }).click(); await expect(page.getByRole('heading', { name: 'Review proposal' })).toBeVisible();
}
async function evaluateAndPublish(page: Page, config: Fixture, simulated: boolean) {
  await page.getByText('Prepare evaluation', { exact: true }).click();
  const form = page.getByRole('form', { name: 'Prepare evaluation' });
  await form.getByLabel('Frozen suite JSON *', { exact: true }).fill(JSON.stringify(suite)); await form.getByLabel('Runner identity JSON *', { exact: true }).fill(JSON.stringify(runner));
  await form.getByLabel('Simulated protocol check (never approval eligible)').setChecked(simulated);
  await form.getByRole('button', { name: 'Freeze evaluation plan' }).click();
  await expect(page.getByText('Inspect frozen evaluation plan', { exact: true })).toBeVisible();
  const draft = (await api(config, { command: 'draft.list' }))[0];
  const plan = draft.plan;
  // Artificial numbers exercise the human intake path only. Never model-benefit evidence.
  const conditions = plan.candidate.baseReleaseId ? ['no-memory', 'current', 'candidate'] : ['no-memory', 'candidate'];
  const measurements = plan.suite.tasks.flatMap((task: any) => Array.from({ length: 3 }, (_, repeat) => conditions.map(condition => ({ taskId: task.taskId, inputDigest: task.inputDigest, repeat, condition, releaseId: condition === 'current' ? plan.candidate.baseReleaseId : null, candidateDigest: condition === 'candidate' ? digest(plan.candidate) : null, runner, simulated, quality: condition === 'candidate' ? 1 : 0, criticalFailures: 0, tokens: 10, toolCalls: 1, elapsedMs: 1, costUsd: 0.001 }))).flat());
  await page.getByText('Record measurements', { exact: true }).click();
  const intake = page.getByRole('form', { name: 'Record measurements' });
  await intake.getByLabel('Measurement matrix JSON *', { exact: true }).fill(JSON.stringify(measurements));
  if (!simulated) await intake.getByLabel('Measurement attestation *', { exact: true }).fill('Artificial browser acceptance fixture only; no real model run.');
  await intake.getByRole('button', { name: 'Record and evaluate' }).click();
  await expect(page.getByText('Inspect full evaluation report', { exact: true })).toBeVisible();
  const origins = page.getByText('Task and response origins', { exact: true });
  await origins.click();
  const expectedOrigin = simulated ? 'Scripted fixture' : 'Reviewer-attested (generation unspecified)';
  await expect(page.getByRole('row', { name: `task_0 Constructed case ${expectedOrigin}`, exact: true })).toBeVisible();
  await origins.click();
  await page.getByLabel('Decision reason *', { exact: true }).fill('Synthetic acceptance of review workflow.');
  if (simulated) { await expect(page.getByRole('button', { name: 'Approve candidate' })).toBeDisabled(); return; }
  await page.getByRole('button', { name: 'Approve candidate' }).click();
  await expect(page.getByRole('button', { name: 'Publish approved release' })).toBeVisible();
  await page.getByRole('button', { name: 'Publish approved release' }).click();
  await expect(page.getByText('Publication receipt', { exact: true })).toBeVisible();
}

for (const backend of ['sqlite', 'git']) test(`${backend}: real browser draft/edit/evaluate/review/publish/rollback/reject`, async ({ page }) => {
  const config = fixture(backend); const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await connect(page, config); await expect(page.getByRole('heading', { name: 'No memory published yet' })).toBeVisible();
  if (backend === 'sqlite') await page.screenshot({ path: '.local/dashboard-desktop.png', fullPage: true });
  await createNote(page, 'fixture_paths', 'Resolve fixture paths');
  await page.getByRole('button', { name: 'Edit fixture_paths' }).click();
  const edit = page.getByRole('form', { name: 'Edit note' }); await edit.getByLabel('Lesson *', { exact: true }).fill('Resolve fixture paths relative to the test module, preserving exceptions.');
  await expect(page.getByText('Unsaved changes compared with saved note', { exact: true })).toBeVisible();
  await edit.getByRole('button', { name: 'Save note changes' }).click(); await expect(page.getByText('Candidate · version 2', { exact: true })).toBeVisible();
  await evaluateAndPublish(page, config, false); const firstRelease = (await api(config, { command: 'status' })).head.releaseId;
  await createNote(page, 'fixture_paths', 'Resolve paths with explicit applicability'); await evaluateAndPublish(page, config, false);
  await page.getByRole('button', { name: 'Memory', exact: true }).click(); await page.getByLabel('Rollback reason', { exact: true }).fill('Verify reversible synthetic publication.');
  await page.getByRole('button', { name: `Roll back to ${firstRelease.slice(0, 12)}` }).click(); await expect.poll(async () => (await api(config, { command: 'status' })).head.releaseId).toBe(firstRelease);
  await createNote(page, 'simulated', 'A draft with simulated evidence'); await evaluateAndPublish(page, config, true);
  await page.getByRole('button', { name: 'Edit simulated', exact: true }).click();
  const reevaluate = page.getByRole('form', { name: 'Edit note' }); await reevaluate.getByLabel('Lesson *', { exact: true }).fill('Edited lesson needs a fresh evaluation.'); await reevaluate.getByRole('button', { name: 'Save note changes' }).click();
  await expect(page.getByText('Insufficient evidence. No evaluation report has been recorded for this version.')).toBeVisible(); await expect(page.getByText('Inspect full evaluation report', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Reject candidate' }).click(); await expect(page.getByText('Rejected', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Agents', exact: true }).click(); await page.getByLabel('Session ID *', { exact: true }).fill('browser_session'); await page.getByRole('button', { name: 'Inspect session traces' }).click(); await expect(page.locator('pre').first()).toHaveText('[]');
  expect(errors).toEqual([]);
});

test('review shows task and response origins for mixed, historical and unmeasured evidence', async ({ page }) => {
  const config = fixture('sqlite');
  await connect(page, config);
  await createNote(page, 'origin_fixture', 'Provenance display fixture');

  // A read-only display fixture exercises old and new records without calling a model.
  const tasks = [
    { taskId: 'cancel', taskOrigin: { kind: 'observed-incident', sourceRunId: 'fixture_run_1' } },
    { taskId: 'schedule', taskOrigin: { kind: 'constructed-case' } },
    { taskId: 'legacy' },
    { taskId: 'pending' },
  ];
  await page.route('**/v1/commands', async route => {
    if (route.request().postDataJSON().command !== 'draft.list') return route.continue();
    const response = await route.fetch();
    const body = await response.json();
    const record = body.value.find((d: { candidate: { revisions: { content: { noteId: string } }[] } }) =>
      d.candidate.revisions.some(r => r.content.noteId === 'origin_fixture'));
    record.plan = { suite: { tasks } };
    record.report = {
      quality: 'insufficient-evidence', eligibleForApproval: false, reasons: [],
      measurements: [
        { ...tasks[0], responseOrigin: 'scripted-fixture', simulated: true },
        { ...tasks[1], responseOrigin: 'real-agent-run', simulated: false },
        { taskId: 'legacy', simulated: false },
      ],
    };
    await route.fulfill({ response, json: body });
  });
  await page.getByRole('button', { name: 'Reload saved proposal' }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  const summary = page.getByText('Task and response origins', { exact: true });
  await summary.focus();
  await page.keyboard.press('Enter');
  const table = page.getByRole('table', { name: 'Origins by evaluation task' });
  await expect(table.getByRole('row', { name: 'cancel Observed incident fixture_run_1 Scripted fixture' })).toBeVisible();
  await expect(table.getByRole('row', { name: 'schedule Constructed case Reported real agent run' })).toBeVisible();
  await expect(table.getByRole('row', { name: 'legacy Unknown Reviewer-attested (generation unspecified)' })).toBeVisible();
  await expect(table.getByRole('row', { name: 'pending Unknown No response recorded' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('stale reviews preserve edits; text stays inert; narrow keyboard flow and credentials stay ephemeral', async ({ page }) => {
  const config = fixture('sqlite'); await connect(page, config);
  await createNote(page, 'hostile_text', '<img src=x onerror=alert(1)>');
  await expect(page.getByRole('heading', { name: '<img src=x onerror=alert(1)>' })).toBeVisible(); expect(await page.locator('.note img').count()).toBe(0);
  await page.getByRole('button', { name: 'Edit hostile_text' }).click(); const edit = page.getByRole('form', { name: 'Edit note' });
  await edit.getByLabel('Lesson *', { exact: true }).fill('My unsaved local lesson.');
  const draft = (await api(config, { command: 'draft.list' }))[0];
  await api(config, { command: 'draft.edit', candidateId: draft.candidate.candidateId, expectedVersion: draft.candidate.version, content: { ...draft.candidate.revisions.at(-1).content, lesson: 'Another reviewer changed this note.' } });
  await edit.getByRole('button', { name: 'Save note changes' }).click(); await expect(edit.getByRole('alert')).toContainText('conflict'); await expect(edit.getByLabel('Lesson *', { exact: true })).toHaveValue('My unsaved local lesson.');
  await page.getByRole('button', { name: 'Reload saved proposal' }).click(); await expect(page.getByText('Another reviewer changed this note.', { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 }); await page.getByRole('button', { name: 'Overview', exact: true }).focus(); await page.keyboard.press('Enter'); await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: '.local/dashboard-mobile.png', fullPage: true });
  expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
  await page.reload(); await expect(page.getByRole('heading', { name: 'Open your workspace' })).toBeVisible();
  await page.getByLabel('Credential file').setInputFiles({ name: 'invalid.token', mimeType: 'text/plain', buffer: Buffer.from('invalid-credential') }); await page.getByRole('button', { name: 'Connect', exact: true }).click(); await expect(page.getByRole('alert')).toContainText('unauthenticated');
});

test('memory library searches, filters by status, and opens proposal details with keyboard', async ({ page }) => {
  const config = fixture('sqlite'); await connect(page, config);
  await page.getByRole('button', { name: 'Memory', exact: true }).click();
  await expect(page.getByText(/Human-authored notes enter the same review queue/)).toBeVisible();
  await page.getByRole('button', { name: 'Add a human note', exact: true }).click();
  await expect(page.getByText(/This note will be saved as a draft/)).toBeVisible();
  await page.getByRole('button', { name: 'Close note editor' }).click();
  await createNote(page, 'library_alpha', 'A searchable alpha note');
  await page.getByRole('button', { name: 'Memory', exact: true }).click();
  await page.getByLabel('Search notes').fill('library_alpha');
  await expect(page.getByText(/^Showing 1 of \d+ proposals$/)).toBeVisible();
  await expect(page.getByRole('button', { name: /A searchable alpha note/ })).toBeVisible();
  await page.getByLabel('Filter by status').selectOption('published');
  await expect(page.getByText('No proposals match these search and status filters.')).toBeVisible();
  await page.getByLabel('Filter by status').selectOption('all');
  await page.getByLabel('Search notes').fill('scope_that_does_not_exist');
  await expect(page.getByText('No proposals match these search and status filters.')).toBeVisible();
  await page.getByLabel('Search notes').fill('alpha');
  const row = page.getByRole('button', { name: /A searchable alpha note/ }); await row.focus(); await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'A searchable alpha note' })).toBeVisible();
  await page.getByRole('button', { name: 'Open full review' }).click();
  await expect(page.getByRole('heading', { name: 'Review proposal' })).toBeVisible();
});

test('agent credential cannot review and network errors are visible', async ({ page }) => {
  const config = fixture('sqlite');
  await api(config, { command: 'draft.submit', content: { noteId: 'agent_only', projectId: 'browser_fixture', kind: 'lesson', title: 'Agent boundary proposal', experience: 'Synthetic browser fixture.', lesson: 'Humans review proposals.', evidence: [{ source: 'synthetic:browser', digest: null, verification: 'unverified', observedAt: '2026-01-01T00:00:00.000Z' }], applicability: { scope: 'repository-tests', prerequisites: [], exceptions: [] }, expiresAt: null, provenance: 'Synthetic protocol test.' } }, 'agent');
  await connect(page, config, 'agent'); await page.getByRole('button', { name: 'Review', exact: true }).click(); await page.getByRole('button', { name: /Agent boundary proposal/ }).click();
  await expect(page.getByText('A separate reviewer credential is required to approve, reject or publish.')).toBeVisible(); await expect(page.getByRole('button', { name: 'Approve candidate' })).toHaveCount(0);
  await page.route('**/v1/commands', route => route.abort()); await page.getByRole('button', { name: 'Refresh workspace' }).click(); await expect(page.getByRole('alert')).toBeVisible(); await page.getByRole('button', { name: 'Disconnect', exact: true }).click(); await expect(page.getByRole('heading', { name: 'Open your workspace' })).toBeVisible();
});
