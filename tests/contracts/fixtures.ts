import { digest, revisionDigest } from '../../src/contracts/index.js';
export const time = '2026-11-12T00:00:00.000Z';
export const hash = digest('synthetic');
export const payload = { schemaVersion: 1 as const, content: { noteId: 'note_1', projectId: 'project_1', kind: 'lesson' as const, title: 'Check fixture path', experience: 'A synthetic test used the wrong path.', lesson: 'Resolve fixture paths from the test file.', evidence: [{ source: 'fixture:test', digest: hash, verification: 'verified' as const, observedAt: time }], applicability: { scope: 'Synthetic repository tests', prerequisites: [], exceptions: ['Generated fixtures'] }, expiresAt: null, provenance: 'Synthetic unit test' }, createdAt: time, author: 'agent_1' };
export const sessionDraft = {
  source: { kind: 'live' as const, sessionId: 'fixture_session', firstTurn: 'one', lastTurn: 'one',
    text: 'Agent: I resolved the fixture against the working directory. Test result: file missing. The path was relative to the test module.' },
  drafter: { kind: 'model' as const, name: 'synthetic-drafter' },
};
export const revision = { ...payload, revisionId: revisionDigest(payload) };
export const candidate = { schemaVersion: 1 as const, candidateId: 'candidate_1', projectId: 'project_1', version: 1, baseReleaseId: null, revisions: [revision], retiredNoteIds: [], createdAt: time };
export const binding = { candidateDigest: digest(candidate), suiteDigest: hash, agentConfigDigest: hash, policyDigest: hash };
export const manifest = { schemaVersion: 1 as const, projectId: 'project_1', parentReleaseId: null, candidateDigest: binding.candidateDigest, evaluationDigest: hash, approval: { reviewer: 'reviewer_1', candidateDigest: binding.candidateDigest, evaluationDigest: hash, binding, approvedAt: time, reason: 'Synthetic only' }, notes: [{ noteId: 'note_1', revisionId: revision.revisionId }], createdAt: time };
export const release = { releaseId: digest(manifest), manifest };
export const runner = { adapter: 'fake', runnerVersion: '1', model: 'simulated', instructionsDigest: hash, toolsDigest: hash, agentConfigDigest: hash };
export const measurement = { taskId: 'task_1', repeat: 0, condition: 'no-memory' as const, releaseId: null, candidateDigest: null, inputDigest: hash, runner, simulated: true, quality: null, criticalFailures: null, tokens: null, toolCalls: null, elapsedMs: null, costUsd: null };
export const report = { schemaVersion: 1 as const, binding, baselineReleaseId: null, measurements: [measurement], quality: 'insufficient-evidence' as const, pairedTaskInterval: null, newCriticalRegressions: null, costDeltaUsd: null, eligibleForApproval: false, reasons: ['Synthetic protocol fixture'] };
