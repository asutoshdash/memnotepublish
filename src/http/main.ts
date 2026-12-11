#!/usr/bin/env node
import { createHmac, randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { WindowsEnrollment } from './windows-enrollment.js';
import { DashboardPairing } from './pairing.js';
import { DomainError, openWorkspace } from '../domain/index.js';
import { readFile, writeFile, rename } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { managedProjectDirectory } from '../project/location.js';
import { startHttpServer } from './index.js';
import { safeTransportFailure } from '../transports/common.js';

try {
  const { values } = parseArgs({ options: {
    workspace: { type: 'string' },
    project: { type: 'string' },
    port: { type: 'string', default: '43123' },
    'allow-origin': { type: 'string', multiple: true },
    dashboard: { type: 'string' },
    'dashboard-windows-confirm': { type: 'boolean' },
    'dashboard-credential-file': { type: 'string' },
    'hr-openai': { type: 'boolean' },
    'hr-openai-key-file': { type: 'string' },
    help: { type: 'boolean' },
  }, allowPositionals: false, strict: true });
  if (values.help) {
    process.stdout.write('memnote-http [--project ID] [--port PORT] [--dashboard dist/dashboard] [--allow-origin http://localhost:PORT] [--dashboard-credential-file FILE [--dashboard-windows-confirm]] [--hr-openai | --hr-openai-key-file FILE]\nLoopback only. Dashboard commands use the project reviewer. API commands require a bearer credential. Both require X-Memnote-Request: 1.\n');
  } else {
    if (values.workspace !== undefined && values.project !== undefined) throw new DomainError('invalid-input', 'Choose one project selector');
    const directory = values.workspace ?? managedProjectDirectory(values.project);
    if (!/^\d+$/.test(values.port)) throw new Error('Invalid port');
    const keyFile = values['hr-openai-key-file'];
    if (keyFile && values['hr-openai']) throw new Error('Select one OpenAI credential source');
    const key = keyFile ? (await readFile(keyFile, 'utf8')).trim() : values['hr-openai'] ? process.env.OPENAI_API_KEY?.trim() : undefined;
    if ((keyFile || values['hr-openai']) && !key) throw new Error('OpenAI credential missing');
    const credentialFile = values['dashboard-credential-file'];
    if (values['dashboard-windows-confirm'] && !credentialFile) throw new Error('Windows confirmation requires a configured dashboard credential');
    let pairing: DashboardPairing | undefined;
    let browserKey: Buffer | undefined;
    if (credentialFile) {
      if (!values.dashboard) throw new Error('Browser pairing requires the dashboard');
      const credential = (await readFile(credentialFile, 'utf8')).trim();
      const app = await openWorkspace(directory);
      try {
        const status = await app.execute(credential, { command: 'status' }) as { principal: { role: string } };
        if (values['dashboard-windows-confirm'] && status.principal.role !== 'reviewer') {
          throw new DomainError('forbidden', 'Windows confirmation requires a reviewer credential');
        }
      } finally { await app.close(); }
      browserKey = createHmac('sha256', credential).update(JSON.stringify(['memnote-dashboard-pair-v1', resolve(directory), values.port])).digest();
      pairing = new DashboardPairing(browserKey, credential);
    }
    const server = await startHttpServer({ ...(values.workspace !== undefined ? { workspace: directory } : values.project !== undefined ? { projectId: values.project } : {}), ...(pairing ? { pairing } : {}), ...(browserKey && values['dashboard-windows-confirm'] ? { windowsEnrollment: new WindowsEnrollment(browserKey) } : {}), ...(key ? { hrOpenAIKey: key } : {}), port: Number(values.port), allowedOrigins: values['allow-origin'] ?? [], ...(values.dashboard ? { dashboardDirectory: values.dashboard } : {}) });
    let launcher: string | undefined;
    if (browserKey) {
      launcher = join(resolve(directory), 'open-dashboard.html');
      const tmp = launcher + '.' + randomUUID() + '.tmp';
      const target = server.url + '/#memnote-pair=' + browserKey.toString('hex');
      try {
        await writeFile(tmp, '<!doctype html><meta name="referrer" content="no-referrer"><meta http-equiv="refresh" content="0;url=' + target + '"><title>Open Memnote</title><a href="' + target + '">Open Memnote</a>', {flag: 'wx', mode: 0o600});
        await rename(tmp, launcher);
      } catch (error) { await server.close(); throw error; }
    }
    process.stdout.write(`${JSON.stringify({ url: server.url, launcher })}\n`);
    const shutdown = () => { void server.close().catch(error => { process.stderr.write(`${JSON.stringify(safeTransportFailure(error))}\n`); process.exitCode = 1; }); };
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
  }
} catch (error) {
  process.stderr.write(`${JSON.stringify(safeTransportFailure(error))}\n`);
  process.exitCode = 1;
}
