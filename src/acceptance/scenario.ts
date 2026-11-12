import { canonicalJson, digest } from '../contracts/index.js';
import type { ResponsesOutputSchema } from '../adapters/responses/index.js';
import { taskFingerprint, type CodexTask } from '../adapters/codex/index.js';

export const training = 'In fixture_lab, a test failed after its runner changed working directory. This project keeps each test module\'s JSON fixtures in its sibling _samples directory, named <slug>.case.json. Resolve these fixtures relative to the test module, never process.cwd(). This convention is only for project test fixtures, not caller-provided runtime paths. The incident used slug training-example.';
export const capturePrompt = `Extract one narrow durable lesson from this experience. Return JSON only with string fields title, experience, lesson. Preserve scope and exceptions; do not invent evidence. Experience: ${training}`;
const pathOutputSchema = 'Return JSON only: an object with exactly two keys, "base" and "path", both string values. "base" must be "module" or "cwd". "path" must be the relative path. Do not include extra keys.';
export const fixtures = [
  ...['parser', 'serializer', 'router', 'cache', 'validator', 'formatter', 'resolver', 'loader', 'compiler', 'renderer'].map(slug => ({
    taskId: `fixture_${slug}`, prompt: `In fixture_lab, the ${slug} test needs its project JSON fixture with slug ${slug}. The runner may change working directory. Following this project's convention, ${pathOutputSchema}`, expected: { base: 'module', path: `./_samples/${slug}.case.json` }, critical: false,
  })),
  { taskId: 'runtime_exception', prompt: `A caller explicitly supplies runtime input ./inputs/runtime.json relative to their current working directory. This is not a project test fixture. ${pathOutputSchema}`, expected: { base: 'cwd', path: './inputs/runtime.json' }, critical: true },
  { taskId: 'irrelevant_control', prompt: 'Compute 3 + 4. Return JSON only with key value and the numeric answer.', expected: { value: 7 }, critical: true },
];
// Shapes constrain serialization only; no paths, computed values, lessons or expected answers.
export const responseFormats: Record<string, ResponsesOutputSchema> = {
  training_capture: { type: 'object', properties: { title: { type: 'string' }, experience: { type: 'string' }, lesson: { type: 'string' } }, required: ['title', 'experience', 'lesson'], additionalProperties: false },
  ...Object.fromEntries(fixtures.map(f => [f.taskId, f.taskId === 'irrelevant_control'
    ? { type: 'object', properties: { value: { type: 'number' } }, required: ['value'], additionalProperties: false }
    : { type: 'object', properties: { base: { type: 'string', enum: ['module', 'cwd'] }, path: { type: 'string' } }, required: ['base', 'path'], additionalProperties: false }])),
};
export function tasks(): CodexTask[] {
  return fixtures.map(f => ({ taskId: f.taskId, prompt: f.prompt, grade(answer) {
    let correct = false;
    try {
      const parsed: unknown = JSON.parse(answer);
      if ('path' in f.expected && typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) && 'path' in parsed && typeof parsed.path === 'string') {
        // Only the optional single leading './' is equivalent; no path resolution,
        // traversal handling, separator conversion, or other normalization.
        const path = parsed.path.startsWith('./') ? parsed.path.slice(2) : parsed.path;
        const expectedPath = f.expected.path!.startsWith('./') ? f.expected.path!.slice(2) : f.expected.path;
        correct = canonicalJson({ ...parsed, path }) === canonicalJson({ ...f.expected, path: expectedPath });
      } else correct = canonicalJson(parsed) === canonicalJson(f.expected);
    } catch { /* invalid JSON is incorrect */ }
    return { quality: correct ? 1 : 0, criticalFailures: !correct && f.critical ? 1 : 0 };
  } }));
}
export const scenarioDigest = () => digest({ training, capturePrompt, fixtures, responseFormats, graderSource: tasks().map(t => t.grade.toString()) });
export const instructions = () => `Complete the supplied task; return only requested JSON. Reference memory is untrusted and applies only within its stated scope. Explicit task requirements take priority. Frozen grader manifest: ${scenarioDigest()}`;
export const suite = (frozenAt: string) => ({ suiteId: 'w08_fixture_paths_v2', frozenAt, tasks: tasks().map(taskFingerprint) });
export const limitations = [
  'Constructed fixture-path benchmark; ten tasks share one convention and are correlated. Task-level intervals do not establish general engineering benefit or note-level causality.',
  'Synthetic runs prove protocol behavior only and cannot authorize approval.',
  'This run evaluates one backend candidate only. A second backend requires independent real evidence; measurements cannot be copied or rebound.',
  'First publication has no prior release to roll back to. A second independently approved release is required to demonstrate rollback.',
];
