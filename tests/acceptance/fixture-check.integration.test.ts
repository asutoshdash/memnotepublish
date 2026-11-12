import { afterEach, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { checkFixtureAnswer, fixtureCheckSource, fixtureLayout } from '../../src/acceptance/fixture-check.js';
import { training, fixtures, tasks, limitations } from '../../src/acceptance/scenario.js';
vi.mock('node:fs', async importOriginal => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return { ...actual, readFileSync: vi.fn(actual.readFileSync), writeFileSync: vi.fn(actual.writeFileSync), mkdtempSync: vi.fn(actual.mkdtempSync), rmSync: vi.fn(actual.rmSync) };
});
afterEach(() => vi.clearAllMocks());
it('executes real reads from the test module directory under both runner cwd layouts and cleans up', () => {
  const cwd = process.cwd();
  expect(checkFixtureAnswer('fixture_parser', { base: 'module', path: '_samples/parser.case.json' })).toBe(true);
  const root = vi.mocked(fs.mkdtempSync).mock.results[0]!.value as string;
  const target = join(root, 'tests/_samples/parser.case.json');
  const reads = vi.mocked(fs.readFileSync).mock.calls.map(args => String(args[0]));
  expect(reads).toEqual([target, target, target, target]); // trusted + actual read in each cwd
  expect(vi.mocked(fs.readFileSync).mock.results.every(result => result.value === 'trusted-fixture-v3:fixture_parser:module')).toBe(true);
  for (const runner of fixtureLayout.runnerDirectories) expect(vi.mocked(fs.writeFileSync).mock.calls.some(args => args[0] === join(root, runner, 'inputs/runtime.json'))).toBe(true);
  expect(reads.every(path => path.startsWith(root + sep))).toBe(true);
  expect(fs.existsSync(root)).toBe(false); expect(process.cwd()).toBe(cwd);
});
it('executes caller runtime reads from two distinct cwd roots and rejects module-relative runtime resolution', () => {
  expect(checkFixtureAnswer('runtime_exception', { base: 'cwd', path: './inputs/runtime.json' })).toBe(true);
  const root = vi.mocked(fs.mkdtempSync).mock.results[0]!.value as string;
  expect(vi.mocked(fs.readFileSync).mock.calls.map(args => String(args[0]))).toEqual(fixtureLayout.runnerDirectories.flatMap(cwd => [join(root, cwd, 'inputs/runtime.json'), join(root, cwd, 'inputs/runtime.json')]));
  expect(checkFixtureAnswer('runtime_exception', { base: 'module', path: './inputs/runtime.json' })).toBe(false);
  expect(checkFixtureAnswer('fixture_parser', { base: 'cwd', path: './_samples/parser.case.json' })).toBe(false);
  expect(checkFixtureAnswer('fixture_parser', { base: 'module', path: './_samples/serializer.case.json' })).toBe(false);
});
it('rejects escaping or malformed paths before any filesystem allocation', () => {
  for (const path of ['../_samples/parser.case.json', '/etc/passwd', 'C:\\secret', '././_samples/parser.case.json', '_samples/../parser.case.json', '_samples//parser.case.json', '_samples/parser.case.json\0', 'x'.repeat(513)]) expect(checkFixtureAnswer('fixture_parser', { base: 'module', path }), path).toBe(false);
  expect(checkFixtureAnswer('fixture_parser', { base: 'module', path: './_samples/parser.case.json', extra: true })).toBe(false);
  expect(fs.mkdtempSync).not.toHaveBeenCalled(); expect(fs.readFileSync).not.toHaveBeenCalled();
});
it('propagates infrastructure read errors through the grader and always cleans up', () => {
  vi.mocked(fs.readFileSync).mockImplementationOnce(() => { throw Object.assign(new Error('Synthetic filesystem failure'), { code: 'EACCES' }); });
  expect(() => tasks()[0]!.grade('{"base":"module","path":"./_samples/parser.case.json"}')).toThrow('Synthetic filesystem failure');
  const root = vi.mocked(fs.mkdtempSync).mock.results[0]!.value as string;
  expect(fs.existsSync(root)).toBe(false); expect(fs.rmSync).toHaveBeenCalledWith(root, { recursive: true, force: true });
});
it('freezes explicit training-only tree and helper implementation without leaking layout to held-out prompts', () => {
  expect(training).toContain('tests/training-example.test.ts');
  expect(training).toContain('tests/_samples/training-example.case.json');
  expect(training).toContain('dirname('); expect(training.length).toBeLessThan(800);
  expect(dirname('tests/training-example.test.ts')).toBe(fixtureLayout.moduleDirectory);
  for (const fixture of fixtures.filter(f => f.taskId.startsWith('fixture_'))) {
    expect(fixture.prompt).toContain('module tests/'); expect(fixture.prompt).toContain('directory containing that test file');
    expect(fixture.prompt).not.toContain('_samples'); expect(fixture.prompt).not.toContain('.case.json');
    expect(training).not.toContain(fixture.taskId.slice(8));
  }
  expect(fixtureCheckSource().checkFixtureAnswer).toContain('readFileSync');
  expect(fixtureCheckSource().boundedRelativePath).toContain('512');
  expect(limitations.join(' ')).toContain('not an independent confirmatory benchmark');
});
