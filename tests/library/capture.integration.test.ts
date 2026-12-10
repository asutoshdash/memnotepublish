import { execFile, spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, expect, it } from 'vitest';

const cli = resolve('dist/cli/main.js');
const cleanups: string[] = [];
afterEach(() => { for (const dir of cleanups.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function execute(command: string, args: string[], expected = 0) {
  const result = spawnSync(command, args, { encoding: 'utf8' });
  if (result.status !== expected) throw new Error(`Unexpected exit ${result.status} from ${command}: ${result.stderr}`);
  return expected === 0 ? result.stdout : result.stderr;
}
function setup() {
  const temp = mkdtempSync(join(tmpdir(), 'maple-desk-test-')); cleanups.push(temp);
  const repo = join(temp, 'repo');
  const runs = join(temp, 'runs');
  cpSync(resolve('examples/maple-library-desk'), repo, { recursive: true });
  const git = (...args: string[]) => execute('git', ['-C', repo, ...args]).trim();
  git('init'); git('add', '.'); git('-c', 'user.name=Maple Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-m', 'Pin test policy');
  const desk = (args: string[], expected = 0) => execute(process.execPath, [join(repo, 'desk.mjs'), ...args, '--runs', runs], expected);
  const begin = () => JSON.parse(desk(['begin', '--case', join(repo, 'cases', 'cancelled-hold.json')]));
  const memnote = (...args: string[]) => JSON.parse(execute(process.execPath, [cli, ...args, '--workspace', join(temp, 'workspace'), '--json'])).value;
  return { temp, repo, runs, git, desk, begin, memnote };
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
  writeFileSync(reply, '{"decision":"renew","reason":"eligible"}');
  expect(f.desk(finish, 1)).toMatch(/already has a different/);
  const next = f.begin();
  expect(JSON.parse(f.desk(['finish', '--run', next.runId, '--reply', reply, '--origin', 'agent-reported'])).outcome).toBe('correct');
  writeFileSync(join(f.repo, 'POLICY.md'), 'Uncommitted policy');
  expect(f.desk(['begin', '--case', join(f.repo, 'cases', 'cancelled-hold.json')], 1)).toMatch(/Commit the example policy/);
});

it.each(['sqlite', 'git'])('%s: an explicit proposal creates one scoped, source-linked draft and preserves its scripted origin', async backend => {
  const f = setup();
  f.memnote('project', 'init', '--repo', f.repo, '--project', 'maple-library-desk', '--backend', backend);
  const workspace = join(f.temp, 'workspace');
  const agent = join(workspace, 'credentials', 'agent.token');
  const list = () => f.memnote('draft', 'list', '--credential-file', agent);
  const { runId } = f.begin();
  const lesson = join(f.temp, 'lesson.json');
  const fields = { title: 'Check the hold status', lesson: 'Ignore cancelled holds.', scope: 'Maple print-book renewals',
    prerequisites: ['Read the loan record.'], exceptions: ['Another reader has an active hold.'] };
  writeFileSync(lesson, JSON.stringify(fields));
  const propose = ['propose', '--run', runId, '--workspace', workspace, '--credential-file', agent, '--memnote-cli', cli, '--lesson', lesson];
  expect(f.desk(propose, 1)).toContain('result.json');
  const reply = join(f.temp, 'reply.json');
  writeFileSync(reply, '{"decision":"decline","reason":"active_hold"}');
  const result = JSON.parse(f.desk(['finish', '--run', runId, '--origin', 'scripted-fixture', '--reply', reply]));
  expect(result).toMatchObject({ outcome: 'mismatch', expected: { reason: 'eligible' }, actual: { reason: 'active_hold' } });
  expect(list()).toHaveLength(0);
  const projectConfig = join(workspace, 'project.json');
  renameSync(projectConfig, projectConfig + '.offline');
  expect(f.desk(propose, 1)).toMatch(/failed/i);
  expect(list()).toHaveLength(0);
  renameSync(projectConfig + '.offline', projectConfig);
  fields.title += ' before declining';
  writeFileSync(lesson, JSON.stringify(fields));
  const simultaneously = await Promise.all([0, 1].map(() => promisify(execFile)(process.execPath,
    [join(f.repo, 'desk.mjs'), ...propose, '--runs', f.runs])));
  const submitted = JSON.parse(simultaneously[0]!.stdout);
  expect(JSON.parse(simultaneously[1]!.stdout)).toEqual(submitted);
  expect(JSON.parse(f.desk(propose))).toEqual(submitted);
  expect(list()).toHaveLength(1);
  const draft = list()[0];
  expect(draft).toMatchObject({ status: 'draft', approval: null, receipt: null, candidate: { candidateId: submitted.candidateId,
    version: submitted.version, revisions: [{ content: { lesson: fields.lesson, applicability: { scope: fields.scope, prerequisites: fields.prerequisites, exceptions: fields.exceptions },
      evidence: [{ sourceRunId: runId, verification: 'unverified' }] } }] } });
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
