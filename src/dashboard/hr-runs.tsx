import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { hrPersona, hrTask } from '../contracts/hr.js';
import type { HrMode, HrRun, HrSource } from '../contracts/hr.js';

type Command = (input: Record<string, unknown>) => Promise<any>;
type Props = {
  command: Command;
  canStart: boolean;
  reviewNote: (id: string) => void;
  noteStatuses: ReadonlyMap<string, string>;
  refreshNotes: () => Promise<void>;
};
const sourceLabels = { dashboard: 'Dashboard request', onboarding: 'Employee onboarding event' };
const modeLabels = { demo: 'Local demo', openai: 'OpenAI Responses API' };
const describeError = (error: unknown) => error instanceof Error ? error.message : 'Could not load the run.';
const formatTime = (value: string) => new Date(value).toLocaleString(undefined, { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'medium' }) + ' UTC';

const statusLabels: Record<HrRun['status'], string> = {
  running: 'Run in progress',
  completed: 'Run completed',
  'needs-input': 'Clarification requested',
  unsupported: 'Unsupported request',
  answered: 'Answer provided',
  failed: 'Run failed',
  interrupted: 'Run interrupted',
};

// Version 1.0 stored either a generated fallback or a final question in the outcome field.
const oldFallback = 'No sandbox meeting was booked. Please clarify the attendees, date or working-hour constraints.';
const oldDemoLimit = 'Local demo runs the sample onboarding assignment. Restore the sample task or select OpenAI for a custom request.';

function describeRun(run: HrRun) {
  if (!run.agentReply && run.status === 'needs-input') {
    if (run.outcome === oldDemoLimit && run.mode === 'demo') {
      return { label: statusLabels.unsupported, reply: run.outcome, outcome: 'No sandbox meeting was booked.' };
    }
    if (run.mode === 'openai' && run.outcome === oldFallback) {
      return { label: 'Original reply unavailable', reply: undefined, outcome: 'No sandbox meeting was booked.' };
    }
    if (run.mode === 'openai' && run.outcome.endsWith('?')) {
      return { label: 'Question recorded', reply: run.outcome, outcome: 'No sandbox meeting was booked.' };
    }
  }
  return { label: statusLabels[run.status], reply: run.agentReply, outcome: run.outcome };
}

function RunDetails({ run, reviewNote, noteStatuses }: { run: HrRun } & Pick<Props, 'reviewNote' | 'noteStatuses'>) {
  const { label, reply, outcome } = describeRun(run);
  return <section className="panel hr-detail" aria-label="Selected run">
    <div className="section-heading"><h2>Run detail</h2><span className="badge">{label}</span></div>
    <dl>
      <dt>Persona</dt><dd>{run.persona.name} · v{run.persona.version}</dd>
      <dt>Instructions</dt><dd>{run.persona.instructions}</dd>
      <dt>Assigned by</dt><dd>{sourceLabels[run.source]}</dd>
      {run.trigger && <><dt>Trigger</dt><dd>{run.trigger}</dd></>}
      <dt>Task received</dt><dd className="hr-text">{run.task}</dd>
      <dt>Runner</dt><dd>{modeLabels[run.mode]}{run.model && <> · <code>{run.model}</code></>}</dd>
      <dt>Started</dt><dd><time dateTime={run.createdAt}>{formatTime(run.createdAt)}</time></dd>
      <dt>Run ID</dt><dd><code>{run.id}</code></dd>
    </dl>
    <p role="status">{label} · {run.steps.length} tool calls · {run.notes.length} notes captured</p>
    {(reply || run.mode === 'openai' && run.status !== 'running') && <section aria-label="Agent reply">
      <h3>Agent reply</h3>
      {reply ? <p className="hr-text">{reply}</p> : <p className="muted">The original agent reply is unavailable for this run.</p>}
    </section>}
    {outcome && <section aria-label="Observed outcome"><h3>Observed outcome</h3><p className="hr-text">{outcome}</p></section>}
    {run.meeting && <section className="hr-meeting" id={'meeting-' + run.id} aria-label="Sandbox calendar event">
      <h3>Sandbox calendar event</h3>
      <dl><dt>Event ID</dt><dd><code>{run.meeting.id}</code></dd><dt>Starts</dt><dd>{formatTime(run.meeting.start)}</dd><dt>Ends</dt><dd>{formatTime(run.meeting.end)}</dd><dt>Attendees</dt><dd>{run.meeting.attendees.join(', ')}</dd></dl>
    </section>}
    <h3>Tool activity</h3>
    {run.steps.length === 0 && <p className="muted">No tool calls recorded.</p>}
    <ol className="hr-steps">{run.steps.map(step => <li key={step.id}>
      <details id={'step-' + step.id}>
        <summary><strong>{step.tool}</strong>{typeof step.result.status === 'string' && <> · {step.result.status}</>} <time dateTime={step.at}>{formatTime(step.at)}</time></summary>
        <h4>Input</h4><pre>{JSON.stringify(step.input, null, 2)}</pre>
        <h4>Result</h4><pre>{JSON.stringify(step.result, null, 2)}</pre>
        {run.meeting && step.tool === 'book_meeting' && step.result.status === 'booked' && <a href={'#meeting-' + run.id}>View calendar event</a>}
      </details>
    </li>)}</ol>
    <h3>Notes captured ({run.notes.length})</h3>
    {run.notes.length === 0 && <p className="muted">No notes captured during this run.</p>}
    {run.notes.map(note => <article key={note.candidateId} className="source">
      <h4>{note.title}</h4><p>{note.lesson}</p>
      <p>Captured as draft{noteStatuses.has(note.candidateId) && <> · Current status: {noteStatuses.get(note.candidateId)}</>}</p>
      <div className="hr-evidence">Evidence {note.stepIds.map(id => {
        const index = run.steps.findIndex(step => step.id === id);
        if (index < 0) return <span key={id}>Unavailable step</span>;
        return <a href={'#step-' + id} key={id} onClick={() => {
          const detail = document.getElementById('step-' + id);
          if (detail instanceof HTMLDetailsElement) { detail.open = true; detail.querySelector('summary')?.focus(); }
        }}>Step {index + 1} · {run.steps[index]!.tool}</a>;
      })}</div>
      <button className="secondary" type="button" onClick={() => reviewNote(note.candidateId)}>Review captured note</button>
    </article>)}
    <p className="muted">Published notes delivered to this run: {run.deliveredCount}</p>
  </section>;
}

export function HrRuns({ command, canStart, reviewNote, noteStatuses, refreshNotes }: Props) {
  const [runs, setRuns] = useState<HrRun[]>([]);
  const [ready, setReady] = useState(false);
  const [available, setAvailable] = useState(false);
  const [source, setSource] = useState<HrSource>('dashboard');
  const [task, setTask] = useState(hrTask);
  const [mode, setMode] = useState<HrMode>('demo');
  const [consent, setConsent] = useState(false);
  const [selectedId, setSelectedId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const launch = useRef<{ signature: string; requestId: string } | null>(null);
  const sending = useRef(false);
  const run = runs.find(item => item.id === selectedId);
  useEffect(() => {
    let current = true;
    setReady(false);
    setError('');
    void command({ command: 'hr.list' }).then(({ runs: saved, openaiAvailable }: { runs: HrRun[]; openaiAvailable: boolean }) => {
      if (!current) return;
      setRuns(saved); setAvailable(openaiAvailable); setReady(true);
      setSelectedId(id => saved.some(item => item.id === id) ? id : saved[0]?.id ?? '');
    }).catch(error => { if (current) setError(describeError(error)); });
    return () => { current = false; };
  }, [command, reload]);

  useEffect(() => {
    if (!run || run.status !== 'running') return;
    let current = true;
    const id = run.id;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const updated: HrRun = await command({ command: 'hr.get', id });
        if (!current) return;
        setRuns(existing => existing.map(item => item.id === id ? updated : item));
        if (updated.status === 'running') timer = setTimeout(poll, 500);
      } catch (error) { if (current) setError(describeError(error)); }
    }
    timer = setTimeout(poll, 200);
    return () => { current = false; clearTimeout(timer); };
  }, [command, run?.id, run?.status, reload]);

  useEffect(() => {
    if (!run?.notes.length) return;
    let current = true;
    void refreshNotes().catch(error => { if (current) setError(describeError(error)); });
    return () => { current = false; };
  }, [refreshNotes, run?.id, run?.notes.length]);

  async function start(e: FormEvent) {
    e.preventDefault();
    if (sending.current || !ready || !canStart || (mode === 'openai' && !consent)) return;
    sending.current = true;
    setBusy(true); setError('');
    const assignment = { source, mode, ...(source === 'dashboard' ? { task } : {}) };
    const signature = JSON.stringify(assignment);
    if (launch.current?.signature !== signature) launch.current = { signature, requestId: crypto.randomUUID() };
    try {
      const saved: HrRun = await command({ command: 'hr.start', ...assignment, requestId: launch.current.requestId });
      launch.current = null;
      setConsent(false);
      setRuns(existing => [saved, ...existing.filter(item => item.id !== saved.id)]);
      setSelectedId(saved.id);
    } catch (error) { setError(describeError(error)); }
    finally { sending.current = false; setBusy(false); }
  }

  return <div className="stack hr-runs">
    <section className="panel"><div className="section-heading"><h2>Runs</h2><button className="secondary" disabled={busy} onClick={() => setReload(value => value + 1)}>Refresh runs</button></div>
      {!ready && !error && <p role="status">Loading runs…</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {ready && <><h3>{hrPersona.name}</h3>
        <p>Schedule onboarding meetings in an isolated calendar with synthetic employees. The sandbox date is Wednesday, December 2, 2026.</p>
        {canStart ? <form onSubmit={start} aria-label="Launch HR run"><fieldset disabled={busy} className="hr-fields">
          <div className="two-columns">
            <label className="field">Assignment source<select value={source} onChange={e => {setSource(e.target.value as HrSource); setConsent(false);}}>
              <option value="dashboard">Dashboard request</option><option value="onboarding">Employee onboarding event</option>
            </select></label>
            <label className="field">Execution mode<select value={mode} onChange={e => {setMode(e.target.value as HrMode); setConsent(false);}}>
              <option value="demo">Local demo · scripted</option><option value="openai" disabled={!available}>OpenAI Responses API{!available && ' · unavailable'}</option>
            </select></label>
          </div>
          {source === 'dashboard'
            ? <label className="field">Task<textarea required maxLength={2000} rows={3} value={task} onChange={e => {setTask(e.target.value); setConsent(false);}}/></label>
            : <div><h4>Event-generated task</h4><p>{hrTask}</p></div>}
          {mode === 'demo' ? <p className="muted">The local demo follows the preset scheduling task. Choose OpenAI to submit a custom request.</p> :
            <label className="check"><input type="checkbox" required checked={consent} onChange={e => setConsent(e.target.checked)}/>Send this task and synthetic tool results to OpenAI. Allow up to 8 paid requests with 512 output tokens per request.</label>}
          <button disabled={!ready || busy || (mode === 'openai' && !consent) || (source === 'dashboard' && !task.trim())} type="submit">{busy ? 'Starting…' : source === 'dashboard' ? 'Start run' : 'Trigger onboarding event'}</button>
        </fieldset></form> : <p className="muted">Connect with a reviewer credential to launch a run.</p>}
      </>}
    </section>
    {ready && <section className="panel"><h2>Run history</h2>
      {runs.length ? <label className="field">Inspect run<select value={selectedId} onChange={e => setSelectedId(e.target.value)}>
        {runs.map(item => <option key={item.id} value={item.id}>{formatTime(item.createdAt)} · {sourceLabels[item.source]} · {describeRun(item).label} · {item.id.slice(0, 8)}</option>)}
      </select></label> : <p className="empty">No HR runs recorded.</p>}
    </section>}
    {run && <RunDetails run={run} reviewNote={reviewNote} noteStatuses={noteStatuses}/>}
  </div>;
}
