import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const template = join(root, 'examples/maple-library-desk');
const cli = join(root, 'dist/cli/main.js');
const { values } = parseArgs({ options: { backend: { type: 'string', default: 'sqlite' } } });
if (!['sqlite', 'git'].includes(values.backend)) throw new Error('Choose --backend sqlite or --backend git.');

const local = join(root, '.local');
await mkdir(local, { recursive: true, mode: 0o700 });
const directory = await mkdtemp(join(local, 'maple-library-'));
const repository = join(directory, 'maple-library-desk');
process.env.MEMNOTE_HOME = join(directory, 'memnote');
const runs = join(directory, 'runs');
const desk = join(repository, 'desk.mjs');

function run(command, args, input) {
  return execFileSync(command, args, { cwd: repository, encoding: 'utf8', input,
    stdio: ['pipe', 'pipe', 'inherit'], timeout: 30_000 });
}
function json(script, args, input) {
  return JSON.parse(run(process.execPath, [script, ...args], input));
}

console.log('Private demo directory:', directory);
await mkdir(repository, { mode: 0o700 });
const files = ['POLICY.md', 'check.mjs', 'check.test.mjs', 'desk.mjs', 'cases'];
for (const file of files) await cp(join(template, file), join(repository, file), { recursive: true });
run('git', ['init', '-q']);
run('git', ['add', '--', ...files]);
run('git', ['-c', 'user.name=Maple Street Library Demo', '-c', 'user.email=maple@example.invalid',
  '-c', 'commit.gpgSign=false', 'commit', '-qm', 'Add circulation policy, development cases and checker']);
run(process.execPath, ['--test', 'check.test.mjs']);

const provision = json(cli, ['setup', '--repo', repository,
  '--backend', values.backend, '--context', 'print-book-renewals', '--json']).value;
const started = json(desk, ['begin', '--case', 'cases/cancelled-hold.json', '--runs', runs]);

// This intentionally flawed scripted desk agent mistakes a cancelled hold for an active one.
const loan = started.agentInput.loan;
let reply = { decision: 'renew', reason: 'eligible' };
if (loan.holds.some(hold => hold.readerId !== loan.readerId)) {
  reply = { decision: 'decline', reason: 'active_hold' };
} else if (loan.renewalsRemaining === 0) {
  reply = { decision: 'decline', reason: 'renewal_limit' };
}
const replyFile = join(directory, 'scripted-reply.json');
await writeFile(replyFile, JSON.stringify(reply), { flag: 'wx', mode: 0o600 });
const finished = json(desk, ['finish', '--runs', runs, '--run', started.runId,
  '--reply', replyFile, '--origin', 'scripted-fixture']);
console.log('Scripted desk answer:', reply);
console.log('Reference checker:', finished.expected);
if (finished.outcome !== 'mismatch') throw new Error('The cancelled-hold development case did not reproduce the scripted mistake.');

const lessonFile = join(directory, 'proposed-lesson.json');
await writeFile(lessonFile, JSON.stringify({
  drafter: { kind: 'agent', name: 'maple-scripted-proposer' },
  title: 'Check whether the hold is still active',
  lesson: 'A cancelled hold from another reader clears that reason for refusal. Check remaining renewals before renewing the print book.',
  scope: 'print-book-renewals', prerequisites: ['Current loan and hold records are available.'],
  exceptions: ['An active hold from another reader blocks renewal.', 'A borrower with no renewals left must return the book.'],
}), { flag: 'wx', mode: 0o600 });
const proposed = json(desk, ['propose', '--runs', runs, '--run', started.runId, '--lesson', lessonFile,
  '--credential-file', provision.credentials.agent, '--memnote-cli', cli]);
const draft = json(cli, ['draft', 'show', '--credential-file', provision.credentials.reviewer,
  '--candidate', proposed.candidateId, '--json']).value;
if (draft.status !== 'draft' || !draft.candidate.revisions.some(revision =>
  revision.content.sessionEvidence?.source.sessionId === started.runId && revision.content.sessionEvidence.drafter.name === 'maple-scripted-proposer' &&
  revision.content.evidence.some(evidence => evidence.sourceRunId === started.runId))) {
  throw new Error('Reviewer readback failed to find the source-linked draft.');
}
console.log('Recorded development run:', started.runId);
console.log('Memnote data:', process.env.MEMNOTE_HOME);
console.log('Agent credential file:', provision.credentials.agent);
console.log('Reviewer credential file:', provision.credentials.reviewer);
console.log('Set MEMNOTE_HOME to the data directory above, then run npm run dashboard.');
console.log('Reviewable draft:', proposed.candidateId);
console.log('Lesson:', draft.candidate.revisions[0].content.lesson);
console.log('This offline example uses a scripted agent. A qualifying evaluation and an explicit publish request are required to release the draft.');
