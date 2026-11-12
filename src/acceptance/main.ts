#!/usr/bin/env node
import { acceptanceArguments } from './arguments.js';
import { capture, inspect, prepare, run } from './index.js';
try {
  const { values, positionals } = acceptanceArguments(process.argv.slice(2));
  if (!values.directory) throw new Error('--directory is required');
  let result: unknown;
  switch (positionals[0]) {
    case 'prepare':
      if (!values.model || !['sqlite', 'git'].includes(values.backend ?? 'sqlite')) throw new Error('prepare requires --model and --backend sqlite|git');
      result = await prepare({ directory: values.directory, backend: (values.backend ?? 'sqlite') as 'sqlite'|'git', adapter: (values.adapter ?? 'codex') as 'codex'|'responses', ...(values.adapter === 'responses' ? { apiBudget: { maxRequests: Number(values['max-api-requests']), maxOutputTokens: Number(values['max-output-tokens']) } } : {}), model: values.model, simulated: values.simulated ?? false, ...(values.executable ? { executable: values.executable } : {}) }); break;
    case 'capture': result = await capture(values.directory, values['allow-real'] ?? false, undefined, { budgetConfirmed: values['confirm-budget'] ?? false }); break;
    case 'run':
      if (!values['reviewer-file']) throw new Error('run requires an explicit --reviewer-file');
      result = await run(values.directory, values['reviewer-file'], values['allow-real'] ?? false, undefined, { budgetConfirmed: values['confirm-budget'] ?? false }); break;
    case 'inspect': result = await inspect(values.directory); break;
    case 'review-step':
    case 'consume': throw new Error('This acceptance increment stops before publication and consumption. Inspect exact candidate/report first; human approval and qualified real evidence are prerequisites. W08 remains incomplete.');
    default: throw new Error('Commands: prepare, capture, run, inspect, review-step, consume');
  }
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
} catch (error) { process.stderr.write((error instanceof Error ? error.message : 'Acceptance command failed') + '\n'); process.exitCode = 1; }
