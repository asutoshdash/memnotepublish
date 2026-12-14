import Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { digest } from '../contracts/index.js';
import { hrPersona, hrTask, type HrDraftInput, type HrRun, type HrStep } from '../contracts/hr.js';
import { DomainError, openWorkspace, authenticateWorkspace, type WorkspaceAccess } from '../domain/index.js';
import { safeTransportFailure } from '../transports/common.js';
import { executeHrRun, HrRunnerError } from './runner.js';

const startFields = { command: z.literal('hr.start'), requestId: z.uuid(), mode: z.enum(['demo','openai']) };
const commandSchema = z.union([
  z.strictObject({ ...startFields, source: z.literal('dashboard'), task: z.string().min(1).max(2000).refine(s => s.trim().length > 0) }),
  z.strictObject({ ...startFields, source: z.literal('onboarding') }),
  z.strictObject({ command: z.literal('hr.get'), id: z.uuid() }),
  z.strictObject({ command: z.literal('hr.list') }),
]);
const now = () => new Date().toISOString();
const interrupted = 'Execution stopped. The saved steps and sandbox meeting reflect the last recorded action.';
const decode = (row: {body:string}) => JSON.parse(row.body) as HrRun;

function persist(db: Database.Database, run: HrRun) {
  run.updatedAt = now();
  const changes = db.prepare("UPDATE hr_runs SET body=?, finished=? WHERE id=? AND finished=0")
    .run(JSON.stringify(run), Number(run.status !== 'running'), run.id).changes;
  if (!changes) throw new DomainError('conflict','This sandbox run has already stopped.');
}

// The application database gives runs and their linked review drafts the same backup boundary.
export class HrRuns {
  private readonly db: Database.Database;
  private readonly jobs = new Map<string, { controller: AbortController; done: Promise<void> }>();
  private readonly projectId: string;
  constructor(private readonly workspace: string, private readonly apiKey?: string) {
    this.db = new Database(join(workspace, 'application.sqlite'), { fileMustExist: true });
    const config = this.db.prepare("SELECT value FROM metadata WHERE key='config'").pluck().get() as string;
    this.projectId = JSON.parse(config).projectId;
    this.db.exec(`CREATE TABLE IF NOT EXISTS hr_runs (
      id TEXT PRIMARY KEY, request_key TEXT NOT NULL UNIQUE, binding TEXT NOT NULL, owner_pid INTEGER NOT NULL,
      finished INTEGER NOT NULL, body TEXT NOT NULL);
      CREATE UNIQUE INDEX IF NOT EXISTS hr_active ON hr_runs(finished) WHERE finished=0;`);
  }

  private recover() {
    this.db.transaction(() => {
      const row = this.db.prepare('SELECT owner_pid,body FROM hr_runs WHERE finished=0').get() as {owner_pid:number;body:string} | undefined;
      if (!row) return;
      const run = decode(row);
      // The live runner has a 90s deadline. Expiry also covers PID reuse and restored workspaces.
      let stale = Date.now() - Date.parse(run.createdAt) > 120_000;
      try { process.kill(row.owner_pid, 0); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ESRCH') stale = true; }
      if (stale) persist(this.db, { ...run, status:'interrupted', outcome:interrupted });
    }).immediate();
  }

  async command(token:WorkspaceAccess, input:unknown) {
    try {
      const principal = authenticateWorkspace(this.db, this.projectId, token);
      const cmd = commandSchema.parse(input);
      this.recover();
      if (cmd.command === 'hr.list') {
        const rows = this.db.prepare('SELECT body FROM hr_runs ORDER BY rowid DESC LIMIT 50').all() as {body:string}[];
        return {ok:true as const, value:{runs:rows.map(decode),openaiAvailable:Boolean(this.apiKey)}};
      }
      if (cmd.command === 'hr.get') {
        const row = this.db.prepare('SELECT body FROM hr_runs WHERE id=?').get(cmd.id) as {body:string}|undefined;
        if (!row) throw new DomainError('not-found','Sandbox run not found.');
        return {ok:true as const,value:decode(row)};
      }
      if (!['reviewer','administrator'].includes(principal.role)) throw new DomainError('forbidden','A human reviewer or administrator credential is required to start a sandbox run.');
      const binding = digest(cmd);
      const requestKey = digest([principal.subject,cmd.requestId]);
      const task = cmd.source === 'onboarding' ? hrTask : cmd.task;
      const run:HrRun = {id:randomUUID(),createdAt:now(),updatedAt:now(),persona:{...hrPersona},task,source:cmd.source,
        trigger:cmd.source === 'onboarding' ? 'employee.onboarded · Priya · '+cmd.requestId : null,
        mode:cmd.mode, model:cmd.mode==='openai'?'gpt-4.1-mini-2025-04-14':null,status:'running',steps:[],notes:[],deliveredCount:0,meeting:null,outcome:''};
      const prior = this.db.transaction(() => {
        const existing = this.db.prepare('SELECT binding,body FROM hr_runs WHERE request_key=?').get(requestKey) as {binding:string;body:string}|undefined;
        if (existing) {
          if (existing.binding !== binding) throw new DomainError('conflict','Request ID already used for a different assignment.');
          return decode(existing);
        }
        if (cmd.mode==='openai' && !this.apiKey) throw new DomainError('invalid-input','Start the server with OpenAI sandbox access enabled first.');
        if (this.db.prepare('SELECT 1 FROM hr_runs WHERE finished=0').get()) throw new DomainError('conflict','A sandbox run is already active in this workspace.');
        this.db.prepare('INSERT INTO hr_runs VALUES (?,?,?,?,0,?)').run(run.id,requestKey,binding,process.pid,JSON.stringify(run));
        return null;
      }).immediate();
      if (!prior) {
        const controller=new AbortController();
        const done=this.execute(run,this.projectId,controller.signal)
          .catch(() => { console.error('HR sandbox could not persist its terminal state. The recorded run will be recovered as interrupted.'); })
          .finally(()=>this.jobs.delete(run.id));
        this.jobs.set(run.id,{controller,done});
      }
      return {ok:true as const,value:prior ?? structuredClone(run)};
    } catch (error) { return safeTransportFailure(error); }
  }

  private async capture(run:HrRun, projectId:string, input:HrDraftInput, captureStep:HrStep) {
    const steps = run.steps.filter(step => input.stepIds.includes(step.id));
    if (!steps.length || steps.length !== new Set(input.stepIds).size) throw new DomainError('invalid-input','Draft evidence must refer to saved steps in this run.');
    const credentialDir=join(this.workspace,'credentials');
    const files=(await readdir(credentialDir,{withFileTypes:true})).filter(f=>f.isFile() && /^agent(?:\.[A-Za-z0-9_-]+)*\.token$/.test(f.name));
    let credential: string|undefined;
    for (const file of files) {
      const token=(await readFile(join(credentialDir,file.name),'utf8')).trim();
      const row=this.db.prepare('SELECT principal FROM credentials WHERE digest=?').get(digest(token)) as {principal:string}|undefined;
      if (row && JSON.parse(row.principal).role==='agent') { credential=token; break; }
    }
    if (!credential) throw new DomainError('unauthenticated','Sandbox agent credential unavailable.');
    const next=structuredClone(run);
    next.steps.push(captureStep);
    const writer=await openWorkspace(this.workspace,(db,draft,principal)=>{
      if (principal.role!=='agent') throw new DomainError('forbidden','Sandbox notes require an agent credential.');
      next.notes.push({candidateId:draft.candidate.candidateId,title:input.title,lesson:input.lesson,stepIds:input.stepIds});
      persist(db,next);
    });
    try {
      await writer.execute(credential, { command: 'draft.submit',
        source: {
          kind: 'live', sessionId: run.id, firstTurn: steps[0]!.id, lastTurn: steps.at(-1)!.id,
          text: steps.map(step => JSON.stringify(step)).join('\n'), sourceAgent: run.persona.name,
        },
        drafter: run.model ? { kind: 'model', name: run.model } : { kind: 'agent', name: 'HR sandbox demo' },
        content: {
        noteId:'hr_'+randomUUID(),projectId,kind:'lesson',title:input.title,experience:input.experience,lesson:input.lesson,
        applicability:{scope:'hr-onboarding-sandbox',prerequisites:[],exceptions:[]},expiresAt:null,
        provenance:`HR sandbox ${run.mode} run ${run.id}, persona ${run.persona.version}. Synthetic calendar observations.`,
        evidence:steps.map(step=>({source:`hr-run/${run.id}/steps/${step.id}`,sourceRunId:run.id,digest:digest(step),verification:'unverified',observedAt:step.at})),
      }});
      Object.assign(run,next);
    } finally {await writer.close();}
  }

  private async execute(run:HrRun,projectId:string,signal:AbortSignal) {
    try {
      const outcome=await executeHrRun({run,signal,...(run.mode==='openai' && this.apiKey ? {apiKey:this.apiKey}:{}),
        record:async(step,meeting)=>{
          signal.throwIfAborted();
          run.steps.push(step);
          if (meeting) run.meeting=meeting;
          persist(this.db,run);
        }, capture:async (input,step)=>{signal.throwIfAborted(); await this.capture(run,projectId,input,step);}});
      Object.assign(run,outcome);
    } catch(error) {
      run.status=signal.aborted?'interrupted':'failed';
      run.outcome=signal.aborted?interrupted:error instanceof HrRunnerError || error instanceof DomainError?error.message:'The sandbox runner could not complete this assignment.';
    }
    // A stale owner cannot overwrite a recovered run, including after a process stall.
    if (this.db.prepare('SELECT 1 FROM hr_runs WHERE id=? AND finished=0').get(run.id)) persist(this.db,run);
  }

  async close() {
    for (const job of this.jobs.values()) job.controller.abort();
    await Promise.allSettled([...this.jobs.values()].map(job=>job.done));
    this.db.close();
  }
}
