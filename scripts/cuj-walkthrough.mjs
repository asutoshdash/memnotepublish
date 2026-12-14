import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { digest } from '../dist/contracts/index.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { values } = parseArgs({ options: { backend: { type: 'string', default: 'sqlite' } }, strict: true, allowPositionals: false });
assert.ok(['sqlite', 'git'].includes(values.backend), 'Choose sqlite or git');
const backend = values.backend;
mkdirSync(join(root, '.local'), { recursive: true });
const directory = mkdtempSync(join(root, '.local', `cuj-demo-${backend}-`));
const started = Date.now();
const notice = 'SYNTHETIC ONLY: continuous CLI/adapter protocol fixture; artificial reviewer-intake numbers are NOT real model evidence. No model calls or activated hooks.';
const summary = { synthetic: true, noRealModelEvidence: true, syntheticOnly: true, notice, backend, directory, passed: false, modelCalls: 0, stages: [], gates: {}, releases: {}, pins: {}, notes: [], traces: {} };
function save(name, value) { writeFileSync(join(directory, name), JSON.stringify(value, null, 2) + '\n', { mode: 0o600 }); }
save('SYNTHETIC-ONLY.json', { syntheticOnly: true, notice });
const env = { ...process.env, MEMNOTE_HOME: join(directory, 'memnote') };
// These are direct synthetic adapter events, not an installed hook or evaluation child.
for (const key of ['MEMNOTE_CREDENTIAL_FILE', 'MEMNOTE_CAPTURE_DISABLED', 'MEMNOTE_JOB_KIND']) delete env[key];
let sequence = 0;
function run(label, entry, args, expected = 0, input) {
  const remaining = 120000 - (Date.now() - started);
  assert.ok(remaining > 0, 'CUJ exceeded its two-minute deadline');
  const child = spawnSync(process.execPath, [join(root, entry), ...args], { cwd: directory, env, encoding: 'utf8', input: input === undefined ? undefined : JSON.stringify(input), timeout: Math.min(20000, remaining), maxBuffer: 8 * 1024 * 1024 });
  assert.ok(!child.error, `Subprocess failed or timed out at ${label}: ${child.error?.code}`);
  assert.equal(child.status, expected, `Unexpected subprocess status at ${label}`);
  const output = JSON.parse(expected === 0 ? child.stdout : child.stderr);
  const file = `${String(++sequence).padStart(2, '0')}-${label}.json`;
  save(file, output); summary.stages.push({ label, file, exitCode: child.status });
  return output;
}
let credentials;
function cli(label, args, role = 'agent', expected = 0) {
  const output = run(label, 'dist/cli/main.js', [...args, '--json', ...(credentials && role ? ['--credential-file', credentials[role]] : [])], expected);
  assert.equal(output.ok, expected === 0); return expected ? output.error : output.value;
}
function adapter(label, command, args = [], event) {
  const output = run(label, 'dist/adapters/codex/main.js', [command, '--credential-file', credentials.agent, '--context', 'repository-tests', '--query', 'fixture paths', ...args], 0, event);
  if (command === 'capture') { assert.equal(output.ok, true); return output.value; }
  return output;
}
function startup(label, session, releaseId, captured) {
  const output = adapter(label, 'hook', [], { hook_event_name: 'SessionStart', session_id: session, cwd: directory, source: 'startup' });
  const context = output.hookSpecificOutput?.additionalContext;
  assert.equal(typeof context, 'string');
  assert.ok(context.includes(`"releaseId":${JSON.stringify(releaseId)}`));
  if (captured) {
    const delivered = JSON.parse(context.slice(context.indexOf('\n') + 1));
    const revision = captured.draft.candidate.revisions[0];
    assert.ok(delivered.notes.some(note => note.revision.revisionId === revision.revisionId)
      || delivered.omitted.some(pointer => pointer.noteId === revision.content.noteId && pointer.revisionId === revision.revisionId),
      'Startup must return the pinned revision or its pointer within the startup budget');
  }
  summary.pins[label] = releaseId;
  return output;
}
function retrieve(label, session, receipt, note) {
  const value = cli(label, ['retrieve', '--session', session, '--query', 'fixture paths', '--context', 'repository-tests', '--budget', '8000']);
  assert.equal(value.releaseId, receipt?.releaseId ?? null);
  if (note) { assert.equal(value.notes.length, 1); assert.deepEqual(value.notes[0].revision.content, note); }
  else assert.deepEqual(value.notes, []);
  summary.pins[label] = value.releaseId;
  return value;
}
console.log(notice);
console.log(`Retained artifacts: ${directory}`);
try {
  const init = cli('initialize', ['init', '--backend', backend]); credentials = init.credentials;
  writeFileSync(join(dirname(dirname(credentials.agent)), 'SYNTHETIC-ONLY.json'), JSON.stringify({ syntheticOnly: true, notice }) + '\n', { mode: 0o600 });
  const examples = cli('example', ['example', '--out', join(directory, 'examples')], null);
  const files = examples.files;
  startup('old-empty-start', 'old_empty', null);
  const source = JSON.parse(readFileSync(files.note, 'utf8'));
  // Forty task pairs make the artificial protocol fixture satisfy the unchanged policy.
  writeFileSync(files.suite, JSON.stringify({ suiteId: 'artificial_cuj_protocol', frozenAt: new Date().toISOString(), tasks: Array.from({ length: 40 }, (_, i) => ({ taskId: `task_${i}`, taskOrigin: { kind: 'constructed-case' }, inputDigest: digest(`artificial_input_${i}`), graderDigest: digest(`artificial_grader_${i}`) })) }), { mode: 0o600 });
  function capture(label, turn) {
    let passage = readFileSync(files.session, 'utf8');
    if (turn === 'two') passage += '\nChecker: shared fixture files contaminated another run. Isolating the files fixed it.';
    const drafter = { kind: 'agent', name: 'synthetic-example' };
    const captureFile = label + '-capture-input.json';
    save(captureFile, { content: source, passage, drafter });
    const draft = adapter(`${label}-capture`, 'capture', ['--session', 'training_fixture', '--turn', turn, '--note', join(directory, captureFile)]);
    const saved = cli(`${label}-readback`, ['draft', 'show', '--candidate', draft.candidate.candidateId]);
    assert.deepEqual(saved.candidate, draft.candidate);
    const note = saved.candidate.revisions[0].content;
    assert.equal(note.sessionEvidence.source.passage, passage);
    assert.deepEqual(note.sessionEvidence.drafter, drafter);
    assert.ok(note.provenance.includes(`turn=${turn}`));
    assert.ok(note.evidence.every(item => item.verification === 'unverified'));
    save(`${label}-full-note.json`, note); summary.notes.push({ file: `${label}-full-note.json`, candidateId: draft.candidate.candidateId, revisionId: draft.candidate.revisions[0].revisionId, noteId: note.noteId });
    console.log(`\n${label}: persisted full note\n${JSON.stringify(note, null, 2)}`);
    return { draft, note, args: ['--candidate', draft.candidate.candidateId, '--version', String(draft.candidate.version)] };
  }
  const first = capture('first', 'one');
  assert.equal(first.note.lesson, source.lesson);
  assert.equal(cli('agent-publication-refused', ['publish', ...first.args, '--request', 'agent_denied'], 'agent', 1).code, 'forbidden');
  cli('synthetic-plan', ['evaluation', 'plan', ...first.args, '--suite', files.suite, '--runner', files.runner, '--simulated'], 'reviewer');
  const simulated = cli('synthetic-evaluation', ['evaluation', 'simulate', ...first.args], 'reviewer');
  assert.equal(simulated.eligibleForApproval, false);
  assert.ok(simulated.measurements.every(item => item.simulated));
  assert.equal(cli('synthetic-publication-refused', ['publish', ...first.args, '--request', 'simulation_denied'], 'reviewer', 1).code, 'evidence-insufficient');
  summary.gates.syntheticPublicationRefused = true;
  summary.gates.agentPublicationRefused = true;
  assert.equal(cli('head-before-publication', ['status']).head.releaseId, null);
  retrieve('unpublished-excluded', 'old_empty', null);
  function publishFixture(label, captured) {
    const plan = cli(`${label}-artificial-plan`, ['evaluation', 'plan', ...captured.args, '--suite', files.suite, '--runner', files.runner, '--real'], 'reviewer');
    // Deliberate reviewer-intake test fixture, just like tests/cli. No model produced these numbers.
    const measurements = plan.suite.tasks.flatMap(task => Array.from({ length: plan.policy.repeatsPerTask }, (_, repeat) => (plan.candidate.baseReleaseId === null ? ['no-memory', 'candidate'] : ['no-memory', 'current', 'candidate']).map(condition => ({ taskId: task.taskId, inputDigest: task.inputDigest, repeat, condition, releaseId: condition === 'current' ? plan.candidate.baseReleaseId : null, candidateDigest: condition === 'candidate' ? digest(plan.candidate) : null, runner: plan.runner, simulated: false, quality: condition === 'candidate' ? 1 : 0, criticalFailures: 0, tokens: 10, toolCalls: 0, elapsedMs: 1, costUsd: 0.001 }))).flat());
    const name = `${label}-ARTIFICIAL-measurements.json`; save(name, measurements);
    cli(`${label}-unattested-intake-refused`, ['evaluation', 'record', ...captured.args, '--plan', plan.planDigest, '--measurements', join(directory, name)], 'reviewer', 1);
    const report = cli(`${label}-artificial-intake`, ['evaluation', 'record', ...captured.args, '--plan', plan.planDigest, '--measurements', join(directory, name), '--attestation', notice], 'reviewer');
    assert.equal(report.eligibleForApproval, true);
    const receipt = cli(`${label}-fixture-publication`, ['publish', ...captured.args, '--request', `publish_${label}`], 'reviewer');
    summary.gates[`${label}ArtificialIntakePublished`] = true;
    summary.releases[label] = receipt;
    console.log(`${label}: artificial reviewer-intake fixture published ${receipt.releaseId}`);
    return receipt;
  }
  const release1 = publishFixture('first', first);
  startup('old-empty-stays-empty', 'old_empty', null);
  retrieve('old-empty-excludes-release1', 'old_empty', null);
  startup('new-session-release1', 'pinned', release1.releaseId, first);
  retrieve('release1-full-note', 'pinned', release1, first.note);
  source.lesson += ' Keep synthetic fixture files isolated.';
  writeFileSync(files.note, JSON.stringify(source), { mode: 0o600 });
  const second = capture('second', 'two');
  assert.equal(second.note.noteId, first.note.noteId);
  assert.notEqual(second.draft.candidate.revisions[0].revisionId, first.draft.candidate.revisions[0].revisionId);
  const release2 = publishFixture('second', second);
  assert.notEqual(release2.releaseId, release1.releaseId);
  assert.equal(release2.generation, 2);
  startup('existing-session-stays-release1', 'pinned', release1.releaseId, first);
  retrieve('release1-still-full-note', 'pinned', release1, first.note);
  assert.equal(cli('explicit-refresh', ['session', 'refresh', '--session', 'pinned']).releaseId, release2.releaseId);
  retrieve('refreshed-release2-full-note', 'pinned', release2, second.note);
  startup('new-session-release2', 'second_pin', release2.releaseId, second);
  const rollback = cli('rollback', ['rollback', '--release', release1.releaseId, '--expected-release', release2.releaseId, '--generation', '2', '--request', 'fixture_rollback', '--reason', notice], 'reviewer');
  assert.equal(rollback.generation, 3); assert.equal(rollback.releaseId, release1.releaseId);
  summary.releases.rollback = rollback;
  startup('new-session-after-rollback', 'after_rollback', release1.releaseId, first);
  retrieve('rollback-full-note', 'after_rollback', release1, first.note);
  startup('existing-session-stays-release2', 'second_pin', release2.releaseId, second);
  retrieve('old-release2-pin-stable', 'second_pin', release2, second.note);
  retrieve('refreshed-pin-stable-after-rollback', 'pinned', release2, second.note);
  for (const [session, expected] of [['pinned', [release1.releaseId, release2.releaseId]], ['second_pin', [release2.releaseId]], ['after_rollback', [release1.releaseId]]]) {
    const traces = cli(`${session}-traces`, ['traces', '--session', session]);
    for (const releaseId of expected) assert.ok(traces.some(trace => trace.releaseId === releaseId && trace.evidenceKind === 'delivery' && trace.revisionIds?.length === 1));
    summary.traces[session] = traces;
  }
  assert.equal(cli('final-head', ['status']).head.releaseId, release1.releaseId);
  summary.passed = true;
  console.log('\nCUJ protocol fixture passed: capture → blocked synthetic evidence → artificial intake → two releases → pin → refresh → rollback → traces.');
} catch (error) {
  summary.failure = error instanceof Error ? error.message : 'CUJ failed';
  process.exitCode = 1;
  console.error(`CUJ failed; retained artifacts: ${directory}`);
} finally {
  summary.elapsedMs = Date.now() - started;
  save('summary.json', summary);
  console.log(`Summary: ${join(directory, 'summary.json')}`);
  console.log('Delivery and storage behavior only. W08 real-model identity remains blocked; no demonstrated model benefit.');
}
