#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { captureNote, handleHook, proposedHooks, readBoundedFile } from './hooks.js';
import { safeTransportFailure } from '../../transports/common.js';

async function stdin(): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []; let bytes = 0;
    const timer = setTimeout(() => { process.stdin.destroy(); reject(new Error('Hook input timed out')); }, 2000);
    process.stdin.on('data', (chunk: Buffer) => { bytes += chunk.length; if (bytes > 1024 * 1024) { clearTimeout(timer); process.stdin.destroy(); reject(new Error('Hook input exceeds limit')); } else chunks.push(chunk); });
    process.stdin.on('end', () => { clearTimeout(timer); resolve(Buffer.concat(chunks).toString('utf8')); });
    process.stdin.on('error', () => { clearTimeout(timer); reject(new Error('Hook input unavailable')); });
  });
}
const command = process.argv[2];
try {
  const { values, positionals } = parseArgs({ args: process.argv.slice(3), options: { workspace: { type: 'string', default: '.local/memory' }, 'credential-file': { type: 'string' }, context: { type: 'string', multiple: true }, query: { type: 'string' }, session: { type: 'string' }, turn: { type: 'string' }, note: { type: 'string' } }, allowPositionals: false, strict: true });
  void positionals;
  if (!command || ['--help', 'help'].includes(command)) {
    process.stdout.write('memnote-codex hooks-config|hook|capture --workspace PATH --credential-file AGENT_TOKEN_PATH\nCapture requires --session ID --turn ID --note JSON_FILE. Hook reads a documented Codex event from stdin.\nHook config is printed only: review and trust through Codex /hooks before use. No real model runs are implicit.\n');
  } else {
    const credentialFile = values['credential-file'] ?? process.env.MEMNOTE_CREDENTIAL_FILE;
    if (!credentialFile) throw new Error('Agent credential file required');
    const options = { workspace: values.workspace, credentialFile, ...(values.context ? { context: values.context } : {}), ...(values.query ? { query: values.query } : {}) };
    if (command === 'hooks-config') process.stdout.write(JSON.stringify(proposedHooks(options, process.execPath, fileURLToPath(import.meta.url)), null, 2) + '\n');
    else if (command === 'hook') process.stdout.write(JSON.stringify(await handleHook(options, JSON.parse(await stdin()))) + '\n');
    else if (command === 'capture') {
      if (!values.session || !values.turn || !values.note) throw new Error('Capture requires session, turn and note');
      process.stdout.write(JSON.stringify({ ok: true, value: await captureNote(options, values.session, values.turn, JSON.parse(await readBoundedFile(values.note))) }) + '\n');
    } else throw new Error('Unknown adapter command');
  }
} catch (error) {
  if (command === 'hook') {
    process.stdout.write('{"systemMessage":"Memory hook unavailable; continue the primary task. Inspect adapter configuration."}\n');
    process.stderr.write('Memory hook failed safely.\n');
  } else { process.stderr.write(JSON.stringify(safeTransportFailure(error)) + '\n'); process.exitCode = 1; }
}
