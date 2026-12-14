import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, expect, it } from 'vitest';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
const entry = resolve('dist/cli/main.js');
function cli(args: string[], success = true) {
  const env = { ...process.env }; delete env.OPENAI_API_KEY; delete env.MEMNOTE_CREDENTIAL_FILE;
  const child = spawnSync(process.execPath, [entry, ...args, '--json'], { env, encoding: 'utf8', timeout: 20000 });
  expect(child.status, child.stderr).toBe(success ? 0 : 1);
  return JSON.parse(success ? child.stdout : child.stderr);
}

for (const backend of ['sqlite', 'git']) it(`${backend}: repository setup prepares private evidence without model calls or publication`, () => {
  const parent = mkdtempSync(join(tmpdir(), 'project-cli-')); roots.push(parent);
  const repository = join(parent, 'repository'); mkdirSync(repository);
  writeFileSync(join(repository, 'CONVENTIONS.md'), 'The local test convention is blue.\n');
  execFileSync('git', ['init', '-q', repository]);
  execFileSync('git', ['-C', repository, 'add', 'CONVENTIONS.md']);
  execFileSync('git', ['-C', repository, '-c', 'user.name=Synthetic test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'Fixture']);
  const workspace = join(parent, 'memory');
  const policyFile = join(parent, 'policy.json');
  writeFileSync(policyFile, JSON.stringify({ schemaVersion: 1, criticalFailureDefinition: 'Incorrect critical task',
    maxNewCriticalRegressions: 0, maxQualityLoss: 0, maxCostUsd: null, requireMeasuredCost: false, repeatsPerTask: 3, minimumTasks: 2 }));
  const remote = join(parent, 'published.git');
  if (backend === 'git') execFileSync('git', ['init', '--bare', '-q', remote]);
  const initialized = cli(['setup', '--repo', repository, '--workspace', workspace, '--backend', backend, '--policy', policyFile, ...(backend === 'git' ? ['--git-remote', remote] : []), '--context', 'repository-policy']).value;
  expect(initialized).not.toHaveProperty('projectId');
  if (backend === 'git') expect(execFileSync('git', ['--git-dir', join(workspace, 'memory.git'), 'remote', 'get-url', 'origin'], { encoding: 'utf8' }).trim()).toBe(remote);
  const agent = join(workspace, 'credentials/agent.token');
  const reviewer = join(workspace, 'credentials/reviewer.token');
  expect(cli(['status', '--workspace', workspace, '--credential-file', reviewer]).value.policy.criticalFailureDefinition).toBe('Incorrect critical task');
  expect(existsSync(join(repository, '.codex/hooks.json'))).toBe(false);
  const sessionFile = join(parent, 'incident.md');
  writeFileSync(sessionFile, 'Agent read the local test convention: blue.');
  const note = cli(['note', 'add', '--workspace', workspace, '--credential-file', agent, '--title', 'Local convention', '--experience', 'The repository documents its test convention.', '--lesson', 'Use the blue convention for this repository.', '--scope', 'repository-policy', '--source', 'CONVENTIONS.md', '--source-run', 'incident_1', '--artifact', sessionFile, '--lines', '1-1', '--agent', 'synthetic-agent']).value;
  expect(note.candidate.revisions[0].content.evidence[0].sourceRunId).toBe('incident_1');
  expect(note.report).toBeNull(); expect(note.approval).toBeNull();
  expect(cli(['doctor', '--workspace', workspace, '--credential-file', agent]).ok).toBe(true);
  cli(['hooks', '--workspace', workspace, '--credential-file', reviewer], false);
  expect(existsSync(join(repository, '.codex/hooks.json'))).toBe(false);
  const specFile = join(parent, 'checks.json');
  writeFileSync(specFile, JSON.stringify({ schemaVersion: 1, suiteId: 'repository_checks', model: 'fixture-model', instructions: 'Answer the supplied question using the permitted reference data. Return JSON.', maxRequests: 12, maxOutputTokens: 512, tasks: [
    { taskId: 'convention', prompt: 'What is the convention? Return answer.', contextFiles: ['CONVENTIONS.md'], expected: { answer: 'blue' }, critical: false },
    { taskId: 'control', prompt: 'Return answer as green for this explicit caller request.', contextFiles: [], expected: { answer: 'green' }, critical: true },
  ] }));
  const directory = join(parent, 'evaluation');
  cli(['evaluate', 'prepare', '--workspace', workspace, '--credential-file', agent, '--candidate', note.candidate.candidateId, '--version', '1', '--spec', specFile, '--directory', directory], false);
  expect(existsSync(directory)).toBe(false);
  const checks = JSON.parse(readFileSync(specFile, 'utf8'));
  writeFileSync(specFile, JSON.stringify({ ...checks, tasks: checks.tasks.map((t: { taskId: string }, i: number) =>
    i === 0 ? { ...t, taskOrigin: { kind: 'observed-incident', sourceRunId: 'incident_1' } } : t) }));
  cli(['evaluate', 'prepare', '--workspace', workspace, '--credential-file', reviewer, '--candidate', note.candidate.candidateId, '--version', '1', '--spec', specFile, '--directory', directory], false);
  expect(existsSync(directory)).toBe(false);
  writeFileSync(specFile, JSON.stringify(checks));
  const prepared = cli(['evaluate', 'prepare', '--workspace', workspace, '--credential-file', reviewer, '--candidate', note.candidate.candidateId, '--version', '1', '--spec', specFile, '--directory', directory]);
  expect(existsSync(join(directory, 'model-inputs.json'))).toBe(true);
  expect(readFileSync(join(directory, 'model-inputs.json'), 'utf8')).not.toContain(readFileSync(reviewer, 'utf8').trim());
  const inspected = cli(['evaluate', 'inspect', '--workspace', workspace, '--credential-file', reviewer, '--directory', directory]);
  expect(inspected.value.feasibility).toEqual(prepared.value.feasibility);
  expect(prepared.value.feasibility).toMatchObject({ possible: false, taskCount: 2, requestCount: 12 });
  cli(['evaluate', 'run', '--workspace', workspace, '--credential-file', reviewer, '--directory', directory], false);
  const draft = cli(['draft', 'show', '--workspace', workspace, '--credential-file', reviewer, '--candidate', note.candidate.candidateId]).value;
  expect(draft.report).toBeNull(); expect(draft.approval).toBeNull(); expect(draft.receipt).toBeNull();
  expect(cli(['releases', 'list', '--workspace', workspace, '--credential-file', reviewer]).value).toEqual([]);
});

it('setup rejects unknown flags without echoing their contents', () => {
  const result = cli(['setup', '--not-a-real-flag', 'private-value'], false);
  expect(JSON.stringify(result)).not.toContain('private-value');
});
