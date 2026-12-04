import { readFileSync, writeFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

type Fixture = { url: string; credentials: { reviewer: string }; pairingKey: string };
function fixture(): Fixture {
  const { paired, sqlite } = JSON.parse(readFileSync('.local/dashboard-e2e.json', 'utf8'));
  return { ...paired, credentials: sqlite.credentials };
}

test('private launcher connects automatically and reconnects across reloads and new tabs', async ({ page, context }) => {
  const { url, pairingKey } = fixture();
  await page.goto(url + '/#memnote-pair=' + pairingKey);
  await expect(page.getByText('Connected as')).toBeVisible();
  expect(new URL(page.url()).hash).toBe('');
  expect(await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>(resolve => {
      const request = indexedDB.open('memnote-dashboard-pairing');
      request.onsuccess = () => resolve(request.result);
    });
    try {
      return await new Promise(resolve => {
        const request = db.transaction('keys').objectStore('keys').get('launcher');
        request.onsuccess = () => resolve({
          isKey: request.result instanceof CryptoKey, extractable: request.result.extractable,
          algorithm: request.result.algorithm.name, usages: request.result.usages,
          otherStorage: localStorage.length + sessionStorage.length,
        });
      });
    } finally { db.close(); }
  })).toEqual({ isKey: true, extractable: false, algorithm: 'HMAC', usages: ['sign'], otherStorage: 0 });

  await page.reload();
  await expect(page.getByText('Connected as')).toBeVisible();
  const tab = await context.newPage();
  await tab.goto(url);
  await expect(tab.getByText('Connected as')).toBeVisible();
  await tab.getByRole('button', { name: 'Disconnect', exact: true }).click();
  await expect(tab.getByLabel('Credential file')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Credential file')).toBeVisible();
});

test('failed pairing clears the private URL and lets the user connect manually', async ({ page }) => {
  const { url, credentials } = fixture();
  await page.goto(url + '/#memnote-pair=' + '00'.repeat(32));
  await expect(page.getByRole('alert')).toBeVisible();
  expect(new URL(page.url()).hash).toBe('');
  await page.getByLabel('Credential file').setInputFiles(credentials.reviewer);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByText('Connected as')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Credential file')).toBeVisible();
});

test('a paired tab renews a stale alias and retries only read commands', async ({ page }) => {
  const { url, pairingKey } = fixture();
  await page.goto(url + '/#memnote-pair=' + pairingKey);
  await expect(page.getByText('Connected as')).toBeVisible();
  let rejected = 'status';
  let reads = 0;
  let launches = 0;
  await page.route('**/v1/commands', async route => {
    const cmd = route.request().postDataJSON().command;
    if (cmd === 'status') reads++;
    if (cmd === 'hr.start') launches++;
    if (cmd === rejected) {
      rejected = '';
      await route.fulfill({ status: 401, json: { ok: false, error: { code: 'unauthenticated', message: 'Expired credential' } } });
    } else await route.continue();
  });
  await page.getByRole('button', { name: 'Refresh workspace' }).click();
  await expect(page.getByRole('status')).toHaveText('Workspace updated.');
  expect(reads).toBe(2);

  rejected = 'hr.start';
  await page.getByRole('button', {name:'Agents',exact:true}).click();
  await page.getByRole('button', {name:'Start run',exact:true}).click();
  await expect(page.getByRole('alert')).toContainText('Repeat your last action');
  expect(launches).toBe(1);
});

test('a tab waiting for a credential connects when another tab pairs', async ({ page, context }) => {
  const { url, pairingKey } = fixture();
  let challenges = 0;
  page.on('request', request => { if (new URL(request.url()).pathname === '/v1/dashboard/challenge') challenges++; });
  await page.goto(url);
  await expect(page.getByLabel('Credential file')).toBeVisible();
  expect(challenges).toBe(0);

  const launcherTab = await context.newPage();
  await launcherTab.goto(url + '/#memnote-pair=' + pairingKey);
  await expect(launcherTab.getByText('Connected as')).toBeVisible();
  await expect(page.getByText('Connected as')).toBeVisible();
  expect(challenges).toBe(1);
  await expect(page.getByLabel('Credential file')).toHaveCount(0);
});

function windowsFixture(): { url: string; approvalFile: string } {
  return JSON.parse(readFileSync('.local/dashboard-e2e.json', 'utf8')).windows;
}

test('a fresh browser confirms on Windows and remembers the workspace', async ({ page }) => {
  const { url, approvalFile } = windowsFixture();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(url);
  const connect = page.getByRole('button', { name: 'Connect this browser' });
  await connect.focus();
  await page.keyboard.press('Enter');
  const code = page.getByRole('status').locator('strong');
  await expect(code).toHaveText(/^\d{6}$/);
  await expect(connect).toBeDisabled();
  await expect(page.getByText('Connected as')).toHaveCount(0);
  writeFileSync(approvalFile, await code.innerText(), { mode: 0o600 });
  await expect(page.getByText('Connected as')).toBeVisible();
  await page.reload();
  await expect(page.getByText('Connected as')).toBeVisible();
});

test('declined Windows confirmation leaves the credential file available', async ({ page }) => {
  const { url } = windowsFixture();
  const { credentials } = fixture();
  // Isolate this refusal from the native prompt fixture's host-wide cooldown.
  await page.route('**/v1/dashboard/enroll', route => route.fulfill({
    json: { id: 'a'.repeat(43), code: '345678' },
  }));
  await page.route('**/v1/dashboard/enroll-status', route => route.fulfill({ json: { state: 'denied' } }));
  await page.goto(url);
  await page.getByRole('button', { name: 'Connect this browser' }).click();
  await expect(page.getByRole('alert')).toContainText('Windows declined');
  await expect(page.getByText('345678')).toHaveCount(0);
  await page.getByLabel('Credential file').setInputFiles(credentials.reviewer);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByText('Connected as')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Credential file')).toBeVisible();
});
