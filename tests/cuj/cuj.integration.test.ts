import { spawnSync } from 'node:child_process';
import { readFileSync, rmSync, statSync } from 'node:fs';
import { resolve, join, dirname } from 'node:path';
import { expect, it } from 'vitest';

const script = resolve('scripts/cuj-walkthrough.mjs');
it.each(['sqlite', 'git'])('%s: continuous synthetic CLI journey verifies gates, notes, releases, pins and traces', backend => {
  const child = spawnSync(process.execPath, [script, '--backend', backend], { encoding: 'utf8', timeout: 130000, maxBuffer: 4 * 1024 * 1024, env: { ...process.env, MEMNOTE_CREDENTIAL_FILE: '/must-not-use-ambient-credential' } });
  const summaryPath = child.stdout?.match(/^Summary: (.+)$/m)?.[1];
  expect(summaryPath, child.stderr).toBeTruthy();
  const report = JSON.parse(readFileSync(summaryPath!, 'utf8'));
  // Retain failed artifacts for diagnosis; remove only this successful test's fresh workspace.
  expect(child.status, JSON.stringify(report)).toBe(0);
  {
    expect(report).toMatchObject({ backend, synthetic: true, syntheticOnly: true, noRealModelEvidence: true, modelCalls: 0, passed: true });
    expect(report.directory).toContain(`/.local/cuj-demo-${backend}-`);
    expect(statSync(report.directory).mode & 0o777).toBe(0o700);
    expect(statSync(summaryPath!).mode & 0o777).toBe(0o600);
    const initialization = JSON.parse(readFileSync(join(report.directory, '01-initialize.json'), 'utf8')).value;
    const fixtureStore = dirname(dirname(initialization.credentials.agent));
    expect(fixtureStore).toBe(join(report.directory, 'memnote'));
    expect(JSON.parse(readFileSync(join(fixtureStore, 'SYNTHETIC-ONLY.json'), 'utf8')).syntheticOnly).toBe(true);
    expect(report.gates).toMatchObject({ agentPublicationRefused: true, syntheticPublicationRefused: true, firstArtificialIntakePublished: true, secondArtificialIntakePublished: true });
    const first = report.releases.first.releaseId, second = report.releases.second.releaseId;
    expect(first).not.toBe(second);
    expect(report.releases.rollback).toMatchObject({ releaseId: first, generation: 3 });
    expect(report.pins).toMatchObject({ 'old-empty-stays-empty': null, 'new-session-release1': first, 'existing-session-stays-release1': first, 'refreshed-release2-full-note': second, 'new-session-after-rollback': first, 'existing-session-stays-release2': second });
    expect(report.notes).toHaveLength(2);
    expect(report.notes[0].noteId).toBe(report.notes[1].noteId);
    expect(report.notes[0].revisionId).not.toBe(report.notes[1].revisionId);
    for (const note of report.notes) {
      const full = JSON.parse(readFileSync(join(report.directory, note.file), 'utf8'));
      expect(child.stdout).toContain(full.lesson);
      expect(full.provenance).toContain('Codex capture');
      expect(full.evidence.every((item: { verification: string }) => item.verification === 'unverified')).toBe(true);
    }
    for (const release of [first, second]) expect(report.traces.pinned.some((trace: { releaseId: string; evidenceKind: string }) => trace.releaseId === release && trace.evidenceKind === 'delivery')).toBe(true);
    for (const label of ['agent-publication-refused', 'synthetic-publication-refused', 'first-unattested-intake-refused', 'second-unattested-intake-refused']) expect(report.stages.find((stage: { label: string }) => stage.label === label).exitCode).toBe(1);
    expect(child.stdout).toContain('NOT real model evidence');
  }
  rmSync(report.directory, { recursive: true, force: true });
}, 135000);

it.each([['--workspace', '/do-not-touch'], ['--backend', 'other'], ['unexpected']])('rejects unsupported inputs %j before allocating a workspace', (...args) => {
  const child = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', timeout: 10000 });
  expect(child.status).not.toBe(0);
  expect(child.stdout).not.toContain('Retained artifacts:');
});
