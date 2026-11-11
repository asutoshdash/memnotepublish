import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { PortableSnapshot, validateRelease, validateRevision } from '../../src/contracts/index.js';
import { release, revision } from './fixtures.js';

it('round-trips a synthetic portable manifest and catches corrupted revision bytes', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'memory-contract-'));
  try {
    const file = join(directory, 'snapshot.json');
    await writeFile(file, JSON.stringify({ schemaVersion: 1, projectId: 'project_1', activeReleaseId: release.releaseId, releases: [release], revisions: [revision] }));
    const snapshot = PortableSnapshot.parse(JSON.parse(await readFile(file, 'utf8')));
    expect(validateRelease(snapshot.releases[0])).toEqual(release);
    expect(validateRevision(snapshot.revisions[0])).toEqual(revision);
    const corrupted = { ...snapshot.revisions[0], author: 'intruder' };
    expect(() => validateRevision(corrupted)).toThrow('integrity');
  } finally { await rm(directory, { recursive: true, force: true }); }
});
