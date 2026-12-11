#!/usr/bin/env node
import { acceptanceArguments } from './arguments.js';
import { capture, consume, inspect, prepare, reviewStep, run } from './index.js';
import { captureLifecycleStage, consumeLifecycleStageA, inspectLifecycle, prepareLifecycle, reviewLifecycleStage, rollbackLifecycle, runLifecycleStage } from './lifecycle.js';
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
    case 'publish-step':
    case 'review-step':
      if (!values['reviewer-file'] || !values.request) throw new Error('publish-step requires --reviewer-file and --request');
      result = await reviewStep(values.directory, values['reviewer-file'], values.reason ?? '', values.request); break;
    case 'consume': result = await consume(values.directory); break;
    case 'lifecycle-prepare': result = await prepareLifecycle({ directory: values.directory, backend: (values.backend ?? 'sqlite') as 'sqlite'|'git', model: values.model!, modelProvider: values['model-provider']!, serviceTier: values['service-tier'] === 'none' ? null : values['service-tier']!, reasoningEffort: values['reasoning-effort']!, instructionSourcePaths: values['instruction-source']! }); break;
    case 'lifecycle-capture-a': result = await captureLifecycleStage(values.directory, 'a', values['allow-real'] ?? false); break;
    case 'lifecycle-run-a': if (!values['reviewer-file']) throw new Error('lifecycle-run-a requires --reviewer-file'); result = await runLifecycleStage(values.directory, 'a', values['reviewer-file'], values['allow-real'] ?? false); break;
    case 'lifecycle-publish-a':
    case 'lifecycle-review-a': if (!values['reviewer-file'] || !values.request) throw new Error('lifecycle-publish-a requires --reviewer-file and --request'); result = await reviewLifecycleStage(values.directory, 'a', values['reviewer-file'], values.reason ?? '', values.request); break;
    case 'lifecycle-consume-a': result = await consumeLifecycleStageA(values.directory, values['allow-real'] ?? false); break;
    case 'lifecycle-capture-b': result = await captureLifecycleStage(values.directory, 'b', values['allow-real'] ?? false); break;
    case 'lifecycle-run-b': if (!values['reviewer-file']) throw new Error('lifecycle-run-b requires --reviewer-file'); result = await runLifecycleStage(values.directory, 'b', values['reviewer-file'], values['allow-real'] ?? false); break;
    case 'lifecycle-publish-b':
    case 'lifecycle-review-b': if (!values['reviewer-file'] || !values.request) throw new Error('lifecycle-publish-b requires --reviewer-file and --request'); result = await reviewLifecycleStage(values.directory, 'b', values['reviewer-file'], values.reason ?? '', values.request); break;
    case 'lifecycle-rollback': if (!values['reviewer-file'] || !values.reason || !values.request) throw new Error('lifecycle-rollback requires --reviewer-file, --reason and --request'); result = await rollbackLifecycle(values.directory, values['reviewer-file'], values.request, values.reason); break;
    case 'lifecycle-inspect': result = await inspectLifecycle(values.directory); break;
    default: throw new Error('Unknown acceptance command');
  }
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
} catch (error) { process.stderr.write((error instanceof Error ? error.message : 'Acceptance command failed') + '\n'); process.exitCode = 1; }
