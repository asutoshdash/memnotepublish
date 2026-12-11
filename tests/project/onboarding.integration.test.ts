import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, writeFile, rm, stat, symlink, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { onboardProject, readProjectConfiguration, configureProjectHooks, doctorProject, addProjectNote } from '../../src/project/onboarding.js';
import { openWorkspace, type DraftRecord } from '../../src/domain/index.js';
import { adoptExistingProject } from '../../src/project/location.js';
import { digest } from '../../src/contracts/index.js';
const roots: string[] = [];
async function setup(backend: 'sqlite'|'git' = 'sqlite') {
  const root = await mkdtemp(join(tmpdir(), 'project-onboard-')); roots.push(root);
  const repository = join(root, 'repository'); await mkdir(repository); execFileSync('git', ['init', repository], { stdio: 'ignore' });
  return { root, repository, init: await onboardProject({ repository, workspace: join(root, 'workspace'), projectId: 'real_project', contexts: ['Project test fixtures'], backend }) };
}
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });
for (const backend of ['sqlite', 'git'] as const) it(`${backend}: persists project setup, private artifacts and real user-authored draft`, async () => {
  const { init, repository } = await setup(backend);
  expect((await stat(init.workspace)).mode & 0o777).toBe(0o700);
  expect((await stat(join(init.workspace, 'project.json'))).mode & 0o777).toBe(0o600);
  expect(await readProjectConfiguration(init.workspace)).toEqual(init.configuration);
  const template = JSON.parse(await readFile(init.artifacts.evaluationTemplate, 'utf8'));
  expect(template).toMatchObject({ model: 'gpt-4.1-mini-2025-04-14', maxRequests: 73, maxOutputTokens: 512, tasks: [] });
  await expect(stat(join(repository, '.codex'))).rejects.toMatchObject({ code: 'ENOENT' });
  const note = await addProjectNote({ workspace: init.workspace, credentialFile: init.credentials.agent, title: 'Real workflow lesson', experience: 'A fixture broke when working directory changed', lesson: 'Resolve fixtures relative to the test module', scope: 'Project test fixtures', source: 'tests/fixture.test.ts', exceptions: ['caller runtime files'] }) as DraftRecord;
  const app = await openWorkspace(init.workspace);
  try { expect(await app.execute((await readFile(init.credentials.agent, 'utf8')).trim(), { command: 'draft.show', candidateId: note.candidate.candidateId })).toEqual(note); } finally { await app.close(); }
  expect(note.candidate.revisions[0]!.content.evidence[0]).toMatchObject({ verification: 'unverified', digest: digest('A fixture broke when working directory changed') });
  expect(note.candidate.revisions[0]!.content.provenance).toContain('not the referenced file');
  expect(await doctorProject(init.workspace, init.credentials.reviewer)).toMatchObject({ proposalPresent: true, hooksPresent: false, codexTrust: expect.stringContaining('unknown') });
  await expect(onboardProject({ repository, workspace: init.workspace, projectId: 'other', contexts: ['x'] })).rejects.toMatchObject({ code: 'conflict' });
});
it('applies hooks explicitly, preserves existing hooks and metadata, backs up and remains idempotent', async () => {
  const { init, repository } = await setup(); await mkdir(join(repository, '.codex'));
  const target = join(repository, '.codex/hooks.json');
  const existing = { description: 'Existing user setup', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo existing' }] }], UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'echo prompt' }] }] } };
  const original = JSON.stringify(existing); await writeFile(target, original);
  await expect(configureProjectHooks(init.workspace, init.credentials.reviewer, true)).rejects.toMatchObject({ code: 'forbidden' });
  expect(await readFile(target, 'utf8')).toBe(original);
  const result = await configureProjectHooks(init.workspace, init.credentials.agent, true);
  expect(result).toMatchObject({ applied: true, changed: true, trust: expect.stringContaining('unknown') });
  const merged = JSON.parse(await readFile(target, 'utf8')); expect(merged.description).toBe(existing.description);
  expect(merged.hooks.Stop).toHaveLength(2); expect(merged.hooks.Stop[0]).toEqual(existing.hooks.Stop[0]);
  expect(merged.hooks.UserPromptSubmit).toEqual(existing.hooks.UserPromptSubmit);
  const backup = (await readdir(join(repository, '.codex'))).find(name => name.startsWith('hooks.json.memnote-backup-'))!;
  expect(await readFile(join(repository, '.codex', backup), 'utf8')).toBe(original);
  expect(await configureProjectHooks(init.workspace, init.credentials.agent, true)).toMatchObject({ changed: false });
  expect(JSON.parse(await readFile(target, 'utf8')).hooks.Stop).toHaveLength(2);
  expect(await doctorProject(init.workspace, init.credentials.agent)).toMatchObject({ hooksPresent: true });
});
it('rejects unsafe in-repository workspace before writing credentials, permits explicitly ignored workspace', async () => {
  const { root, repository } = await setup(); const inside = join(repository, 'private-memory');
  await expect(onboardProject({ repository, workspace: inside, projectId: 'another', contexts: ['x'] })).rejects.toMatchObject({ code: 'invalid-input' });
  await expect(stat(inside)).rejects.toMatchObject({ code: 'ENOENT' });
  await writeFile(join(repository, '.gitignore'), 'private-memory/.memnote-private-check\n');
  await expect(onboardProject({ repository, workspace: inside, projectId: 'another', contexts: ['x'] })).rejects.toMatchObject({ code: 'invalid-input' });
  await writeFile(join(repository, '.gitignore'), 'private-memory/\n');
  const result = await onboardProject({ repository, workspace: inside, projectId: 'another', contexts: ['x'] });
  expect(result.workspace).toBe(inside);
  await expect(onboardProject({ repository: root, workspace: join(root, 'not-created'), projectId: 'x', contexts: ['x'] })).rejects.toMatchObject({ code: 'invalid-input' });
});
it('rejects hook directory/file symlinks, malformed JSON and concurrent setup lock without changing targets', async () => {
  const { root, init, repository } = await setup(); const external = join(root, 'external'); await mkdir(external);
  await symlink(external, join(repository, '.codex'));
  await expect(configureProjectHooks(init.workspace, init.credentials.agent, true)).rejects.toMatchObject({ code: 'invalid-input' });
  expect(await readdir(external)).toEqual([]);
  await rm(join(repository, '.codex')); await mkdir(join(repository, '.codex'));
  const outside = join(external, 'hooks.json'); await writeFile(outside, '{}'); await symlink(outside, join(repository, '.codex/hooks.json'));
  await expect(configureProjectHooks(init.workspace, init.credentials.agent, true)).rejects.toMatchObject({ code: 'invalid-input' });
  expect(await readFile(outside, 'utf8')).toBe('{}');
  await rm(join(repository, '.codex/hooks.json')); await writeFile(join(repository, '.codex/hooks.json'), 'not JSON');
  await expect(configureProjectHooks(init.workspace, init.credentials.agent, true)).rejects.toMatchObject({ code: 'invalid-input' });
  expect(await readFile(join(repository, '.codex/hooks.json'), 'utf8')).toBe('not JSON');
  await writeFile(join(repository, '.codex/.memnote-hooks.lock'), 'another operation');
  await expect(configureProjectHooks(init.workspace, init.credentials.agent, true)).rejects.toMatchObject({ code: 'invalid-input' });
  expect(await readFile(join(repository, '.codex/.memnote-hooks.lock'), 'utf8')).toBe('another operation');
});

it('preserves previously reviewed hook commands after registering an existing project', async () => {
  const { root, init, repository } = await setup();
  const before = await configureProjectHooks(init.workspace, init.credentials.agent, true);
  const original = await readFile(join(repository, '.codex/hooks.json'), 'utf8');
  expect(before.changed).toBe(true);
  vi.stubEnv('XDG_DATA_HOME', root);
  try {
    await adoptExistingProject(init.credentials.administrator);
    expect(await configureProjectHooks(init.workspace, init.credentials.agent, true)).toMatchObject({ changed: false });
    expect(await readFile(join(repository, '.codex/hooks.json'), 'utf8')).toBe(original);
  } finally { vi.unstubAllEnvs(); }
});
