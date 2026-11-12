import { parseArgs } from 'node:util';

export function acceptanceArguments(args: string[]) {
  let parsed;
  try { parsed = parseArgs({ args, allowPositionals: true, options: {
    directory: { type: 'string' }, backend: { type: 'string' }, model: { type: 'string' }, executable: { type: 'string' }, simulated: { type: 'boolean' }, 'allow-real': { type: 'boolean' }, 'reviewer-file': { type: 'string' },
    adapter: { type: 'string' }, 'max-api-requests': { type: 'string' }, 'max-output-tokens': { type: 'string' }, 'confirm-budget': { type: 'boolean' },
  } }); } catch { throw new Error('Invalid acceptance arguments; credentials must never be passed as CLI arguments'); }
  const { values, positionals } = parsed;
  if (positionals.length !== 1 || !['prepare', 'capture', 'run', 'inspect', 'review-step', 'consume'].includes(positionals[0]!)) throw new Error('Specify one acceptance command');
  const command = positionals[0]!;
  const allowed = new Set(command === 'prepare' ? ['directory', 'backend', 'model', 'executable', 'simulated', 'adapter', 'max-api-requests', 'max-output-tokens'] : command === 'capture' ? ['directory', 'allow-real', 'confirm-budget'] : command === 'run' ? ['directory', 'allow-real', 'confirm-budget', 'reviewer-file'] : ['directory']);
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
  }
  return { values, positionals };
}
