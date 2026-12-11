#!/usr/bin/env node
import { managedProjectDirectory, projectCredentialFile } from '../project/location.js';
import { parseArgs } from 'node:util';
import { serveStdio, StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { createMemoryMcpServer } from './index.js';
import { MAX_TRANSPORT_BYTES } from '../transports/common.js';

async function main(): Promise<void> {
  const { values } = parseArgs({ options: {
    workspace: { type: 'string' },
    project: { type: 'string' },
    'credential-file': { type: 'string' },
    help: { type: 'boolean', short: 'h' },
  }, allowPositionals: false, strict: true });
  if (values.help) {
    process.stderr.write('Usage: memnote-mcp [--project ID] [--credential-file PATH]\nUses the project agent credential by default. MEMNOTE_CREDENTIAL_FILE supplies an override. Stdout is reserved for MCP.\n');
    return;
  }
  if (values.workspace !== undefined && values.project !== undefined) throw new Error('Choose one project selector');
  const directory = values.workspace ?? managedProjectDirectory(values.project);
  const credentialFile = values['credential-file'] ?? process.env.MEMNOTE_CREDENTIAL_FILE ?? (values.workspace === undefined ? projectCredentialFile(directory, 'agent') : undefined);
  if (!credentialFile) throw new Error('Credential file required');
  const adapter = await createMemoryMcpServer({ workspace: directory, credentialFile });
  const transport = new StdioServerTransport(process.stdin, process.stdout, { maxBufferSize: MAX_TRANSPORT_BYTES });
  const handle = serveStdio(() => adapter.createServer(), {
    transport,
    onerror: () => { process.stderr.write('MCP transport error.\n'); },
  });
  let shutdownPromise: Promise<void> | undefined;
  function shutdown(): Promise<void> {
    shutdownPromise ??= (async () => {
      await handle.close();
      await adapter.close();
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
      process.stdin.pause();
    })();
    return shutdownPromise;
  }
  function stop(): void { void shutdown().catch(() => { process.exitCode = 1; process.stderr.write('MCP shutdown failed.\n'); }); }
  // serveStdio owns the transport callbacks. Preserve its lifecycle callback while
  // adding domain cleanup, including EOF and SDK buffer-limit termination.
  const onclose = transport.onclose;
  transport.onclose = () => { onclose?.(); stop(); };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  process.stderr.write('Memory MCP ready.\n');
}

void main().catch(() => {
  process.stderr.write('Memory MCP could not start. Check the project and agent credential configuration.\n');
  process.exitCode = 1;
});
