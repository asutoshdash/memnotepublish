import { readFileSync } from 'node:fs';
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
