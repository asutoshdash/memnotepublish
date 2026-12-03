import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { hrPersona, hrTask, type HrRun } from '../../src/contracts/hr.js';

async function openRuns(page: Page, role: 'reviewer' | 'agent' = 'reviewer') {
  const { url, credentials } = JSON.parse(readFileSync('.local/dashboard-e2e.json', 'utf8')).sqlite;
  await page.goto(url);
  await page.getByLabel('Credential file').setInputFiles(credentials[role]);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByText('Connected as')).toBeVisible();
  await page.getByRole('button', { name: 'Agents', exact: true }).click();
}

test('manual and event assignments retain the original task, tool evidence, booking and reviewable memory', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await openRuns(page);
  await expect(page.getByLabel('Execution mode')).toHaveValue('demo');
  await expect(page.getByRole('textbox', { name: 'Task', exact: true })).toHaveValue(hrTask);

  for (const source of ['dashboard', 'onboarding']) {
    await page.getByLabel('Assignment source').selectOption(source);
    await page.getByRole('button', { name: source === 'dashboard' ? 'Start run' : 'Trigger onboarding event', exact: true }).click();
    const detail = page.getByRole('region', { name: 'Selected run' });
    await expect(detail.getByRole('status')).toContainText('Run completed');
    await expect(detail.getByText(source === 'dashboard' ? 'Dashboard request' : 'Employee onboarding event', { exact: true })).toBeVisible();
    await expect(detail.getByText(hrTask, { exact: true })).toBeVisible();
    await expect(detail.getByText('HR onboarding coordinator · v1.1')).toBeVisible();
    if (source === 'onboarding') await expect(detail.getByText('Trigger', { exact: true })).toBeVisible();

    const booking = detail.getByRole('region', { name: 'Sandbox calendar event' });
    await expect(booking).toContainText(/priya/i);
    await expect(booking).toContainText(/sam/i);
    await expect(booking).toContainText('Dec 8, 2026');
    const calls = detail.locator('details').filter({has: page.locator('summary', {hasText: 'book_meeting'})});
    await expect(calls).toHaveCount(2);
    await calls.first().locator('summary').click();
    await expect(calls.first().getByRole('heading', { name: 'Input', exact: true })).toBeVisible();
    await expect(calls.first().locator('pre').last()).toContainText('conflict');
    await calls.last().locator('summary').click();
    await expect(calls.last().locator('pre').last()).toContainText('booked');
    await expect(detail.getByRole('heading', { name: 'Notes captured (1)' })).toBeVisible();
    await detail.getByRole('link', { name: /^Step / }).first().click();
    const runId = await detail.locator('dt').filter({hasText: /^Run ID$/}).locator('+ dd').innerText();
    await detail.getByRole('button', { name: 'Review captured note' }).click();
    await expect(page.getByRole('heading', { name: 'Review proposal' })).toBeVisible();
    await expect(page.getByText(`hr-run/${runId}/steps/step-3`, {exact: true})).toBeVisible();
    await page.getByRole('button', { name: 'Agents', exact: true }).click();
    await expect(page.getByLabel('Inspect run')).toBeVisible();
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByLabel('Inspect run').focus();
  await page.keyboard.press('Home');
  await expect(page.getByRole('region', { name: 'Selected run' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});

test('local capability limits, empty capture, and read-only agent access are visible', async ({ page }) => {
  await openRuns(page);
  await page.getByRole('textbox', { name: 'Task', exact: true }).fill('Can you help me choose a laptop?');
  await page.getByRole('button', { name: 'Start run', exact: true }).click();
  const detail = page.getByRole('region', { name: 'Selected run' });
  await expect(detail.getByRole('status')).toContainText('Unsupported request');
  await expect(detail.getByText('No notes captured during this run.')).toBeVisible();
  await expect(detail.getByText('Can you help me choose a laptop?')).toBeVisible();
  await openRuns(page, 'agent');
  await expect(page.getByText('Connect with a reviewer credential to launch a run.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start run', exact: true })).toHaveCount(0);
});

test('run history distinguishes actual replies, clarification, capability limits and missing historical text', async ({ page }) => {
  const base: HrRun = {
    id: 'v1-lunch', createdAt: '2026-12-02T10:00:00Z', updatedAt: '2026-12-02T10:00:05Z',
    persona: { ...hrPersona, version: '1.0' }, task: 'Order lunch for Priya.', source: 'dashboard',
    trigger: null, mode: 'openai', model: 'fixture', status: 'needs-input',
    steps: [], notes: [], deliveredCount: 0, meeting: null,
    outcome: 'No sandbox meeting was booked. Please clarify the attendees, date or working-hour constraints.',
  };
  const recordedQuestion = 'Which day should I check for your meeting?';
  const capability = 'I can schedule a meeting, but I cannot order lunch. Would you like a lunch meeting?';
  const answer = 'Directory result:\n<img src=x onerror=alert(1)>';
  const runs: HrRun[] = [
    base,
    { ...base, id: 'v1-question', outcome: recordedQuestion },
    { ...base, id: 'v1-demo', mode: 'demo', model: null, outcome: 'Local demo runs the sample onboarding assignment. Restore the sample task or select OpenAI for a custom request.' },
    { ...base, persona: hrPersona, id: 'clarification', task: 'Book an onboarding meeting.', agentReply: recordedQuestion, outcome: 'No booking recorded.' },
    { ...base, persona: hrPersona, id: 'unsupported', status: 'unsupported', agentReply: capability, outcome: 'No booking recorded.' },
    { ...base, persona: hrPersona, id: 'answered', status: 'answered', task: 'Who works here?', agentReply: answer, outcome: 'No booking recorded.' },
  ];
  // Seed older optional-field shapes and synthetic model replies without a paid model call.
  await page.route('**/v1/commands', async route => {
    if (route.request().postDataJSON().command !== 'hr.list') return route.continue();
    await route.fulfill({ json: { ok: true, value: { runs, openaiAvailable: false } } });
  });
  await openRuns(page);
  const detail = page.getByRole('region', { name: 'Selected run' });
  const history = page.getByLabel('Inspect run');
  const reply = detail.getByRole('region', { name: 'Agent reply' });
  await expect(detail.getByRole('status')).toContainText('Original reply unavailable');
  await expect(reply).toContainText('The original agent reply is unavailable for this run.');
  await expect(detail.getByText(base.outcome)).toHaveCount(0);
  for (const [id, label, expected] of [
    ['v1-question', 'Question recorded', recordedQuestion],
    ['v1-demo', 'Unsupported request', runs[2]!.outcome],
    ['clarification', 'Clarification requested', recordedQuestion],
    ['unsupported', 'Unsupported request', capability],
    ['answered', 'Answer provided', answer],
  ] as const) {
    await history.selectOption(id);
    await expect(history.locator('option:checked')).toContainText(label);
    await expect(detail.getByRole('status')).toContainText(label);
    expect(await reply.locator('p').textContent()).toBe(expected);
    await expect(detail.getByRole('region', { name: 'Observed outcome' })).toBeVisible();
  }
  await expect(reply.locator('img')).toHaveCount(0);
});
