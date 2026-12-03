import { randomBytes } from 'node:crypto';
import { DashboardPairing } from '../../dist/http/pairing.js';
import { readFile, mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { initializeWorkspace } from '../../dist/domain/index.js';
import { startHttpServer } from '../../dist/http/index.js';

const directory = await mkdtemp(join(tmpdir(), 'memnote-browser-'));
const servers = [];
const metadata = {};
try {
  for (const [index, backend] of ['sqlite', 'git'].entries()) {
    const workspace = join(directory, backend);
    const init = await initializeWorkspace(workspace, { projectId: 'browser_fixture', backend });
    const server = await startHttpServer({ workspace, port: 43124 + index, dashboardDirectory: resolve('dist/dashboard') });
    servers.push(server);
    metadata[backend] = { ...init, url: server.url };
  }
  const key = randomBytes(32);
  const { workspace, credentials } = metadata.sqlite;
  const pairing = new DashboardPairing(key, (await readFile(credentials.reviewer, 'utf8')).trim());
  const paired = await startHttpServer({ workspace, port: 0, dashboardDirectory: resolve('dist/dashboard'), pairing });
  servers.push(paired);
  metadata.paired = { url: paired.url, pairingKey: key.toString('hex') };
  await mkdir('.local', { recursive: true });
  await writeFile('.local/dashboard-e2e.json', JSON.stringify(metadata), { mode: 0o600 });
  console.log('Synthetic dashboard browser fixtures ready. No model evaluation.');
} catch (error) { await Promise.all(servers.map(server => server.close())); await rm(directory, { recursive: true, force: true }); throw error; }
let closing = false;
async function close() {
  if (closing) return; closing = true;
  await Promise.all(servers.map(server => server.close()));
  await rm(directory, { recursive: true, force: true });
  await rm('.local/dashboard-e2e.json', { force: true });
}
process.once('SIGINT', () => { void close(); });
process.once('SIGTERM', () => { void close(); });
