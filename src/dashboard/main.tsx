import { cloneElement, useCallback, useEffect, useId, useRef, useState } from 'react';
import type { FormEvent, ReactNode, ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { DraftRecord } from '../domain/index.js';
import type { Release, Revision } from '../contracts/index.js';
import { HrRuns } from './hr-runs.js';
import './style.css';
import { canonicalJson } from '../contracts/canonical-json.js';
import { PublicationWorkflow, PublicationQueue } from './publication-workflow.js';
import { ReleaseReadback } from './release-readback.js';
import { EvaluationPlanner } from './evaluation-planner.js';

type Note = Revision['content'];
type Status = { projectId: string; backend: string; principal: { subject: string; role: string }; head: { releaseId: string | null; generation: number }; policy: NonNullable<DraftRecord['plan']>['policy'] };
type Command = (input: Record<string, unknown>) => Promise<any>;
type Perform = (action: () => Promise<void>) => void;
const label = (value: string) => value.replaceAll('-', ' ');
const short = (value: string | null) => value ? value.slice(0, 12) : 'No published release';
const json = (value: unknown) => JSON.stringify(value, null, 2);
const lines = (value: string) => value.split('\n').map(v => v.trim()).filter(Boolean);

function Json({ value, title = 'Full record' }: { value: unknown; title?: string }) { return <details><summary>{title}</summary><pre>{json(value)}</pre></details>; }
function Field({ name, children, hint }: { name: string; children: ReactNode; hint?: string }) { const id = useId(); return <div className="field"><label htmlFor={id}>{name}</label>{cloneElement(children as ReactElement<Record<string, unknown>>, { id, ...(hint ? { 'aria-describedby': `${id}-hint` } : {}) })}{hint && <small id={`${id}-hint`}>{hint}</small>}</div>; }
function Badge({ children }: { children: string }) { return <span className={`badge ${children}`}>{label(children)}</span>; }

function NoteView({ note }: { note: Note }) {
  return <article className="note"><div className="eyebrow">{note.kind} · {note.noteId}</div><h3>{note.title}</h3><h4>Experience</h4><p>{note.experience}</p><h4>Lesson</h4><p className="lesson">{note.lesson}</p><h4>Applicability</h4><p>{note.applicability.scope}</p><dl><dt>Prerequisites</dt><dd>{note.applicability.prerequisites.join('; ') || 'None recorded'}</dd><dt>Exceptions</dt><dd>{note.applicability.exceptions.join('; ') || 'None recorded'}</dd><dt>Expires</dt><dd>{note.expiresAt || 'No expiry'}</dd><dt>Provenance</dt><dd>{note.provenance}</dd></dl><h4>Source evidence</h4>{note.evidence.map((source, i) => <div className="source" key={i}><Badge>{source.verification}</Badge><p>{source.source}</p>{source.sourceRunId && <p>Source run <code>{source.sourceRunId}</code></p>}<small>{source.observedAt}</small>{source.digest && <code>{source.digest}</code>}</div>)}</article>;
}

function newNote(projectId: string): Note { return { noteId: '', projectId, kind: 'lesson', title: '', experience: '', lesson: '', evidence: [{ source: '', digest: null, verification: 'unverified', observedAt: new Date().toISOString() }], applicability: { scope: '', prerequisites: [], exceptions: [] }, expiresAt: null, provenance: '' }; }

function NoteEditor({ initial, onSave, pending, editing = false }: { initial: Note; onSave: (note: Note) => Promise<void>; pending: boolean; editing?: boolean }) {
  const [note, setNote] = useState(initial);
  const [evidence, setEvidence] = useState(json(initial.evidence));
  const [error, setError] = useState(''); const [saving, setSaving] = useState(false);
  const dirty = json(initial) !== json(note) || evidence !== json(initial.evidence);
  let previewEvidence: unknown = evidence; try { previewEvidence = JSON.parse(evidence); } catch { /* Keep malformed edits visible for correction. */ }
  const field = (key: 'title' | 'experience' | 'lesson' | 'provenance', name: string) => <Field name={`${name} *`}><textarea name={key} required maxLength={32000} value={note[key]} onChange={e => setNote({ ...note, [key]: e.target.value })} rows={key === 'lesson' ? 4 : 2} /></Field>;
  async function submit(event: FormEvent) {
    event.preventDefault(); if (saving) return; setError(''); setSaving(true);
    try { await onSave({ ...note, evidence: JSON.parse(evidence) }); }
    catch (error) { setError(error instanceof SyntaxError ? 'Evidence must be a JSON array of source records.' : error instanceof Error ? error.message : 'Could not save this note.'); } finally { setSaving(false); }
  }
  return <form onSubmit={event => { void submit(event); }} aria-label={editing ? 'Edit note' : 'Create note'}>
    <p className="muted">Required fields are marked *. Saving an edit invalidates its evaluation.</p>
    {error && <div role="alert" className="error">{error}</div>}
    <div className="two-columns"><Field name="Note ID *"><input name="noteId" required pattern="[A-Za-z0-9][A-Za-z0-9_-]{0,127}" readOnly={editing} value={note.noteId} onChange={e => setNote({ ...note, noteId: e.target.value })} /></Field><Field name="Kind"><select name="kind" value={note.kind} onChange={e => setNote({ ...note, kind: e.target.value as Note['kind'] })}>{['lesson', 'procedure', 'decision', 'pitfall'].map(kind => <option key={kind}>{kind}</option>)}</select></Field></div>
    {field('title', 'Title')}{field('experience', 'Experience')}{field('lesson', 'Lesson')}
    <Field name="Applicability scope *"><input name="scope" required maxLength={32000} value={note.applicability.scope} onChange={e => setNote({ ...note, applicability: { ...note.applicability, scope: e.target.value } })} /></Field>
    <div className="two-columns"><Field name="Prerequisites" hint="One exact context per line"><textarea name="prerequisites" value={note.applicability.prerequisites.join('\n')} onChange={e => setNote({ ...note, applicability: { ...note.applicability, prerequisites: e.target.value.split('\n') } })} onBlur={() => setNote({ ...note, applicability: { ...note.applicability, prerequisites: lines(note.applicability.prerequisites.join('\n')) } })} /></Field><Field name="Exceptions" hint="One exact context per line"><textarea name="exceptions" value={note.applicability.exceptions.join('\n')} onChange={e => setNote({ ...note, applicability: { ...note.applicability, exceptions: e.target.value.split('\n') } })} onBlur={() => setNote({ ...note, applicability: { ...note.applicability, exceptions: lines(note.applicability.exceptions.join('\n')) } })} /></Field></div>
    {field('provenance', 'Provenance')}
    <Field name="Expiry" hint="Optional ISO timestamp, for example 2027-01-01T00:00:00.000Z"><input name="expiry" value={note.expiresAt ?? ''} onChange={e => setNote({ ...note, expiresAt: e.target.value || null })} /></Field>
    <Field name="Evidence JSON *" hint="Source, digest (or null), verification and observedAt for each record"><textarea className="code-input" name="evidence" required rows={7} value={evidence} onChange={e => setEvidence(e.target.value)} spellCheck={false} /></Field>
    {editing && dirty && <details open><summary>Unsaved changes compared with saved note</summary><div className="two-columns"><div><h4>Saved</h4><pre>{json(initial)}</pre></div><div><h4>Your edit</h4><pre>{json({ ...note, evidence: previewEvidence })}</pre></div></div></details>}
    <button disabled={pending || saving} type="submit">{pending || saving ? 'Saving…' : editing ? 'Save note changes' : 'Submit draft'}</button>
  </form>;
}

const responseOriginLabels = {
  'scripted-fixture': 'Scripted fixture',
  'real-agent-run': 'Reported real agent run',
  'reviewer-attested': 'Attested (generation unspecified)',
};

function EvaluationOrigins({ draft }: { draft: DraftRecord }) {
  if (!draft.plan) return null;
  type Measurement = NonNullable<DraftRecord['report']>['measurements'][number];
  const measured = new Map<string, { origin: Measurement['taskOrigin']; responses: Set<string> }>();
  for (const row of draft.report?.measurements ?? []) {
    const task = measured.get(row.taskId) ?? { origin: row.taskOrigin, responses: new Set<string>() };
    const mode = row.responseOrigin ?? (row.simulated ? 'scripted-fixture' : 'reviewer-attested');
    task.responses.add(responseOriginLabels[mode]);
    measured.set(row.taskId, task);
  }
  return <details>
    <summary>Task and response origins</summary>
    <div className="origins-scroll" role="region" aria-label="Evaluation origins" tabIndex={0}>
      <table className="origins-table" aria-label="Origins by evaluation task">
        <thead><tr><th scope="col">Task</th><th scope="col">Task origin</th><th scope="col">Response origin</th></tr></thead>
        <tbody>{draft.plan.suite.tasks.map(task => {
          const measurement = measured.get(task.taskId);
          const origin = measurement?.origin ?? task.taskOrigin;
          return <tr key={task.taskId}>
            <th scope="row">{task.taskId}</th>
            <td>{origin?.kind === 'observed-incident' ? <>Observed incident <code>{origin.sourceRunId}</code></>
              : origin?.kind === 'constructed-case' ? 'Constructed case' : 'Unknown'}</td>
            <td>{measurement ? [...measurement.responses].join(' · ') : 'No response recorded'}</td>
          </tr>;
        })}</tbody>
      </table>
    </div>
  </details>;
}

function Evaluation({ policy, draft, command, perform, refresh, pending, reviewer }: { policy: Status['policy']; draft: DraftRecord; command: Command; perform: Perform; refresh: () => Promise<void>; pending: boolean; reviewer: boolean }) {
  const [suite, setSuite] = useState(''); const [runner, setRunner] = useState(''); const [measurements, setMeasurements] = useState('[]');
  const [simulated, setSimulated] = useState(true); const [attestation, setAttestation] = useState('');
  const version = { candidateId: draft.candidate.candidateId, expectedVersion: draft.candidate.version };
  const report = draft.report;
  return <section className="panel" id="workflow-evaluation" tabIndex={-1}><h3>Evaluation evidence</h3><p>Compare frozen held-out tasks with the same agent configuration. Quality, regressions, cost and uncertainty are separate decisions.</p>
    {report ? <><div className="metrics"><div><small>Quality</small><strong>{label(report.quality)}</strong></div><div><small>New critical regressions</small><strong>{report.newCriticalRegressions ?? 'Unavailable'}</strong></div><div><small>Cost difference (USD)</small><strong>{report.costDeltaUsd ?? 'Unavailable'}</strong></div><div><small>95% paired task interval</small><strong>{report.pairedTaskInterval?.map(n => n.toFixed(3)).join(' to ') ?? 'Unavailable'}</strong></div></div><p><Badge>{report.eligibleForApproval ? 'eligible-for-publication' : 'publication-blocked'}</Badge></p><ul>{report.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul><Json value={report} title="Inspect full evaluation report" /></> : <div className="empty">Insufficient evidence. No evaluation report has been recorded for this version.</div>}
    {!['published', 'publishing', 'rejected'].includes(draft.status) && <EvaluationPlanner key={draft.candidate.version} draft={draft} policy={draft.plan?.policy ?? policy} />}
    <EvaluationOrigins draft={draft} />
    {draft.attestation && <blockquote><strong>Evidence attestation</strong><p>{draft.attestation.statement}</p><small>{draft.attestation.reviewer} · {draft.attestation.recordedAt}</small></blockquote>}
    {draft.plan && <Json value={draft.plan} title="Inspect frozen evaluation plan" />}
    {reviewer && !['published', 'publishing', 'rejected'].includes(draft.status) && <>
      <details><summary>Prepare evaluation</summary><form aria-label="Prepare evaluation" onSubmit={e => { e.preventDefault(); perform(async () => { await command({ command: 'evaluation.plan', ...version, suite: JSON.parse(suite), runner: JSON.parse(runner), simulated }); await refresh(); }); }}>
        <p>Supply a frozen suite and runner identity from your evaluation setup. Preparing a new plan clears existing evaluation evidence.</p>
        <Field name="Frozen suite JSON *"><textarea name="suite" className="code-input" rows={6} required value={suite} onChange={e => setSuite(e.target.value)} /></Field><Field name="Runner identity JSON *"><textarea name="runner" className="code-input" rows={5} required value={runner} onChange={e => setRunner(e.target.value)} /></Field>
        <label className="check"><input type="checkbox" checked={simulated} onChange={e => setSimulated(e.target.checked)} /> Simulated protocol check (ineligible for publication)</label>
        <button disabled={pending} type="submit">Freeze evaluation plan</button>
      </form></details>
      {draft.plan && <details><summary>Record measurements</summary><form aria-label="Record measurements" onSubmit={e => { e.preventDefault(); perform(async () => { await command({ command: 'evaluation.record', ...version, planDigest: draft.plan!.planDigest, measurements: JSON.parse(measurements), ...(!draft.plan!.simulated ? { attestation } : {}) }); await refresh(); }); }}>
        <p>{draft.plan.simulated ? 'Simulated plan: these measurements cannot authorize publication.' : 'Real-measurement intake requires your explicit attestation. Imported measurements are human-attested, not independently verified by this screen.'}</p>
        <Field name="Measurement matrix JSON *"><textarea name="measurements" className="code-input" required rows={8} value={measurements} onChange={e => setMeasurements(e.target.value)} /></Field>
        {!draft.plan.simulated && <Field name="Measurement attestation *"><textarea name="attestation" required value={attestation} onChange={e => setAttestation(e.target.value)} /></Field>}
        <button disabled={pending} type="submit">Record and evaluate</button>
      </form></details>}
    </>}
  </section>;
}

function Review({ policy, draft, allDrafts, command, perform, refresh, pending, reviewer }: { policy: Status['policy']; draft: DraftRecord; allDrafts: DraftRecord[]; command: Command; perform: Perform; refresh: () => Promise<void>; pending: boolean; reviewer: boolean }) {
  const [editing, setEditing] = useState<string | null>(null);
  const [publishId, setPublishId] = useState<string>(() => draft.status === 'publishing' ? '' : crypto.randomUUID());
  const version = { candidateId: draft.candidate.candidateId, expectedVersion: draft.candidate.version };
  const savedRequestId = draft.status === 'publishing' ? draft.pendingPublicationRequestId : undefined;
  const requestId = savedRequestId ?? publishId;
  const [retriedReceipt, setRetriedReceipt] = useState<string | null>(null);
  const base = allDrafts.find(d => d.receipt?.releaseId === draft.candidate.baseReleaseId);
  const editable = !['published', 'publishing', 'rejected'].includes(draft.status);
  const readyToPublish = draft.status === 'publishing' || (editable && draft.report?.eligibleForApproval === true);
  const [checkedRelease, setCheckedRelease] = useState<string | null>(null);
  return <div className="stack"><PublicationWorkflow draft={draft} verified={!!draft.receipt && checkedRelease === draft.receipt.releaseId} /><section className="panel" id="workflow-source" tabIndex={-1}><div className="section-heading"><div><div className="eyebrow">Candidate · version {draft.candidate.version}</div><h2>Review proposal</h2></div><Badge>{draft.status}</Badge></div><code>{draft.candidate.candidateId}</code><p>Based on {short(draft.candidate.baseReleaseId)}. Review the saved content below before making a decision.</p><button className="secondary" disabled={pending} onClick={() => perform(async () => { await refresh(); setEditing(null); })}>Reload saved proposal</button>
      {draft.candidate.retiredNoteIds.length > 0 && <section><h3>Notes being retired</h3>
        {draft.candidate.retiredNoteIds.map(noteId => {
          const original = base?.candidate.revisions.find(revision => revision.content.noteId === noteId);
          return <div key={noteId}><code>{noteId}</code>{original && <details><summary>Inspect previous revision of {noteId}</summary><NoteView note={original.content} /></details>}</div>;
        })}
      </section>}
      {draft.candidate.revisions.map(revision => { const previous = base?.candidate.revisions.find(r => r.content.noteId === revision.content.noteId); return <section className="revision" key={revision.revisionId}><NoteView note={revision.content} />{previous ? <details><summary>{previous.revisionId === revision.revisionId ? 'Unchanged from base release' : 'Compare with base release'}</summary><div className="two-columns"><div><h4>Previous</h4><NoteView note={previous.content} /></div><div><h4>Proposed</h4><NoteView note={revision.content} /></div></div></details> : <p className="muted">New note in this candidate.</p>}{editable && <button className="secondary" disabled={pending} onClick={() => setEditing(editing === revision.content.noteId ? null : revision.content.noteId)}>{editing === revision.content.noteId ? 'Close editor' : `Edit ${revision.content.noteId}`}</button>}{editing === revision.content.noteId && <NoteEditor key={`${draft.candidate.version}-${revision.revisionId}`} initial={revision.content} editing pending={pending} onSave={async content => { await command({ command: 'draft.edit', ...version, content }); await refresh(); setEditing(null); }} />}</section>; })}
    </section>
    <Evaluation policy={policy} draft={draft} command={command} perform={perform} refresh={refresh} pending={pending} reviewer={reviewer} />
    <section className="panel" id="workflow-release" tabIndex={-1}><h3>Publication</h3>
      {draft.status === 'rejected' && <p>This historical candidate is closed. {draft.rejection?.reason}</p>}
      {editable && !readyToPublish && <p>A qualifying evaluation for this candidate version is required to publish.</p>}
      {reviewer && readyToPublish && <><Field name="Publication request ID" hint="Keep this ID for safe retry if a connection is lost."><input value={requestId} readOnly={!!savedRequestId} placeholder="Original request ID for a pending publication" onChange={e => setPublishId(e.target.value)} /></Field><button disabled={pending || !!editing || !requestId.trim()} onClick={() => perform(async () => { await command({ command: 'publish', ...version, requestId }); await refresh(); })}>{draft.status === 'publishing' ? 'Retry publication' : 'Publish eligible candidate'}</button></>}
      {draft.receipt && <Json value={draft.receipt} title="Publication receipt" />}
      {reviewer && draft.receipt && <div><button className="secondary" disabled={pending} onClick={() => perform(async () => {
        const original = draft.receipt!;
        setRetriedReceipt(null);
        const retry = await command({ command: 'publish', ...version, requestId: original.requestId });
        if (canonicalJson(original) !== canonicalJson(retry)) throw new Error('The retry returned a different publication receipt.');
        setRetriedReceipt(original.releaseId);
      })}>Confirm original receipt</button>
        {retriedReceipt === draft.receipt.releaseId && <p role="status">The identical retry returned the original receipt.</p>}
      </div>}
    </section>
    <section className="panel" id="workflow-verify" tabIndex={-1}><h3>Verify release</h3>
      {draft.receipt ? <ReleaseReadback draft={draft} command={command} onCheck={setCheckedRelease} /> : <p>The release ID becomes available after publication.</p>}
    </section>
  </div>;
}

async function command(input: Record<string, unknown>) {
  const response = await fetch('/v1/dashboard/commands', {
    method: 'POST', mode: 'same-origin', credentials: 'omit', redirect: 'error',
    headers: { 'Content-Type': 'application/json', 'X-Memnote-Request': '1' },
    body: JSON.stringify(input), signal: AbortSignal.timeout(30000),
  });
  if (!response.headers.get('content-type')?.includes('application/json')) {
    throw new Error('The local dashboard service returned an unexpected response.');
  }
  const result = await response.json();
  if (!response.ok || !result.ok) {
    const error = result.error;
    if (!error?.code || !error.message) throw new Error('The local dashboard request failed.');
    const recovery = error.code === 'conflict' ? '. Your changes are retained. Reload the saved proposal before trying again.' : '';
    throw new Error(`${error.code}: ${error.message}${recovery}`);
  }
  return result.value;
}

function App() {
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<Status | null>(null);
  const [drafts, setDrafts] = useState<DraftRecord[]>([]);
  const [releases, setReleases] = useState<Release[]>([]);
  const [page, setPage] = useState('Overview'); const [selected, setSelected] = useState<DraftRecord | null>(null); const [pending, setPending] = useState(false); const [error, setError] = useState(''); const [notice, setNotice] = useState('');
  const [query, setQuery] = useState(''); const [memoryFilter, setMemoryFilter] = useState('all'); const [creating, setCreating] = useState(false); const [session, setSession] = useState(''); const [traces, setTraces] = useState<unknown>(null); const [rollbackReason, setRollbackReason] = useState('');
  const heading = useRef<HTMLHeadingElement>(null); const rollbackIds = useRef(new Map<string, string>());
  useEffect(() => { heading.current?.focus(); }, [page]);
  const refreshNotes = useCallback(async () => { setDrafts(await command({ command: 'draft.list' })); }, []);
  const refresh = useCallback(async () => {
    const nextStatus = await command({ command: 'status' });
    const nextDrafts: DraftRecord[] = await command({ command: 'draft.list' });
    const nextReleases = await command({ command: 'release.list' });
    setStatus(nextStatus);
    setDrafts(nextDrafts);
    setReleases(nextReleases);
    setSelected(current => current && (nextDrafts.find(draft => draft.candidate.candidateId === current.candidate.candidateId) ?? null));
  }, []);
  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError('');
    try { await refresh(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not load the dashboard.'); }
    finally { setLoading(false); }
  }, [refresh]);
  useEffect(() => { void loadDashboard(); }, [loadDashboard]);
  const perform: Perform = action => { setPending(true); setError(''); setNotice(''); void action().then(() => setNotice('Done.')).catch(error => setError(error instanceof SyntaxError ? 'Enter valid JSON matching the requested record.' : error instanceof Error ? error.message : 'The local operation failed.')).finally(() => setPending(false)); };
  const reviewer = status?.principal.role === 'reviewer';
  function openDraft(draft: DraftRecord) { setSelected(draft); setPage('Review'); setCreating(false); setError(''); }
  const matchingDrafts = drafts.filter(d => d.candidate.revisions.some(r => `${r.content.title} ${r.content.lesson} ${r.content.noteId} ${r.content.kind} ${r.content.applicability.scope}`.toLowerCase().includes(query.trim().toLowerCase())));
  const visibleDrafts = matchingDrafts.filter(d => memoryFilter === 'all' || (memoryFilter === 'needs-review' ? !['published', 'rejected'].includes(d.status) : d.status === memoryFilter));
  return <><a className="skip" href="#main">Skip to content</a><div className="app"><aside><a className="brand" href="#main"><span className="brand-mark">m</span><span>memnote<small>TRUSTED AGENT MEMORY</small></span></a><nav aria-label="Main">{['Overview', 'Review', 'Memory', 'Agents'].map((item, i) => <button key={item} aria-current={page === item ? 'page' : undefined} onClick={() => { setPage(item); setError(''); }}><span aria-hidden="true">{['◫', '◈', '▤', '◎'][i]}</span>{item}</button>)}</nav></aside><div className="content"><header><span>{status?.projectId}</span><div><span className="backend">{status?.backend}</span></div></header><main id="main" tabIndex={-1}><div className="page-heading"><div><div className="eyebrow">Learn · Prove · Publish</div><h1 ref={heading} tabIndex={-1}>{page}</h1><p>{({ Overview: 'Track proposals from their source run to a published release.', Review: 'Inspect the lesson, its boundaries, and the evidence behind it.', Memory: 'Explore proposals and the immutable releases your agents can consume.', Agents: 'Run the HR coordinator and inspect its tools, captured notes, and delivery traces.' } as Record<string, string>)[page]}</p></div>{status && <button className="secondary" disabled={pending} onClick={() => perform(refresh)}>Refresh</button>}</div>
      {error && <div className="error" role="alert">{error}</div>}<div className="sr-status" role="status">{pending ? 'Working…' : notice}</div>
      {loading ? <section className="panel" role="status">Loading dashboard…</section> : !status ? <section className="panel">
        <h2>Dashboard unavailable</h2>
        <button onClick={() => void loadDashboard()}>Retry</button>
      </section> : <>
      {page === 'Overview' && <><PublicationQueue drafts={drafts} onOpen={openDraft} canCreate={!!reviewer} onCreate={() => { setPage('Memory'); setCreating(true); }} /><div className="metrics overview-metrics"><div><small>Unpublished proposals</small><strong>{drafts.filter(d => !['published', 'rejected'].includes(d.status)).length}</strong></div><div><small>Published releases</small><strong>{releases.length}</strong></div><div><small>Evidence eligible</small><strong>{drafts.filter(d => d.report?.eligibleForApproval && d.status !== 'published').length}</strong></div></div><section className="panel active-release"><div><div className="eyebrow">Active memory</div><h2>{status.head.releaseId ? 'A published release is active' : 'No memory published yet'}</h2><p>{status.head.releaseId ? 'Sessions consume exact releases. Existing sessions keep their pin until refreshed.' : 'Drafts stay out of retrieval until a qualifying candidate is published.'}</p><code>{status.head.releaseId ?? 'Start with a proposal, then build its evidence.'}</code></div><span className="seal" aria-hidden="true">{status.head.releaseId ? '✓' : '—'}</span></section><Json value={status.policy} title="Project evaluation policy" /></>}
      {page === 'Review' && <>{selected ? <><button className="text-button" onClick={() => setSelected(null)}>← All proposals</button><Review policy={status.policy} key={selected.candidate.candidateId} draft={selected} allDrafts={drafts} command={command} perform={perform} refresh={refresh} pending={pending} reviewer={!!reviewer} /></> : <section className="panel"><h2>Proposals</h2>{drafts.length ? drafts.map(d => <button className="queue-row" key={d.candidate.candidateId} onClick={() => openDraft(d)}><span><strong>{d.candidate.revisions.at(-1)?.content.title}</strong><small>Version {d.candidate.version} · {short(d.candidate.candidateId)}</small></span><Badge>{d.status}</Badge></button>) : <p className="empty">No proposals yet. Create a draft in Memory.</p>}</section>}</>}
      {page === 'Memory' && <div className="stack"><section className="panel library"><div className="section-heading"><div><div className="eyebrow">Memory library</div><h2>Notes & proposals</h2></div>{reviewer && <button disabled={pending} onClick={() => setCreating(!creating)}>{creating ? 'Close note editor' : 'Add a human note'}</button>}</div><p>Contribute project knowledge for agents to use. Human-authored notes enter the same publication queue as agent proposals. A qualifying evaluation makes the saved version eligible to publish.</p>{creating && <><div className="notice">This note will be saved as a draft. A qualifying evaluation and an explicit publish request are required to release it.</div><NoteEditor initial={newNote(status.projectId)} pending={pending} onSave={async content => { const draft = await command({ command: 'draft.submit', content }); await refresh(); openDraft(draft); }} /></>}<div className="library-tools"><Field name="Search notes"><input type="search" placeholder="Title, lesson, note ID, or scope" value={query} onChange={e => setQuery(e.target.value)} /></Field><Field name="Filter by status"><select value={memoryFilter} onChange={e => setMemoryFilter(e.target.value)}><option value="all">All proposals ({drafts.length})</option><option value="needs-review">Needs review ({drafts.filter(d => !['published', 'rejected'].includes(d.status)).length})</option>{['draft', 'evaluated', ...(drafts.some(d => d.status === 'approved') ? ['approved'] : []), 'publishing', 'published', ...(drafts.some(d => d.status === 'rejected') ? ['rejected'] : [])].map(s => <option key={s} value={s}>{label(s)} ({drafts.filter(d => d.status === s).length})</option>)}</select></Field></div><div className="library-count" role="status">Showing {visibleDrafts.length} of {drafts.length} proposals</div><div className="library-list" aria-label="Memory proposals">{visibleDrafts.map(d => { const note=d.candidate.revisions.at(-1)?.content; return <button className="library-item" key={d.candidate.candidateId} onClick={() => setSelected(d)}><span className="library-item-top"><span className="eyebrow">{note?.kind ?? 'proposal'} · v{d.candidate.version}</span><Badge>{d.status}</Badge></span><strong>{note?.title || 'Untitled note'}</strong><span className="library-lesson">{note?.lesson || note?.experience || 'No lesson text recorded.'}</span><span className="library-item-bottom"><span>{d.candidate.revisions.length} note{d.candidate.revisions.length === 1 ? '' : 's'} · {note?.applicability.scope || 'Scope not recorded'}</span><span>{d.report?.quality ? label(d.report.quality) : 'Evidence pending'}</span></span></button>; })}</div>{!visibleDrafts.length && <p className="empty">{drafts.length ? 'No proposals match these search and status filters.' : 'No proposals yet. Add a human note or wait for agent proposals.'}</p>}</section>{selected && <section className="panel library-detail"><div className="section-heading"><div><div className="eyebrow">Selected proposal</div><h2>{selected.candidate.revisions.at(-1)?.content.title || 'Untitled note'}</h2></div><button className="secondary" onClick={() => openDraft(selected)}>Open full review</button></div><p>{selected.candidate.revisions.at(-1)?.content.lesson}</p><button className="text-button" onClick={() => setPage('Review')}>View evidence and publication controls →</button></section>}<section className="panel"><h2>Release history</h2><p>Rollback changes the active release. Historical releases remain available.</p>{reviewer && <Field name="Rollback reason"><textarea value={rollbackReason} onChange={e => setRollbackReason(e.target.value)} /></Field>}{releases.map(release => <article className="release" key={release.releaseId}><div className="section-heading"><code>{release.releaseId}</code>{release.releaseId === status.head.releaseId && <Badge>active</Badge>}</div><p>{release.manifest.notes.length} notes · {new Date(release.manifest.createdAt).toLocaleString()}</p><Json value={release} title={`Inspect release ${short(release.releaseId)}`} />{reviewer && release.releaseId !== status.head.releaseId && <button className="secondary" disabled={pending || !rollbackReason.trim()} onClick={() => perform(async () => { const key = `${release.releaseId}/${status.head.generation}`; let requestId = rollbackIds.current.get(key); if (!requestId) { requestId = crypto.randomUUID(); rollbackIds.current.set(key, requestId); } await command({ command: 'rollback', targetReleaseId: release.releaseId, expectedHead: status.head, requestId, reason: rollbackReason }); await refresh(); })}>Roll back to {short(release.releaseId)}</button>}</article>)}{!releases.length && <p className="empty">No releases have been published.</p>}</section></div>}
      {page === 'Agents' && <div className="stack"><HrRuns command={command} canStart={reviewer || status.principal.role === 'administrator'} reviewNote={id => perform(async () => { openDraft(await command({ command: 'draft.show', candidateId: id })); })} refreshNotes={refreshNotes} noteStatuses={new Map(drafts.map(d => [d.candidate.candidateId, d.status]))}/><section className="panel"><h2>Session delivery traces</h2><p>Traces show what was delivered to the selected session. Delivery is not proof that an agent used a note or improved because of it.</p><form aria-label="Session traces" onSubmit={e => { e.preventDefault(); perform(async () => setTraces(await command({ command: 'trace.list', sessionId: session }))); }}><Field name="Session ID *"><input required pattern="[A-Za-z0-9][A-Za-z0-9_-]{0,127}" value={session} onChange={e => setSession(e.target.value)} /></Field><button disabled={pending} type="submit">Inspect session traces</button></form>{traces !== null && <pre>{json(traces)}</pre>}</section><section className="panel"><h2>Recorded evaluation configurations</h2>{drafts.filter(d => d.plan).map(d => <Json key={d.candidate.candidateId} value={d.plan?.runner} title={`Runner for ${short(d.candidate.candidateId)}`} />)}{!drafts.some(d => d.plan) && <p className="empty">No runner identity has been recorded yet.</p>}<p className="muted">Agent registry and operating-release deployment are a later milestone. Each agent runtime controls its own deployment.</p></section></div>}
      </>}
    </main><footer>Memory is untrusted reference data. Preserve provenance and applicability.</footer></div></div></>;
}

// Old local launchers may still open a URL that contains a private pairing fragment.
if (location.hash.startsWith('#memnote-pair=')) history.replaceState(history.state, '', location.pathname + location.search);

createRoot(document.getElementById('root')!).render(<App />);
