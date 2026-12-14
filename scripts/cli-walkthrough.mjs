import { captureSessionSource } from '../dist/contracts/index.js';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
if (args.length && (args.length !== 2 || args[0] !== '--backend' || !['sqlite', 'git'].includes(args[1]))) {
  console.error('Usage: npm run demo:cli -- [--backend sqlite|git]');
  process.exit(1);
}
const backend = args[1] ?? 'sqlite';
mkdirSync(join(root, '.local'), { recursive: true });
const demo = mkdtempSync(join(root, '.local', `cli-walkthrough-${backend}-`));
process.env.MEMNOTE_HOME = join(demo, 'memnote');
const examples = join(demo, 'examples');
const entry = join(root, 'dist/cli/main.js');

function call(command, credential, expectedError) {
  const argv = [entry, ...command, '--json', ...(credential ? ['--credential-file', credential] : [])];
  const child = spawnSync(process.execPath, argv, { cwd: root, encoding: 'utf8', timeout: 30000 });
  if (child.error) throw child.error;
  const output = child.status === 0 ? child.stdout : child.stderr;
  let result;
  try { result = JSON.parse(output); } catch { throw new Error(`CLI returned an invalid response for ${command.join(' ')}: ${output}`); }
  if (expectedError) {
    if (child.status === 0 || result.ok !== false || result.error?.code !== expectedError) throw new Error(`Expected ${expectedError}, received ${output}`);
    return result.error;
  }
  if (child.status !== 0 || !result.ok) throw new Error(`CLI command failed: ${output}`);
  return result.value;
}
function check(condition, message) { if (!condition) throw new Error(message); }
function show(label, value) { console.log(`\n${label}\n${JSON.stringify(value, null, 2)}`); }
function shellQuote(value) { return "'" + String(value).replaceAll("'", "'\\''") + "'"; }
function showDraft(record, noteId, expectedNote) {
  const revision = record.candidate.revisions.find(item => item.content.noteId === noteId);
  check(revision && isDeepStrictEqual(revision.content, expectedNote), 'Saved note differs from the submitted content');
  show(`Saved draft ${record.candidate.candidateId} — version ${record.candidate.version}, status: ${record.status}`, revision.content);
}

console.log(`CLI walkthrough (${backend}); synthetic examples, no model calls or publication.`);
try {
  const init = call(['init', '--backend', backend]);
  const agent = init.credentials.agent;
  const reviewer = init.credentials.reviewer;
  console.log(`1. Initialized Memnote at ${process.env.MEMNOTE_HOME}`);
  call(['example', '--out', examples]);
  const sourceFile = join(examples, 'note.json');
  const originalNote = JSON.parse(readFileSync(sourceFile, 'utf8'));
  show('Example note (built-in sample, not AI-generated)', originalNote);
  console.log(`Source file: ${sourceFile}`);
  const submitted = call(['draft', 'add', '--file', join(examples, 'note.json'), '--artifact', join(examples, 'session.md'), '--lines', '1-2', '--agent', 'synthetic-example'], agent);
  originalNote.sessionEvidence = { source: captureSessionSource({ kind: 'artifact', filename: 'session.md', text: readFileSync(join(examples, 'session.md'), 'utf8'), startLine: 1, endLine: 2 }), drafter: { kind: 'agent', name: 'synthetic-example' } };
  const id = submitted.candidate.candidateId;
  const version = String(submitted.candidate.version);
  console.log(`2. Agent created draft ${id}, version ${version}.`);
  const saved = call(['draft', 'show', '--candidate', id], reviewer);
  showDraft(saved, originalNote.noteId, originalNote);
  const roleError = call(['publish', '--candidate', id, '--version', version, '--request', 'role_check'], agent, 'forbidden');
  console.log('3. Agent publication request was denied.');
  show('Permission check', roleError);
  call(['evaluation', 'plan', '--candidate', id, '--version', version, '--suite', join(examples, 'suite.json'), '--runner', join(examples, 'runner.json'), '--simulated'], reviewer);
  const report = call(['evaluation', 'simulate', '--candidate', id, '--version', version], reviewer);
  check(report.eligibleForApproval === false, 'Simulated evidence unexpectedly eligible');
  console.log(`4. Simulated evaluation: ${report.quality}; eligible for publication: false.`);
  show('Evaluation summary', { quality: report.quality, pairedTaskInterval: report.pairedTaskInterval, newCriticalRegressions: report.newCriticalRegressions, costDeltaUsd: report.costDeltaUsd, eligibleForApproval: report.eligibleForApproval, reasons: report.reasons });
  const evidenceError = call(['publish', '--candidate', id, '--version', version, '--request', 'evidence_check'], reviewer, 'evidence-insufficient');
  console.log('5. Publication blocked by the evidence gate; no release published.');
  show('Approval result', evidenceError);
  const note = structuredClone(originalNote);
  note.lesson += ' Keep the applicability conditions with this lesson.';
  const editedFile = join(examples, 'edited-note.json');
  writeFileSync(editedFile, JSON.stringify(note, null, 2) + '\n');
  const edited = call(['draft', 'edit', '--candidate', id, '--version', version, '--file', editedFile], agent);
  check(edited.candidate.version === Number(version) + 1 && edited.plan === null && edited.report === null && edited.approval === null, 'Editing did not invalidate evaluation and approval');
  console.log(`6. Edited draft to version ${edited.candidate.version}; previous evaluation invalidated.`);
  show('Lesson change', { before: originalNote.lesson, after: note.lesson });
  const savedEdit = call(['draft', 'show', '--candidate', id], reviewer);
  showDraft(savedEdit, note.noteId, note);
  check(savedEdit.plan === null && savedEdit.report === null && savedEdit.approval === null, 'Invalidated review state was not persisted');
  show('Review state after edit', { plan: savedEdit.plan, report: savedEdit.report, approval: savedEdit.approval });
  call(['draft', 'reject', '--candidate', id, '--version', String(edited.candidate.version), '--reason', 'End of synthetic walkthrough'], reviewer);
  const finalDraft = call(['draft', 'show', '--candidate', id], reviewer);
  check(finalDraft.status === 'rejected', 'Rejection was not persisted');
  show('Final draft review', { candidateId: id, version: finalDraft.candidate.version, status: finalDraft.status, rejection: finalDraft.rejection });
  const session = call(['session', 'start', '--session', 'demo_session'], agent);
  check(session.releaseId === null, 'Unexpected published memory in walkthrough');
  const status = call(['status'], agent);
  check(status.head.releaseId === null, 'Unexpected active release');
  const retrieved = call(['retrieve', '--session', 'demo_session', '--query', 'fixture', '--context', 'repository-tests', '--budget', '2000'], agent);
  check(retrieved.releaseId === null && retrieved.notes.length === 0, 'Unpublished content was retrieved');
  const traces = call(['traces', '--session', 'demo_session'], agent);
  check(Array.isArray(traces) && traces.length > 0, 'Session trace missing');
  console.log('7. Reviewer rejected the draft. New session retrieves no unapproved notes; its pin is traced.');
  show('Session pin', session);
  show('Retrieval result (empty because the note was never published)', retrieved);
  show('Session traces', traces);
  console.log(`\nWalkthrough passed. Files remain at ${demo}`);
  console.log('Inspect the saved draft and release status:');
  console.log(`MEMNOTE_HOME=${shellQuote(process.env.MEMNOTE_HOME)} node ${shellQuote(entry)} draft show --candidate ${shellQuote(id)} --credential-file ${shellQuote(reviewer)}`);
  console.log(`MEMNOTE_HOME=${shellQuote(process.env.MEMNOTE_HOME)} node ${shellQuote(entry)} status --credential-file ${shellQuote(agent)}`);
  console.log(`Original note: ${sourceFile}`);
  console.log(`Edited note: ${editedFile}`);
  console.log('This verifies the CLI and safety gates, not model improvement. Real evaluation, publication and rollback steps are documented in docs/cli-walkthrough.md.');
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Walkthrough failed');
  console.error(`Example files retained for inspection: ${demo}`);
  process.exitCode = 1;
}
