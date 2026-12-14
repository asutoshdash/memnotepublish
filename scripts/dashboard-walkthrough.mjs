import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from '@playwright/test';
import { startHttpServer } from '../dist/http/index.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { values } = parseArgs({ options: { backend: { type: 'string', default: 'sqlite' }, check: { type: 'boolean', default: false } } });
assert.ok(['sqlite', 'git'].includes(values.backend), 'Choose sqlite or git');
await mkdir(join(root, '.local'), { recursive: true });
const directory = await mkdtemp(join(root, '.local', `dashboard-${values.backend}-`));
process.env.MEMNOTE_HOME = join(directory, 'memnote');
function cli(args, credential) {
  const child = spawnSync(process.execPath, [join(root, 'dist/cli/main.js'), ...args, '--json', ...(credential ? ['--credential-file', credential] : [])], { encoding: 'utf8', timeout: 30000 });
  if (child.error) throw child.error;
  assert.equal(child.status, 0, child.stderr);
  const result = JSON.parse(child.stdout); assert.equal(result.ok, true); return result.value;
}
const init = cli(['init', '--backend', values.backend]);
const examples = cli(['example', '--out', join(directory, 'examples')]);
const draft = cli(['draft', 'add', '--file', examples.files.note, '--artifact', examples.files.session, '--lines', '1-2', '--agent', 'synthetic-example'], init.credentials.agent);
const note = draft.candidate.revisions[0].content;
const server = await startHttpServer({ port: 0, dashboardDirectory: join(root, 'dist/dashboard') });
console.log(`Dashboard demo (${values.backend}); synthetic note, no model calls or publication.`);
console.log(`Open: ${server.url}`);
console.log(`Evaluation examples: ${examples.directory}`);
console.log(`Saved draft ${draft.candidate.candidateId}:\n${JSON.stringify(note, null, 2)}`);
let browser;
try {
  if (values.check) {
    browser = await chromium.launch();
    const page = await browser.newPage();
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto(server.url);
    await page.getByRole('navigation').getByRole('button', { name: 'Review', exact: true }).click();
    await page.getByText(note.title, { exact: true }).first().waitFor();
    await page.getByText(note.title, { exact: true }).first().click();
    await page.getByText(note.lesson, { exact: true }).waitFor();
    await page.screenshot({ path: join(directory, 'dashboard.png'), fullPage: true });
    assert.deepEqual(errors, []);
    assert.equal(cli(['status'], init.credentials.agent).head.releaseId, null);
    console.log(`Browser demo passed. Screenshot: ${join(directory, 'dashboard.png')}`);
  } else {
    console.log('Open Review to inspect/edit the note. Simulated evaluation cannot authorize publication. Press Ctrl+C to stop.');
    await new Promise(resolve => { process.once('SIGINT', resolve); process.once('SIGTERM', resolve); });
  }
} finally { await browser?.close(); await server.close(); }
console.log(`Memnote data: ${process.env.MEMNOTE_HOME}`);
