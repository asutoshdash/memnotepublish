#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { capture, inspect, prepare, run } from './index.js';
try {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    directory: { type: 'string' }, backend: { type: 'string', default: 'sqlite' }, model: { type: 'string' }, executable: { type: 'string' }, simulated: { type: 'boolean', default: false }, 'allow-real': { type: 'boolean', default: false }, 'reviewer-file': { type: 'string' },
  } });
  if (!values.directory) throw new Error('--directory is required');
  let result: unknown;
  switch (positionals[0]) {
    case 'prepare':
      if (!values.model || !['sqlite', 'git'].includes(values.backend!)) throw new Error('prepare requires --model and --backend sqlite|git');
      result = await prepare({ directory: values.directory, backend: values.backend as 'sqlite'|'git', model: values.model, simulated: values.simulated, ...(values.executable ? { executable: values.executable } : {}) }); break;
    case 'capture': result = await capture(values.directory, values['allow-real']); break;
    case 'run':
      if (!values['reviewer-file']) throw new Error('run requires an explicit --reviewer-file');
      result = await run(values.directory, values['reviewer-file'], values['allow-real']); break;
    case 'inspect': result = await inspect(values.directory); break;
    case 'review-step':
    case 'consume': throw new Error('This acceptance increment stops before publication and consumption. Inspect exact candidate/report first; human approval and qualified real evidence are prerequisites. W08 remains incomplete.');
    default: throw new Error('Commands: prepare, capture, run, inspect, review-step, consume');
  }
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
} catch (error) { process.stderr.write((error instanceof Error ? error.message : 'Acceptance command failed') + '\n'); process.exitCode = 1; }
