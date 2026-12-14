import { useState } from 'react';
import type { DraftRecord } from '../domain/index.js';
import './publication-workflow.css';

const stages = [
  { title: 'Source draft', target: 'workflow-source' },
  { title: 'Evaluation', target: 'workflow-evaluation' },
  { title: 'Publication', target: 'workflow-release' },
  { title: 'Verification', target: 'workflow-verify' },
] as const;

type Group = 'Evaluation' | 'Publication' | 'Verification' | 'Closed';
type Work = { group: Group; stage: number; action: string; detail: string };

function nextWork(draft: DraftRecord): Work {
  if (draft.status === 'rejected') return {
    group: 'Closed', stage: 2, action: 'Inspect closed candidate',
    detail: draft.rejection?.reason || 'This proposal was closed.',
  };
  if (draft.receipt) return {
    group: 'Verification', stage: 3, action: 'Inspect published release',
    detail: 'Use the release ID on the receipt to read back the evaluated notes.',
  };
  if (draft.status === 'publishing') return {
    group: 'Publication', stage: 2, action: 'Resume publication',
    detail: 'Retry with the original publication request ID to recover the receipt.',
  };
  if (draft.report?.eligibleForApproval) return {
    group: 'Publication', stage: 2, action: 'Publish evaluated version',
    detail: 'The evaluation qualifies this candidate version. Publish it with a request ID that you can reuse if interrupted.',
  };
  if (draft.report) return {
    group: 'Evaluation', stage: 1, action: 'Inspect evaluation hold',
    detail: draft.report.reasons[0] || 'The recorded evaluation does not qualify this candidate for publication.',
  };
  if (draft.plan?.simulated) return {
    group: 'Evaluation', stage: 1, action: 'Prepare a real comparison',
    detail: 'The frozen plan is simulated. Publication requires qualifying evidence from a real comparison.',
  };
  if (draft.plan) return {
    group: 'Evaluation', stage: 1, action: 'Collect paired evidence',
    detail: 'Inspect the frozen tasks, runner, inputs and budget before running the comparison.',
  };
  return {
    group: 'Evaluation', stage: 1, action: 'Design a held-out comparison',
    detail: 'Reserve independent, unseen cases and private grading keys. Exclude the source run and public development examples.',
  };
}

function candidateTitle({ candidate }: DraftRecord) {
  if (candidate.retiredNoteIds.length) return 'Retire ' + candidate.retiredNoteIds.join(', ');
  return candidate.revisions.at(-1)?.content.title || 'Untitled candidate';
}

function EvaluationCommands({ draft }: { draft: DraftRecord }) {
  const { candidateId, version } = draft.candidate;
  return <details className="pub-commands">
    <summary>Prepare an evaluation with the CLI</summary>
    <p>Set <code>MEMNOTE_CREDENTIAL_FILE</code> to your reviewer credential and <code>CHECKS_FILE</code> to the held-out evaluation specification.</p>
    {draft.plan && <p>This candidate already has a frozen plan. Inspect the existing evaluation using its ID. Preparing a new plan replaces the candidate’s evaluation evidence.</p>}
    <pre>{`memnote evaluate prepare \\\n  --candidate ${candidateId} --version ${version} --spec "$CHECKS_FILE"`}</pre>
    <p>Use the evaluation ID returned by preparation to inspect feasibility, exact model inputs, request count, and token budget before authorizing paid execution.</p>
    <pre>{`memnote evaluate inspect --evaluation EVALUATION_ID`}</pre>
  </details>;
}

export function PublicationWorkflow({ draft, verified }: { draft: DraftRecord; verified: boolean }) {
  const work = nextWork(draft);
  const plan = draft.plan;
  const sourceRuns = new Set(draft.candidate.revisions.flatMap(({ content }) => {
    const sessionId = content.sessionEvidence?.source.sessionId;
    return [...(sessionId ? [sessionId] : []), ...content.evidence.flatMap(e => e.sourceRunId ? [e.sourceRunId] : [])];
  }));
  const stageLabels = [
    sourceRuns.size ? `${sourceRuns.size} linked run${sourceRuns.size === 1 ? '' : 's'}` : 'Candidate saved',
    draft.report ? (draft.report.eligibleForApproval ? 'Qualifying report' : 'On hold') : plan ? (plan.simulated ? 'Simulated plan' : 'Plan frozen') : draft.rejection ? 'Comparison closed' : 'Awaiting evidence',
    draft.receipt ? 'Receipt issued' : draft.status === 'publishing' ? 'In progress' : draft.rejection ? 'Closed' : 'Awaiting release',
    verified ? 'Notes matched' : draft.receipt ? 'Ready to check' : 'Awaiting receipt',
  ];
  return <section className="panel pub-workflow" aria-label="Publication workflow">
    <h2>Publication workflow</h2>
    <p className="pub-candidate-name">{candidateTitle(draft)} · Version {draft.candidate.version}</p>
    <ol className="pub-stages" aria-label="Publication stages">
      {stages.map(({ title, target }, index) => <li key={target}>
        <a href={'#' + target} aria-current={index === work.stage ? 'step' : undefined}>
          <strong>{title}</strong><span>{stageLabels[index]}</span>
        </a>
      </li>)}
    </ol>
    <div className="pub-next">
      <div><small>{verified ? 'Release readback' : draft.rejection ? 'Historical record' : 'Next action'}</small><h3>{verified ? 'Release contents verified' : work.action}</h3><p>{verified ? 'The stored revisions match this evaluated candidate.' : work.detail}</p></div>
      <a href={'#' + stages[work.stage]!.target}>Open {stages[work.stage]!.title.toLowerCase()} <span aria-hidden="true">↓</span></a>
    </div>
    {plan?.suite?.tasks && <p className="pub-plan"><strong>{plan.suite.tasks.length} held-out tasks</strong>
      {plan.policy && <> · {plan.policy.repeatsPerTask} repeats per condition</>}
      {plan.candidate && <> · {plan.candidate.baseReleaseId ? '3 conditions' : '2 conditions'}</>}
      {plan.policy && plan.suite.tasks.length < plan.policy.minimumTasks && '. The frozen suite falls below the policy minimum.'}
    </p>}
    {work.group === 'Evaluation' && <EvaluationCommands draft={draft} />}
  </section>;
}

const filters = ['All', 'Evaluation', 'Publication', 'Verification', 'Closed'] as const;
type Filter = typeof filters[number];

export function PublicationQueue({ drafts, onOpen, onCreate, canCreate }: {
  drafts: DraftRecord[]; onOpen: (draft: DraftRecord) => void; onCreate: () => void; canCreate: boolean;
}) {
  const [filter, setFilter] = useState<Filter>('All');
  const rows = drafts.map(draft => ({ draft, work: nextWork(draft) }));
  const visible = rows.filter(({ work }) => filter === 'All' || work.group === filter);
  return <section className="panel pub-queue" aria-label="Publication queue">
    <div className="pub-queue-heading"><h2>Publication queue</h2>
      {canCreate && <button className="secondary" onClick={onCreate}>New proposal</button>}
    </div>
    {rows.length > 0 && <div role="group" aria-label="Filter publication queue" className="pub-filters">
      {filters.map(name => <button key={name} type="button" aria-pressed={filter === name} onClick={() => setFilter(name)}>
        {name} <span>{name === 'All' ? rows.length : rows.filter(row => row.work.group === name).length}</span>
      </button>)}
    </div>}
    {visible.length ? <ul className="pub-rows">{visible.map(({ draft, work }) => {
      const revision = draft.candidate.revisions.at(-1);
      return <li key={draft.candidate.candidateId}><button onClick={() => onOpen(draft)}>
        <span className="pub-note"><strong>{candidateTitle(draft)}</strong>
          <small>Version {draft.candidate.version}{revision && !draft.candidate.retiredNoteIds.length && <> · {revision.content.applicability.scope}</>}</small>
        </span>
        <span className="pub-row-action">{work.action} <span aria-hidden="true">→</span></span>
      </button></li>;
    })}</ul> : <p className="empty">{rows.length ? 'No proposals in this stage.' : canCreate ? 'The publication queue is empty. Add a proposal here or submit a source-linked draft from an agent run.' : 'The publication queue is empty. An agent can submit a source-linked draft.'}</p>}
  </section>;
}
