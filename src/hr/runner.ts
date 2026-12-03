import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import { hrTask, type HrMeeting, type HrRunnerIO, type HrStep } from '../contracts/hr.js';
import { calendarTools, createCalendar } from './calendar.js';

const model = 'gpt-4.1-mini-2025-04-14';
const maxRequests = 8;
const maxOutputTokens = 512;
const maxResponseBytes = 128 * 1024;
export class HrRunnerError extends Error {}

type Outcome = {status: 'completed' | 'answered' | 'unsupported' | 'needs-input' | 'failed'; outcome: string; agentReply: string};
type Args = Record<string, unknown>;

const presetSearch = {date: '2026-12-08', durationMinutes: 30, required: ['priya', 'sam'], optional: ['alex']};
const presetQuery = z.strictObject({
  date: z.literal(presetSearch.date),
  durationMinutes: z.literal(presetSearch.durationMinutes),
  required: z.array(z.enum(['priya', 'sam'])).length(2).refine(ids => new Set(ids).size === 2),
  optional: z.tuple([z.literal('alex')]),
});

const draftSchema = z.strictObject({
  title: z.string().trim().min(1).max(160),
  experience: z.string().trim().min(1).max(2000),
  lesson: z.string().trim().min(1).max(2000),
  stepIds: z.array(z.string().max(80)).min(1).max(8),
});
const captureTool = {
  type: 'function', name: 'capture_note', strict: true,
  description: 'Save a reusable scheduling lesson as a review draft. Cite step IDs from observed calendar tool results. Routine runs may finish without a note.',
  parameters: {type: 'object', properties: {
    title: {type: 'string'}, experience: {type: 'string'}, lesson: {type: 'string'},
    stepIds: {type: 'array', items: {type: 'string'}},
  }, required: ['title', 'experience', 'lesson', 'stepIds'], additionalProperties: false},
};
const tools = [...calendarTools, captureTool];
const callSchema = z.object({
  type: z.literal('function_call'), name: z.string().max(64),
  call_id: z.string().min(1).max(128), arguments: z.string().max(8192),
});
const dispositions = ['answered', 'unsupported', 'needs-input', 'booked'] as const;
const replyText = z.string().min(1).max(6000).refine(text => text.trim().length > 0);
const finalReplySchema = z.strictObject({disposition: z.enum(dispositions), reply: replyText});
type FinalReply = z.infer<typeof finalReplySchema>;
const finalFormat = {
  type: 'json_schema', name: 'hr_agent_reply', strict: true,
  schema: {type: 'object', properties: {
    disposition: {type: 'string', enum: dispositions}, reply: {type: 'string'},
  }, required: ['disposition', 'reply'], additionalProperties: false},
};
const messageSchema = z.object({
  type: z.literal('message'), role: z.literal('assistant'),
  status: z.literal('completed').optional(),
  content: z.array(z.discriminatedUnion('type', [
    z.object({type: z.literal('output_text'), text: z.string().max(8192)}),
    z.object({type: z.literal('refusal'), refusal: replyText}),
  ])).min(1).max(8),
});
const responseSchema = z.object({
  model: z.literal(model), status: z.literal('completed'), error: z.null().optional(), incomplete_details: z.null().optional(),
  output: z.array(z.discriminatedUnion('type', [callSchema, messageSchema])).min(1).max(3),
  usage: z.object({output_tokens: z.number().int().min(0).max(maxOutputTokens)}).optional(),
});

function parseFinalReply(output: z.infer<typeof responseSchema>['output']): FinalReply {
  const message = output[0];
  if (output.length !== 1 || message?.type !== 'message') throw new HrRunnerError('OpenAI returned an ambiguous final message.');
  const first = message.content[0]!;
  if (first.type === 'refusal' && message.content.length === 1) return {disposition: 'unsupported', reply: first.refusal};
  try {
    const text = message.content.map(part => {
      if (part.type !== 'output_text') throw new Error();
      return part.text;
    }).join('');
    return finalReplySchema.parse(JSON.parse(text));
  } catch {
    throw new HrRunnerError('OpenAI returned an invalid structured final reply.');
  }
}

async function readResponse(response: Response, key: string) {
  if (!response.ok || !response.body) throw new HrRunnerError(`OpenAI request failed (HTTP ${response.status}).`);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > maxResponseBytes) throw new HrRunnerError('OpenAI response exceeded the size limit.');
      chunks.push(part.value);
    }
    const raw = Buffer.concat(chunks).toString('utf8');
    if (raw.includes(key)) throw new HrRunnerError('OpenAI response contained credential material.');
    try {
      return responseSchema.parse(JSON.parse(raw));
    } catch {
      throw new HrRunnerError('OpenAI returned an unexpected model, incomplete response or invalid output.');
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export async function executeHrRun(io: HrRunnerIO): Promise<Outcome> {
  const {run} = io;
  const signal = AbortSignal.any([io.signal, AbortSignal.timeout(90_000)]);
  signal.throwIfAborted();
  const calendar = createCalendar(run.id);
  const evidence = new Set<string>();
  let meeting: HrMeeting | undefined;
  let count = 0;
  let captured = false;

  const preset = run.source === 'onboarding' || run.task.trim() === hrTask;
  let presetOfferCurrent = false;

  function executeCalendar(name: string, args: Args) {
    if (preset && name === 'find_availability') {
      presetOfferCurrent = false;
      if (!presetQuery.safeParse(args).success) {
        return {result: {status: 'invalid', reason: 'Search December 8 for 30 minutes with Priya and Sam required and Alex optional.'}};
      }
    }
    if (preset && name === 'book_meeting') {
      if (!presetOfferCurrent) return {result: {status: 'invalid', reason: 'Find an available slot for this assignment before booking.'}};
      presetOfferCurrent = false;
    }
    const executed = calendar.execute(name, args);
    if (preset && name === 'find_availability') presetOfferCurrent = executed.result.status === 'available';
    return executed;
  }

  async function toolCall(name: string, args: Args): Promise<HrStep> {
    signal.throwIfAborted();
    const step: HrStep = {id: `step-${++count}`, at: new Date().toISOString(), tool: name, input: args, result: {}};
    if (name === captureTool.name) {
      const draft = draftSchema.safeParse(args);
      if (captured || !draft.success || !draft.data.stepIds.every(id => evidence.has(id))) {
        step.result = {status: 'invalid', reason: 'One draft per run. Cite observed calendar step IDs and include title, experience and lesson.'};
        await io.record(step);
      } else {
        step.result = {status: 'saved', publication: 'draft'};
        try {
          await io.capture({...draft.data, stepIds: [...new Set(draft.data.stepIds)]}, step);
        } catch (error) {
          if (!signal.aborted) await io.record({...step, result: {status: 'failed', reason: 'Could not save the draft.'}});
          throw error;
        }
        captured = true;
      }
    } else {
      const executed = executeCalendar(name, args);
      step.result = executed.result;
      await io.record(step, executed.meeting);
      if (executed.meeting) meeting = executed.meeting;
      if (step.result.status !== 'invalid') evidence.add(step.id);
    }
    return step;
  }

  function finish({disposition, reply}: FinalReply): Outcome {
    const outcome = meeting
      ? `Booked ${meeting.attendees.join(', ')} from ${meeting.start} to ${meeting.end}.`
      : 'No sandbox meeting was booked.';
    if (disposition === 'booked' && !meeting) {
      return {status: 'failed', outcome: outcome + ' The booking reported by the agent could not be verified.', agentReply: reply};
    }
    return {status: disposition === 'booked' ? 'completed' : disposition, outcome, agentReply: reply};
  }

  if (run.mode === 'demo') {
    const unavailable: FinalReply = {disposition: 'needs-input', reply: 'No suitable slot was available. Which other date works for you?'};
    if (run.task.trim() !== hrTask) {
      return finish({disposition: 'unsupported', reply: 'Local demo runs the sample onboarding assignment. Restore the sample task or select OpenAI for a custom request.'});
    }
    // Pace the local simulation so the dashboard can display intermediate tool results.
    const demoCall = async (name: string, args: Args) => {
      await delay(240, undefined, {signal});
      return toolCall(name, args);
    };
    await demoCall('lookup_employees', {});
    const availability = await demoCall('find_availability', presetSearch);
    if (availability.result.status !== 'available') return finish(unavailable);
    const firstBooking = await demoCall('book_meeting', z.record(z.string(), z.unknown()).parse(availability.result.slot));
    if (firstBooking.result.status === 'conflict') {
      const refreshed = await demoCall('find_availability', presetSearch);
      if (refreshed.result.status !== 'available') return finish(unavailable);
      const booking = await demoCall('book_meeting', z.record(z.string(), z.unknown()).parse(refreshed.result.slot));
      if (booking.result.status === 'booked') await demoCall('capture_note', {
        title: 'Refresh availability after a booking conflict',
        experience: 'The first slot was taken before booking. A fresh availability check found a slot the calendar accepted.',
        lesson: 'If a sandbox booking reports a conflict, check availability again before retrying.',
        stepIds: [firstBooking.id, refreshed.id, booking.id],
      });
    }
    return finish(meeting ? {disposition: 'booked', reply: 'I scheduled the onboarding meeting on the sandbox calendar.'} : unavailable);
  }

  if (run.mode !== 'openai' || run.model !== model || !io.apiKey?.trim()) throw new HrRunnerError('OpenAI mode requires a configured credential and supported model.');
  const key = io.apiKey.trim();
  const instructions = run.persona.instructions;
  const input: Args[] = [{role: 'user', content: run.task}];
  const callIds = new Set<string>();
  for (let turn = 0; turn < maxRequests; turn++) {
    signal.throwIfAborted();
    const response = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST', redirect: 'error', signal,
      headers: {authorization: `Bearer ${key}`, 'content-type': 'application/json'},
      body: JSON.stringify({model, instructions, input, tools, text: {format: finalFormat}, tool_choice: 'auto',
        parallel_tool_calls: false, store: false, max_output_tokens: maxOutputTokens}),
    });
    const {output} = await readResponse(response, key);
    const calls = output.filter(item => item.type === 'function_call');
    if (!calls.length) return finish(parseFinalReply(output));
    const call = calls[0]!;
    if (calls.length !== 1 || callIds.has(call.call_id) || !tools.some(tool => tool.name === call.name)) {
      throw new HrRunnerError('OpenAI requested an unexpected or duplicate sandbox tool call.');
    }
    callIds.add(call.call_id);
    let args: Args;
    try { args = z.record(z.string(), z.unknown()).parse(JSON.parse(call.arguments)); }
    catch { throw new HrRunnerError('OpenAI returned invalid tool arguments.'); }
    const step = await toolCall(call.name, args);
    // With store:false retain the call and its matching output in the bounded request history.
    input.push(call, {type: 'function_call_output', call_id: call.call_id, output: JSON.stringify({stepId: step.id, ...step.result})});
  }
  throw new HrRunnerError('OpenAI request limit reached before the agent finished.');
}
