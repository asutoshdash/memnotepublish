import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { initializeWorkspace } from '../../dist/domain/index.js';
import { startHttpServer } from '../../dist/http/index.js';

const directory = await mkdtemp(join(tmpdir(), 'memnote-browser-'));
const servers = [];
const metadata = {};
try {
  for (const backend of ['sqlite', 'git']) {
    const store = join(directory, backend);
    const { credentials } = await initializeWorkspace(store, { projectId: 'default', backend });
    const server = await startHttpServer({ workspace: store, port: 0, dashboardDirectory: resolve('dist/dashboard') });
    servers.push(server);
    metadata[backend] = { credentials, url: server.url };
  }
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
