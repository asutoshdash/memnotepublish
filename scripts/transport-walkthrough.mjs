import assert from 'node:assert/strict';
import { captureSessionSource } from '../dist/contracts/index.js';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { startHttpServer } from '../dist/http/index.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { values } = parseArgs({ options: { backend: { type: 'string', default: 'sqlite' }, directory: { type: 'string' } } });
assert.ok(['sqlite', 'git'].includes(values.backend), 'Backend must be sqlite or git');
mkdirSync(join(root, '.local'), { recursive: true });
const directory = values.directory ? resolve(values.directory) : mkdtempSync(join(root, '.local', `transports-${values.backend}-`));
process.env.MEMNOTE_HOME = join(directory, 'memnote');
const examples = join(directory, 'examples');
const cliEntry = join(root, 'dist/cli/main.js');
function cli(args, credential) {
  const child = spawnSync(process.execPath, [cliEntry, ...args, '--json', ...(credential ? ['--credential-file', credential] : [])], { encoding: 'utf8', timeout: 30000 });
  if (child.error) throw child.error;
  assert.equal(child.status, 0, `CLI failed: ${child.stderr}`);
  const result = JSON.parse(child.stdout);
  assert.equal(result.ok, true);
  return result.value;
}
function show(label, value) { console.log(`\n${label}\n${JSON.stringify(value, null, 2)}`); }
let server;
let client;
let transport;
try {
  console.log(`CLI + HTTP + MCP walkthrough (${values.backend}); synthetic note, no model calls or publication.`);
  const init = cli(['init', '--backend', values.backend]);
  cli(['example', '--out', examples]);
  const note = JSON.parse(readFileSync(join(examples, 'note.json'), 'utf8'));
  const draft = cli(['draft', 'add', '--file', join(examples, 'note.json'), '--artifact', join(examples, 'session.md'), '--lines', '1-2', '--agent', 'synthetic-example'], init.credentials.agent);
  note.sessionEvidence = { source: captureSessionSource({ kind: 'artifact', filename: 'session.md', text: readFileSync(join(examples, 'session.md'), 'utf8'), startLine: 1, endLine: 2 }), drafter: { kind: 'agent', name: 'synthetic-example' } };
  const candidateId = draft.candidate.candidateId;
  show('1. Note submitted through CLI', note);
  server = await startHttpServer({ port: 0 });
  const agentToken = readFileSync(init.credentials.agent, 'utf8').trim();
  const reviewerToken = readFileSync(init.credentials.reviewer, 'utf8').trim();
  async function http(command, token = agentToken) {
    const response = await fetch(`${server.url}/v1/commands`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-Memnote-Request': '1' },
      body: JSON.stringify(command), signal: AbortSignal.timeout(15000),
    });
    return { status: response.status, result: await response.json() };
  }
  const read = await http({ command: 'draft.show', candidateId });
  assert.equal(read.status, 200);
  assert.deepEqual(read.result.value.candidate.revisions[0].content, note);
  console.log('2. HTTP returned the same persisted note.');
  const denied = await http({ command: 'publish', candidateId, expectedVersion: 1, requestId: 'role_check' });
  assert.equal(denied.status, 403);
  assert.equal(denied.result.error.code, 'forbidden');
  show('Agent approval denied over HTTP', denied.result);

  const storageEnv = { MEMNOTE_HOME: process.env.MEMNOTE_HOME };
  transport = new StdioClientTransport({ env: storageEnv, command: process.execPath, args: [join(root, 'dist/mcp/main.js'), '--credential-file', init.credentials.agent], stderr: 'pipe' });
  // Drain diagnostics without printing private paths or credentials.
  transport.stderr?.on('data', () => {});
  client = new Client({ name: 'memnote-walkthrough', version: '0.1.0' });
  await client.connect(transport);
  const listed = await client.listTools();
  const names = listed.tools.map(tool => tool.name);
  assert.ok(names.includes('memory_draft_edit'));
  assert.ok(!names.some(name => /approve|publish|rollback|evaluation/.test(name)));
  show('3. MCP exposes agent tools only', names);
  const editedNote = { ...note, lesson: `${note.lesson} Preserve applicability when sharing this lesson across interfaces.` };
  const edit = await client.callTool({ name: 'memory_draft_edit', arguments: { candidateId, expectedVersion: 1, content: editedNote } });
  assert.ok(!edit.isError, 'MCP edit failed');
  const saved = cli(['draft', 'show', '--candidate', candidateId], init.credentials.reviewer);
  assert.equal(saved.candidate.version, 2);
  assert.deepEqual(saved.candidate.revisions[0].content, editedNote);
  show('4. Actual saved note after MCP edit, read back through CLI', saved.candidate.revisions[0].content);
  const blocked = await http({ command: 'publish', candidateId, expectedVersion: 2, requestId: 'evidence_check' }, reviewerToken);
  assert.equal(blocked.result.error.code, 'evidence-insufficient');
  show('5. Publication blocked without qualifying evidence', blocked.result);
  const status = cli(['status'], init.credentials.agent);
  assert.equal(status.head.releaseId, null);
  console.log(`\nWalkthrough passed. Memnote data: ${process.env.MEMNOTE_HOME}`);
  console.log(`Candidate: ${candidateId}; version: 2; no release published.`);
  console.log('Inspect using memnote draft show with the candidate and credential file above with MEMNOTE_HOME set to the directory shown.');
  console.log(`Reviewer credential file: ${init.credentials.reviewer}`);
} finally {
  await client?.close();
  await transport?.close();
  await server?.close();
}
