import { createHash } from 'node:crypto';
import Database from 'better-sqlite3';
import { execFile, spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, expect, it } from 'vitest';

const cli = resolve('dist/cli/main.js');
const cleanups: string[] = [];
afterEach(() => { for (const dir of cleanups.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function execute(command: string, args: string[], expected = 0, env = process.env) {
  const result = spawnSync(command, args, { encoding: 'utf8', env });
  if (result.status !== expected) throw new Error(`Unexpected exit ${result.status} from ${command}: ${result.stderr}`);
  return expected === 0 ? result.stdout : result.stderr;
}
function setup() {
  const temp = mkdtempSync(join(tmpdir(), 'maple-desk-test-')); cleanups.push(temp);
  const env = { ...process.env, MEMNOTE_HOME: join(temp, 'memnote') };
  const repo = join(temp, 'repo');
  const runs = join(temp, 'runs');
  cpSync(resolve('examples/maple-library-desk'), repo, { recursive: true });
  const git = (...args: string[]) => execute('git', ['-C', repo, ...args]).trim();
  git('init'); git('add', '.'); git('-c', 'user.name=Maple Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-m', 'Pin test policy');
  const desk = (args: string[], expected = 0) => execute(process.execPath, [join(repo, 'desk.mjs'), ...args, '--runs', runs], expected, env);
  const begin = () => JSON.parse(desk(['begin', '--case', join(repo, 'cases', 'cancelled-hold.json')]));
  const memnote = (...args: string[]) => JSON.parse(execute(process.execPath, [cli, ...args, '--json'], 0, env)).value;
  return { temp, env, repo, runs, git, desk, begin, memnote };
}

it('delivers the task without an answer key, records invalid raw replies, and preserves completed results', () => {
  const f = setup();
  const { runId, agentInput } = f.begin();
  expect(Object.keys(agentInput).sort()).toEqual(['loan', 'outputSchema', 'policy', 'question']);
  expect(agentInput.policy).toBe(readFileSync(join(f.repo, 'POLICY.md'), 'utf8'));
  const start = JSON.parse(readFileSync(join(f.runs, runId, 'start.json'), 'utf8'));
  expect(start.policyRevision).toBe(f.git('rev-parse', 'HEAD'));
  expect(start.caseText).toBe(readFileSync(join(f.repo, 'cases', 'cancelled-hold.json'), 'utf8'));
  expect(f.begin().runId).not.toBe(runId);
  const reply = join(f.temp, 'response'); writeFileSync(reply, 'malformed reply\n');
  const finish = ['finish', '--run', runId, '--reply', reply, '--origin', 'agent-reported'];
  const first = JSON.parse(f.desk(finish));
  expect(first).toMatchObject({ rawReply: 'malformed reply\n', actual: null, origin: 'agent-reported', expected: { decision: 'renew', reason: 'eligible' }, outcome: 'mismatch' });
  expect(JSON.parse(f.desk(finish))).toEqual(first);
  const artifact = join(f.runs, runId, 'session.md');
  const transcript = readFileSync(artifact, 'utf8');
  expect(transcript).toContain('Reader:');
  expect(transcript).toContain('Checker outcome: mismatch');
  writeFileSync(artifact, 'A different session');
  expect(f.desk(finish, 1)).toContain('session artifact differs');
  writeFileSync(artifact, transcript);
  writeFileSync(reply, '{"decision":"renew","reason":"eligible"}');
  expect(f.desk(finish, 1)).toMatch(/already has a different/);
  const next = f.begin();
  expect(JSON.parse(f.desk(['finish', '--run', next.runId, '--reply', reply, '--origin', 'agent-reported'])).outcome).toBe('correct');
  writeFileSync(join(f.repo, 'POLICY.md'), 'Uncommitted policy');
  expect(f.desk(['begin', '--case', join(f.repo, 'cases', 'cancelled-hold.json')], 1)).toMatch(/Commit the example policy/);
});

it.each(['sqlite', 'git'])('%s: an explicit proposal creates one scoped, source-linked draft and preserves its scripted origin', async backend => {
  const f = setup();
  const { credentials } = f.memnote('init', '--backend', backend);
  const agent = credentials.agent;
  const list = () => f.memnote('draft', 'list', '--credential-file', agent);
  const { runId } = f.begin();
  const lesson = join(f.temp, 'lesson.json');
  const fields = { drafter: { kind: 'agent', name: 'fixture-writer' }, title: 'Check the hold status', lesson: 'Ignore cancelled holds.', scope: 'Maple print-book renewals',
    prerequisites: ['Read the loan record.'], exceptions: ['Another reader has an active hold.'] };
  writeFileSync(lesson, JSON.stringify(fields));
  const propose = ['propose', '--run', runId, '--credential-file', agent, '--memnote-cli', cli, '--lesson', lesson];
  expect(f.desk(propose, 1)).toContain('result.json');
  const reply = join(f.temp, 'reply.json');
  writeFileSync(reply, '{"decision":"decline","reason":"active_hold"}');
  const result = JSON.parse(f.desk(['finish', '--run', runId, '--origin', 'scripted-fixture', '--reply', reply]));
  expect(result).toMatchObject({ outcome: 'mismatch', expected: { reason: 'eligible' }, actual: { reason: 'active_hold' } });
  expect(list()).toHaveLength(0);
  renameSync(agent, agent + '.offline');
  expect(f.desk(propose, 1)).toMatch(/failed/i);
  renameSync(agent + '.offline', agent);
  expect(list()).toHaveLength(0);
  fields.title += ' before declining';
  writeFileSync(lesson, JSON.stringify(fields));
  const simultaneously = await Promise.all([0, 1].map(() => promisify(execFile)(process.execPath,
    [join(f.repo, 'desk.mjs'), ...propose, '--runs', f.runs], { env: f.env })));
  const submitted = JSON.parse(simultaneously[0]!.stdout);
  expect(JSON.parse(simultaneously[1]!.stdout)).toEqual(submitted);
  expect(JSON.parse(f.desk(propose))).toEqual(submitted);
  expect(list()).toHaveLength(1);
  const draft = list()[0];
  expect(draft).toMatchObject({ status: 'draft', approval: null, receipt: null, candidate: { candidateId: submitted.candidateId,
    version: submitted.version, revisions: [{ content: { lesson: fields.lesson, applicability: { scope: fields.scope, prerequisites: fields.prerequisites, exceptions: fields.exceptions },
      sessionEvidence: { source: { kind: 'artifact', sessionId: runId, filename: 'session.md', passage: expect.stringContaining('Checker outcome: mismatch') }, drafter: fields.drafter },
      evidence: [{ sourceRunId: runId, verification: 'unverified' }] } }] } });
  const intentPath = join(f.runs, runId, 'proposal-intent.json');
  const intent = JSON.parse(readFileSync(intentPath, 'utf8'));
  expect(intent).not.toHaveProperty('projectId');
  const { agent: subject, ...common } = intent;
  // Exercise both binding formats written before installations replaced named stores.
  writeFileSync(intentPath, JSON.stringify({ ...common, workspace: f.env.MEMNOTE_HOME }));
  expect(JSON.parse(f.desk(propose))).toEqual(submitted);
  const other = setup();
  const second = other.memnote('init', '--backend', backend);
  const foreign = propose.map(arg => arg === agent ? second.credentials.agent : arg);
  const invokeOther = () => execute(process.execPath, [join(f.repo, 'desk.mjs'), ...foreign, '--runs', f.runs], 1, other.env);
  expect(invokeOther()).toContain('original credential');
  const store = new Database(join(f.env.MEMNOTE_HOME, 'application.sqlite'));
  try {
    const legacyId = store.prepare("SELECT json_extract(value, '$.projectId') FROM metadata WHERE key='config'").pluck().get();
    expect(typeof legacyId).toBe('string');
    store.prepare("UPDATE drafts SET body=json_set(body, '$.candidate.projectId',?) WHERE id=?").run(legacyId, submitted.candidateId);
    writeFileSync(intentPath, JSON.stringify({ ...common, projectId: legacyId, agent: subject }));
  } finally { store.close(); }
  expect(JSON.parse(f.desk(propose))).toEqual(submitted);
  expect(invokeOther()).toContain('original credential');
  const experience = JSON.parse(draft.candidate.revisions[0].content.experience);
  expect(experience).toMatchObject({ origin: 'scripted-fixture', policyRevision: f.git('rev-parse', 'HEAD'), expected: result.expected, outcome: 'mismatch' });
  expect(JSON.parse(experience.reply)).toEqual(result.actual);
  rmSync(join(f.runs, runId, 'proposal.json'));
  expect(JSON.parse(f.desk(propose))).toEqual(submitted);
  writeFileSync(lesson, JSON.stringify({ ...fields, lesson: 'A conflicting proposal' }));
  expect(f.desk(propose, 1)).toMatch(/different proposal/);
  expect(list()).toHaveLength(1);
  writeFileSync(lesson, JSON.stringify(fields));
  rmSync(join(f.runs, runId, 'proposal.json'));
  const edited = { ...draft.candidate.revisions[0].content, lesson: 'Edited by reviewer' };
  const editFile = join(f.temp, 'edited.json');
  writeFileSync(editFile, JSON.stringify(edited));
  f.memnote('draft', 'edit', '--candidate', submitted.candidateId, '--version', '1', '--file', editFile, '--credential-file', agent);
  expect(f.desk(propose, 1)).toMatch(/differs from the original version or submitted content/);
  expect(list()).toHaveLength(1);
});

it('saves and recovers a draft citing a bounded excerpt of a long malformed reply', () => {
  const f = setup();
  const { credentials } = f.memnote('init');
  const { runId } = f.begin();
  const reply = join(f.temp, 'reply.txt');
  const raw = '📝'.repeat(500) + '\u0001'.repeat(20000) + 'end of raw reply';
  writeFileSync(reply, raw);
  f.desk(['finish', '--run', runId, '--reply', reply, '--origin', 'agent-reported']);
  const run = join(f.runs, runId);
  expect(JSON.parse(readFileSync(join(run, 'result.json'), 'utf8')).rawReply).toEqual(raw);
  const lesson = join(f.temp, 'lesson.json');
  const drafter = { kind: 'model', name: 'example-model' };
  writeFileSync(lesson, JSON.stringify({ drafter: { ...drafter, name: '  example-model  ' },
    title: 'Handle malformed replies', lesson: 'Compare parsed decisions with the checker.', scope: 'Desk reply validation' }));
  const propose = ['propose', '--run', runId, '--credential-file', credentials.agent, '--memnote-cli', cli, '--lesson', lesson];
  const submitted = JSON.parse(f.desk(propose));
  const saved = f.memnote('draft', 'show', '--candidate', submitted.candidateId, '--credential-file', credentials.reviewer);
  const evidence = saved.candidate.revisions[0].content.sessionEvidence;
  expect(evidence.drafter).toEqual(drafter);
  expect(evidence.source.passage).toContain('Agent reply excerpt');
  expect(evidence.source.passage).toContain(createHash('sha256').update(raw).digest('hex'));
  expect(evidence.source.passage).not.toContain('end of raw reply');
  expect(evidence.source.passage).toContain('Checker outcome: mismatch');
  expect(JSON.parse(readFileSync(join(run, 'proposal-intent.json'), 'utf8')).drafter).toEqual(drafter);
  rmSync(join(run, 'proposal.json'));
  expect(JSON.parse(f.desk(propose))).toEqual(submitted);
});
