import { describe, expect, it } from 'vitest';
import { Approval, Candidate, Release, canonicalJson, digest } from '../../../src/contracts/index.js';
import { createEvaluationPlan } from '../../../src/evaluation/index.js';
import { createRetirementDraft } from '../../../src/domain/retirement.js';
import { candidate as candidateFixture, revision } from '../../contracts/fixtures.js';

const reviewer = { subject: 'reviewer_1', role: 'reviewer' as const, projects: ['project_1'] };
const approval = Approval.parse({
  reviewer: reviewer.subject,
  candidateDigest: digest(candidateFixture),
  evaluationDigest: digest('prior-evaluation'),
  binding: {
    candidateDigest: digest(candidateFixture),
    suiteDigest: digest('prior-suite'),
    agentConfigDigest: digest('prior-agent'),
    policyDigest: digest('prior-policy'),
  },
  approvedAt: '2026-01-01T00:00:00.000Z',
  reason: 'Fixture approval',
});
const secondRevision = {
  ...revision,
  revisionId: undefined,
  content: { ...revision.content, noteId: 'note_2', title: 'Second note' },
};
const validSecondRevision = { ...secondRevision, revisionId: digest({
  schemaVersion: secondRevision.schemaVersion,
  content: secondRevision.content,
  createdAt: secondRevision.createdAt,
  author: secondRevision.author,
}) };
const manifest = {
  schemaVersion: 1 as const,
  projectId: 'project_1',
  parentReleaseId: null,
  candidateDigest: digest(candidateFixture),
  evaluationDigest: approval.evaluationDigest,
  approval,
  notes: [revision, validSecondRevision].map((item) => ({ noteId: item.content.noteId, revisionId: item.revisionId })),
  createdAt: approval.approvedAt,
};
const release = Release.parse({ releaseId: digest(manifest), manifest });
const request = {
  projectId: 'project_1',
  principal: reviewer,
  baseHead: { releaseId: release.releaseId, generation: 1 },
  release,
  revisions: [revision, validSecondRevision],
  retiredNoteIds: ['note_1'],
  candidateId: 'retirement_1',
  createdAt: '2026-02-01T00:00:00.000Z',
};

describe('reviewed retirement candidate', () => {
  it('preserves approved history and creates a fresh candidate that must be evaluated', () => {
    const before = canonicalJson(request.revisions);
    const draft = createRetirementDraft(request);
    expect(canonicalJson(request.revisions)).toBe(before);
    expect(draft).toMatchObject({
      status: 'draft', plan: null, report: null, approval: null,
      candidate: {
        candidateId: 'retirement_1', baseReleaseId: release.releaseId,
        retiredNoteIds: ['note_1'], revisions: [{ content: { noteId: 'note_2' } }],
      },
    });
    expect(Candidate.parse(draft.candidate)).toEqual(draft.candidate);

    const plan = createEvaluationPlan({
      candidate: draft.candidate,
      suite: { suiteId: 'retirement_suite', frozenAt: '2026-02-01T00:00:00.000Z', tasks: [
        { taskId: 'retired_absent', inputDigest: digest('input-1'), graderDigest: digest('grader-1') },
        { taskId: 'retained_present', inputDigest: digest('input-2'), graderDigest: digest('grader-2') },
      ] },
      runner: { adapter: 'fixture', runnerVersion: '1', model: 'fixture', instructionsDigest: digest('instructions'), toolsDigest: digest('tools'), agentConfigDigest: digest('agent') },
      policy: { schemaVersion: 1, criticalFailureDefinition: 'Any regression', maxNewCriticalRegressions: 0, maxQualityLoss: 0, maxCostUsd: null, requireMeasuredCost: false, repeatsPerTask: 3, minimumTasks: 2 },
      simulated: true,
      plannedAt: '2026-02-01T00:01:00.000Z',
    });
    expect(plan.candidate).toEqual(draft.candidate);
    expect(plan.candidate.retiredNoteIds).toEqual(['note_1']);
  });

  it('rejects agents, stale closures, duplicate targets and unknown notes', () => {
    expect(() => createRetirementDraft({ ...request, principal: { ...reviewer, role: 'agent' } })).toThrow('reviewer');
    expect(() => createRetirementDraft({ ...request, baseHead: { releaseId: digest('stale'), generation: 1 } })).toThrow('active project head');
    expect(() => createRetirementDraft({ ...request, revisions: [revision] })).toThrow('exact active release closure');
    expect(() => createRetirementDraft({ ...request, retiredNoteIds: ['note_1', 'note_1'] })).toThrow('unique');
    expect(() => createRetirementDraft({ ...request, retiredNoteIds: ['missing'] })).toThrow('active release');
  });
});
