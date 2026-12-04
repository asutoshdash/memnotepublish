import { randomBytes } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { WindowsEnrollment } from '../../../src/http/windows-enrollment.js';

const key = randomBytes(32);
function setup() {
  let answer!: (s: string) => void;
  let signal!: AbortSignal;
  const enrollment = new WindowsEnrollment(key, current => {
    signal = current;
    return new Promise(resolve => { answer = resolve; });
  });
  return { enrollment, answer: async (s: string) => { answer(s); await Promise.resolve(); }, signal: () => signal };
}
afterEach(() => vi.useRealTimers());

it('releases the active key once after the local user types the exact browser code', async () => {
  const { enrollment, answer } = setup();
  const { code, id } = enrollment.begin();
  expect(code).toMatch(/^\d{6}$/);
  expect(id).toMatch(/^[\w-]{43}$/);
  expect(enrollment.poll(id)).toEqual({state:'pending'});
  expect(() => enrollment.begin()).toThrow();
  await answer(code);
  expect(enrollment.poll(code)).toEqual({state:'expired'});
  expect(enrollment.poll(id)).toEqual({state:'approved',enrollmentKey:key.toString('hex')});
  expect(enrollment.poll(id)).toEqual({state:'expired'});
  enrollment.close();
});
it.each(['', 'wrong', 'padding'])('rejects cancellation and mismatched codes (%s) and throttles a second dialog', async response => {
  vi.useFakeTimers();
  const { enrollment, answer } = setup();
  const first = enrollment.begin();
  await answer(response === 'padding' ? ' '+first.code : response);
  expect(enrollment.poll(first.id)).toEqual({state:'denied'});
  expect(() => enrollment.begin()).toThrow();
  vi.advanceTimersByTime(30_000);
  expect(enrollment.begin().id).not.toBe(first.id);
  expect(enrollment.poll(first.id)).toEqual({state:'expired'});
  enrollment.close();
});
it('expires the pending dialog, rejects a late local response and aborts on close', async () => {
  vi.useFakeTimers();
  const { enrollment, answer, signal } = setup();
  const first = enrollment.begin();
  vi.advanceTimersByTime(90_000);
  expect(signal().aborted).toBe(true);
  await answer(first.code);
  expect(enrollment.poll(first.id)).toEqual({state:'expired'});
  const next = enrollment.begin();
  enrollment.close();
  await answer(next.code);
  expect(signal().aborted).toBe(true);
  expect(enrollment.poll(next.id)).toEqual({state:'expired'});
  expect(() => enrollment.begin()).toThrow();
});
it('fails closed when the native host cannot display the dialog', async () => {
  const enrollment = new WindowsEnrollment(key, async () => { throw new Error('GUI unavailable'); });
  const { id } = enrollment.begin();
  await Promise.resolve();
  expect(enrollment.poll(id)).toEqual({state:'denied'});
  enrollment.close();
});
