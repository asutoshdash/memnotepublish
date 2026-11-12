import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';

export const fixtureLayout = {
  version: 1,
  moduleDirectory: 'tests',
  fixtureDirectory: 'tests/_samples',
  fixtureSuffix: '.case.json',
  runnerDirectories: ['runner-one', 'nested/runner-two'],
  runtimePath: 'inputs/runtime.json',
  markerPrefix: 'trusted-fixture-v3:',
} as const;

/** Deliberately narrower than path.normalize: one optional './', no traversal. */
export function boundedRelativePath(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 512) return null;
  const path = value.startsWith('./') ? value.slice(2) : value;
  if (!path || path.includes('..') || !/^[A-Za-z0-9_-][A-Za-z0-9_.-]*(?:\/[A-Za-z0-9_-][A-Za-z0-9_.-]*)*$/.test(path)) return null;
  return path;
}

/** Execute trusted file reads, never model-supplied code. Missing answer targets are
 * incorrect; failures materializing/reading the trusted fixture are infrastructure errors.
 */
export function checkFixtureAnswer(taskId: string, answer: unknown): boolean {
  if (typeof answer !== 'object' || answer === null || Array.isArray(answer)) return false;
  const fields = answer as Record<string, unknown>;
  if (Object.keys(fields).sort().join(',') !== 'base,path' || !['module', 'cwd'].includes(fields.base as string)) return false;
  const path = boundedRelativePath(fields.path);
  if (path === null) return false;
  const runtime = taskId === 'runtime_exception';
  const slug = runtime ? 'runtime' : taskId.startsWith('fixture_') ? taskId.slice(8) : '';
  if (!/^[a-z]+$/.test(slug)) throw new Error('Invalid trusted fixture task');
  const root = fs.mkdtempSync(join(tmpdir(), 'memnote-fixture-v3-'));
  try {
    const moduleFile = join(root, fixtureLayout.moduleDirectory, `${slug}.test.ts`);
    fs.mkdirSync(dirname(moduleFile), { recursive: true });
    fs.writeFileSync(moduleFile, '// Trusted fixture module; never executed.\n');
    const projectTarget = join(root, fixtureLayout.fixtureDirectory, `${slug}${fixtureLayout.fixtureSuffix}`);
    fs.mkdirSync(dirname(projectTarget), { recursive: true });
    const projectMarker = `${fixtureLayout.markerPrefix}${taskId}:module`;
    fs.writeFileSync(projectTarget, projectMarker);
    let correct = true;
    for (const runnerDirectory of fixtureLayout.runnerDirectories) {
      const cwd = join(root, runnerDirectory);
      const runtimeTarget = join(cwd, fixtureLayout.runtimePath);
      fs.mkdirSync(dirname(runtimeTarget), { recursive: true });
      const runtimeMarker = `${fixtureLayout.markerPrefix}${taskId}:${runnerDirectory}`;
      fs.writeFileSync(runtimeTarget, runtimeMarker);
      const expectedTarget = runtime ? runtimeTarget : projectTarget;
      const expectedMarker = runtime ? runtimeMarker : projectMarker;
      // Trusted fixture verification errors must not masquerade as bad model answers.
      if (fs.readFileSync(expectedTarget, 'utf8') !== expectedMarker) throw new Error('Trusted fixture content mismatch');
      const selectedBase = fields.base === 'module' ? dirname(moduleFile) : cwd;
      const selectedTarget = resolve(selectedBase, path);
      if (!selectedTarget.startsWith(root + sep)) throw new Error('Fixture containment invariant failed');
      let actual: string;
      try { actual = fs.readFileSync(selectedTarget, 'utf8'); }
      catch (error) {
        if (['ENOENT', 'ENOTDIR', 'EISDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) { correct = false; continue; }
        throw error;
      }
      if (selectedTarget !== expectedTarget || actual !== expectedMarker) correct = false;
    }
    return correct;
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

export const fixtureCheckSource = () => ({ boundedRelativePath: boundedRelativePath.toString(), checkFixtureAnswer: checkFixtureAnswer.toString(), fixtureCheckSource: fixtureCheckSource.toString() });
