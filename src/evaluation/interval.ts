export class EvaluationError extends Error {
  constructor(message: string) { super(message); this.name = 'EvaluationError'; }
}

/** Independent tasks are the sampling unit; repetitions within a task are averaged first.
 * Hoeffding for bounded differences [-1,1]: radius = sqrt(2 log(2/alpha) / n).
 * The bound does not shrink merely because repeated observations are identical.
 */
export function pairedTaskInterval(differences: readonly number[]): [number, number] | null {
  if (differences.some(value => !Number.isFinite(value) || value < -1 || value > 1)) throw new EvaluationError('Invalid paired difference');
  if (differences.length < 2) return null;
  const mean = differences.reduce((sum, value) => sum + value, 0) / differences.length;
  const radius = Math.sqrt(2 * Math.log(40) / differences.length);
  return [Math.max(-1, mean - radius), Math.min(1, mean + radius)];
}
