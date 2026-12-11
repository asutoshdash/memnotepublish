import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { ensureManagedProject } from '../../dist/project/location.js';
import { startHttpServer } from '../../dist/http/index.js';

const directory = await mkdtemp(join(tmpdir(), 'memnote-browser-'));
process.env.XDG_DATA_HOME = directory;
const servers = [];
const metadata = {};
try {
  for (const backend of ['sqlite', 'git']) {
    const projectId = 'browser_fixture_' + backend;
    const store = await ensureManagedProject(projectId, { backend });
    const credentials = Object.fromEntries(['reviewer', 'agent'].map(role => [role, join(store, 'credentials', role + '.token')]));
    const server = await startHttpServer({ projectId, port: 0, dashboardDirectory: resolve('dist/dashboard') });
    servers.push(server);
    metadata[backend] = { projectId, credentials, url: server.url };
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
