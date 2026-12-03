import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, expect, it, vi } from 'vitest';
import { initializeWorkspace, openWorkspace, type DraftRecord } from '../../src/domain/index.js';
import { hrTask, type HrRun } from '../../src/contracts/hr.js';
import { HrRuns } from '../../src/hr/runs.js';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); });

async function setup(apiKey?: string) {
  const dir = await mkdtemp(join(tmpdir(),'memnote-hr-'));
  cleanups.push(() => rm(dir,{recursive:true,force:true}));
  const workspace = join(dir,'workspace');
  const init = await initializeWorkspace(workspace,{projectId:'sandbox',backend:'sqlite'});
  const [reviewer,agent] = await Promise.all([init.credentials.reviewer,init.credentials.agent].map(p=>readFile(p,'utf8').then(s=>s.trim())));
  const connect = () => {
    const runs = new HrRuns(workspace, apiKey);
    cleanups.push(() => runs.close());
    return runs;
  };
  return { workspace, runs:connect(), connect, reviewer:reviewer!, agent:agent! };
}
function start() {return {command:'hr.start',requestId:randomUUID(),source:'dashboard',task:hrTask,mode:'demo'};}
function value(result:Awaited<ReturnType<HrRuns['command']>>) {
  if (!result.ok) throw new Error(result.error.message);
  return result.value as HrRun;
}
it('authenticates, deduplicates across servers, binds the original assignment and writes an agent draft with step provenance',async()=>{
  const {workspace,runs,connect,reviewer,agent} = await setup();
  const other = connect();
  const cmd=start();
  expect(await runs.command('invalid', {command:'hr.list'})).toMatchObject({ok:false,error:{code:'unauthenticated'}});
  expect(await runs.command(agent,cmd)).toMatchObject({ok:false,error:{code:'forbidden'}});
  expect(await runs.command(reviewer,{...cmd,mode:'openai'})).toMatchObject({ok:false,error:{code:'invalid-input'}});
  const run=value(await runs.command(reviewer,cmd));
  expect(value(await other.command(reviewer,cmd)).id).toBe(run.id);
  expect(await other.command(reviewer,{...cmd,task:'different'})).toMatchObject({ok:false,error:{code:'conflict'}});
  expect(await other.command(reviewer,start())).toMatchObject({ok:false,error:{code:'conflict'}});
  const read = async () => value(await other.command(agent,{command:'hr.get',id:run.id}));
  await expect.poll(async()=>(await read()).status,{timeout:8000}).toBe('completed');
  const result=await read();
  expect(result.meeting?.attendees).toEqual(['priya','sam','alex']);
  expect(result.notes).toHaveLength(1);
  const note=result.notes[0]!;
  const app=await openWorkspace(workspace);
  try {
    const draft=await app.execute(reviewer,{command:'draft.show',candidateId:note.candidateId}) as DraftRecord;
    expect(draft.status).toBe('draft');
    const revision=draft.candidate.revisions[0]!;
    expect(revision.author).toMatch(/^agent_/);
    expect(revision.content.evidence.map(e=>e.source)).toEqual(note.stepIds.map(id=>'hr-run/'+run.id+'/steps/'+id));
    expect(revision.content.lesson).toBe(note.lesson);
  } finally {await app.close();}
});
it('recovers a crashed owner without repeating a model request or losing recorded steps',async()=>{
  const {workspace,runs,reviewer}=await setup();
  const cmd={...start(),task:'Clarify meeting duration'};
  const run=value(await runs.command(reviewer,cmd));
  await expect.poll(async()=>value(await runs.command(reviewer,{command:'hr.get',id:run.id})).status).toBe('unsupported');
  const db=new Database(join(workspace,'application.sqlite'));
  try {
    const old={...run,status:'running',createdAt:'2025-12-01T00:00:00.000Z',steps:[{id:'step-1',at:run.createdAt,tool:'lookup_employees',input:{},result:{status:'ok'}}]};
    db.prepare('UPDATE hr_runs SET finished=0,body=? WHERE id=?').run(JSON.stringify(old),run.id);
  } finally {db.close();}
  const restored=value(await runs.command(reviewer,cmd));
  expect(restored).toMatchObject({id:run.id,status:'interrupted',steps:[{tool:'lookup_employees'}]});
});
it('rolls back the candidate if its capture event cannot commit and retains the failed tool call', async () => {
  const { workspace, reviewer, runs } = await setup();
  const db = new Database(join(workspace, 'application.sqlite'));
  try {
    db.exec(`CREATE TRIGGER reject_capture BEFORE UPDATE ON hr_runs
      WHEN json_array_length(new.body, '$.notes') > 0
      BEGIN SELECT RAISE(ABORT, 'fixture failure'); END;`);
    const { id } = value(await runs.command(reviewer, start()));
    const read = async () => value(await runs.command(reviewer, { command: 'hr.get', id }));
    await expect.poll(async () => (await read()).status, { timeout: 8000 }).toBe('failed');
    const run = await read();
    expect(run.notes).toEqual([]);
    expect(run.steps.at(-1)).toMatchObject({tool:'capture_note',result:{status:'failed'}});
    expect(run.meeting).toBeTruthy();
    expect(db.prepare('SELECT count(*) FROM drafts').pluck().get()).toBe(0);
  } finally { db.close(); }
});
it('continues serving history after a terminal write fails and recovers the abandoned reservation', async () => {
  const {workspace, reviewer, runs} = await setup();
  const db = new Database(join(workspace, 'application.sqlite'));
  try {
    db.exec(`CREATE TRIGGER reject_finish BEFORE UPDATE ON hr_runs WHEN new.finished=1
      BEGIN SELECT RAISE(ABORT, 'fixture failure'); END;`);
    const {id} = value(await runs.command(reviewer, {...start(),task:'Different assignment'}));
    await new Promise(resolve => setImmediate(resolve));
    expect(value(await runs.command(reviewer,{command:'hr.get',id})).status).toBe('running');
    db.exec("DROP TRIGGER reject_finish; UPDATE hr_runs SET body=json_set(body,'$.createdAt','2025-12-01T00:00:00Z')");
    expect(value(await runs.command(reviewer,{command:'hr.get',id})).status).toBe('interrupted');
  } finally { db.close(); }
});

it('reads the exact venue capability reply from a newly opened workspace without a booking or memory draft', async () => {
  const { reviewer, runs, connect } = await setup('fixture-api-key');
  const reply = 'I can schedule lunch, but I cannot look up restaurants.\nWould you like me to check calendars?';
  const provider = vi.fn(async () => Response.json({
    model: 'gpt-4.1-mini-2025-04-14', status: 'completed',
    output: [{ type: 'message', role: 'assistant', content: [{
      type: 'output_text', text: JSON.stringify({ disposition: 'unsupported', reply }),
    }] }],
  }));
  vi.stubGlobal('fetch', provider);
  try {
    const { id } = value(await runs.command(reviewer, { ...start(), mode: 'openai', task: 'Suggest a team lunch venue.' }));
    const reopened = connect();
    const read = async () => value(await reopened.command(reviewer, { command: 'hr.get', id }));
    await expect.poll(async () => (await read()).status).toBe('unsupported');
    expect(await read()).toMatchObject({ agentReply: reply, meeting: null, notes: [], steps: [] });
    expect(provider).toHaveBeenCalledTimes(1);
  } finally { vi.unstubAllGlobals(); }
});
