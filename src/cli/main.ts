#!/usr/bin/env node
import { readFile, mkdir, writeFile, stat } from 'node:fs/promises';
import { resolve, join, basename } from 'node:path';
import { parseArgs } from 'node:util';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { ApplicationCommand, DraftContent, InitializeWorkspace } from '../contracts/application.js';
import { captureSessionSource, DraftingAgent, SessionSourceInput, digest } from '../contracts/index.js';
import { validateEvaluationPlan, runEvaluation } from '../evaluation/index.js';
import { initializeWorkspace, openWorkspace } from '../domain/index.js';
import { rotateCredential } from '../domain/rotation.js';
import { backupWorkspace, restoreWorkspace } from '../administration/index.js';
import { managedInitialization, setupRepository, inspectRepository, configureRepositoryHooks, addNote } from '../publisher/onboarding.js';
import { prepareRepositoryEvaluation, runRepositoryEvaluation, inspectRepositoryEvaluation } from '../publisher/evaluation.js';
import { installationDirectory, installationStorageKey } from '../publisher/location.js';
import { publicCommandResult } from '../transports/common.js';
import { verifyPublication } from '../publisher/verify-publication.js';

const HELP = `memnote — local, human-reviewed agent memory

Usage: memnote <command> [options]
       npm run cli -- <command> [options]

Common options:
  --credential-file FILE  Credential file; or set MEMNOTE_CREDENTIAL_FILE
  --json                  Machine-readable success/error envelopes
  --help                  Show this help

Local storage defaults to the current installation. Set MEMNOTE_HOME to an absolute
path to open another installation.

Local storage and examples:
  init [--backend sqlite|git] [--git-remote ENDPOINT] [--policy FILE]
  backup --destination DIR
  restore --source DIR
  example --out DIR
  status

Real repository workflow:
  setup --repo REPO [--backend sqlite|git] [--git-remote ENDPOINT] [--policy FILE] [--context LABEL ...]
  doctor --credential-file FILE
  hooks --credential-file AGENT_FILE [--apply]
  note add --title TEXT --experience TEXT --lesson TEXT --scope LABEL --source TEXT
           SOURCE --agent NAME|--draft-model NAME [--note-id ID] [--source-run ID] [--prerequisite LABEL ...] [--exception TEXT ...]
  evaluate prepare --candidate ID --version N --spec FILE [--simulated]
  evaluate inspect --evaluation ID
  verify-publication --evaluation ID --release HASH
  evaluate run --evaluation ID --allow-real --confirm-budget --confirm-inputs

Repository setup makes no model calls. Hooks require review and trust in Codex /hooks.
Evaluation uses selected tracked files and declarative JSON checks, not shell commands.
Prepare and inspect inputs before opting into API calls. Evaluation never publishes.

Drafts:
  draft add --file note.json SOURCE --agent NAME|--draft-model NAME
  draft preview SOURCE
  draft generate SOURCE --preview preview.json --model MODEL --confirm-paid  (reviewer only)
  draft accept SOURCE --file proposals.json --proposal N [--note-id ID]
  draft list
  draft show --candidate ID
  draft edit --candidate ID --version N --file note.json
  draft retire --note ID [--note ID ...]
  draft reject --candidate ID --version N --reason TEXT

SOURCE selects one observed segment:
  --artifact FILE --lines FIRST-LAST [--session ID] [--source-agent NAME]
  --passage-file FILE --session ID --first-turn ID --last-turn ID [--source-agent NAME]

Administration:
  credential rotate --role administrator|reviewer|agent

Evaluation and review (reviewer credential required):
  evaluation plan --candidate ID --version N --suite FILE --runner FILE --simulated|--real
  evaluation simulate --candidate ID --version N
  evaluation record --candidate ID --version N --plan DIGEST --measurements FILE [--attestation TEXT]
  approve --candidate ID --version N --reason TEXT  (legacy compatibility; optional)
  publish --candidate ID --version N --request ID

Approved memory:
  releases list
  releases show --release HASH
  releases bundle --release HASH
  rollback --release HASH --expected-release HASH|none --generation N --request ID --reason TEXT
  session start --session ID
  session refresh --session ID
  retrieve --session ID --query TEXT [--context TEXT ...] [--budget N]
  traces --session ID

Quick start:
  memnote init
  memnote example --out try-inputs
  memnote draft add --credential-file AGENT_FILE --file try-inputs/note.json --artifact try-inputs/session.md --lines 1-2 --agent synthetic-example

Replace AGENT_FILE with the agent credential file reported by init.
Use the returned candidate ID and version for later commands. Initialization
returns credential file paths, never credential values. Keep reviewer credentials
away from agent processes. Examples and simulate create synthetic evidence only;
they cannot authorize publication. Real evidence intake requires a reviewer
attestation, and does not itself verify that an external runner was truthful.
`;

class CliError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

const optionTypes = {
  workspace: { type: 'string' }, 'credential-file': { type: 'string' }, json: { type: 'boolean' }, help: { type: 'boolean' },
  backend: { type: 'string' }, policy: { type: 'string' }, out: { type: 'string' },
  file: { type: 'string' }, candidate: { type: 'string' }, version: { type: 'string' }, reason: { type: 'string' },
  suite: { type: 'string' }, runner: { type: 'string' }, simulated: { type: 'boolean' }, real: { type: 'boolean' },
  plan: { type: 'string' }, measurements: { type: 'string' }, attestation: { type: 'string' }, request: { type: 'string' },
  release: { type: 'string' }, 'expected-release': { type: 'string' }, generation: { type: 'string' },
  session: { type: 'string' }, query: { type: 'string' }, context: { type: 'string', multiple: true }, budget: { type: 'string' },
  repo: { type: 'string' }, apply: { type: 'boolean' }, title: { type: 'string' }, experience: { type: 'string' },
  lesson: { type: 'string' }, scope: { type: 'string' }, source: { type: 'string' }, 'note-id': { type: 'string' }, 'source-run': { type: 'string' },
  prerequisite: { type: 'string', multiple: true }, exception: { type: 'string', multiple: true },
  'git-remote': { type: 'string' }, spec: { type: 'string' }, evaluation: { type: 'string' }, directory: { type: 'string' }, 'allow-real': { type: 'boolean' },
  'confirm-budget': { type: 'boolean' }, 'confirm-inputs': { type: 'boolean' },
  note: { type: 'string', multiple: true }, role: { type: 'string' },
  destination: { type: 'string' }, artifact: { type: 'string' }, lines: { type: 'string' },
  'passage-file': { type: 'string' }, 'first-turn': { type: 'string' }, 'last-turn': { type: 'string' },
  'source-agent': { type: 'string' }, 'draft-model': { type: 'string' }, agent: { type: 'string' },
  model: { type: 'string' }, preview: { type: 'string' }, proposal: { type: 'string' }, 'confirm-paid': { type: 'boolean' },
} as const;

type Options = ReturnType<typeof argumentsFor>['values'];
function argumentsFor(args: string[]) {
  try { return parseArgs({ args, options: optionTypes, strict: true, allowPositionals: true }); }
  catch { throw new CliError('invalid-input', 'Invalid command options. Use --help for supported commands and flags.'); }
}
function required(options: Options, name: keyof Options): string {
  const value = options[name];
  if (typeof value !== 'string' || !value.trim()) throw new CliError('invalid-input', `Missing --${name}. Use --help for usage.`);
  return value;
}
function integer(options: Options, name: 'version' | 'generation' | 'budget', fallback?: number): number {
  const value = options[name];
  if (value === undefined && fallback !== undefined) return fallback;
  const text = required(options, name);
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(Number(text))) throw new CliError('invalid-input', `--${name} must be a safe nonnegative integer.`);
  return Number(text);
}
function allow(options: Options, names: string[], authenticated = true) {
  const allowed = new Set(['workspace', 'json', 'help', ...(authenticated ? ['credential-file'] : []), ...names]);
  if (Object.keys(options).some(name => !allowed.has(name))) throw new CliError('invalid-input', 'An option is not supported by this command. Use --help for usage.');
}
const sourceFlags = ['artifact', 'lines', 'session', 'source-agent', 'passage-file', 'first-turn', 'last-turn'];
const authorFlags = ['agent', 'draft-model'];
function drafter(options: Options) {
  if (Boolean(options.agent) === Boolean(options['draft-model'])) {
    throw new CliError('invalid-input', 'Identify the drafter with --agent or --draft-model.');
  }
  return DraftingAgent.parse(options.agent ? { kind: 'agent', name: options.agent } : { kind: 'model', name: options['draft-model'] });
}
async function sourceInput(options: Options) {
  const artifact = options.artifact !== undefined;
  if (artifact === (options['passage-file'] !== undefined) || (artifact && (options['first-turn'] || options['last-turn'])) || (!artifact && options.lines)) {
    throw new CliError('invalid-input', 'Select a session artifact and lines, or a passage file and turn range.');
  }
  const file = required(options, artifact ? 'artifact' : 'passage-file');
  let text: string;
  try {
    const metadata = await stat(file);
    if (!metadata.isFile() || metadata.size > 131072) throw new Error();
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await readFile(file));
  } catch { throw new CliError('invalid-input', 'Supply a readable UTF-8 session file of at most 128 KiB.'); }
  const shared = { text, ...(options['source-agent'] && { sourceAgent: options['source-agent'] }) };
  if (!artifact) return SessionSourceInput.parse({ ...shared, kind: 'live', sessionId: required(options, 'session'),
    firstTurn: required(options, 'first-turn'), lastTurn: required(options, 'last-turn') });
  const range = /^(\d+)-(\d+)$/.exec(required(options, 'lines'));
  if (!range) throw new CliError('invalid-input', 'Use an inclusive line range such as --lines 2-5.');
  return SessionSourceInput.parse({ ...shared, kind: 'artifact', filename: basename(file), startLine: Number(range[1]),
    endLine: Number(range[2]), ...(options.session && { sessionId: options.session }) });
}
async function jsonFile(options: Options, name: keyof Options): Promise<unknown> {
  const file = required(options, name);
  try {
    const metadata = await stat(file);
    if (!metadata.isFile() || metadata.size > 16 * 1024 * 1024) throw new Error('size');
    return JSON.parse(await readFile(file, 'utf8')) as unknown;
  } catch { throw new CliError('invalid-input', `Cannot read --${name} as a JSON file of at most 16 MiB.`); }
}
async function credential(options: Options): Promise<string> {
  const file = options['credential-file'] ?? process.env.MEMNOTE_CREDENTIAL_FILE;
  if (!file) throw new CliError('unauthenticated', 'Set --credential-file or MEMNOTE_CREDENTIAL_FILE. Initialization creates separate credential files.');
  try {
    const metadata = await stat(file);
    if (!metadata.isFile() || metadata.size > 4096) throw new Error('size');
    const token = (await readFile(file, 'utf8')).trim();
    if (!token) throw new Error('empty');
    return token;
  } catch { throw new CliError('unauthenticated', 'Cannot read the credential file. Credential contents are never printed.'); }
}

function credentialFile(options: Options): string {
  const file = options['credential-file'] ?? process.env.MEMNOTE_CREDENTIAL_FILE;
  if (!file) throw new CliError('unauthenticated', 'Set --credential-file or MEMNOTE_CREDENTIAL_FILE.');
  return file;
}

async function storageSettings(options: Options) {
  return InitializeWorkspace.parse({
    projectId: installationStorageKey(options.workspace), backend: options.backend ?? 'sqlite',
    ...(options['git-remote'] === undefined ? {} : { gitRemote: options['git-remote'] }),
    ...(options.policy === undefined ? {} : { policy: await jsonFile(options, 'policy') }),
  });
}

function evaluationLocation(workspace: string, options: Options, prepare = false) {
  if (options.directory !== undefined) {
    if (options.evaluation !== undefined) throw new CliError('invalid-input', 'Use one evaluation selector.');
    return { directory: required(options, 'directory'), evaluationId: null };
  }
  const evaluationId = prepare ? randomUUID() : z.uuid().parse(required(options, 'evaluation'));
  return { directory: join(workspace, 'evaluation-' + evaluationId), evaluationId };
}

async function repositoryCommand(key: string, workspace: string, options: Options): Promise<unknown> {
  switch (key) {
    case 'setup': {
      allow(options, ['repo', 'backend', 'git-remote', 'policy', 'context', 'query'], false);
      const { backend: selectedBackend, ...settings } = await storageSettings(options);
      const initialized = await setupRepository({
        ...settings, ...(options.backend === undefined ? {} : { backend: selectedBackend }), workspace, repository: required(options, 'repo'),
        contexts: options.context ?? ['repository'], ...(options.query === undefined ? {} : { query: options.query }),
      });
      const { backend, credentials, artifacts } = initialized;
      return { backend, credentials, artifacts };
    }
    case 'doctor': {
      allow(options, []);
      const result = await inspectRepository(workspace, credentialFile(options));
      const { repository, contexts, query, createdAt } = result.configuration;
      const configuration = { repository, contexts, query, createdAt };
      const { projectId: _domainScope, ...domain } = result.domain;
      return { ...result, configuration, domain };
    }
    case 'hooks':
      allow(options, ['apply']);
      return configureRepositoryHooks(workspace, credentialFile(options), options.apply ?? false);
    case 'note add':
      allow(options, ['title', 'experience', 'lesson', 'scope', 'source', 'source-run', 'note-id', 'prerequisite', 'exception', ...sourceFlags, ...authorFlags]);
      return addNote({ workspace, credentialFile: credentialFile(options), title: required(options, 'title'),
        experience: required(options, 'experience'), lesson: required(options, 'lesson'), scope: required(options, 'scope'),
        source: required(options, 'source'), sessionSource: await sourceInput(options), drafter: drafter(options),
        ...(options['source-run'] === undefined ? {} : { sourceRunId: options['source-run'] }), prerequisites: options.prerequisite ?? [], exceptions: options.exception ?? [],
        ...(options['note-id'] === undefined ? {} : { noteId: options['note-id'] }) });
    case 'evaluate prepare': {
      allow(options, ['candidate', 'version', 'spec', 'directory', 'simulated']);
      const { evaluationId, directory } = evaluationLocation(workspace, options, true);
      const result = await prepareRepositoryEvaluation({ workspace, credentialFile: credentialFile(options), candidateId: required(options, 'candidate'),
        expectedVersion: integer(options, 'version'), specFile: required(options, 'spec'), directory,
        simulated: options.simulated ?? false });
      if (!evaluationId) return result;
      const { directory: _storage, modelInputs: _file, nextSteps: _steps, ...summary } = result;
      return { ...summary, evaluationId, nextSteps: ['Inspect the evaluation by ID to review model inputs and budget before execution.'] };
    }
    case 'verify-publication': {
      allow(options, ['release', 'evaluation', 'directory']);
      const { directory } = evaluationLocation(workspace, options);
      return verifyPublication({ workspace, credential: await credential(options), releaseId: required(options, 'release'), directory });
    }
    case 'evaluate inspect':
    case 'evaluate run': {
      const execute = key === 'evaluate run';
      allow(options, ['evaluation', 'directory', ...(execute ? ['allow-real', 'confirm-budget', 'confirm-inputs'] : [])]);
      const { evaluationId, directory } = evaluationLocation(workspace, options);
      const input = { workspace, directory, credentialFile: credentialFile(options) };
      const result = execute
        ? await runRepositoryEvaluation({ ...input, allowReal: options['allow-real'] ?? false,
          confirmBudget: options['confirm-budget'] ?? false, confirmInputs: options['confirm-inputs'] ?? false })
        : await inspectRepositoryEvaluation(input, Boolean(evaluationId));
      if (!evaluationId) return result;
      const { directory: _storage, modelInputs, ...summary } = result;
      return { ...summary, evaluationId, ...(execute ? {} : { modelInputs }) };
    }
    case 'backup': {
      allow(options, ['destination']);
      const { destination, manifest } = await backupWorkspace({ workspace, destination: required(options, 'destination'), administratorCredential: await credential(options) });
      return { destination, backend: manifest.backend, createdAt: manifest.createdAt };
    }
    case 'restore': {
      allow(options, ['source']);
      const { backend } = await restoreWorkspace({ source: required(options, 'source'), workspace,
        administratorCredential: await credential(options) });
      return { backend };
    }
    default: throw new CliError('invalid-input', 'Unknown command. Use --help.');
  }
}

async function example(options: Options) {
  allow(options, ['out'], false);
  const now = new Date().toISOString();
  const hash = digest('synthetic-example');
  const content = DraftContent.parse({
    noteId: 'fixture_paths', kind: 'lesson', title: 'Resolve fixture paths from the test file',
    experience: 'A synthetic test failed because its working directory differed from the fixture directory.',
    lesson: 'Resolve fixture paths relative to the test module instead of the process working directory.',
    evidence: [{ source: 'synthetic:cli-example', digest: hash, verification: 'unverified', observedAt: now }],
    applicability: { scope: 'repository-tests', prerequisites: [], exceptions: ['Tests that intentionally use the process working directory'] },
    expiresAt: null, provenance: 'Synthetic CLI example; not evidence from a real incident or model run.',
  });
  const suite = { suiteId: 'example_suite', frozenAt: now, tasks: [0, 1].map(i => ({ taskId: `task_${i}`, taskOrigin: { kind: 'constructed-case' }, inputDigest: digest(`example-input-${i}`), graderDigest: digest(`example-grader-${i}`) })) };
  const runner = { adapter: 'synthetic-example', runnerVersion: '1', model: 'simulated', instructionsDigest: hash, toolsDigest: hash, agentConfigDigest: hash };
  const directory = resolve(required(options, 'out'));
  try { await mkdir(directory, { recursive: false, mode: 0o700 }); }
  catch { throw new CliError('conflict', 'Example output directory must be new, with an existing parent. No files were overwritten.'); }
  const files = { session: join(directory, 'session.md'), note: join(directory, 'note.json'), suite: join(directory, 'suite.json'), runner: join(directory, 'runner.json') };
  await writeFile(files.session, 'Synthetic test agent: Running the fixture test from a different working directory failed.\nChecker: Resolving the fixture relative to the test module passed in both directories.\n', { mode: 0o600, flag: 'wx' });
  for (const [path, value] of [[files.note, content], [files.suite, suite], [files.runner, runner]] as const) {
    await writeFile(path, JSON.stringify(value, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  }
  return { directory, files, simulated: true, notice: 'These examples cannot authorize publication.' };
}

async function command(options: Options, words: string[]): Promise<ApplicationCommand> {
  const key = words.join(' ');
  const candidateVersion = () => ({ candidateId: required(options, 'candidate'), expectedVersion: integer(options, 'version') });
  let value: unknown;
  switch (key) {
    case 'status': allow(options, []); value = { command: 'status' }; break;
    case 'draft list': allow(options, []); value = { command: 'draft.list' }; break;
    case 'draft show': allow(options, ['candidate']); value = { command: 'draft.show', candidateId: required(options, 'candidate') }; break;
    case 'draft accept': {
      allow(options, [...sourceFlags, 'file', 'proposal', 'note-id']);
      const source = await sourceInput(options);
      const citation = captureSessionSource(source);
      const file = await jsonFile(options, 'file');
      const envelope = z.object({ ok: z.literal(true), value: z.unknown() }).safeParse(file);
      const result = z.object({ source: z.unknown(), drafter: DraftingAgent, proposals: z.array(z.object({
        title: z.string(), kind: DraftContent.shape.kind, experience: z.string(), lesson: z.string(), applicability: DraftContent.shape.applicability,
      })).max(8) }).parse(envelope.success ? envelope.data.value : file);
      if (digest(result.source) !== digest(citation)) throw new CliError('conflict', 'The selected session differs from the drafting input.');
      const index = required(options, 'proposal');
      const proposal = /^[1-8]$/.test(index) ? result.proposals[Number(index) - 1] : undefined;
      if (!proposal) throw new CliError('invalid-input', 'Select an available proposal by its one-based number.');
      const reference = citation.kind === 'artifact' ? citation.filename : citation.sessionId;
      value = { command: 'draft.submit', source, drafter: result.drafter, content: { ...proposal,
        noteId: options['note-id'] ?? randomUUID(), expiresAt: null, provenance: 'Model proposal selected for review.',
        evidence: [{ source: reference, digest: citation.digest, verification: 'unverified', observedAt: new Date().toISOString() }],
      } };
      break;
    }
    case 'draft generate': {
      allow(options, [...sourceFlags, 'model', 'confirm-paid', 'preview']);
      const source = await sourceInput(options);
      const preview = z.object({ ok: z.literal(true), value: z.unknown() }).parse(await jsonFile(options, 'preview'));
      if (digest(preview.value) !== digest(captureSessionSource(source))) {
        throw new CliError('conflict', 'The selected session differs from the preview. Inspect a new preview before requesting suggestions.');
      }
      value = { command: 'draft.generate', source, model: required(options, 'model'), confirmPaid: options['confirm-paid'] };
      break;
    }
    case 'draft add': allow(options, ['file', ...sourceFlags, ...authorFlags]); value = { command: 'draft.submit', source: await sourceInput(options), drafter: drafter(options), content: await jsonFile(options, 'file') }; break;
    case 'draft edit': allow(options, ['candidate', 'version', 'file', ...sourceFlags, ...authorFlags]); value = { command: 'draft.edit', ...(sourceFlags.concat(authorFlags).some(flag => flag in options) && { source: await sourceInput(options), drafter: drafter(options) }), ...candidateVersion(), content: await jsonFile(options, 'file') }; break;
    case 'draft retire': allow(options, ['note']); value = { command: 'draft.retire', retiredNoteIds: options.note ?? [] }; break;
    case 'draft reject': allow(options, ['candidate', 'version', 'reason']); value = { command: 'draft.reject', ...candidateVersion(), reason: required(options, 'reason') }; break;
    case 'evaluation plan': {
      allow(options, ['candidate', 'version', 'suite', 'runner', 'simulated', 'real']);
      if (Boolean(options.simulated) === Boolean(options.real)) throw new CliError('invalid-input', 'Choose exactly one of --simulated or --real. Real evidence requires a truthful reviewer attestation when recording results.');
      value = { command: 'evaluation.plan', ...candidateVersion(), suite: await jsonFile(options, 'suite'), runner: await jsonFile(options, 'runner'), simulated: Boolean(options.simulated) };
      break;
    }
    case 'evaluation record': allow(options, ['candidate', 'version', 'plan', 'measurements', 'attestation']); value = { command: 'evaluation.record', ...candidateVersion(), planDigest: required(options, 'plan'), measurements: await jsonFile(options, 'measurements'), ...(options.attestation === undefined ? {} : { attestation: options.attestation }) }; break;
    case 'approve': allow(options, ['candidate', 'version', 'reason']); value = { command: 'review.approve', ...candidateVersion(), reason: required(options, 'reason') }; break;
    case 'publish': allow(options, ['candidate', 'version', 'request']); value = { command: 'publish', ...candidateVersion(), requestId: required(options, 'request') }; break;
    case 'releases list': allow(options, []); value = { command: 'release.list' }; break;
    case 'releases show': case 'releases bundle': allow(options, ['release']); value = { command: key === 'releases bundle' ? 'release.bundle' : 'release.show', releaseId: required(options, 'release') }; break;
    case 'rollback': { allow(options, ['release', 'expected-release', 'generation', 'request', 'reason']); const expected = required(options, 'expected-release'); value = { command: 'rollback', targetReleaseId: required(options, 'release'), expectedHead: { releaseId: expected === 'none' ? null : expected, generation: integer(options, 'generation') }, requestId: required(options, 'request'), reason: required(options, 'reason') }; break; }
    case 'session start': case 'session refresh': allow(options, ['session']); value = { command: 'session.pin', sessionId: required(options, 'session'), refresh: key === 'session refresh' }; break;
    case 'retrieve': allow(options, ['session', 'query', 'context', 'budget']); value = { command: 'retrieve', sessionId: required(options, 'session'), query: required(options, 'query'), applicabilityContext: options.context ?? [], tokenBudget: integer(options, 'budget', 2000) }; break;
    case 'traces': allow(options, ['session']); value = { command: 'trace.list', sessionId: required(options, 'session') }; break;
    default: throw new CliError('invalid-input', 'Unknown command. Use --help for supported commands.');
  }
  return ApplicationCommand.parse(value);
}

async function main() {
  const { values: options, positionals: words } = argumentsFor(process.argv.slice(2));
  if (options.help || words.length === 0 || words.join(' ') === 'help') { process.stdout.write(HELP); return; }
  const key = words.join(' ');
  const value = await executeCommand(key, words, options);
  if (options.json) process.stdout.write(JSON.stringify({ ok: true, value }) + '\n');
  else process.stdout.write(`${key} succeeded\n${JSON.stringify(value, null, 2)}\n`);
}

async function executeCommand(key: string, words: string[], options: Options) {
  const workspace = options.workspace === undefined
    ? installationDirectory(undefined, key === 'restore' ? { forRestore: true } : undefined)
    : resolve(required(options, 'workspace'));
  let value: unknown;
  if (key === 'draft preview') {
    allow(options, sourceFlags, false);
    return captureSessionSource(await sourceInput(options));
  }
  if (['setup', 'doctor', 'hooks', 'evaluate prepare', 'evaluate inspect', 'evaluate run', 'verify-publication', 'backup', 'restore', 'note add'].includes(key)) {
    value = await repositoryCommand(key, workspace, options);
  } else if (key === 'example') value = await example(options);
  else if (key === 'init') {
    allow(options, ['backend', 'policy', 'git-remote'], false);
    const settings = await storageSettings(options);
    const initialized = options.workspace === undefined
      ? await managedInitialization(workspace, settings, options.backend === undefined ? undefined : settings.backend)
      : await initializeWorkspace(workspace, settings);
    const { backend, credentials } = initialized;
    value = { backend, credentials };
  } else if (key === 'workspace backup') {
    allow(options, ['destination']);
    value = await backupWorkspace({ workspace, destination: required(options, 'destination'), administratorCredential: await credential(options) });
  } else if (key === 'workspace restore') {
    allow(options, ['source']);
    value = await restoreWorkspace({ source: required(options, 'source'), workspace, administratorCredential: await credential(options) });
  } else if (key === 'credential rotate') {
    allow(options, ['role']);
    const role = required(options, 'role');
    if (!['administrator', 'reviewer', 'agent'].includes(role)) throw new CliError('invalid-input', 'Choose administrator, reviewer or agent for --role.');
    value = rotateCredential({ workspace, administratorCredential: await credential(options), targetRole: role as 'administrator' | 'reviewer' | 'agent' });
  } else {
    let parsed: ApplicationCommand | undefined;
    if (key === 'evaluation simulate') allow(options, ['candidate', 'version']);
    else parsed = await command(options, words);
    const token = await credential(options);
    const application = await openWorkspace(workspace);
    try {
      if (key === 'evaluation simulate') {
        const candidateId = required(options, 'candidate'); const expectedVersion = integer(options, 'version');
        const draft = await application.execute(token, ApplicationCommand.parse({ command: 'draft.show', candidateId })) as { plan?: unknown };
        if (!draft.plan) throw new CliError('evidence-insufficient', 'Create a simulated evaluation plan first.');
        const plan = validateEvaluationPlan(draft.plan);
        if (!plan.simulated) throw new CliError('forbidden', 'Simulation can only execute a plan explicitly marked simulated. It cannot create real evidence.');
        if (plan.candidate.version !== expectedVersion) throw new CliError('conflict', 'Candidate version differs from the requested version. Inspect the draft and replan.');
        const execution = await runEvaluation(plan, { run: async invocation => ({
          taskId: invocation.taskId, repeat: invocation.repeat, condition: invocation.condition,
          releaseId: invocation.releaseId, candidateDigest: invocation.candidateDigest, inputDigest: invocation.inputDigest,
          runner: invocation.runner, simulated: true, quality: invocation.condition === 'candidate' ? 1 : 0,
          criticalFailures: 0, tokens: null, toolCalls: null, elapsedMs: null, costUsd: null,
        }) }, { maxInvocations: plan.suite.tasks.length * plan.policy.repeatsPerTask * (plan.candidate.baseReleaseId === null ? 2 : 3) });
        value = await application.execute(token, ApplicationCommand.parse({ command: 'evaluation.record', candidateId, expectedVersion, planDigest: plan.planDigest, measurements: execution.report.measurements }));
      } else {
        const result = await application.execute(token, parsed!);
        value = publicCommandResult(parsed!.command, result);
      }
    } finally { await application.close(); }
  }
  return value;
}

void main().catch((error: unknown) => {
  const known = error instanceof CliError || (error instanceof Error && 'code' in error && typeof error.code === 'string' && ['invalid-input', 'unauthenticated', 'forbidden', 'not-found', 'conflict', 'approval-invalid', 'evidence-insufficient', 'storage-unavailable', 'publication-pending', 'integrity-error'].includes(error.code));
  const code = known ? (error as CliError).code : error instanceof z.ZodError ? 'invalid-input' : 'storage-unavailable';
  const message = known ? (error as Error).message : error instanceof z.ZodError ? 'Input does not match the command schema. Check IDs, required fields and integer ranges; use --help and example for valid inputs.' : 'The local operation could not complete. Check the storage and file permissions; no credentials or internal stack were printed.';
  if (process.argv.includes('--json')) process.stderr.write(JSON.stringify({ ok: false, error: { code, message } }) + '\n');
  else process.stderr.write(`${code}: ${message}\n`);
  process.exitCode = 1;
});
