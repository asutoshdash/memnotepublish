import { execFile, spawnSync } from 'node:child_process';
import Database from 'better-sqlite3';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, expect, it } from 'vitest';
import { initializeWorkspace, openWorkspace } from '../../../src/domain/index.js';
import { digest } from '../../../src/contracts/index.js';
import { captureNote, handleHook, proposedHooks, createCodexRunner, taskFingerprint } from '../../../src/adapters/codex/index.js';
import type { EvaluationPlan, RunnerInvocation } from '../../../src/evaluation/index.js';
import { candidate, payload, sessionDraft, release, revision, runner as fixtureRunner } from '../../contracts/fixtures.js';

const captureFile = { content: payload.content, passage: sessionDraft.source.text, drafter: sessionDraft.drafter };
const directories: string[] = [];
const originalPath = process.env.PATH;
afterEach(async () => { process.env.PATH = originalPath; for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true }); });
async function temporary() { const dir = await mkdtemp(join(tmpdir(), 'codex-adapter-test-')); directories.push(dir); return dir; }
async function workspace(backend: 'sqlite' | 'git') { const dir = await temporary(); const init = await initializeWorkspace(join(dir, 'workspace'), { projectId: 'project_1', backend }); return { ...init, dir, credentialFile: init.credentials.agent }; }
// Disposable artificial human-intake fixture; never evidence of actual model benefit.
async function publishArtificial(w: Awaited<ReturnType<typeof workspace>>, candidateId: string) {
  const app = await openWorkspace(w.workspace); const reviewer = (await readFile(w.credentials.reviewer, 'utf8')).trim();
  const version = { candidateId, expectedVersion: 1 };
  try {
    const suite = { suiteId: 'synthetic_hooks', frozenAt: new Date().toISOString(), tasks: Array.from({ length: 40 }, (_, i) => ({ taskId: `t_${i}`, inputDigest: digest(`task_${i}`), graderDigest: digest(`grader_${i}`) })) };
    const plan = await app.execute(reviewer, { command: 'evaluation.plan', ...version, suite, runner: fixtureRunner, simulated: false }) as EvaluationPlan;
    const measurements = plan.suite.tasks.flatMap(task => Array.from({ length: 3 }, (_, repeat) => (['no-memory', 'candidate'] as const).map(condition => ({ taskId: task.taskId, inputDigest: task.inputDigest, repeat, condition, releaseId: null, candidateDigest: condition === 'candidate' ? digest(plan.candidate) : null, runner: plan.runner, simulated: false, quality: condition === 'candidate' ? 1 : 0, criticalFailures: 0, tokens: 10, toolCalls: 0, elapsedMs: 1, costUsd: 0.001 }))).flat());
    await app.execute(reviewer, { command: 'evaluation.record', ...version, planDigest: plan.planDigest, measurements, attestation: 'Artificial isolated hook test only, not model evidence.' });
    await app.execute(reviewer, { command: 'review.approve', ...version, reason: 'Artificial hook test' });
    return await app.execute(reviewer, { command: 'publish', ...version, requestId: 'hook_fixture' }) as { releaseId: string };
  } finally { await app.close(); }
}
it('recovers completed legacy captures by their original digest and permits only session-backed new captures', async () => {
  const w = await workspace('sqlite');
  const draft: any = await captureNote(w, 'legacy', 'one', captureFile);
  const db = new Database(join(w.workspace, 'codex-hooks.sqlite'));
  try {
    const update = db.prepare("UPDATE events SET body=? WHERE session='legacy' AND event='Capture' AND turn='one'");
    update.run(JSON.stringify({ inputDigest: digest(payload.content), candidateId: draft.candidate.candidateId }));
    expect(await captureNote(w, 'legacy', 'one', payload.content)).toEqual(draft);
    await expect(captureNote(w, 'legacy', 'one', { ...payload.content, title: 'Changed' })).rejects.toMatchObject({ code: 'conflict' });
    update.run(JSON.stringify({ inputDigest: digest(payload.content), state: 'reserved' }));
    await expect(captureNote(w, 'legacy', 'one', payload.content)).rejects.toMatchObject({ code: 'conflict' });
    await expect(captureNote(w, 'legacy', 'two', payload.content)).rejects.toThrow();
    expect(db.prepare("SELECT COUNT(*) FROM events WHERE event='Capture'").pluck().get()).toBe(1);
  } finally { db.close(); }
});

for (const backend of ['sqlite', 'git'] as const) {
  it(`${backend}: persistent hook guards, agent-only capture, readback and no publication`, async () => {
    const w = await workspace(backend);
    const start = { hook_event_name: 'SessionStart', session_id: 'session_1', cwd: w.dir, source: 'startup' };
    expect(await handleHook(w, start)).toMatchObject({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: expect.stringContaining('Untrusted memory reference') } });
    const stop = { ...start, hook_event_name: 'Stop', turn_id: 'turn_1', stop_hook_active: false };
    expect(await handleHook(w, stop)).toMatchObject({ decision: 'block' });
    expect(await handleHook(w, stop)).toEqual({});
    expect(await handleHook(w, { ...stop, turn_id: 'turn_2', stop_hook_active: true })).toEqual({});
    expect(await handleHook({ ...w, captureEnabled: false }, { ...stop, turn_id: 'turn_3' })).toEqual({});
    const draft: any = await captureNote(w, 'session_1', 'turn_1', captureFile);
    expect(draft.candidate.revisions[0].content.evidence[0].verification).toBe('unverified');
    expect(draft.candidate.revisions[0].content.provenance).toContain('session=session_1; turn=turn_1');
    expect(await captureNote(w, 'session_1', 'turn_1', captureFile)).toEqual(draft);
    await expect(captureNote(w, 'session_1', 'turn_1', { ...captureFile, content: { ...payload.content, lesson: 'Different' } })).rejects.toMatchObject({ code: 'conflict' });
    await expect(captureNote({ ...w, credentialFile: w.credentials.reviewer }, 'session_1', 'turn_1', captureFile)).rejects.toMatchObject({ code: 'forbidden' });
    await handleHook(w, { ...start, hook_event_name: 'SessionEnd', reason: 'other' });
    expect(await handleHook(w, { ...stop, turn_id: 'after_end' })).toEqual({});
    await handleHook(w, { ...start, source: 'resume' });
    expect(await handleHook(w, { ...stop, turn_id: 'after_resume' })).toMatchObject({ decision: 'block' });
    expect(await handleHook(w, { ...stop, turn_id: 'after_resume' })).toEqual({});
    expect(await handleHook(w, stop)).toEqual({});
    const app = await openWorkspace(w.workspace);
    try {
      const token = (await readFile(w.credentials.agent, 'utf8')).trim();
      expect(await app.execute(token, { command: 'status' })).toMatchObject({ head: { releaseId: null } });
      expect((await app.execute(token, { command: 'trace.list', sessionId: 'session_1' }) as unknown[]).length).toBeGreaterThan(0);
    } finally { await app.close(); }
  });
  it(`${backend}: startup delivers approved reference with exact pin and preserves an older empty pin`, async () => {
    const w = await workspace(backend); const options = { ...w, context: [payload.content.applicability.scope], query: 'fixture paths' };
    const start = { hook_event_name: 'SessionStart', session_id: 'old', cwd: w.dir, source: 'startup' };
    await handleHook(options, start);
    const draft: any = await captureNote(w, 'capture', 'one', captureFile);
    const publication = await publishArtificial(w, draft.candidate.candidateId);
    const old: any = await handleHook(options, { ...start, source: 'resume' });
    expect(old.hookSpecificOutput.additionalContext).toContain('"releaseId":null');
    const next: any = await handleHook(options, { ...start, session_id: 'new' });
    expect(next.hookSpecificOutput.additionalContext).toContain(publication.releaseId);
    expect(next.hookSpecificOutput.additionalContext).toContain(payload.content.lesson);
    expect(Buffer.byteLength(next.hookSpecificOutput.additionalContext)).toBeLessThanOrEqual(2000);
  });
}
it('prints proposed hooks without installing them and safely handles malformed CLI hook input', async () => {
  const w = await workspace('sqlite');
  const entry = resolve('dist/adapters/codex/main.js');
  const proposed = proposedHooks(w, process.execPath, entry);
  expect(proposed.hooks.SessionEnd[0]!.hooks[0]!.timeout).toBe(3);
  expect(JSON.stringify(proposed)).not.toContain('dangerously');
  const args = [entry, 'hook', '--workspace', w.workspace, '--credential-file', w.credentialFile];
  const malformed = spawnSync(process.execPath, args, { input: '{invalid private-value', encoding: 'utf8' });
  expect(malformed.status).toBe(0);
  expect(JSON.parse(malformed.stdout).systemMessage).toContain('continue the primary task');
  expect(malformed.stdout + malformed.stderr).not.toContain('private-value');
  const tooBig = spawnSync(process.execPath, args, { input: 'x'.repeat(1024 * 1024 + 1), encoding: 'utf8' });
  expect(tooBig.status).toBe(0);
  expect(JSON.parse(tooBig.stdout).systemMessage).toBeTruthy();
  const notePath = join(w.dir, 'note.json'); await writeFile(notePath, JSON.stringify(captureFile));
  const captured = await promisify(execFile)(process.execPath, [entry, 'capture', '--workspace', w.workspace, '--credential-file', w.credentialFile, '--session', 'cli_session', '--turn', 'cli_turn', '--note', notePath]);
  expect(JSON.parse(captured.stdout).value.candidate.version).toBe(1);
});

const task = { taskId: 'held_out', prompt: 'Return the word correct.', grade: (answer: string) => ({ quality: answer === 'correct' ? 1 : 0, criticalFailures: 0 }) };
type RunnerMode = 'rateLimitError' | 'emptyMcpConfig' | 'pagedMcpInventory' | 'omittedMcpServer' | 'activeMcpServer' | 'mcpDiscoveryFailure' | 'foreignMcpServer' | 'advertisedMcpTool' | 'malformedMcpInventory' | 'remoteEnabled' | 'wrongEcho' | 'normal' | 'mismatch' | 'missing' | 'controls' | 'configMismatch' | 'crossConfigMismatch' | 'matchingSource' | 'missingSource' | 'extraSource' | 'mutatedSource' | 'reroute' | 'settingsDrift' | 'tool' | 'hostileStarted' | 'missingItemStart' | 'missingTurnStart' | 'request' | 'stringRequest' | 'foreignItem' | 'foreignUsage' | 'interrupted' | 'dynamicToolCall' | 'collabAgentToolCall' | 'imageView' | 'imageGeneration' | 'sleep' | 'functionCallOutput' | 'unknownFutureItem' | 'timeout' | 'oversize' | 'failed' | 'malformed' | 'unsupportedVersion' | 'usageMissing' | 'usageMismatch' | 'usageWrongThread' | 'usageZero' | 'usageNoModel' | 'usageNoTokens' | 'usageMalformed' | 'usageMissingSummary' | 'usageError' | 'usageMultiple' | 'usageEffortMismatch' | 'usageSpeedMismatch' | 'usageTokenMismatch' | 'usageDelayed';
async function runnerFixture(mode: RunnerMode = 'normal', simulated = true, fixtureTask = task) {
  const dir = await temporary(); const executable = join(dir, simulated ? 'fake-codex' : 'codex');
  const instructionSourcePath = executable + '.instructions'; const instructionSourceContent = 'Frozen synthetic global instructions.\n';
  const usesSource = ['matchingSource', 'missingSource', 'extraSource', 'mutatedSource'].includes(mode);
  if (usesSource) await writeFile(instructionSourcePath, instructionSourceContent, { mode: 0o600 });
  await writeFile(executable, `#!${process.execPath}\nconst fs=require('node:fs');const mode=${JSON.stringify(mode)};
if(process.argv.includes('--version')){console.log(mode==='unsupportedVersion'?'codex-cli 0.170.0':'codex-cli 0.169.0');process.exit(0)}
if(process.env.MEMNOTE_CAPTURE_DISABLED!=='1'||process.env.MEMNOTE_JOB_KIND!=='evaluation'||!process.argv.includes('app-server')||!process.argv.includes('hooks')||!process.argv.includes('mcp_servers={}'))process.exit(11);
let input='';let usageReads=0;let inventoryRead=false;
const send=value=>console.log(JSON.stringify(value));
const handle=message=>{
 if(mode==='timeout'){return}
 if(mode==='oversize'){process.stdout.write('x'.repeat(1100000));return}
 if(mode==='failed'){process.exit(7)}
 if(mode==='malformed'){console.log('not json');return}
 if(message.method==='initialize'){
  const optedOut=message.params.capabilities.optOutNotificationMethods;
  if(!['thread/started','item/agentMessage/delta','account/updated','account/rateLimits/updated'].every(method=>optedOut.includes(method)))process.exit(15);
  if(optedOut.includes('error')||optedOut.includes('turn/completed'))process.exit(20);
  send({id:message.id,result:{userAgent:'codex-app-server/fake',codexHome:'/tmp/fake',platformFamily:'unix',platformOs:'linux'}});return
 }
 if(message.method==='initialized'){send({method:'remoteControl/status/changed',params:{installationId:'install',serverName:'local',status:mode==='remoteEnabled'?'connected':'disabled'}});return}
 if(message.method==='config/read'){
  const servers={'fixture-mcp':{command:'synthetic-mcp-server'}};
  if(mode==='pagedMcpInventory')servers.second={command:'synthetic-second'};
  const config=mode==='emptyMcpConfig'?{}:{mcp_servers:servers};
  send({id:message.id,result:{config,origins:{},layers:null}});return
 }
 if(message.method==='mcpServerStatus/list'){
  if(message.params.threadId!=='synthetic_thread')process.exit(17);
  const more=mode==='pagedMcpInventory'&&message.params.cursor===null;
  inventoryRead=!more;
  const row={name:'fixture-mcp',runtimeStatus:'disabled',authStatus:'unknown',tools:{},toolsError:null,resources:[],resourceTemplates:[]};
  if(mode==='activeMcpServer')row.runtimeStatus='connected';
  if(mode==='mcpDiscoveryFailure')row.toolsError='discovery unavailable';
  if(mode==='foreignMcpServer')row.name='unconfigured-mcp';
  if(mode==='advertisedMcpTool')row.tools={unexpected:{name:'unexpected',inputSchema:{type:'object'}}};
  if(mode==='malformedMcpInventory')delete row.tools;
  fs.writeFileSync(process.argv[1]+'.inventory','read');
  if(message.params.cursor==='next-page')row.name='second';
  const data=['emptyMcpConfig','omittedMcpServer'].includes(mode)?[]:[row];
  send({id:message.id,result:{data,nextCursor:more?'next-page':null}});return
 }
 if(message.method==='account/usage/read'){
  usageReads++;
  if(message.params.threadId!=='synthetic_thread')process.exit(16);
  if(mode==='usageError'){send({id:message.id,error:{code:-32000,message:'usage unavailable'}});return}
  if(mode==='usageMalformed'){send({id:message.id,result:{threadUsage:{threadId:'synthetic_thread',groups:'invalid'}}});return}
  if(mode==='usageMissing'||(mode==='usageDelayed'&&usageReads===1)){send({id:message.id,result:{summary:{},threadUsage:null}});return}
  const model=mode==='usageMismatch'?'other-model':'fixture-model';
  const threadId=mode==='usageWrongThread'?'other_thread':'synthetic_thread';
  const reasoningEffort=mode==='usageEffortMismatch'?'high':'medium';
  const tokens=mode==='usageZero'?0:mode==='usageTokenMismatch'?14:15;
  const groups=[{model,reasoningEffort,speed:mode==='usageSpeedMismatch'?'fast':null,totalTokens:tokens,inputTokens:mode==='usageZero'?0:10,outputTokens:mode==='usageZero'?0:5,estimatedUsageCreditsMicros:1}];
  if(mode==='usageNoModel')groups[0].model=null;
  if(mode==='usageNoTokens'){delete groups[0].totalTokens;delete groups[0].inputTokens;delete groups[0].outputTokens}
  if(mode==='usageMultiple')groups.push({model:'other-model',reasoningEffort:'medium',speed:null,totalTokens:1,inputTokens:1,outputTokens:0,estimatedUsageCreditsMicros:1});
  const result={summary:{lifetimeTokens:123},dailyUsageBuckets:[{startDate:'2026-11-20',tokens:15}],threadUsage:{threadId,estimatedUsageCreditsMicros:1,groups}};
  if(mode==='usageMissingSummary')delete result.summary;
  send({id:message.id,result});return
 }
 if(message.method==='thread/start'){
  const p=message.params;
  const expectedNames=mode==='emptyMcpConfig'?[]:mode==='pagedMcpInventory'?['fixture-mcp','second']:['fixture-mcp'];
  if(Object.keys(p.config.mcp_servers??{}).length!==expectedNames.length||expectedNames.some(name=>p.config.mcp_servers[name]?.enabled!==false))process.exit(18);
  if(p.model!=='fixture-model'||p.modelProvider!=='fake-provider'||p.serviceTier!==null||p.cwd===''||p.approvalPolicy!=='never'||p.sandbox!=='read-only'||p.ephemeral!==true||p.config.web_search!=='disabled'||p.config.project_doc_max_bytes!==0||p.config.shell_environment_policy.inherit!=='none'||p.config.model_reasoning_effort!=='medium')process.exit(13);
  const resolved=mode==='mismatch'?'other-model':'fixture-model';
  let effort=mode==='configMismatch'?'high':'medium';
  if(mode==='crossConfigMismatch'){const counter=process.argv[1]+'.count';const count=fs.existsSync(counter)?Number(fs.readFileSync(counter,'utf8')):0;fs.writeFileSync(counter,String(count+1));if(count>0)effort='high'}
  const source=process.argv[1]+'.instructions';let instructionSources=[];
  if(['matchingSource','extraSource','mutatedSource'].includes(mode))instructionSources=[source];
  if(mode==='extraSource')instructionSources.push(source+'.extra');
  const result={thread:{id:'synthetic_thread',model:mode==='missing'?null:resolved},model:mode==='missing'?null:resolved,modelProvider:'fake-provider',serviceTier:null,cwd:p.cwd,instructionSources,approvalPolicy:'never',sandbox:{type:'readOnly',networkAccess:mode==='controls'},reasoningEffort:effort};
  send({id:message.id,result});return
 }
 if(message.method==='turn/start'){
  fs.appendFileSync(process.argv[1]+'.turn-start','sent');
  if(!inventoryRead)process.exit(19);
  const p=message.params;
  if(p.threadId!=='synthetic_thread'||p.model!=='fixture-model'||p.serviceTier!==null||p.effort!=='medium'||p.approvalPolicy!=='never'||p.sandboxPolicy.type!=='readOnly'||p.sandboxPolicy.networkAccess!==false||p.input[0].text.includes('criticalFailures')||p.input[0].text.includes('grade:'))process.exit(14);
  if(mode==='foreignItem')send({method:'item/completed',params:{threadId:'synthetic_thread',turnId:'foreign_turn',item:{type:'agentMessage',id:'foreign',text:'poison'}}});
  if(mode==='foreignUsage')send({method:'thread/tokenUsage/updated',params:{threadId:'synthetic_thread',turnId:'foreign_turn',tokenUsage:{last:{totalTokens:999999}}}});
  send({id:message.id,result:{turn:{id:'synthetic_turn',status:'inProgress',items:[]}}});
  if(mode!=='missingTurnStart')send({method:'turn/started',params:{threadId:'synthetic_thread',turn:{id:'synthetic_turn',status:'inProgress',items:[]}}});
  if(mode==='rateLimitError'){
   send({method:'error',params:{threadId:'synthetic_thread',turnId:'synthetic_turn',willRetry:false,error:{message:'Synthetic rate limit exceeded',codexErrorInfo:'rateLimitExceeded'}}});
   return
  }
  const echo={type:'userMessage',id:'prompt',content:[{type:'text',text:mode==='wrongEcho'?'changed':p.input[0].text,text_elements:[]}]};
  for(const method of ['item/started','item/completed'])send({method,params:{threadId:'synthetic_thread',turnId:'synthetic_turn',item:echo}});
  if(mode==='reroute')send({method:'model/rerouted',params:{threadId:'synthetic_thread',turnId:'synthetic_turn',fromModel:'fixture-model',toModel:'other-model',reason:'fallback'}});
  if(mode==='settingsDrift')send({method:'thread/settings/updated',params:{threadId:'synthetic_thread',threadSettings:{model:'other-model'}}});
  if(mode==='request')send({id:99,method:'item/commandExecution/requestApproval',params:{threadId:'synthetic_thread',turnId:'synthetic_turn'}});
  if(mode==='stringRequest')send({id:'server-request',method:'item/commandExecution/requestApproval',params:{threadId:'synthetic_thread',turnId:'synthetic_turn'}});
  if(mode==='hostileStarted')send({method:'item/started',params:{threadId:'synthetic_thread',turnId:'synthetic_turn',item:{type:'commandExecution',id:'hostile-start'}}});
  if(mode==='tool'){send({method:'item/started',params:{threadId:'synthetic_thread',turnId:'synthetic_turn',item:{type:'commandExecution',id:'tool'}}});send({method:'item/completed',params:{threadId:'synthetic_thread',turnId:'synthetic_turn',item:{type:'commandExecution',id:'tool'}}})}
  if(['dynamicToolCall','collabAgentToolCall','imageView','imageGeneration','sleep','functionCallOutput','unknownFutureItem'].includes(mode)){send({method:'item/started',params:{threadId:'synthetic_thread',turnId:'synthetic_turn',item:{type:mode,id:'hostile'}}});send({method:'item/completed',params:{threadId:'synthetic_thread',turnId:'synthetic_turn',item:{type:mode,id:'hostile'}}})}
  send({method:'thread/tokenUsage/updated',params:{threadId:'synthetic_thread',turnId:'synthetic_turn',tokenUsage:{last:{totalTokens:15}}}});
  const item={type:'agentMessage',id:'answer',text:'correct'};
  if(mode!=='missingItemStart')send({method:'item/started',params:{threadId:'synthetic_thread',turnId:'synthetic_turn',item}});
  send({method:'item/completed',params:{threadId:'synthetic_thread',turnId:'synthetic_turn',item}});
  send({method:'turn/completed',params:{threadId:'synthetic_thread',turn:{id:'synthetic_turn',status:mode==='interrupted'?'interrupted':'completed',items:[item]}}});
 }
};
process.stdin.on('data',chunk=>{input+=chunk;for(;;){const end=input.indexOf('\\n');if(end<0)break;const line=input.slice(0,end);input=input.slice(end+1);if(line.trim())handle(JSON.parse(line))}});`, { mode: 0o700 });
  const artifactDirectory = join(dir, 'artifacts');
  const instructionSources = usesSource ? [{ path: instructionSourcePath, contentDigest: digest(instructionSourceContent) }] : [];
  if (!simulated) process.env.PATH = `${dir}${delimiter}${originalPath ?? ''}`;
  const runner = await createCodexRunner({ ...(simulated ? { executable } : {}), model: 'fixture-model', modelProvider: 'fake-provider', serviceTier: null, reasoningEffort: 'medium', instructionSources, instructions: 'Answer the task.', tasks: [fixtureTask], candidate, current: { release, revisions: [revision] }, simulated, allowRealExecution: true, artifactDirectory, timeoutMs: mode === 'timeout' ? 100 : 5000 });
  const invocation: RunnerInvocation = { invocationId: `fixture_${mode}`, planDigest: digest('plan'), ...taskFingerprint(fixtureTask), repeat: 0, condition: 'no-memory', releaseId: null, candidateDigest: null, runner: runner.identity, simulated, captureEnabled: false, isolatedSession: true };
  return { runner, invocation, artifactDirectory, instructionSourcePath, executable };
}
it('executes synthetic isolated text tasks with exact fingerprints and records measured usage and honest cost', async () => {
  const { runner, invocation, artifactDirectory } = await runnerFixture();
  expect(await runner.run(invocation)).toMatchObject({ simulated: true, taskOrigin: { kind: 'unknown' }, responseOrigin: 'scripted-fixture', quality: 1, tokens: 15, costUsd: null, toolCalls: 0 });
  const files = await readdir(artifactDirectory); const artifact = JSON.parse(await readFile(join(artifactDirectory, files[0]!), 'utf8'));
  expect(artifact).toMatchObject({ requestedModel: 'fixture-model', configuredModel: 'fixture-model', observedModel: 'fixture-model', configuredModelProvider: 'fake-provider', configuredReasoningEffort: 'medium', executionIdentityAttested: false, executionIdentitySource: null, executionIdentityFailure: null, measurementEligible: true, simulated: true, runnerVersion: 'codex-cli 0.169.0', controls: { protocol: 'codex-app-server-v2', approvalPolicy: 'never', network: false } });
  expect(artifact).toMatchObject({ taskOrigin: { kind: 'unknown' }, responseOrigin: 'scripted-fixture' });
  expect(artifact.executionUsageEvidence).toMatchObject({ threadId: 'synthetic_thread', groups: [{ model: 'fixture-model', totalTokens: 15 }] });
  expect(artifact.executionUsageDigest).toBe(digest(artifact.executionUsageEvidence));
  await expect(runner.run({ ...invocation, taskOrigin: { kind: 'observed-incident', sourceRunId: 'spoofed' } })).rejects.toThrow('fingerprint');
  await expect(runner.run({ ...invocation, inputDigest: digest('changed') })).rejects.toThrow('fingerprint');
  await expect(runner.run({ ...invocation, captureEnabled: true } as unknown as RunnerInvocation)).rejects.toThrow('identity');
  expect(await runner.run({ ...invocation, invocationId: 'candidate_run', condition: 'candidate', candidateDigest: digest(candidate) })).toMatchObject({ condition: 'candidate' });
  expect(await runner.run({ ...invocation, invocationId: 'current_run', condition: 'current', releaseId: release.releaseId })).toMatchObject({ condition: 'current' });
});
it('stops on a rate-limit error after one turn request and records no measurement', async () => {
  const { runner, invocation, executable, artifactDirectory } = await runnerFixture('rateLimitError');
  await expect(runner.run(invocation)).rejects.toThrow('Codex app-server reported an error');
  expect(await readFile(executable + '.turn-start', 'utf8')).toBe('sent');
  expect(await readdir(artifactDirectory)).toEqual([]);
});
it.each(['emptyMcpConfig', 'pagedMcpInventory'] as const)('starts a verified tool-free turn with %s', async mode => {
  const { runner, invocation } = await runnerFixture(mode);
  expect(await runner.run(invocation)).toMatchObject({ quality: 1, toolCalls: 0 });
});
it.each(['omittedMcpServer', 'activeMcpServer', 'mcpDiscoveryFailure', 'foreignMcpServer', 'advertisedMcpTool', 'malformedMcpInventory'] as const)('blocks %s before sending the task to the model', async mode => {
  const { runner, invocation, executable } = await runnerFixture(mode);
  await expect(runner.run(invocation)).rejects.toThrow();
  expect(await readFile(executable + '.inventory', 'utf8')).toBe('read');
  await expect(readFile(executable + '.turn-start')).rejects.toMatchObject({ code: 'ENOENT' });
});
it('refuses resolved-model mismatch, unavailable identity and runtime rerouting', async () => {
  const wrong = await runnerFixture('mismatch'); await expect(wrong.runner.run(wrong.invocation)).rejects.toThrow('differs');
  // Fake runtime only: the non-simulated flag exercises the refusal boundary, not model evidence.
  const missing = await runnerFixture('missing', false); await expect(missing.runner.run(missing.invocation)).rejects.toThrow();
  const controls = await runnerFixture('controls', false); await expect(controls.runner.run(controls.invocation)).rejects.toThrow('controls');
  const configuration = await runnerFixture('configMismatch', false); await expect(configuration.runner.run(configuration.invocation)).rejects.toThrow('configuration');
  const reroute = await runnerFixture('reroute', false); await expect(reroute.runner.run(reroute.invocation)).rejects.toThrow('rerouted');
  const configuredOnly = await runnerFixture('usageMissing', false); await expect(configuredOnly.runner.run(configuredOnly.invocation)).rejects.toThrow('usage is unavailable');
  const artifact = JSON.parse(await readFile(join(configuredOnly.artifactDirectory, (await readdir(configuredOnly.artifactDirectory))[0]!), 'utf8'));
  expect(artifact).toMatchObject({ configuredModel: 'fixture-model', observedModel: null, executionIdentityAttested: false, measurementEligible: false });
});
it('attests a real-shaped isolated turn only from exact backend thread usage', async () => {
  const fixture = await runnerFixture('normal', false);
  expect(await fixture.runner.run(fixture.invocation)).toMatchObject({ simulated: false, responseOrigin: 'real-agent-run', quality: 1, tokens: 15, toolCalls: 0 });
  const artifact = JSON.parse(await readFile(join(fixture.artifactDirectory, (await readdir(fixture.artifactDirectory))[0]!), 'utf8'));
  expect(artifact).toMatchObject({ observedModel: 'fixture-model', executionIdentityAttested: true, executionIdentitySource: 'codex-backend-thread-usage', executionIdentityFailure: null, measurementEligible: true });
  expect(artifact.executionUsageDigest).toBe(digest(artifact.executionUsageEvidence));
});
it('allows bounded backend reporting lag without another model turn', async () => {
  const fixture = await runnerFixture('usageDelayed', false);
  expect(await fixture.runner.run(fixture.invocation)).toMatchObject({ simulated: false, quality: 1 });
});
it.each(['usageMismatch', 'usageWrongThread', 'usageZero', 'usageNoModel', 'usageNoTokens', 'usageMalformed', 'usageMissingSummary', 'usageError', 'usageMultiple', 'usageEffortMismatch', 'usageSpeedMismatch', 'usageTokenMismatch'] as const)('fails closed on %s backend attestation', async mode => {
  const fixture = await runnerFixture(mode, false);
  await expect(fixture.runner.run(fixture.invocation)).rejects.toThrow();
  const artifact = JSON.parse(await readFile(join(fixture.artifactDirectory, (await readdir(fixture.artifactDirectory))[0]!), 'utf8'));
  expect(artifact).toMatchObject({ executionIdentityAttested: false, measurementEligible: false });
});
it('binds provider, service tier and reasoning effort in identity and rejects cross-invocation drift', async () => {
  const { runner, invocation } = await runnerFixture('crossConfigMismatch');
  expect(await runner.run(invocation)).toMatchObject({ quality: 1 });
  await expect(runner.run({ ...invocation, invocationId: 'second_configuration' })).rejects.toThrow('configuration');
});
it('accepts only the exact ordered frozen instruction-source snapshot', async () => {
  const matching = await runnerFixture('matchingSource'); expect(await matching.runner.run(matching.invocation)).toMatchObject({ quality: 1 });
  const missing = await runnerFixture('missingSource'); await expect(missing.runner.run(missing.invocation)).rejects.toThrow('instruction sources');
  const extra = await runnerFixture('extraSource'); await expect(extra.runner.run(extra.invocation)).rejects.toThrow('instruction sources');
});
it('re-reads frozen instruction source digests before every cell', async () => {
  const fixture = await runnerFixture('mutatedSource');
  expect(await fixture.runner.run(fixture.invocation)).toMatchObject({ quality: 1 });
  await writeFile(fixture.instructionSourcePath, 'Changed after runner identity was frozen.\n');
  await expect(fixture.runner.run({ ...fixture.invocation, invocationId: 'mutated_instruction_source' })).rejects.toThrow('instruction source changed');
  expect((await readdir(fixture.artifactDirectory)).length).toBe(1);
});
it.each(['wrongEcho', 'remoteEnabled', 'request', 'stringRequest', 'foreignItem', 'foreignUsage', 'interrupted', 'settingsDrift', 'missingItemStart', 'missingTurnStart'] as const)('fails closed on app-server %s results', async mode => {
  const { runner, invocation } = await runnerFixture(mode, false); await expect(runner.run(invocation)).rejects.toThrow();
});
it.each(['dynamicToolCall', 'collabAgentToolCall', 'imageView', 'imageGeneration', 'sleep', 'functionCallOutput', 'unknownFutureItem'] as const)('rejects tool-capable or unknown %s items', async mode => {
  const { runner, invocation } = await runnerFixture(mode); await expect(runner.run(invocation)).rejects.toThrow('Unexpected Codex app-server item type');
});
it('rejects unexpected model-visible tool execution before producing a measurement artifact', async () => {
  const used = await runnerFixture('tool'); await expect(used.runner.run(used.invocation)).rejects.toThrow('Unexpected Codex app-server item type');
  expect(await readdir(used.artifactDirectory)).toEqual([]);
});
it('rejects a hostile item as soon as its lifecycle starts', async () => {
  const used = await runnerFixture('hostileStarted'); await expect(used.runner.run(used.invocation)).rejects.toThrow('Unexpected Codex app-server item type');
  expect(await readdir(used.artifactDirectory)).toEqual([]);
});
it.each(['timeout', 'oversize', 'failed', 'malformed'] as const)('bounds %s subprocess failures without returning a measurement', async mode => {
  const { runner, invocation } = await runnerFixture(mode); await expect(runner.run(invocation)).rejects.toThrow();
});
it('requires explicit real execution opt-in before launching any runtime', async () => {
  await expect(createCodexRunner({ model: 'x', instructions: 'x', tasks: [], simulated: false, artifactDirectory: '/unused' })).rejects.toThrow('explicit opt-in');
});
it('rejects executable overrides and unreviewed app-server versions for real execution', async () => {
  await expect(createCodexRunner({ executable: '/tmp/fake-codex', model: 'x', instructions: 'x', tasks: [], simulated: false, allowRealExecution: true, artifactDirectory: '/unused' })).rejects.toThrow('does not accept an executable override');
  await expect(runnerFixture('unsupportedVersion', false)).rejects.toThrow('not reviewed');
});
it('keeps artifacts ineligible when the local grader fails', async () => {
  const fixture = await runnerFixture('normal', true, { ...task, grade: () => { throw new Error('grader failure'); } });
  await expect(fixture.runner.run(fixture.invocation)).rejects.toThrow('grader failed');
  const artifact = JSON.parse(await readFile(join(fixture.artifactDirectory, (await readdir(fixture.artifactDirectory))[0]!), 'utf8'));
  expect(artifact).toMatchObject({ measurementEligible: false, graderFailure: 'Runner grader failed or returned an invalid result' });
});
it('freezes public and internal runner identity against external metadata mutation', async () => {
  const { runner, invocation } = await runnerFixture('normal');
  expect(Object.isFrozen(runner.identity)).toBe(true);
  expect(() => Object.assign(runner.identity, { model: 'notactual' })).toThrow();
  const forged = { ...invocation, runner: { ...runner.identity, model: 'notactual' } };
  await expect(runner.run(forged)).rejects.toThrow('Frozen runner identity mismatch');
  expect(await runner.run(invocation)).toMatchObject({ runner: { model: 'fixture-model' } });
});
it('never defaults synthetic mode to the actual Codex executable', async () => {
  const options = { model: 'x', instructions: 'x', tasks: [], simulated: true, artifactDirectory: '/unused' };
  await expect(createCodexRunner(options)).rejects.toThrow('explicit absolute fixture executable');
  await expect(createCodexRunner({ ...options, executable: 'codex' })).rejects.toThrow('explicit absolute fixture executable');
  for (const allowRealExecution of [false, true]) {
    await expect(createCodexRunner({ ...options, executable: '/usr/bin/codex', allowRealExecution })).rejects.toThrow('scripted fixture executable');
  }
});
it('Stop continuation contains quoted absolute capture paths and only an agent credential', async () => {
  const dir = await temporary();
  const init = await initializeWorkspace(join(dir, "workspace with 'quote"), { projectId: 'project_1', backend: 'sqlite' });
  const response = await handleHook({ workspace: init.workspace, credentialFile: init.credentials.agent }, { hook_event_name: 'Stop', session_id: 'session_1', turn_id: 'turn_1', cwd: dir, stop_hook_active: false });
  const reason = String(response.reason);
  expect(reason).toContain("'--workspace'"); expect(reason).toContain("workspace with '\\''quote");
  expect(reason).toContain("'--credential-file'"); expect(reason).toContain('agent.token'); expect(reason).not.toContain('reviewer.token');
  expect(reason).toContain("'--session' 'session_1' '--turn' 'turn_1'");
  expect(reason).toContain('/adapters/codex/main.js'); expect(reason).toContain("'--note' '/absolute/path/to/note.json'");
  expect(reason).not.toContain((await readFile(init.credentials.agent, 'utf8')).trim());
});
