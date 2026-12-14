import { useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import type { DraftingAgent, Revision, SessionSourceInput } from '../contracts/index.js';
import type { DraftRecord } from '../domain/index.js';

type Note = Omit<Revision['content'], 'projectId'>;
type Wording = Pick<Note, 'kind' | 'title' | 'experience' | 'lesson' | 'applicability'>;
type Selection = { input: SessionSourceInput; passage: string; location: string; digest: string };
type Proposal = { initial: Note; drafter: DraftingAgent; saved?: DraftRecord };
type Props = {
  command: (input: Record<string, unknown>) => Promise<any>;
  save: (note: Note, source: SessionSourceInput, drafter: DraftingAgent) => Promise<DraftRecord>;
  open: (draft: DraftRecord) => void;
  editor: (initial: Note, onSave: (content: Note) => Promise<void>) => ReactNode;
  existing?: Note;
};

export function SessionCitation({ note, submitter }: { note: Note; submitter: string }) {
  const evidence = note.sessionEvidence;
  return <section className="session-citation"><h4>Session citation</h4>
    {evidence ? <>
      <p>{evidence.source.kind === 'live'
        ? `Session ${evidence.source.sessionId} · turns ${evidence.source.firstTurn}–${evidence.source.lastTurn}`
        : `${evidence.source.filename} · lines ${evidence.source.startLine}–${evidence.source.endLine}`}</p>
      <blockquote>{evidence.source.passage}</blockquote>
      <dl>
        {evidence.source.kind === 'artifact' && evidence.source.sessionId && <><dt>Session ID</dt><dd>{evidence.source.sessionId}</dd></>}
        <dt>Session agent</dt><dd>{evidence.source.sourceAgent || 'Unknown'}</dd>
        <dt>Drafted by</dt><dd>{evidence.drafter.name} ({evidence.drafter.kind})</dd>
        <dt>SHA-256</dt><dd><code>{evidence.source.digest}</code></dd>
      </dl>
    </> : <p>This revision predates session citations.</p>}
    <p>Revision submitted by <code>{submitter}</code></p>
  </section>;
}

async function selectSource(data: FormData): Promise<Selection> {
  const value = (key: string) => String(data.get(key) ?? '').trim();
  const sourceAgent = value('sourceAgent');
  const sessionId = value('sessionId');
  const agent = sourceAgent ? { sourceAgent } : {};
  let input: SessionSourceInput;
  let passage: string;
  let location: string;
  let bytes: Uint8Array<ArrayBuffer>;
  if (value('mode') === 'artifact') {
    const file = data.get('artifact');
    if (!(file instanceof File) || !file.name || !file.size) throw new Error('Choose a nonempty session file.');
    if (file.size > 131072) throw new Error('The session file must be 128 KiB or smaller.');
    bytes = new Uint8Array(await file.arrayBuffer());
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    const startLine = Number(value('startLine')), endLine = Number(value('endLine'));
    const lines = text.split(/\r\n|\n|\r/);
    if (endLine < startLine || endLine > lines.length) throw new Error(`Choose a line range between 1 and ${lines.length}.`);
    input = { kind: 'artifact', ...agent, ...(sessionId ? { sessionId } : {}), filename: file.name, text, startLine, endLine };
    passage = lines.slice(startLine - 1, endLine).join('\n');
    location = `${file.name} · lines ${startLine}–${endLine}`;
  } else {
    passage = String(data.get('passage') ?? '');
    const firstTurn = value('firstTurn'), lastTurn = value('lastTurn');
    input = { kind: 'live', sessionId, firstTurn, lastTurn, ...agent, text: passage };
    bytes = new TextEncoder().encode(passage);
    location = `Session ${sessionId} · turns ${firstTurn}–${lastTurn}`;
  }
  if (!passage.trim() || passage.length > 16000) throw new Error('Select a nonempty passage of up to 16,000 characters.');
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  const digest = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
  return { input, passage, location, digest };
}

export function SessionCapture({ command, save, open, editor, existing }: Props) {
  const [mode, setMode] = useState('live');
  const [selected, select] = useState<Selection>();
  const [method, setMethod] = useState('prepared');
  const [proposals, setProposals] = useState<Proposal[]>();
  const [active, setActive] = useState(0);
  const [error, setError] = useState('');
  const [consent, setConsent] = useState(false);
  const previewHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (selected) previewHeading.current?.focus(); }, [selected]);
  const [busy, setBusy] = useState(false);

  async function capture(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setError(''); setBusy(true);
    try { select(await selectSource(fields)); }
    catch (err) { setError(err instanceof Error ? err.message : 'Could not read the selected source.'); }
    finally { setBusy(false); }
  }
  async function draft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || busy) return;
    const fields = new FormData(event.currentTarget);
    const name = String(fields.get('name') ?? '').trim();
    if (!name) { setError('Enter the drafting agent or model name.'); return; }
    setError(''); setBusy(true);
    try {
      const base: Note = existing ?? {
        noteId: crypto.randomUUID(), kind: 'lesson', title: '', experience: '', lesson: '',
        evidence: [{ source: selected.location, digest: selected.digest, verification: 'unverified', observedAt: new Date().toISOString() }],
        applicability: { scope: '', prerequisites: [], exceptions: [] }, provenance: selected.location, expiresAt: null,
      };
      if (method === 'generate') {
        setConsent(false);
        const { drafter, proposals: suggestions } = await command({ command: 'draft.generate', source: selected.input, model: name, confirmPaid: fields.has('consent') }) as { drafter: DraftingAgent; proposals: Wording[] };
        setProposals(suggestions.map(suggestion => ({ drafter, initial: { ...base, noteId: existing?.noteId ?? crypto.randomUUID(), ...suggestion } })));
      } else {
        setProposals([{ drafter: { kind: fields.get('drafterKind') === 'model' ? 'model' : 'agent', name }, initial: base }]);
      }
      setActive(0);
    } catch (err) { setError(err instanceof Error ? err.message : 'Draft generation failed.'); }
    finally { setBusy(false); }
  }

  return <section className="session-capture" aria-label="Session-backed drafting">
    <h3>Draft from a session</h3>
    {error && <p role="alert" className="error">{error}</p>}
    {!selected ? <form aria-label="Select session source" onSubmit={capture}>
      <label className="field">Session source<select name="mode" value={mode} onChange={e => setMode(e.target.value)}>
        <option value="live">Ongoing session</option><option value="artifact">Saved session file</option>
      </select></label>
      <div className="two-columns">
        <label className="field">Session ID{mode === 'live' && ' *'}<input name="sessionId" required={mode === 'live'} /></label>
        <label className="field">Session agent (if known)<input name="sourceAgent" /></label>
      </div>
      {mode === 'live' ? <>
        <div className="two-columns"><label className="field">First turn *<input required name="firstTurn" /></label>
          <label className="field">Last turn *<input required name="lastTurn" /></label></div>
        <label className="field">Observed passage *<textarea required name="passage" rows={6} maxLength={16000} /></label>
      </> : <>
        <label className="field">Session file *<input required name="artifact" type="file" /></label>
        <p className="muted">Choose a UTF-8 transcript up to 128 KiB, then enter the lines that support the lesson.</p>
        <div className="two-columns"><label className="field">First line *<input required name="startLine" type="number" min="1" defaultValue="1" /></label>
          <label className="field">Last line *<input required name="endLine" type="number" min="1" defaultValue="1" /></label></div>
      </>}
      <button disabled={busy} type="submit">Preview cited passage</button>
    </form> : <>
      <div className="source"><h4 ref={previewHeading} tabIndex={-1}>{selected.location}</h4><blockquote>{selected.passage}</blockquote>
        <small>SHA-256</small><code>{selected.digest}</code></div>
      <button disabled={busy} type="button" className="text-button" onClick={() => { select(undefined); setProposals(undefined); setConsent(false); setError(''); }}>Choose another source</button>
      {!proposals?.length && <form aria-label="Choose drafter" onSubmit={draft}>
        <label className="field">Drafting method<select disabled={busy} name="method" value={method} onChange={e => { setMethod(e.target.value); setConsent(false); setError(''); setProposals(undefined); }}>
          <option value="prepared">Enter prepared wording</option><option value="generate">Generate with a model</option></select></label>
        {method === 'prepared' && <label className="field">Wording prepared by<select name="drafterKind"><option value="agent">Agent</option><option value="model">Model</option></select></label>}
        <label className="field">{method === 'generate' ? 'OpenAI model ID *' : 'Drafting agent or model name *'}<input disabled={busy} name="name" maxLength={method === 'generate' ? 128 : 256} onChange={() => setConsent(false)} required key={method} defaultValue={method === 'prepared' ? selected.input.sourceAgent : ''} /></label>
        {method === 'generate' && <label className="check"><input type="checkbox" name="consent" required disabled={busy} checked={consent} onChange={e => setConsent(e.target.checked)} />Send the selected passage to OpenAI for one paid request, capped at 2,048 output tokens.</label>}
        <button type="submit" disabled={busy}>{busy ? 'Preparing…' : method === 'generate' ? 'Generate suggestions' : 'Review draft wording'}</button>
      </form>}
      {proposals?.length === 0 && <p role="status">The model found no durable lesson in this passage. No note was created.</p>}
      {proposals && proposals.length > 1 && <label className="field">Suggested lesson<select value={active} onChange={e => setActive(Number(e.target.value))}>
        {proposals.map((p, i) => <option key={i} value={i}>{p.saved ? 'Saved · ' : ''}{p.initial.title}</option>)}</select></label>}
      {proposals?.map((proposal, index) => <div key={index} hidden={active !== index}><p>Drafted by <strong>{proposal.drafter.name}</strong> ({proposal.drafter.kind})</p>
        {proposal.saved ? <button type="button" onClick={() => open(proposal.saved!)}>Open saved candidate</button> : editor(proposal.initial, async note => {
          const record = await save(note, selected.input, proposal.drafter);
          if (proposals.length === 1 || existing) open(record);
          else setProposals(previous => previous!.map((p, i) => i === index ? { ...p, saved: record } : p));
        })}</div>)}
    </>}
  </section>;
}
