import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';

const directory = resolve('examples/maple-library-desk');
function node(...args: string[]) {
  return spawnSync(process.execPath, args, { cwd: directory, encoding: 'utf8', timeout: 10000 });
}

it('runs the standalone development policy tests', () => {
  const result = node('--test', 'check.test.mjs');
  expect(result.status, result.stderr + result.stdout).toBe(0);
});

it('prints the decision as JSON and reports invalid case files on stderr', () => {
  const result = node('check.mjs', 'cases/cancelled-hold.json');
  expect(result.status, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout)).toEqual({ decision: 'renew', reason: 'eligible' });
  const dir = mkdtempSync(join(tmpdir(), 'maple-library-check-'));
  try {
    const file = join(dir, 'missing-question.json');
    writeFileSync(file, '{}');
    const invalid = node('check.mjs', file);
    expect(invalid.status).toBe(1);
    expect(invalid.stdout).toBe('');
    expect(invalid.stderr).toContain('question');
    expect(node('check.mjs').status).toBe(1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
