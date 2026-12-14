import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { closeSync, openSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { checkRenewal } from './check.mjs';

const desk = dirname(fileURLToPath(import.meta.url));
const outputSchema = {
  type: 'object', additionalProperties: false, required: ['decision', 'reason'],
  properties: { decision: { enum: ['renew', 'decline'] }, reason: { enum: ['eligible', 'active_hold', 'renewal_limit'] } },
};
const commands = {
  begin: ['case', 'runs'],
  finish: ['runs', 'run', 'reply', 'origin'],
  propose: ['runs', 'run', 'lesson', 'credential-file', 'memnote-cli'],
};
const hash = value => createHash('sha256').update(value).digest('hex');
const load = path => JSON.parse(readFileSync(path, 'utf8'));
const save = (path, data) => writeFileSync(path, JSON.stringify(data, null, 2) + '\n', { mode: 0o600, flag: 'wx', flush: true });

function installOnce(directory, name, value, write = save) {
  const temporary = join(directory, '.' + randomUUID());
  write(temporary, value);
  try { linkSync(temporary, join(directory, name)); return true; }
  catch (error) { if (error.code === 'EEXIST') return false; throw error; }
  finally { rmSync(temporary); }
}

function begin(args) {
  const caseText = readFileSync(args.case, 'utf8');
  const record = JSON.parse(caseText);
  if (typeof record.question !== 'string' || !record.question.trim()) throw new Error('Case needs a question.');
  checkRenewal(record.loan);
  const { readerId, bookTitle, renewalsRemaining, holds } = record.loan;
  const loan = { readerId, bookTitle, renewalsRemaining, holds: holds.map(({ readerId, status }) => ({ readerId, status })) };
  const git = (...options) => execFileSync('git', ['-C', desk, ...options], { encoding: 'utf8' });
  const repo = realpathSync(git('rev-parse', '--show-toplevel').trim());
  const policyRevision = git('rev-parse', 'HEAD').trim();
  const prefix = git('rev-parse', '--show-prefix').trim();
  const committedFile = name => git('show', policyRevision + ':' + prefix + name);
  const policy = committedFile('POLICY.md');
  const checker = committedFile('check.mjs');
  if (policy !== readFileSync(join(desk, 'POLICY.md'), 'utf8') || checker !== readFileSync(join(desk, 'check.mjs'), 'utf8')) {
    throw new Error('Commit the example policy and checker before capturing a run.');
  }
  mkdirSync(args.runs, { mode: 0o700, recursive: true });
  const runs = realpathSync(args.runs);
  const where = relative(repo, runs);
  if (where !== '..' && !where.startsWith('..' + sep)) throw new Error('Choose a private runs directory outside the example repository.');
  const runId = 'run_' + randomUUID();
  const agentInput = { question: record.question, loan, policy, outputSchema };
  const staging = mkdtempSync(join(runs, '.begin-'));
  try {
    save(join(staging, 'start.json'), { runId, startedAt: new Date().toISOString(), policyRevision, policyDigest: hash(policy),
      checkerDigest: hash(checker), caseDigest: hash(caseText), caseText, agentInput });
    renameSync(staging, join(runs, runId));
  } finally { rmSync(staging, { recursive: true, force: true }); }
  return { runId, agentInput };
}

function runDirectory(args) {
  if (!/^run_[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(args.run)) throw new Error('Invalid run ID.');
  return join(resolve(args.runs), args.run);
}

function sessionArtifact(directory, start, result) {
  // A control character can occupy six characters in the JSON-quoted passage.
  // Bound the excerpt before quoting and keep complete Unicode code points.
  const characterLimit = 1024;
  const prefix = result.rawReply.slice(0, 2 * characterLimit);
  const excerpt = Array.from(prefix).slice(0, characterLimit).join('');
  const replyLine = excerpt.length < result.rawReply.length
    ? 'Agent reply excerpt (' + result.origin + ', full reply SHA-256 ' + hash(result.rawReply) + '): ' + JSON.stringify(excerpt)
    : 'Agent reply (' + result.origin + '): ' + JSON.stringify(result.rawReply);
  const lines = [
    'Run ' + start.runId + ' at policy revision ' + start.policyRevision,
    'Reader: ' + JSON.stringify(start.agentInput.question),
    'Loan: ' + JSON.stringify(start.agentInput.loan),
    replyLine,
    'Checker expectation: ' + JSON.stringify(result.expected),
    'Checker outcome: ' + result.outcome,
  ];
  const text = lines.join('\n') + '\n';
  const path = join(directory, 'session.md');
  installOnce(directory, 'session.md', text, (file, value) => writeFileSync(file, value, { mode: 0o600, flag: 'wx', flush: true }));
  if (readFileSync(path, 'utf8') !== text) throw new Error('The session artifact differs from the recorded run.');
  return { path, filename: 'session.md', startLine: 1, endLine: lines.length, digest: hash(text), passage: lines.join('\n') };
}

function finish(args) {
  if (!['scripted-fixture', 'agent-reported'].includes(args.origin)) throw new Error('Unknown reply origin.');
  const directory = runDirectory(args);
  const start = load(join(directory, 'start.json'));
  if (start.runId !== args.run) throw new Error('Run identity mismatch.');
  const rawReply = readFileSync(args.reply, 'utf8');
  function recordedReply() {
    const existing = load(join(directory, 'result.json'));
    if (existing.rawReply !== rawReply || existing.origin !== args.origin) throw new Error('This run already has a different recorded reply.');
    sessionArtifact(directory, start, existing);
    return existing;
  }
  try { return recordedReply(); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (hash(readFileSync(join(desk, 'check.mjs'))) !== start.checkerDigest) throw new Error('Run checker version changed.');
  let actual = null;
  try { actual = JSON.parse(rawReply); } catch { /* Preserve non-JSON model replies as mismatches. */ }
  const expected = checkRenewal(start.agentInput.loan);
  const result = { runId: args.run, recordedAt: new Date().toISOString(), origin: args.origin, rawReply, actual, expected,
    outcome: isDeepStrictEqual(actual, expected) ? 'correct' : 'mismatch' };
  installOnce(directory, 'result.json', result);
  return recordedReply();
}

function lessonFields(lesson) {
  if (!lesson || typeof lesson !== 'object' || Array.isArray(lesson)) throw new Error('Lesson must be an object.');
  const text = value => typeof value === 'string' && value.trim() && value.length <= 32000;
  const labels = key => {
    if (lesson[key] === undefined) return [];
    if (!Array.isArray(lesson[key]) || lesson[key].length > 100 || !lesson[key].every(text)) throw new Error('Invalid ' + key);
    return lesson[key];
  };
  if (![lesson.title, lesson.lesson, lesson.scope].every(text)) throw new Error('Lesson needs a title, lesson and scope.');
  return { title: lesson.title, lesson: lesson.lesson, scope: lesson.scope, prerequisites: labels('prerequisites'), exceptions: labels('exceptions') };
}

function optionalRecord(path) {
  try { return load(path); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

function propose(args) {
  const directory = runDirectory(args);
  const fd = openSync(join(directory, 'proposal.lock'), 'a', 0o600);
  try {
    // Linux flock locks the shared open file description. Inheriting the same fd in the
    // Memnote child protects an in-flight submission even if the desk process exits.
    execFileSync('flock', ['-x', '-w', '10', '3'], { stdio: ['ignore', 'pipe', 'pipe', fd] });
    return proposeLocked(args, directory, fd);
  } finally { closeSync(fd); }
}

function proposeLocked(args, directory, fd) {
  const start = load(join(directory, 'start.json'));
  const result = load(join(directory, 'result.json'));
  if (start.runId !== args.run || result.runId !== args.run) throw new Error('Run identity mismatch.');
  const supplied = load(args.lesson);
  const lesson = lessonFields(supplied);
  const identity = supplied.drafter;
  const drafter = identity && { kind: identity.kind, name: typeof identity.name === 'string' ? identity.name.trim() : '' };
  if (drafter && (!['model', 'agent'].includes(drafter.kind) || !drafter.name || drafter.name.length > 256)) throw new Error('Invalid drafter identity.');
  const { path: artifactFile, ...artifact } = sessionArtifact(directory, start, result);
  const sessionEvidence = { source: { kind: 'artifact', sessionId: args.run, ...artifact }, drafter };

  const cli = (...options) => JSON.parse(execFileSync(process.execPath, [resolve(args['memnote-cli']), ...options,
    '--credential-file', resolve(args['credential-file']), '--json'],
    { stdio: ['ignore', 'pipe', 'pipe', fd], encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })).value;
  const noteId = 'maple_' + args.run;
  const source = 'maple-library-desk/' + args.run;
  const experience = JSON.stringify({ origin: result.origin, question: start.agentInput.question, loan: start.agentInput.loan,
    reply: result.rawReply.slice(0, 4096), replyTruncated: result.rawReply.length > 4096, replyDigest: hash(result.rawReply), expected: result.expected, outcome: result.outcome,
    caseDigest: start.caseDigest, policyRevision: start.policyRevision, policyDigest: start.policyDigest });
  const status = cli('status');
  if (status.principal.role !== 'agent') throw new Error('Use the agent credential to propose this draft.');
  const intentPath = join(directory, 'proposal-intent.json');
  const previous = optionalRecord(intentPath);
  const agent = status.principal.subject;
  // Early receipts recorded the credential's storage directory. The next format
  // recorded the principal and a namespace. Compare those intents in place.
  let target = { agent };
  if (previous?.workspace) {
    const store = dirname(dirname(realpathSync(args['credential-file'])));
    if (previous.workspace !== store) throw new Error('Recover the original proposal with its original credential.');
    target = { workspace: store };
  } else if (previous?.projectId) {
    target = { projectId: previous.projectId, agent };
  }
  if (previous?.agent && previous.agent !== agent) throw new Error('Recover the original proposal with its original credential.');
  const intent = { runId: args.run, ...target, ...(drafter && { drafter, artifactDigest: artifact.digest }), lessonDigest: hash(JSON.stringify(lesson)), resultDigest: hash(JSON.stringify(result)) };
  const receipt = optionalRecord(join(directory, 'proposal.json'));
  if (receipt) {
    if (!isDeepStrictEqual(previous, intent)) throw new Error('A different proposal was already submitted for this run.');
    const { candidate } = cli('draft', 'show', '--candidate', receipt.candidateId);
    if (previous.projectId && previous.projectId !== candidate.projectId) throw new Error('The saved receipt belongs to a different installation.');
    return receipt;
  }
  const candidates = cli('draft', 'list').map(record => record.candidate)
    .filter(candidate => candidate.revisions.some(({ content }) => content.noteId === noteId));
  let submitted;
  if (candidates.length) {
    if (!isDeepStrictEqual(previous, intent) || candidates.length !== 1) throw new Error('A different proposal or ambiguous draft already exists for this run.');
    submitted = candidates[0];
    const revision = submitted.revisions.find(({ content }) => content.noteId === noteId);
    const { content } = revision;
    const [evidence] = content.evidence;
    const expectedScope = { scope: lesson.scope.trim(), prerequisites: lesson.prerequisites.map(s => s.trim()), exceptions: lesson.exceptions.map(s => s.trim()) };
    if (submitted.version !== 1 || revision.author !== status.principal.subject || (previous.projectId && previous.projectId !== submitted.projectId)
        || (drafter && !isDeepStrictEqual(content.sessionEvidence, sessionEvidence))
        || content.kind !== 'lesson' || content.title !== lesson.title.trim() || content.lesson !== lesson.lesson.trim()
        || content.experience !== experience || !isDeepStrictEqual(content.applicability, expectedScope) || content.expiresAt !== null
        || content.evidence.length !== 1 || evidence.sourceRunId !== args.run || evidence.source !== source
        || evidence.verification !== 'unverified' || evidence.digest !== hash(JSON.stringify(experience))) {
      throw new Error('The recorded draft differs from the original version or submitted content. Inspect it before proposing another lesson.');
    }
  } else {
    // No matching note exists and this process owns the lock. A previous crash or
    // validation error before creation may be retried with corrected inputs.
    if (!drafter) throw new Error('Specify drafter.kind (agent or model) and drafter.name in the lesson file.');
    const temporary = join(directory, '.' + randomUUID());
    // A new submission after a previous failed attempt gets the current binding.
    save(temporary, { runId: intent.runId, agent, drafter, artifactDigest: artifact.digest, lessonDigest: intent.lessonDigest, resultDigest: intent.resultDigest });
    try { renameSync(temporary, intentPath); } finally { rmSync(temporary, { force: true }); }
    const draft = cli('note', 'add', '--note-id', noteId, '--title', lesson.title, '--lesson', lesson.lesson, '--scope', lesson.scope,
      '--artifact', artifactFile, '--lines', '1-' + artifact.endLine, '--session', args.run, drafter.kind === 'model' ? '--draft-model' : '--agent', drafter.name,
      '--experience', experience, '--source', source, '--source-run', args.run,
      ...lesson.prerequisites.flatMap(label => ['--prerequisite', label]), ...lesson.exceptions.flatMap(label => ['--exception', label]));
    submitted = draft.candidate;
  }
  const restored = { runId: args.run, candidateId: submitted.candidateId, version: submitted.version };
  installOnce(directory, 'proposal.json', restored);
  return restored;
}

try {
  const [command, ...argv] = process.argv.slice(2);
  if (!Object.hasOwn(commands, command)) throw new Error('Usage: node desk.mjs begin|finish|propose [options]');
  const required = commands[command];
  const { values } = parseArgs({ args: argv, options: Object.fromEntries(required.map(key => [key, { type: 'string' }])) });
  if (required.some(key => !values[key])) throw new Error('Required options: ' + required.map(key => '--' + key).join(' '));
  const result = { begin, finish, propose }[command](values);
  console.log(JSON.stringify(result));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
