import { parseArgs } from 'node:util';

export function acceptanceArguments(args: string[]) {
  let parsed;
  try { parsed = parseArgs({ args, allowPositionals: true, options: {
    directory: { type: 'string' }, backend: { type: 'string' }, model: { type: 'string' }, executable: { type: 'string' }, simulated: { type: 'boolean' }, 'allow-real': { type: 'boolean' }, 'reviewer-file': { type: 'string' },
    adapter: { type: 'string' }, 'max-api-requests': { type: 'string' }, 'max-output-tokens': { type: 'string' }, 'confirm-budget': { type: 'boolean' }, reason: { type: 'string' }, request: { type: 'string' }, 'model-provider': { type: 'string' }, 'service-tier': { type: 'string' }, 'reasoning-effort': { type: 'string' }, 'instruction-source': { type: 'string', multiple: true },
  } }); } catch { throw new Error('Invalid acceptance arguments; credentials must never be passed as CLI arguments'); }
  const { values, positionals } = parsed;
  const lifecycle = ['lifecycle-prepare', 'lifecycle-capture-a', 'lifecycle-run-a', 'lifecycle-review-a', 'lifecycle-consume-a', 'lifecycle-capture-b', 'lifecycle-run-b', 'lifecycle-review-b', 'lifecycle-rollback', 'lifecycle-inspect'];
  if (positionals.length !== 1 || !['prepare', 'capture', 'run', 'inspect', 'review-step', 'consume', ...lifecycle].includes(positionals[0]!)) throw new Error('Specify one acceptance command');
  const command = positionals[0]!;
  const allowed = new Set(command === 'prepare' ? ['directory', 'backend', 'model', 'executable', 'simulated', 'adapter', 'max-api-requests', 'max-output-tokens']
    : command === 'lifecycle-prepare' ? ['directory', 'backend', 'model', 'model-provider', 'service-tier', 'reasoning-effort', 'instruction-source']
    : command === 'capture' ? ['directory', 'allow-real', 'confirm-budget']
    : ['lifecycle-capture-a', 'lifecycle-capture-b', 'lifecycle-consume-a'].includes(command) ? ['directory', 'allow-real']
    : command === 'run' ? ['directory', 'allow-real', 'confirm-budget', 'reviewer-file']
    : ['lifecycle-run-a', 'lifecycle-run-b'].includes(command) ? ['directory', 'allow-real', 'reviewer-file']
    : ['review-step', 'lifecycle-review-a', 'lifecycle-review-b', 'lifecycle-rollback'].includes(command) ? ['directory', 'reviewer-file', 'reason', 'request'] : ['directory']);
  if (Object.keys(values).some(key => !allowed.has(key))) throw new Error('An option is not valid for this command');
  if (!values.directory) throw new Error('--directory is required');
  if (command === 'prepare') {
    if (!values.model || !['sqlite', 'git'].includes(values.backend ?? 'sqlite') || !['codex', 'responses'].includes(values.adapter ?? 'codex')) throw new Error('prepare requires a model and valid backend/adapter');
    if (values.adapter === 'responses') {
      for (const [key, max] of [['max-api-requests', 80], ['max-output-tokens', 32768]] as const) {
        const raw = values[key]; const value = Number(raw);
        if (!raw || !/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value < 1 || value > max) throw new Error('Responses requires --max-api-requests 1..80 and --max-output-tokens 1..32768');
      }
      if (values.executable) throw new Error('Responses does not accept an executable');
    } else if (values['max-api-requests'] || values['max-output-tokens']) throw new Error('API budgets require --adapter responses');
  } else if (command === 'lifecycle-prepare' && (!values.model || !values['model-provider'] || !values['service-tier'] || !values['reasoning-effort'] || !values['instruction-source']?.length || !['sqlite', 'git'].includes(values.backend ?? 'sqlite'))) throw new Error('lifecycle-prepare requires model, provider, service tier, reasoning effort, at least one instruction source and backend');
  return { values, positionals };
}
