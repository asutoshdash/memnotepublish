import { cloneElement, useCallback, useEffect, useId, useRef, useState } from 'react';
import type { FormEvent, ReactNode, ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { DraftRecord } from '../domain/index.js';
import type { Release, Revision } from '../contracts/index.js';
import { HrRuns } from './hr-runs.js';
import { enrollWithWindows, forgetConnection, rememberedConnection, watchForPairing } from './pairing.js';
import './style.css';

type Note = Revision['content'];
type Status = { projectId: string; backend: string; principal: { subject: string; role: string }; head: { releaseId: string | null; generation: number }; policy: unknown };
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
  return <article className="note"><div className="eyebrow">{note.kind} · {note.noteId}</div><h3>{note.title}</h3><h4>Experience</h4><p>{note.experience}</p><h4>Lesson</h4><p className="lesson">{note.lesson}</p><h4>Applicability</h4><p>{note.applicability.scope}</p><dl><dt>Prerequisites</dt><dd>{note.applicability.prerequisites.join('; ') || 'None recorded'}</dd><dt>Exceptions</dt><dd>{note.applicability.exceptions.join('; ') || 'None recorded'}</dd><dt>Expires</dt><dd>{note.expiresAt || 'No expiry'}</dd><dt>Provenance</dt><dd>{note.provenance}</dd></dl><h4>Source evidence</h4>{note.evidence.map((source, i) => <div className="source" key={i}><Badge>{source.verification}</Badge><p>{source.source}</p><small>{source.observedAt}</small>{source.digest && <code>{source.digest}</code>}</div>)}</article>;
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
    <p className="muted">Required fields are marked *. Saving an edit invalidates its evaluation and approval.</p>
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
  'reviewer-attested': 'Reviewer-attested (generation unspecified)',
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

function Evaluation({ draft, command, perform, refresh, pending, reviewer }: { draft: DraftRecord; command: Command; perform: Perform; refresh: () => Promise<void>; pending: boolean; reviewer: boolean }) {
  const [suite, setSuite] = useState(''); const [runner, setRunner] = useState(''); const [measurements, setMeasurements] = useState('[]');
  const [simulated, setSimulated] = useState(true); const [attestation, setAttestation] = useState('');
  const version = { candidateId: draft.candidate.candidateId, expectedVersion: draft.candidate.version };
  const report = draft.report;
  return <section className="panel"><h3>Evaluation evidence</h3><p>Compare frozen held-out tasks with the same agent configuration. Quality, regressions, cost and uncertainty are separate decisions.</p>
    {report ? <><div className="metrics"><div><small>Quality</small><strong>{label(report.quality)}</strong></div><div><small>New critical regressions</small><strong>{report.newCriticalRegressions ?? 'Unavailable'}</strong></div><div><small>Cost difference (USD)</small><strong>{report.costDeltaUsd ?? 'Unavailable'}</strong></div><div><small>95% paired task interval</small><strong>{report.pairedTaskInterval?.map(n => n.toFixed(3)).join(' to ') ?? 'Unavailable'}</strong></div></div><p><Badge>{report.eligibleForApproval ? 'eligible-for-review' : 'approval-blocked'}</Badge></p><ul>{report.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul><Json value={report} title="Inspect full evaluation report" /></> : <div className="empty">Insufficient evidence. No evaluation report has been recorded for this version.</div>}
    <EvaluationOrigins draft={draft} />
    {draft.attestation && <blockquote><strong>Reviewer attestation</strong><p>{draft.attestation.statement}</p><small>{draft.attestation.reviewer} · {draft.attestation.recordedAt}</small></blockquote>}
    {draft.plan && <Json value={draft.plan} title="Inspect frozen evaluation plan" />}
    {reviewer && !['published', 'publishing', 'rejected'].includes(draft.status) && <>
      <details><summary>Prepare evaluation</summary><form aria-label="Prepare evaluation" onSubmit={e => { e.preventDefault(); perform(async () => { await command({ command: 'evaluation.plan', ...version, suite: JSON.parse(suite), runner: JSON.parse(runner), simulated }); await refresh(); }); }}>
        <p>Supply a frozen suite and runner identity from your evaluation setup. Preparing a new plan clears existing evidence and approval.</p>
        <Field name="Frozen suite JSON *"><textarea name="suite" className="code-input" rows={6} required value={suite} onChange={e => setSuite(e.target.value)} /></Field><Field name="Runner identity JSON *"><textarea name="runner" className="code-input" rows={5} required value={runner} onChange={e => setRunner(e.target.value)} /></Field>
        <label className="check"><input type="checkbox" checked={simulated} onChange={e => setSimulated(e.target.checked)} /> Simulated protocol check (never approval eligible)</label>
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

function Review({ draft, allDrafts, command, perform, refresh, pending, reviewer }: { draft: DraftRecord; allDrafts: DraftRecord[]; command: Command; perform: Perform; refresh: () => Promise<void>; pending: boolean; reviewer: boolean }) {
  const [editing, setEditing] = useState<string | null>(null); const [reason, setReason] = useState('');
  const [publishId, setPublishId] = useState<string>(() => draft.status === 'publishing' ? '' : crypto.randomUUID());
  const version = { candidateId: draft.candidate.candidateId, expectedVersion: draft.candidate.version };
  const base = allDrafts.find(d => d.receipt?.releaseId === draft.candidate.baseReleaseId);
  const editable = !['published', 'publishing', 'rejected'].includes(draft.status);
  return <div className="stack"><section className="panel"><div className="section-heading"><div><div className="eyebrow">Candidate · version {draft.candidate.version}</div><h2>Review proposal</h2></div><Badge>{draft.status}</Badge></div><code>{draft.candidate.candidateId}</code><p>Based on {short(draft.candidate.baseReleaseId)}. Review the saved content below before making a decision.</p><button className="secondary" disabled={pending} onClick={() => perform(async () => { await refresh(); setEditing(null); })}>Reload saved proposal</button>
      {draft.candidate.revisions.map(revision => { const previous = base?.candidate.revisions.find(r => r.content.noteId === revision.content.noteId); return <section className="revision" key={revision.revisionId}><NoteView note={revision.content} />{previous ? <details><summary>{previous.revisionId === revision.revisionId ? 'Unchanged from base release' : 'Compare with base release'}</summary><div className="two-columns"><div><h4>Previous</h4><NoteView note={previous.content} /></div><div><h4>Proposed</h4><NoteView note={revision.content} /></div></div></details> : <p className="muted">New note in this candidate.</p>}{editable && <button className="secondary" disabled={pending} onClick={() => setEditing(editing === revision.content.noteId ? null : revision.content.noteId)}>{editing === revision.content.noteId ? 'Close editor' : `Edit ${revision.content.noteId}`}</button>}{editing === revision.content.noteId && <NoteEditor key={`${draft.candidate.version}-${revision.revisionId}`} initial={revision.content} editing pending={pending} onSave={async content => { await command({ command: 'draft.edit', ...version, content }); await refresh(); setEditing(null); }} />}</section>; })}
    </section>
    <Evaluation draft={draft} command={command} perform={perform} refresh={refresh} pending={pending} reviewer={reviewer} />
    <section className="panel"><h3>Human decision</h3>{!reviewer ? <p>A separate reviewer credential is required to approve, reject or publish.</p> : <>
      {editing && <p className="notice">Close the editor and review the saved proposal before a decision.</p>}
      {editable && <form aria-label="Review decision" onSubmit={e => e.preventDefault()}><Field name="Decision reason *"><textarea name="reason" required maxLength={4000} value={reason} onChange={e => setReason(e.target.value)} /></Field><div className="actions"><button type="button" disabled={pending || !!editing || !reason.trim() || !draft.report?.eligibleForApproval} onClick={() => perform(async () => { await command({ command: 'review.approve', ...version, reason }); await refresh(); })}>Approve candidate</button><button className="danger secondary" type="button" disabled={pending || !!editing || !reason.trim()} onClick={() => perform(async () => { await command({ command: 'draft.reject', ...version, reason }); await refresh(); })}>Reject candidate</button></div>{!draft.report?.eligibleForApproval && <p className="muted">Approval requires complete, qualifying evaluation evidence.</p>}</form>}
      {draft.approval && <><blockquote><strong>Approved by {draft.approval.reviewer}</strong><p>{draft.approval.reason}</p></blockquote><p>Publication creates an immutable release from this exact approved candidate.</p></>}
      {['approved', 'publishing'].includes(draft.status) && <><Field name="Publication request ID" hint="Keep this ID for safe retry if a connection is lost."><input value={publishId} placeholder="Original request ID for a pending publication" onChange={e => setPublishId(e.target.value)} /></Field><button disabled={pending || !!editing || !publishId.trim()} onClick={() => perform(async () => { await command({ command: 'publish', ...version, requestId: publishId }); await refresh(); })}>{draft.status === 'publishing' ? 'Retry publication' : 'Publish approved release'}</button></>}
    </>}{draft.rejection && <blockquote><strong>Rejected</strong><p>{draft.rejection.reason}</p></blockquote>}{draft.receipt && <Json value={draft.receipt} title="Publication receipt" />}</section>
  </div>;
}

const replayableCommands = new Set(['status', 'draft.list', 'draft.show', 'release.list', 'release.show', 'release.bundle', 'trace.list', 'hr.list', 'hr.get']);

async function sendCommand(input: Record<string, unknown>, credential: string) {
  const response = await fetch('/v1/commands', {
    method: 'POST', credentials: 'omit', headers: { Authorization: `Bearer ${credential}`, 'Content-Type': 'application/json', 'X-Memnote-Request': '1' },
    body: JSON.stringify(input), signal: AbortSignal.timeout(30000),
  });
  return response.json();
}

function App() {
  const [connecting, setConnecting] = useState(true);
  const windowsEnrollment = !!document.querySelector('meta[name="memnote-enrollment"][content="windows"]');
  const [confirmationCode, setConfirmationCode] = useState('');
  const paired = useRef(false);
  const connectionVersion = useRef(0);
  const changingConnection = useRef(false);
  const renewing = useRef<Promise<string | undefined> | null>(null);
  const token = useRef(''); const [credentialFile, setCredentialFile] = useState<File | null>(null); const [status, setStatus] = useState<Status | null>(null); const [drafts, setDrafts] = useState<DraftRecord[]>([]); const [releases, setReleases] = useState<Release[]>([]);
  const [page, setPage] = useState('Overview'); const [selected, setSelected] = useState<DraftRecord | null>(null); const [pending, setPending] = useState(false); const [error, setError] = useState(''); const [notice, setNotice] = useState('');
  const [query, setQuery] = useState(''); const [memoryFilter, setMemoryFilter] = useState('all'); const [creating, setCreating] = useState(false); const [session, setSession] = useState(''); const [traces, setTraces] = useState<unknown>(null); const [rollbackReason, setRollbackReason] = useState('');
  const heading = useRef<HTMLHeadingElement>(null); const rollbackIds = useRef(new Map<string, string>());
  useEffect(() => { heading.current?.focus(); }, [page]);
  const command = useCallback(async (input: Record<string, unknown>) => {
    const credential = token.current;
    const version = connectionVersion.current;
    const checkConnection = () => {
      if (version !== connectionVersion.current) throw new Error('The workspace connection changed.');
    };
    let result = await sendCommand(input, credential);
    checkConnection();
    if (!result.ok && result.error.code === 'unauthenticated' && paired.current) {
      if (credential === token.current) {
        // Concurrent rejected reads share one fresh challenge for this tab.
        const renewal = renewing.current ??= rememberedConnection();
        try {
          const session = await renewal;
          checkConnection();
          if (!session) throw new Error('Open the private dashboard launcher to reconnect.');
          token.current = session;
        } finally { if (renewing.current === renewal) renewing.current = null; }
      }
      if (!replayableCommands.has(String(input.command))) {
        throw new Error('Reconnected to your workspace. Repeat your last action to submit the change.');
      }
      result = await sendCommand(input, token.current);
      checkConnection();
    }
    if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}${result.error.code === 'conflict' ? '. Your changes are retained. Reload the saved proposal before trying again.' : ''}`);
    return result.value;
  }, []);
  const refreshNotes = useCallback(async () => { setDrafts(await command({ command: 'draft.list' })); }, [command]);
  async function refresh() { const version = connectionVersion.current; const nextStatus = await command({ command: 'status' }); const nextDrafts = await command({ command: 'draft.list' }); const nextReleases = await command({ command: 'release.list' }); if (version !== connectionVersion.current) return; setStatus(nextStatus); setDrafts(nextDrafts); setReleases(nextReleases); if (selected) setSelected(nextDrafts.find((draft: DraftRecord) => draft.candidate.candidateId === selected.candidate.candidateId) ?? null); }
  useEffect(() => {
    let active = true;
    let checking = false;
    let checkAgain = false;
    async function reconnect() {
      if (!active || token.current || changingConnection.current) return;
      if (checking) { checkAgain = true; return; }
      checking = true;
      const version = connectionVersion.current;
      const current = () => active && version === connectionVersion.current;
      try {
        const session = await rememberedConnection();
        if (!current() || !session) return;
        token.current = session;
        await refresh();
        if (current()) {
          paired.current = true;
          setError('');
        }
      } catch (cause) {
        if (current()) {
          token.current = '';
          setError(cause instanceof Error ? cause.message : 'Could not open the remembered workspace.');
        }
      } finally {
        checking = false;
        if (active) setConnecting(false);
        if (checkAgain) { checkAgain = false; void reconnect(); }
      }
    }
    const stopWatching = watchForPairing(() => void reconnect());
    void reconnect();
    return () => { active = false; stopWatching(); };
  }, []);
  async function connectWindows() {
    changingConnection.current = true;
    connectionVersion.current++;
    try {
      token.current = await enrollWithWindows(setConfirmationCode);
      await refresh();
      paired.current = true;
      setCredentialFile(null);
    } catch (error) { token.current = ''; throw error; }
    finally { setConfirmationCode(''); changingConnection.current = false; }
  }
  async function connectFile(file: File) {
    if (file.size > 4096) throw new Error('Credential file must be at most 4096 bytes.');
    changingConnection.current = true;
    connectionVersion.current++;
    try {
      token.current = (await file.text()).trim();
      await refresh();
      setCredentialFile(null);
    } catch (error) { token.current = ''; throw error; }
    finally { changingConnection.current = false; }
  }
  async function disconnect() {
    changingConnection.current = true;
    const wasPaired = paired.current;
    const previousToken = token.current;
    connectionVersion.current++;
    renewing.current = null;
    paired.current = false;
    token.current = '';
    setPending(true);
    try {
      if (wasPaired) await forgetConnection();
      setStatus(null); setDrafts([]); setReleases([]); setSelected(null); setTraces(null);
      setNotice('Disconnected.');
    } catch { paired.current = wasPaired; token.current = previousToken; setError('Could not forget the browser connection. Try disconnecting again.'); }
    finally { changingConnection.current = false; setPending(false); }
  }
  const perform: Perform = action => { setPending(true); setError(''); setNotice(''); void action().then(() => setNotice('Workspace updated.')).catch(error => setError(error instanceof SyntaxError ? 'Enter valid JSON matching the requested record.' : error instanceof Error ? error.message : 'The local operation failed.')).finally(() => setPending(false)); };
  const reviewer = status?.principal.role === 'reviewer';
  function openDraft(draft: DraftRecord) { setSelected(draft); setPage('Review'); setCreating(false); setError(''); }
  const matchingDrafts = drafts.filter(d => d.candidate.revisions.some(r => `${r.content.title} ${r.content.lesson} ${r.content.noteId} ${r.content.kind} ${r.content.applicability.scope}`.toLowerCase().includes(query.trim().toLowerCase())));
  const visibleDrafts = matchingDrafts.filter(d => memoryFilter === 'all' || (memoryFilter === 'needs-review' ? !['published', 'rejected'].includes(d.status) : d.status === memoryFilter));
  return <><a className="skip" href="#main">Skip to content</a><div className="app"><aside><a className="brand" href="#main"><span className="brand-mark">m</span><span>memnote<small>TRUSTED AGENT MEMORY</small></span></a><nav aria-label="Workspace">{['Overview', 'Review', 'Memory', 'Agents'].map((item, i) => <button key={item} aria-current={page === item ? 'page' : undefined} onClick={() => { setPage(item); setError(''); }}><span aria-hidden="true">{['◫', '◈', '▤', '◎'][i]}</span>{item}</button>)}</nav><div className="sidebar-bottom"><span className="local-dot" /> Local workspace<p>Agents propose.<br />Humans publish.</p></div></aside><div className="content"><header><span>{status?.projectId ?? 'Your memory workspace'}</span><div>{status && <Badge>{status.principal.role}</Badge>}<span className="backend">{status?.backend ?? 'Local only'}</span></div></header><main id="main" tabIndex={-1}><div className="page-heading"><div><div className="eyebrow">Learn · Prove · Publish</div><h1 ref={heading} tabIndex={-1}>{page}</h1><p>{({ Overview: 'A clear view of what is ready, what is trusted, and what still needs evidence.', Review: 'Inspect the lesson, its boundaries, and the evidence behind it.', Memory: 'Explore proposals and the immutable releases your agents can consume.', Agents: 'Run the HR coordinator and inspect its tools, captured notes, and delivery traces.' } as Record<string, string>)[page]}</p></div>{status && <button className="secondary" disabled={pending} onClick={() => perform(refresh)}>Refresh workspace</button>}</div>
      {error && <div className="error" role="alert">{error}</div>}<div className="sr-status" role="status">{pending ? 'Working…' : notice}</div>
      {connecting ? <section className="panel" role="status">Connecting to your workspace…</section> : !status ? <section className="panel connect"><div className="eyebrow">Private by default</div><h2>Open your workspace</h2>
        {windowsEnrollment && <>
          <p>Confirm on Windows to remember this browser for future visits.</p>
          <button type="button" disabled={pending} onClick={() => perform(connectWindows)}>Connect this browser</button>
          <div role="status">{confirmationCode && <p>Enter <strong>{confirmationCode}</strong> in the Windows confirmation dialog.</p>}</div>
        </>}
        <p>Select the credential file created by <code>memnote init</code>. A reviewer credential enables human review and publication.</p><form aria-label="Connect workspace" onSubmit={e => { e.preventDefault(); if (!credentialFile) return; const file = credentialFile; perform(() => connectFile(file)); }}><Field name="Credential file"><input type="file" required disabled={pending} onChange={e => setCredentialFile(e.target.files?.[0] ?? null)} /></Field><button type="submit" disabled={pending}>Connect</button></form><p className="muted">The credential stays in this tab’s memory. Reloading or disconnecting clears it.</p></section> : <>
      <div className="connection"><span>Connected as <strong>{status.principal.subject}</strong></span><button className="text-button" disabled={pending} onClick={() => void disconnect()}>Disconnect</button></div>
      {page === 'Overview' && <><div className="metrics overview-metrics"><div><small>Awaiting review</small><strong>{drafts.filter(d => !['published', 'rejected'].includes(d.status)).length}</strong></div><div><small>Published releases</small><strong>{releases.length}</strong></div><div><small>Evidence eligible</small><strong>{drafts.filter(d => d.report?.eligibleForApproval && d.status !== 'published').length}</strong></div></div><section className="panel active-release"><div><div className="eyebrow">Active memory</div><h2>{status.head.releaseId ? 'An approved release is active' : 'No memory published yet'}</h2><p>{status.head.releaseId ? 'Sessions consume exact releases. Existing sessions keep their pin until refreshed.' : 'Drafts stay out of retrieval until evidence and a human decision authorize publication.'}</p><code>{status.head.releaseId ?? 'Start with a proposal, then build its evidence.'}</code></div><span className="seal" aria-hidden="true">✓</span></section><section className="panel"><div className="section-heading"><h2>Review queue</h2><button className="secondary" onClick={() => setPage('Review')}>View proposals</button></div>{drafts.filter(d => !['published', 'rejected'].includes(d.status)).slice(0, 4).map(d => <button className="queue-row" key={d.candidate.candidateId} onClick={() => openDraft(d)}><span><strong>{d.candidate.revisions.at(-1)?.content.title}</strong><small>Version {d.candidate.version} · {d.candidate.revisions.length} note(s)</small></span><Badge>{d.report?.quality ?? 'insufficient-evidence'}</Badge></button>)}{!drafts.length && <p className="empty">Your review queue is empty. Create a draft in Memory.</p>}</section><Json value={status.policy} title="Project evaluation policy" /></>}
      {page === 'Review' && <>{selected ? <><button className="text-button" onClick={() => setSelected(null)}>← All proposals</button><Review key={selected.candidate.candidateId} draft={selected} allDrafts={drafts} command={command} perform={perform} refresh={refresh} pending={pending} reviewer={!!reviewer} /></> : <section className="panel"><h2>Proposals</h2>{drafts.length ? drafts.map(d => <button className="queue-row" key={d.candidate.candidateId} onClick={() => openDraft(d)}><span><strong>{d.candidate.revisions.at(-1)?.content.title}</strong><small>Version {d.candidate.version} · {short(d.candidate.candidateId)}</small></span><Badge>{d.status}</Badge></button>) : <p className="empty">No proposals yet. Create a draft in Memory.</p>}</section>}</>}
      {page === 'Memory' && <div className="stack"><section className="panel library"><div className="section-heading"><div><div className="eyebrow">Memory library</div><h2>Notes & proposals</h2></div>{reviewer && <button disabled={pending} onClick={() => setCreating(!creating)}>{creating ? 'Close note editor' : 'Add a human note'}</button>}</div><p>Contribute project knowledge for agents to use. Human-authored notes enter the same review queue as agent proposals; they stay drafts until evaluated and approved for publication.</p>{creating && <><div className="notice">This note will be saved as a draft. It will not be available to agents until a reviewer evaluates and approves a release.</div><NoteEditor initial={newNote(status.projectId)} pending={pending} onSave={async content => { const draft = await command({ command: 'draft.submit', content }); await refresh(); openDraft(draft); }} /></>}<div className="library-tools"><Field name="Search notes"><input type="search" placeholder="Title, lesson, note ID, or scope" value={query} onChange={e => setQuery(e.target.value)} /></Field><Field name="Filter by status"><select value={memoryFilter} onChange={e => setMemoryFilter(e.target.value)}><option value="all">All proposals ({drafts.length})</option><option value="needs-review">Needs review ({drafts.filter(d => !['published', 'rejected'].includes(d.status)).length})</option>{['draft', 'evaluated', 'approved', 'publishing', 'published', 'rejected'].map(s => <option key={s} value={s}>{label(s)} ({drafts.filter(d => d.status === s).length})</option>)}</select></Field></div><div className="library-count" role="status">Showing {visibleDrafts.length} of {drafts.length} proposals</div><div className="library-list" aria-label="Memory proposals">{visibleDrafts.map(d => { const note=d.candidate.revisions.at(-1)?.content; return <button className="library-item" key={d.candidate.candidateId} onClick={() => setSelected(d)}><span className="library-item-top"><span className="eyebrow">{note?.kind ?? 'proposal'} · v{d.candidate.version}</span><Badge>{d.status}</Badge></span><strong>{note?.title || 'Untitled note'}</strong><span className="library-lesson">{note?.lesson || note?.experience || 'No lesson text recorded.'}</span><span className="library-item-bottom"><span>{d.candidate.revisions.length} note{d.candidate.revisions.length === 1 ? '' : 's'} · {note?.applicability.scope || 'Scope not recorded'}</span><span>{d.report?.quality ? label(d.report.quality) : 'Evidence pending'}</span></span></button>; })}</div>{!visibleDrafts.length && <p className="empty">{drafts.length ? 'No proposals match these search and status filters.' : 'No proposals yet. Add a human note or wait for agent proposals.'}</p>}</section>{selected && <section className="panel library-detail"><div className="section-heading"><div><div className="eyebrow">Selected proposal</div><h2>{selected.candidate.revisions.at(-1)?.content.title || 'Untitled note'}</h2></div><button className="secondary" onClick={() => openDraft(selected)}>Open full review</button></div><p>{selected.candidate.revisions.at(-1)?.content.lesson}</p><button className="text-button" onClick={() => setPage('Review')}>View evidence, decisions and publication controls →</button></section>}<section className="panel"><h2>Release history</h2><p>Rollback changes the active release. Historical notes and decisions remain available.</p>{reviewer && <Field name="Rollback reason"><textarea value={rollbackReason} onChange={e => setRollbackReason(e.target.value)} /></Field>}{releases.map(release => <article className="release" key={release.releaseId}><div className="section-heading"><code>{release.releaseId}</code>{release.releaseId === status.head.releaseId && <Badge>active</Badge>}</div><p>{release.manifest.notes.length} notes · {new Date(release.manifest.createdAt).toLocaleString()}</p><Json value={release} title={`Inspect release ${short(release.releaseId)}`} />{reviewer && release.releaseId !== status.head.releaseId && <button className="secondary" disabled={pending || !rollbackReason.trim()} onClick={() => perform(async () => { const key = `${release.releaseId}/${status.head.generation}`; let requestId = rollbackIds.current.get(key); if (!requestId) { requestId = crypto.randomUUID(); rollbackIds.current.set(key, requestId); } await command({ command: 'rollback', targetReleaseId: release.releaseId, expectedHead: status.head, requestId, reason: rollbackReason }); await refresh(); })}>Roll back to {short(release.releaseId)}</button>}</article>)}{!releases.length && <p className="empty">No approved releases. Drafts are not published memory.</p>}</section></div>}
      {page === 'Agents' && <div className="stack"><HrRuns command={command} canStart={reviewer || status.principal.role === 'administrator'} reviewNote={id => perform(async () => { openDraft(await command({ command: 'draft.show', candidateId: id })); })} refreshNotes={refreshNotes} noteStatuses={new Map(drafts.map(d => [d.candidate.candidateId, d.status]))}/><section className="panel"><h2>Session delivery traces</h2><p>Traces show what was delivered to the current credential’s session. Delivery is not proof that an agent used a note or improved because of it.</p><form aria-label="Session traces" onSubmit={e => { e.preventDefault(); perform(async () => setTraces(await command({ command: 'trace.list', sessionId: session }))); }}><Field name="Session ID *"><input required pattern="[A-Za-z0-9][A-Za-z0-9_-]{0,127}" value={session} onChange={e => setSession(e.target.value)} /></Field><button disabled={pending} type="submit">Inspect session traces</button></form>{traces !== null && <pre>{json(traces)}</pre>}</section><section className="panel"><h2>Recorded evaluation configurations</h2>{drafts.filter(d => d.plan).map(d => <Json key={d.candidate.candidateId} value={d.plan?.runner} title={`Runner for ${short(d.candidate.candidateId)}`} />)}{!drafts.some(d => d.plan) && <p className="empty">No runner identity has been recorded yet.</p>}<p className="muted">Agent registry and operating-release deployment are a later milestone. Approval here does not deploy an agent.</p></section></div>}
      </>}
    </main><footer>Memory is untrusted reference data. Preserve provenance and applicability.</footer></div></div></>;
}

createRoot(document.getElementById('root')!).render(<App />);
