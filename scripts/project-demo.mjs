#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const demoRoot = await mkdtemp(join(root, '.local', 'demoformemnote-'));
const repository = join(demoRoot, 'repository');
const workspace = join(demoRoot, 'workspace');
await mkdir(repository, { recursive: true, mode: 0o700 });
await writeFile(join(repository, 'package.json'), JSON.stringify({
  name: 'demoformemnote', private: true,
  scripts: { verify: 'npm run typecheck && npm test', typecheck: 'tsc --noEmit', test: 'node --test' },
}, null, 2) + '\n', { mode: 0o600, flag: 'wx' });

execFileSync('git', ['init', '--quiet', repository]);
execFileSync('git', ['-C', repository, 'config', 'user.name', 'Memnote Demo']);
execFileSync('git', ['-C', repository, 'config', 'user.email', 'memnote-demo@example.invalid']);
execFileSync('git', ['-C', repository, 'add', 'package.json']);
execFileSync('git', ['-C', repository, 'commit', '--quiet', '-m', 'Add demo project manifest']);

execFileSync(process.execPath, [join(root, 'dist/cli/main.js'), 'project', 'init',
  '--repo', repository, '--workspace', workspace, '--project', 'demoformemnote',
  '--backend', 'sqlite', '--context', 'repository-policy'], { stdio: 'inherit' });

console.log('\nDisposable project demo is ready.');
console.log(`Project folder: ${repository}`);
console.log(`Memnote workspace: ${workspace}`);
console.log(`Reviewer credential: ${join(workspace, 'credentials', 'reviewer.token')}`);
console.log(`Agent credential: ${join(workspace, 'credentials', 'agent.token')}`);
console.log(`Evaluation template: ${join(workspace, 'eval-spec.template.json')}`);
console.log('\nOpen the reviewer token in the dashboard file picker to connect.');
console.log('Replace the empty evaluation template with held-out checks before evaluating.');
console.log('No model calls, synthetic notes, hook installation, or publication occurred.');
console.log(`Retained under ${demoRoot}; remove it when finished.`);
