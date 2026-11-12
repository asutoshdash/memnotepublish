#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { startHttpServer } from './index.js';
import { safeTransportFailure } from '../transports/common.js';

try {
  const { values } = parseArgs({ options: {
    workspace: { type: 'string', default: '.local/memory' },
    port: { type: 'string', default: '43123' },
    'allow-origin': { type: 'string', multiple: true },
    dashboard: { type: 'string' },
    help: { type: 'boolean' },
  }, allowPositionals: false, strict: true });
  if (values.help) {
    process.stdout.write('memnote-http [--workspace PATH] [--port PORT] [--dashboard dist/dashboard] [--allow-origin http://localhost:PORT]\nLoopback only. Every command requires a bearer credential and X-Memnote-Request: 1.\n');
  } else {
    if (!/^\d+$/.test(values.port)) throw new Error('Invalid port');
    const server = await startHttpServer({ workspace: values.workspace, port: Number(values.port), allowedOrigins: values['allow-origin'] ?? [], ...(values.dashboard ? { dashboardDirectory: values.dashboard } : {}) });
    process.stdout.write(`${JSON.stringify({ url: server.url })}\n`);
    const shutdown = () => { void server.close().catch(error => { process.stderr.write(`${JSON.stringify(safeTransportFailure(error))}\n`); process.exitCode = 1; }); };
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
  }
} catch (error) {
  process.stderr.write(`${JSON.stringify(safeTransportFailure(error))}\n`);
  process.exitCode = 1;
}
