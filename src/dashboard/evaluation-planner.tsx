import { useState } from 'react';
import type { DraftRecord } from '../domain/index.js';
import { publicationFeasibility } from '../evaluation/feasibility.js';
import { projectEvaluationLimits as limits } from '../project/evaluation-limits.js';

type Policy = NonNullable<DraftRecord['plan']>['policy'];

export function EvaluationPlanner({ draft, policy }: { draft: DraftRecord; policy: Policy }) {
  const [count, setCount] = useState(String(draft.plan?.suite.tasks.length ?? policy.minimumTasks));
  const tasks = Number(count);
  const valid = Number.isInteger(tasks) && tasks >= limits.minTasks && tasks <= limits.maxTasks;
  const hasBaseline = draft.candidate.baseReleaseId !== null;
  const estimate = valid ? publicationFeasibility(tasks, policy, hasBaseline) : null;
  const withinBudget = estimate && estimate.requestCount <= limits.maxRequests;
  return <details className="evaluation-planner"><summary>Plan a held-out comparison</summary>
    <p>Estimate the requests and best possible result for the project Responses runner before freezing a suite. Exclude the source run, public examples, and variations of the same incident.</p>
    <label>Independent held-out tasks
      <input type="number" min={limits.minTasks} max={limits.maxTasks} step="1" value={count}
        onChange={event => setCount(event.target.value)} />
    </label>
    <div aria-live="polite">
      {estimate ? <>
        <strong>{estimate.possible && withinBudget ? 'A qualifying result is mathematically possible' : 'This comparison cannot qualify as configured'}</strong>
        <p>{tasks} tasks × {policy.repeatsPerTask} repeats × {hasBaseline ? 3 : 2} conditions = <b>{estimate.requestCount} requests</b> for this backend.</p>
        {estimate.reasons.length > 0 && <ul>{estimate.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>}
        {!withinBudget && <p>The project runner accepts a maximum budget of {limits.maxRequests} requests.</p>}
      </> : <p>Enter a whole number from {limits.minTasks} to {limits.maxTasks}.</p>}
    </div>
    <small>This estimate assumes independent tasks and ideal results. Preparing the actual suite and authorizing a live run are separate steps.</small>
  </details>;
}
