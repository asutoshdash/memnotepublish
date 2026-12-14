import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { digest } from '../../src/contracts/index.js';

type Fixture = { url: string; credentials: { reviewer: string; agent: string } };
const fixture = (backend: string): Fixture => JSON.parse(readFileSync('.local/dashboard-e2e.json', 'utf8'))[backend];
const runner = { adapter: 'synthetic-browser-fixture', runnerVersion: '1', model: 'not-a-model', instructionsDigest: digest('instructions'), toolsDigest: digest('tools'), agentConfigDigest: digest('config') };
const suite = { suiteId: 'synthetic_browser_suite', frozenAt: '2026-01-01T00:00:00.000Z', tasks: Array.from({ length: 40 }, (_, i) => ({ taskId: `task_${i}`, taskOrigin: { kind: 'constructed-case' }, inputDigest: digest(`input_${i}`), graderDigest: digest(`grader_${i}`) })) };
async function api(config: Fixture, command: object, role: 'reviewer' | 'agent' = 'reviewer'): Promise<any> {
  const response = await fetch(`${config.url}/v1/commands`, { method: 'POST', headers: { Authorization: `Bearer ${readFileSync(config.credentials[role], 'utf8').trim()}`, 'Content-Type': 'application/json', 'X-Memnote-Request': '1' }, body: JSON.stringify(command) });
  const result = await response.json(); expect(result.ok).toBe(true); return result.value;
}
async function connect(page: Page, config: Fixture) {
  await page.goto(config.url);
  await expect(page.getByRole('heading', { name: 'Publication queue' })).toBeVisible();
}
async function createNote(page: Page, noteId: string, title: string) {
  await page.getByRole('button', { name: 'Memory', exact: true }).click(); await page.getByRole('button', { name: 'Draft from session', exact: true }).click();
  const source = page.getByRole('form', { name: 'Select session source' });
  await source.getByLabel('Session ID *').fill('session_' + noteId);
  await source.getByLabel('Session agent').fill('fixture-agent');
  await source.getByLabel('First turn').fill('turn_1');
  await source.getByLabel('Last turn').fill('turn_2');
  await source.getByLabel('Observed passage').fill('Agent: fixture lookup failed. Checker: the path was relative to a different directory.');
  await source.getByRole('button', { name: 'Preview cited passage' }).click();
  await page.getByRole('button', { name: 'Review draft wording' }).click();
  const form = page.getByRole('form', { name: 'Create note' });
  await form.getByLabel('Note ID *', { exact: true }).fill(noteId); await form.getByLabel('Title *', { exact: true }).fill(title);
  await form.getByLabel('Experience *', { exact: true }).fill('A synthetic fixture path was resolved from the wrong directory.');
  await form.getByLabel('Lesson *', { exact: true }).fill('Resolve paths from the test file.');
  await form.getByLabel('Applicability scope *', { exact: true }).fill('repository-tests');
  await form.getByLabel('Provenance *', { exact: true }).fill('Synthetic browser fixture, not real model evidence.');
  await form.getByLabel('Evidence JSON *', { exact: true }).fill(JSON.stringify([{ source: 'synthetic:browser', sourceRunId: 'source_' + noteId, digest: null, verification: 'unverified', observedAt: '2026-01-01T00:00:00.000Z' }]));
  await form.getByRole('button', { name: 'Submit draft' }).click(); await expect(page.getByRole('heading', { name: 'Review proposal' })).toBeVisible();
}
async function evaluateAndPublish(page: Page, config: Fixture, simulated: boolean) {
  await page.getByText('Prepare evaluation', { exact: true }).click();
  const form = page.getByRole('form', { name: 'Prepare evaluation' });
  await form.getByLabel('Frozen suite JSON *', { exact: true }).fill(JSON.stringify(suite)); await form.getByLabel('Runner identity JSON *', { exact: true }).fill(JSON.stringify(runner));
  await form.getByLabel('Simulated protocol check (ineligible for publication)').setChecked(simulated);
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
  const expectedOrigin = simulated ? 'Scripted fixture' : 'Attested (generation unspecified)';
  await expect(page.getByRole('row', { name: `task_0 Constructed case ${expectedOrigin}`, exact: true })).toBeVisible();
  await origins.click();
  await expect(page.getByRole('button', { name: /approve candidate|reject candidate/i })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Human decision' })).toHaveCount(0);
  const publish = page.getByRole('button', { name: 'Publish eligible candidate', exact: true });
  if (simulated) { await expect(publish).toHaveCount(0); return; }
  const before = await api(config, { command: 'draft.show', candidateId: draft.candidate.candidateId });
  expect(before.receipt).toBeNull();
  await publish.click();
  await expect(page.getByText('Publication receipt', { exact: true })).toBeVisible();
  const published = await api(config, { command: 'draft.show', candidateId: draft.candidate.candidateId });
  const bundle = await api(config, { command: 'release.bundle', releaseId: published.receipt.releaseId });
  expect(bundle.release.manifest).toMatchObject({
    schemaVersion: 3, evaluationDigest: digest(before.report), evaluationBinding: before.report.binding,
  });
  expect(bundle.release.manifest).not.toHaveProperty('approval');
  expect(bundle.release.manifest).not.toHaveProperty('projectId');
  expect(published.receipt).not.toHaveProperty('projectId');
  expect(published.candidate).not.toHaveProperty('projectId');
  await page.getByRole('button', { name: 'Confirm original receipt' }).click();
  await expect(page.getByText('The identical retry returned the original receipt.')).toBeVisible();
  await page.getByRole('button', { name: 'Check published notes' }).click();
  await expect(page.getByText('Published notes match the evaluated candidate.')).toBeVisible();
  const readback = page.getByRole('region', { name: 'Published note readback' });
  await readback.locator('summary').click();
  await expect(readback).toContainText('fixture-agent (agent)');
  await expect(readback).toContainText('turn_1–turn_2');
  await expect(readback).toContainText('Revision submitted by');
  await page.route('**/v1/dashboard/commands', async route => {
    if (route.request().postDataJSON().command !== 'release.bundle') return route.continue();
    const response = await route.fetch();
    const body = await response.json();
    body.value.revisions[0].content.lesson = 'Unexpected revision contents';
    await route.fulfill({ response, json: body });
  });
  await page.getByRole('button', { name: 'Check published notes' }).click();
  await expect(page.getByRole('alert')).toContainText('differ');
  await expect(page.getByText('Published notes match the evaluated candidate.')).toHaveCount(0);
  await page.unroute('**/v1/dashboard/commands');
}

for (const backend of ['sqlite', 'git']) test(`${backend}: real browser draft/edit/evaluate/publish/verify/rollback`, async ({ page }) => {
  const config = fixture(backend); const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await connect(page, config);
  await expect(page.getByText('No release published yet.', { exact: true })).toBeVisible();
  if (backend === 'sqlite') await page.screenshot({ path: '.local/dashboard-desktop.png', fullPage: true });
  await createNote(page, 'fixture_paths', 'Resolve fixture paths');
  await page.getByRole('button', { name: 'Overview', exact: true }).click();
  const queue = page.getByRole('region', { name: 'Publication queue' });
  await queue.getByRole('button', { name: /Resolve fixture paths/ }).click();
  await expect(page.locator('#workflow-source')).toContainText('source_fixture_paths');
  await expect(page.getByRole('region', { name: 'Publication workflow' })).toContainText('Design a held-out comparison');
  const commands = page.locator('details.pub-commands');
  await commands.locator('summary').click();
  await expect(commands).toContainText('memnote evaluate prepare');
  await expect(commands).toContainText('memnote evaluate inspect --evaluation EVALUATION_ID');
  await expect(commands).not.toContainText(/--project|--workspace|--directory/);
  await page.getByRole('link', { name: 'Open evaluation' }).click();
  await expect(page.locator('#workflow-evaluation')).toBeFocused();
  await page.getByText('Plan a held-out comparison', { exact: true }).click();
  await page.getByLabel('Independent held-out tasks').fill('3');
  await expect(page.getByText('This comparison cannot qualify as configured')).toBeVisible();
  await page.getByLabel('Independent held-out tasks').fill('8');
  await expect(page.getByText('A qualifying result is mathematically possible')).toBeVisible();
  await expect(page.getByText('48 requests', { exact: true })).toBeVisible();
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
  await expect(page.getByRole('button', { name: 'Publish eligible candidate' })).toHaveCount(0);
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
  await page.route('**/v1/dashboard/commands', async route => {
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
  await expect(table.getByRole('row', { name: 'legacy Unknown Attested (generation unspecified)' })).toBeVisible();
  await expect(table.getByRole('row', { name: 'pending Unknown No response recorded' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('stale reviews preserve edits; text stays inert; narrow keyboard flow and reload returns to review', async ({ page }) => {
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
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Publication queue' })).toBeVisible();
});

test('memory library searches, filters by status, and opens proposal details with keyboard', async ({ page }) => {
  const config = fixture('sqlite'); await connect(page, config);
  await page.getByRole('button', { name: 'Memory', exact: true }).click();
  await page.getByRole('button', { name: 'Draft from session', exact: true }).click();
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

test('a fresh browser can retry opening the publication queue after a network error', async ({ page }) => {
  const config = fixture('sqlite');
  await page.route('**/v1/dashboard/commands', route => route.abort());
  await page.goto(config.url);
  await expect(page.getByRole('alert')).toBeVisible();
  await page.unroute('**/v1/dashboard/commands');
  await page.getByRole('button', { name: /retry/i }).click();
  await expect(page.getByRole('heading', { name: 'Publication queue' })).toBeVisible();
});

test('a saved transcript can yield zero or several suggestions before a reviewer saves one', async ({ page }) => {
  const config = fixture('sqlite');
  await connect(page, config);
  await page.getByRole('button', { name: 'New proposal' }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  const source = page.getByRole('form', { name: 'Select session source' });
  await source.getByRole('combobox', { name: 'Session source', exact: true }).selectOption('artifact');
  const transcript = 'Private preamble\r\nAgent: refused renewal\r\nChecker: the hold was cancelled\r\nPrivate appendix';
  await source.getByLabel('Session file *', { exact: true }).setInputFiles({ name: 'renewal.md', mimeType: 'text/markdown', buffer: Buffer.from(transcript) });
  await source.getByLabel('Session agent').fill('desk-agent');
  await source.getByLabel('First line').fill('2');
  await source.getByLabel('Last line').fill('9');
  await source.getByRole('button', { name: 'Preview cited passage' }).click();
  await expect(page.getByRole('alert')).toContainText('between 1 and 4');
  await source.getByLabel('Last line').fill('3');
  await source.getByRole('button', { name: 'Preview cited passage' }).click();
  await expect(page.getByRole('heading', { name: 'renewal.md · lines 2–3' })).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  const form = page.getByRole('form', { name: 'Choose drafter' });
  await form.getByRole('combobox', { name: 'Drafting method', exact: true }).selectOption('generate');
  await form.getByLabel('OpenAI model ID').fill('fixture-model');
  const requests: string[] = [];
  const suggestions = ['Check active holds', 'Check renewal allowance'].map(title => ({
    kind: 'lesson', title, applicability: { scope: 'renewals', prerequisites: [], exceptions: [] },
    experience: 'The agent refused a renewal.', lesson: title,
  }));
  let generation = 0;
  await page.route('**/v1/dashboard/commands', async route => {
    const payload = route.request().postDataJSON();
    requests.push(payload.command);
    if (payload.command !== 'draft.generate') return route.continue();
    expect(payload.confirmPaid).toBe(true);
    expect(payload.model).toBe('fixture-model');
    await route.fulfill({ json: { ok: true, value: { drafter: { kind: 'model', name: 'fixture-returned-model' }, proposals: generation++ === 0 ? [] : suggestions } } });
  });
  await form.getByRole('button', { name: 'Generate suggestions' }).click();
  expect(requests).toEqual([]);
  await form.getByRole('checkbox').check();
  await form.getByRole('button', { name: 'Generate suggestions' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'No note was created' })).toBeVisible();
  await form.getByRole('checkbox').check();
  await form.getByRole('button', { name: 'Generate suggestions' }).click();
  await expect(page.getByRole('combobox', { name: 'Suggested lesson', exact: true })).toBeVisible();
  expect(requests).toEqual(['draft.generate', 'draft.generate']);
  await page.getByRole('combobox', { name: 'Suggested lesson', exact: true }).selectOption('1');
  const edit = page.getByRole('form', { name: 'Create note' });
  await edit.getByLabel('Note ID').fill('selected_renewal_suggestion');
  await edit.getByRole('button', { name: 'Submit draft' }).click();
  await page.getByRole('button', { name: 'Open saved candidate' }).click();
  const review = page.locator('#workflow-source');
  await expect(review).toContainText('Check renewal allowance');
  await expect(review).toContainText('desk-agent');
  await expect(review).toContainText('fixture-returned-model');
  await expect(review).toContainText('renewal.md · lines 2–3');
  await expect(review).not.toContainText('Private preamble');
  expect(requests.filter(command => command === 'draft.submit')).toHaveLength(1);
});
