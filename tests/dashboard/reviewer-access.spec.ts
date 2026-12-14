import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

test('fresh visits and reloads open the review queue with read-only startup commands', async ({ page }) => {
  const { url } = JSON.parse(readFileSync('.local/dashboard-e2e.json', 'utf8')).sqlite;
  const commands: string[] = [];
  page.on('request', request => {
    if (request.url().endsWith('/v1/dashboard/commands')) commands.push(request.postDataJSON().command);
  });
  await page.goto(url);
  await expect(page.getByRole('heading', { name: 'Publication queue' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('button')).toHaveCount(3);
  for (const name of ['Overview', 'Review', 'Memory']) {
    await expect(page.getByRole('navigation').getByRole('button', { name, exact: true })).toBeVisible();
  }
  await expect(page.getByText(/workspace/i)).toHaveCount(0);
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Done.' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Publication queue' })).toBeVisible();
  expect(commands).toContain('status');
  expect(commands.filter(command => !['status', 'draft.list', 'release.list'].includes(command))).toEqual([]);
  await expect(page.getByLabel(/credential/i)).toHaveCount(0);
  await expect(page.getByRole('button', { name: /connect|pair|sign in/i })).toHaveCount(0);
});
