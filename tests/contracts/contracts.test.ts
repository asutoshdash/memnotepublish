import { describe, expect, it } from 'vitest';
import { Approval, Candidate, canonicalJson, digest, EvaluationReport, Measurement, Principal, ProjectPolicy, PublishReceipt, PublishRequest, ReleaseManifest, RetrievalRequest, validatePublication, validateSnapshot, validateRelease, validateRevision } from '../../src/contracts/index.js';
import { InitializeWorkspace } from '../../src/contracts/application.js';
import { candidate, hash, manifest, measurement, release, report, revision } from './fixtures.js';

describe('content identity and untrusted input', () => {
  it('hashes object ordering deterministically while preserving array order', () => {
    expect(digest({ b: 2, a: 1 })).toBe(digest({ a: 1, b: 2 }));
    expect(digest([1, 2])).not.toBe(digest([2, 1]));
    expect(canonicalJson({ a: ['é', null] })).toBe('{"a":["é",null]}');
  });
  it.each([undefined, NaN, Infinity, new Date(), { value: undefined }, [undefined], Array(1)])('rejects non-JSON hash inputs %s', value => expect(() => digest(value)).toThrow());
  it('validates fixtures and detects tampering', () => {
    expect(validateRevision(revision)).toEqual(revision);
    expect(validateRelease(release)).toEqual(release);
    expect(() => validateRevision({ ...revision, content: { ...revision.content, lesson: 'Changed' } })).toThrow();
    expect(() => validateRelease({ ...release, manifest: { ...manifest, createdAt: '2026-11-13T00:00:00Z' } })).toThrow();
  });
  it('validates evidence-bound releases and preserves legacy manifest IDs', () => {
    const { approval, ...fields } = manifest;
    const current = { ...fields, schemaVersion: 2, evaluationBinding: approval.binding };
    expect(validateRelease({ releaseId: digest(current), manifest: current }).manifest).toEqual(current);
    expect(ReleaseManifest.safeParse({ ...current, candidateDigest: hash }).success).toBe(false);
    expect(ReleaseManifest.safeParse({ ...current, approval }).success).toBe(false);
    expect(validateRelease(release).releaseId).toBe(release.releaseId);
  });
  it('rejects schema extensions and credential claims in bodies', () => {
    expect(Candidate.safeParse({ ...candidate, approved: true }).success).toBe(false);
    expect(PublishRequest.safeParse({ requestId: 'r', projectId: 'project_1', expectedHead: { releaseId: null, generation: 0 }, release, revisions: [revision], role: 'reviewer' }).success).toBe(false);
    expect(Principal.safeParse({ subject: 'a', role: 'root', projects: ['project_1'] }).success).toBe(false);
  });
  it('accepts explicit Git destinations and rejects credentials and incompatible backends', () => {
    const parse = (gitRemote: string, backend = 'git') => InitializeWorkspace.safeParse({ projectId: 'test', backend, gitRemote }).success;
    for (const endpoint of ['/tmp/memory.git', 'https://example.test/memory.git', 'ssh://git@example.test/memory.git']) expect(parse(endpoint)).toBe(true);
    for (const endpoint of ['relative-path', 'https://user:pass@example.test/r', 'https://example.test/r?token=secret', 'custom::helper']) expect(parse(endpoint)).toBe(false);
    expect(parse('/tmp/memory.git', 'sqlite')).toBe(false);
  });
  it('rejects cross-project, duplicate, and simultaneously retired notes', () => {
    expect(Candidate.safeParse({ ...candidate, projectId: 'other' }).success).toBe(false);
    expect(Candidate.safeParse({ ...candidate, revisions: [revision, revision] }).success).toBe(false);
    expect(Candidate.safeParse({ ...candidate, retiredNoteIds: ['note_1'] }).success).toBe(false);
  });
  it('binds approval to the candidate and evaluation', () => {
    expect(Approval.safeParse(manifest.approval).success).toBe(true);
    expect(ReleaseManifest.safeParse({ ...manifest, candidateDigest: hash }).success).toBe(false);
    expect(ReleaseManifest.safeParse({ ...manifest, notes: [...manifest.notes, ...manifest.notes] }).success).toBe(false);
    expect(digest({ ...candidate, version: 2 })).not.toBe(manifest.approval.candidateDigest);
  });
});

describe('honest evaluation and retrieval defaults', () => {
  it('keeps unknown measurements distinct from zero', () => {
    expect(Measurement.parse(measurement).costUsd).toBeNull();
    expect(Measurement.parse({ ...measurement, costUsd: 0 }).costUsd).toBe(0);
    expect(Measurement.safeParse({ ...measurement, costUsd: -1 }).success).toBe(false);
  });
  it('rejects mismatched memory conditions', () => {
    expect(Measurement.safeParse({ ...measurement, releaseId: hash }).success).toBe(false);
    expect(Measurement.safeParse({ ...measurement, condition: 'candidate' }).success).toBe(false);
  });
  it('does not accept mock or insufficient evidence as approval eligible', () => {
    expect(EvaluationReport.parse(report).eligibleForApproval).toBe(false);
    expect(EvaluationReport.safeParse({ ...report, eligibleForApproval: true }).success).toBe(false);
    expect(EvaluationReport.safeParse({ ...report, quality: 'improvement', eligibleForApproval: true }).success).toBe(false);
  });
  it('rejects duplicate runs, changed configurations, and reversed intervals', () => {
    expect(EvaluationReport.safeParse({ ...report, measurements: [measurement, measurement] }).success).toBe(false);
    expect(EvaluationReport.safeParse({ ...report, measurements: [{ ...measurement, runner: { ...measurement.runner, agentConfigDigest: digest('changed') } }] }).success).toBe(false);
    expect(EvaluationReport.safeParse({ ...report, pairedTaskInterval: [1, -1] }).success).toBe(false);
  });
  it('uses conservative policy defaults and bounded retrieval', () => {
    const policy = ProjectPolicy.parse({ schemaVersion: 1, criticalFailureDefinition: 'Synthetic critical fault', maxCostUsd: null, requireMeasuredCost: true, minimumTasks: 2 });
    expect(policy).toMatchObject({ repeatsPerTask: 3, maxNewCriticalRegressions: 0, maxQualityLoss: 0 });
    const request = { projectId: 'p', sessionId: 's', releaseId: hash, query: 'task', applicabilityContext: [] };
    expect(RetrievalRequest.parse(request).tokenBudget).toBe(2000);
    expect(RetrievalRequest.safeParse({ ...request, tokenBudget: 0 }).success).toBe(false);
  });
});

describe('publication closure and portable snapshots', () => {
  const request = { requestId: 'r', projectId: 'project_1', expectedHead: { releaseId: null, generation: 0 }, release, revisions: [revision] };
  it('requires complete same-project content and an exact parent', () => {
    expect(validatePublication(request)).toEqual(request);
    expect(() => validatePublication({ ...request, projectId: 'other' })).toThrow();
    expect(() => validatePublication({ ...request, revisions: [] })).toThrow();
    expect(() => validatePublication({ ...request, expectedHead: { releaseId: hash, generation: 1 } })).toThrow();
    expect(() => validatePublication({ ...request, revisions: [revision, revision] })).toThrow();
  });
  it('validates snapshot graph integrity before import', () => {
    const snapshot = { schemaVersion: 1, projectId: 'project_1', activeReleaseId: release.releaseId, releases: [release], revisions: [revision] };
    expect(validateSnapshot(snapshot)).toEqual(snapshot);
    expect(() => validateSnapshot({ ...snapshot, revisions: [] })).toThrow();
    expect(() => validateSnapshot({ ...snapshot, activeReleaseId: hash })).toThrow();
    expect(() => validateSnapshot({ ...snapshot, projectId: 'other' })).toThrow();
  });
});

it('requires successful Git receipts to retain an exact commit identity', () => {
  const receipt = { requestId: 'r', projectId: 'p', releaseId: hash, backend: 'git', gitCommit: null, committedAt: '2026-11-12T00:00:00Z', generation: 1 };
  expect(PublishReceipt.safeParse(receipt).success).toBe(false);
  expect(PublishReceipt.safeParse({ ...receipt, gitCommit: 'a'.repeat(40) }).success).toBe(true);
  expect(PublishReceipt.safeParse({ ...receipt, backend: 'sqlite' }).success).toBe(true);
  expect(PublishReceipt.safeParse({ ...receipt, backend: 'sqlite', gitCommit: 'a'.repeat(40) }).success).toBe(false);
});
it('evaluates candidate content before a final release identity exists', () => {
  const candidateRun = { ...measurement, condition: 'candidate', candidateDigest: report.binding.candidateDigest };
  expect(Measurement.safeParse(candidateRun).success).toBe(true);
  expect(EvaluationReport.safeParse({ ...report, measurements: [candidateRun] }).success).toBe(true);
  expect(EvaluationReport.safeParse({ ...report, measurements: [{ ...candidateRun, candidateDigest: hash }] }).success).toBe(false);
  expect(Measurement.safeParse({ ...candidateRun, releaseId: hash }).success).toBe(false);
});
