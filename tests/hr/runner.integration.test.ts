import { afterEach, expect, it, vi } from 'vitest';
import { hrPersona, hrTask, type HrRun, type HrRunnerIO, type HrDraftInput } from '../../src/contracts/hr.js';
import { executeHrRun, HrRunnerError } from '../../src/hr/runner.js';

const model = 'gpt-4.1-mini-2025-04-14';
function fixture(mode: HrRun['mode']) {
  const run: HrRun = {
    id: 'sample', createdAt: '2026-12-02T09:00:00Z', updatedAt: '2026-12-02T09:00:00Z', persona: hrPersona,
    task: hrTask, source: 'dashboard', trigger: null, mode, model: mode === 'openai' ? model : null,
    status: 'running', steps: [], notes: [], deliveredCount: 0, meeting: null, outcome: '',
  };
  const drafts: HrDraftInput[] = [];
  const io: HrRunnerIO = {
    run, signal: new AbortController().signal, ...(mode === 'openai' ? {apiKey: 'local-test-key'} : {}),
    async record(step, meeting) {run.steps.push(step); if (meeting) run.meeting = meeting;},
    async capture(note, step) { drafts.push(note); run.steps.push(step); },
  };
  return {run, io, drafts};
}
const call = (name: string, call_id: string, args: object) => ({type: 'function_call', name, call_id, arguments: JSON.stringify(args)});
const message = (text: string) => ({type: 'message', role: 'assistant', content: [{type: 'output_text', text}]});
const finalMessage = (disposition: string, reply: string) => message(JSON.stringify({disposition,reply}));
const respond = (output: object[], responseModel = model) => Response.json({status: 'completed', model: responseModel, output, usage: {output_tokens: 32}});
afterEach(() => vi.unstubAllGlobals());

it('runs the documented demo offline, records a real sandbox conflict and captures its evidence', async () => {
  const fetch = vi.fn(); vi.stubGlobal('fetch', fetch);
  const {run, io, drafts} = fixture('demo');
  expect(await executeHrRun(io)).toMatchObject({status: 'completed'});
  expect(fetch).not.toHaveBeenCalled();
  expect(run.steps.map(s=>s.result.status)).toEqual(['ok', 'available', 'conflict', 'available', 'booked', 'saved']);
  expect(run.meeting?.attendees).toEqual(['priya','sam','alex']);
  expect(drafts[0]?.stepIds).toEqual(run.steps.slice(2,5).map(s=>s.id));
});
it('leaves custom work unbooked in the deterministic demo', async () => {
  const {run, io, drafts} = fixture('demo');
  run.task = 'Arrange a meeting with Nicole in June.';
  expect(await executeHrRun(io)).toMatchObject({status:'unsupported',outcome:'No sandbox meeting was booked.'});
  expect(run.steps).toHaveLength(0); expect(drafts).toHaveLength(0);
});
it('executes only requested tools and passes their actual results to the next stateless Responses request', async () => {
  const {run, io, drafts} = fixture('openai');
  const outputs = [
    call('lookup_employees','lookup',{}),
    call('capture_note','bad-note',{title:'a',experience:'b',lesson:'c',stepIds:['fake']}),
    finalMessage('needs-input','Which employees should attend?'),
  ];
  const fetch = vi.fn<typeof globalThis.fetch>(async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    expect(body).toMatchObject({model, instructions:run.persona.instructions, store:false, max_output_tokens:512, parallel_tool_calls:false});
    expect(body.text.format).toMatchObject({type:'json_schema',strict:true,schema:{type:'object',required:['disposition','reply'],additionalProperties:false,
      properties:{disposition:{type:'string',enum:['answered','unsupported','needs-input','booked']},reply:{type:'string'}}}});
    expect(init?.redirect).toBe('error');
    if (outputs.length===1) {
      const last=body.input.at(-1);
      expect(last).toMatchObject({type:'function_call_output',call_id:'bad-note'});
      expect(JSON.parse(last.output).status).toBe('invalid');
      expect(JSON.parse(body.input[2].output)).toMatchObject({stepId:'step-1',status:'ok'});
    }
    return respond([outputs.shift()!]);
  });
  vi.stubGlobal('fetch',fetch);
  expect(await executeHrRun(io)).toEqual({status:'needs-input',outcome:'No sandbox meeting was booked.',agentReply:'Which employees should attend?'});
  expect(fetch).toHaveBeenCalledTimes(3); expect(run.steps).toHaveLength(2); expect(drafts).toHaveLength(0);
});
it.each([
  ['HTTP failure', () => new Response('private wire message',{status:429})],
  ['model mismatch', () => respond([call('lookup_employees','a',{})],'different')],
  ['unregistered tool', () => respond([call('external_calendar','a',{})])],
  ['provider error', () => Response.json({model,status:'completed',error:{code:'server_error'},output:[finalMessage('answered','OK')]})],
  ['oversized body', () => new Response('x'.repeat(140000))],
])('fails closed on %s without creating a meeting or retrying',async (_name, makeResponse) => {
  const {io,run} = fixture('openai');
  const fetch = vi.fn(async()=>makeResponse()); vi.stubGlobal('fetch',fetch);
  await expect(executeHrRun(io)).rejects.toBeInstanceOf(HrRunnerError);
  expect(fetch).toHaveBeenCalledTimes(1); expect(run.steps).toHaveLength(0); expect(run.meeting).toBeNull();
});
it('limits requests even when the model keeps requesting valid tools', async () => {
  const {io} = fixture('openai');
  let count=0;
  vi.stubGlobal('fetch',vi.fn(async()=>respond([call('lookup_employees',String(++count),{})])));
  await expect(executeHrRun(io)).rejects.toThrow('request limit');
  expect(count).toBe(8);
});
it('honors cancellation before any work', async () => {
  const {io,run} = fixture('openai');
  io.signal = AbortSignal.abort();
  vi.stubGlobal('fetch',vi.fn());
  await expect(executeHrRun(io)).rejects.toThrow();
  expect(fetch).not.toHaveBeenCalled(); expect(run.steps).toHaveLength(0);
});

it('books the slot from the calendar and saves an evidence-linked draft across live-protocol turns', async () => {
  const {io,run,drafts} = fixture('openai');
  const search = {date:'2026-12-08',durationMinutes:30,required:['priya','sam'],optional:['alex']};
  let request = 0;
  vi.stubGlobal('fetch',vi.fn<typeof fetch>(async (_url,init) => {
    const {input} = JSON.parse(String(init?.body));
    const latest = request ? JSON.parse(input.at(-1).output) : {};
    switch (++request) {
      case 1: return respond([call('lookup_employees','directory',{})]);
      case 2: return respond([call('find_availability','search',search)]);
      case 3: return respond([call('book_meeting','book',latest.slot)]);
      case 4:
        expect(latest.status).toBe('conflict');
        return respond([call('find_availability','refresh',search)]);
      case 5: return respond([call('book_meeting','retry',latest.slot)]);
      case 6:
        expect(latest.status).toBe('booked');
        return respond([call('capture_note','note',{title:'Refresh slots',experience:'Slot taken',lesson:'Refresh after a conflict',stepIds:['step-3','step-4','step-5']})]);
      case 7: return respond([finalMessage('booked','Done.')]);
      default: throw new Error('Unexpected request');
    }
  }));
  const outcome = await executeHrRun(io);
  expect(outcome).toMatchObject({status:'completed',agentReply:'Done.'});
  expect(outcome.outcome).toContain(run.meeting!.start);
  expect(drafts).toHaveLength(1);
  expect(request).toBe(7);
});

it.each([
  {date:'2026-12-09'},
  {durationMinutes:60},
  {required:['priya']},
  {required:['sam','sam']},
  {optional:[]},
])('invalidates an existing preset offer after an inconsistent search %o', async change => {
  const {io,run} = fixture('openai');
  const search = {date:'2026-12-08',durationMinutes:30,required:['sam','priya'],optional:['alex']};
  let slot: object = {};
  let request = 0;
  vi.stubGlobal('fetch',vi.fn<typeof fetch>(async (_url, init) => {
    const {input} = JSON.parse(String(init?.body));
    switch (++request) {
      case 1: return respond([call('lookup_employees','lookup',{})]);
      case 2: return respond([call('find_availability','search',search)]);
      case 3:
        slot = JSON.parse(input.at(-1).output).slot;
        return respond([call('find_availability','wrong',{...search,...change})]);
      case 4: return respond([call('book_meeting','stale',slot)]);
      default: return respond([finalMessage('needs-input','Can you clarify?')]);
    }
  }));
  expect((await executeHrRun(io)).status).toBe('needs-input');
  expect(run.steps.map(step=>step.result.status)).toEqual(['ok','available','invalid','invalid']);
  expect(run.meeting).toBeNull();
});
it('records one safe failed tool event when the combined note and trace write fails', async () => {
  const {io, run} = fixture('openai');
  io.capture = async () => {throw new Error('private fixture storage error');};
  const outputs = [call('lookup_employees','lookup',{}), call('capture_note','note',{
    title:'Hours',experience:'Read the directory',lesson:'Check working hours',stepIds:['step-1'],
  })];
  vi.stubGlobal('fetch',vi.fn(async()=>respond([outputs.shift()!])));
  await expect(executeHrRun(io)).rejects.toThrow('storage error');
  expect(run.steps.map(step=>step.result.status)).toEqual(['ok','failed']);
  expect(JSON.stringify(run.steps)).not.toContain('private fixture storage error');
});

it.each([
  ['unsupported','I can book meetings on the sandbox calendar, but I cannot reserve a venue. Would you like a calendar slot?'],
  ['needs-input','Please give me the time zone and attendee names.'],
  ['answered','  The employee directory uses the company time zones.\nYou can review working hours there.  '],
])('retains the exact agent wording and the explicit %s disposition', async (disposition,reply) => {
  const {io} = fixture('openai');
  vi.stubGlobal('fetch',vi.fn(async()=>respond([finalMessage(disposition,reply)])));
  expect(await executeHrRun(io)).toEqual({status:disposition,agentReply:reply,outcome:'No sandbox meeting was booked.'});
});
it('preserves a claim of booking, reports the missing calendar evidence and marks the run failed', async () => {
  const {io} = fixture('openai');
  vi.stubGlobal('fetch',vi.fn(async()=>respond([finalMessage('booked','I booked your meeting.') ])));
  expect(await executeHrRun(io)).toEqual({status:'failed',agentReply:'I booked your meeting.',outcome:'No sandbox meeting was booked. The booking reported by the agent could not be verified.'});
});
it('preserves an API refusal as the agent reply', async () => {
  const {io} = fixture('openai');
  const refusal = 'I cannot fulfill that request.';
  vi.stubGlobal('fetch',vi.fn(async()=>respond([{type:'message',role:'assistant',content:[{type:'refusal',refusal}]}])));
  expect(await executeHrRun(io)).toEqual({status:'unsupported',agentReply:refusal,outcome:'No sandbox meeting was booked.'});
});
it.each([
  message('Plain text outside the schema.'),
  finalMessage('some-other-status','Try again?'),
  finalMessage('answered','   '),
  message(JSON.stringify({disposition:'answered',reply:'hello',extra:true})),
  {...message('{}'),status:'incomplete'},
])('rejects malformed final messages without a retry', async item => {
  const {io} = fixture('openai');
  const fetch = vi.fn(async()=>respond([item]));
  vi.stubGlobal('fetch',fetch);
  await expect(executeHrRun(io)).rejects.toBeInstanceOf(HrRunnerError);
  expect(fetch).toHaveBeenCalledTimes(1);
});
