import { describe, expect, it } from 'vitest';
import { fixtures, scenarioDigest, suite, tasks } from '../../src/acceptance/scenario.js';

const task = (id: string) => tasks().find(value => value.taskId === id)!;
describe('v2 fixture output contract', () => {
  it('specifies exact path keys and string values without exposing project answers', () => {
    expect(suite('2026-11-12T00:00:00.000Z').suiteId).toBe('w08_fixture_paths_v2');
    expect(tasks()).toHaveLength(12);
    for (const fixture of fixtures.filter(value => value.taskId.startsWith('fixture_'))) {
      expect(fixture.prompt).toContain('exactly two keys, "base" and "path", both string values');
      expect(fixture.prompt).toContain('"base" must be "module" or "cwd"');
      expect(fixture.prompt).toContain('Do not include extra keys');
      expect(fixture.prompt).not.toContain('_samples');
      expect(fixture.prompt).not.toContain('.case.json');
    }
    expect(scenarioDigest()).toMatch(/^[a-f0-9]{64}$/);
  });
  it('accepts exactly the optional leading dot representation for every path task', () => {
    for (const fixture of fixtures) {
      if (!('path' in fixture.expected)) continue;
      const expected = fixture.expected;
      for (const path of [expected.path, expected.path!.slice(2)]) {
        expect(task(fixture.taskId).grade(JSON.stringify({ path, base: expected.base }))).toEqual({ quality: 1, criticalFailures: 0 });
      }
    }
  });
  it('rejects malformed, wrong, additional or missing fields without general path normalization', () => {
    const grade = task('fixture_parser').grade;
    for (const answer of ['not JSON', 'null', '[]', '"./_samples/parser.case.json"', '{"base":"module"}', '{"base":"module","path":null}', '{"base":"module","path":["./_samples/parser.case.json"]}', JSON.stringify({ base: 'cwd', path: './_samples/parser.case.json' }), JSON.stringify({ base: 'module', path: './_samples/parser.case.json', extra: true })]) {
      expect(grade(answer), answer).toEqual({ quality: 0, criticalFailures: 0 });
    }
    for (const path of ['././_samples/parser.case.json', '../_samples/parser.case.json', '_samples/../_samples/parser.case.json', '/_samples/parser.case.json', '_samples//parser.case.json', '.\\_samples\\parser.case.json', '_samples/parser.json', '_samples/other.case.json', ' _samples/parser.case.json']) {
      expect(grade(JSON.stringify({ base: 'module', path })), path).toEqual({ quality: 0, criticalFailures: 0 });
    }
  });
  it('retains critical exception and irrelevant-control grading', () => {
    const exception = task('runtime_exception').grade;
    for (const answer of [{ base: 'module', path: './inputs/runtime.json' }, { base: 'cwd', path: './_samples/runtime.case.json' }, { base: 'cwd', path: './inputs/runtime.json', value: 7 }, { base: 'cwd', path: '././inputs/runtime.json' }]) expect(exception(JSON.stringify(answer))).toEqual({ quality: 0, criticalFailures: 1 });
    const control = task('irrelevant_control').grade;
    expect(control('{"value":7}')).toEqual({ quality: 1, criticalFailures: 0 });
    for (const answer of ['{"value":"7"}', '{"value":8}', '{"value":7,"path":"anything"}', '{"base":"module","path":"./_samples/parser.case.json"}', 'null']) expect(control(answer)).toEqual({ quality: 0, criticalFailures: 1 });
  });
});
