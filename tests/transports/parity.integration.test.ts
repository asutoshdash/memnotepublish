import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { promisify } from 'node:util';
import { expect, test } from 'vitest';

const exec = promisify(execFile);
for (const backend of ['sqlite', 'git']) {
  test(`${backend}: CLI, HTTP and actual stdio MCP share persisted notes and review gates`, async () => {
    const directory = await mkdtemp(join(tmpdir(), 'memnote-parity-'));
    try {
      const result = await exec(process.execPath, [resolve('scripts/transport-walkthrough.mjs'), '--backend', backend, '--directory', directory], { timeout: 60000, env: { ...process.env, XDG_DATA_HOME: directory } });
      expect(result.stdout).toContain('Walkthrough passed.');
      expect(result.stdout).toContain('Actual saved note after MCP edit');
      expect(result.stdout).toContain('version: 2; no release published.');
      expect(result.stdout).not.toMatch(/Bearer /);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }, 70000);
}
