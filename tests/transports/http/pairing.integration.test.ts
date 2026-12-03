import { createHmac, randomBytes } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { DashboardPairing } from '../../../src/http/pairing.js';

const key = randomBytes(32);
const credential = randomBytes(32).toString('base64url');
const sign = (nonce: string) => createHmac('sha256', key).update(nonce, 'utf8').digest('hex');
afterEach(() => vi.useRealTimers());

it('issues a distinct ephemeral bearer after each valid proof and keeps credentials scoped to the running server', () => {
  const pairing = new DashboardPairing(key, credential);
  const { nonce } = pairing.challenge();
  const { token } = pairing.exchange(nonce, sign(nonce));
  expect(token).not.toBe(credential);
  expect(pairing.resolve(token)).toBe(credential);
  expect(pairing.resolve(credential)).toBeUndefined();
  expect(new DashboardPairing(key, credential).resolve(token)).toBeUndefined();
  expect(() => pairing.exchange(nonce, sign(nonce))).toThrow();
  const second = pairing.challenge().nonce;
  expect(pairing.exchange(second, sign(second)).token).not.toBe(token);
});

it('consumes challenges on failed exchanges and rejects noncanonical proofs', () => {
  const pairing = new DashboardPairing(key, credential);
  for (const proof of ['00'.repeat(32), 'AA'.repeat(32), 'f'.repeat(63) + '\n', '', '0x0011']) {
    const { nonce } = pairing.challenge();
    expect(() => pairing.exchange(nonce, proof)).toThrow();
    expect(() => pairing.exchange(nonce, sign(nonce))).toThrow();
  }
  expect(() => new DashboardPairing(Buffer.alloc(31), credential)).toThrow();
  expect(() => new DashboardPairing(key, '')).toThrow();
});

it('expires idle proofs and sessions and bounds outstanding challenges', () => {
  vi.useFakeTimers();
  const pairing = new DashboardPairing(key, credential);
  const oldest = pairing.challenge().nonce;
  for (let index = 0; index < 128; index++) pairing.challenge();
  expect(() => pairing.exchange(oldest, sign(oldest))).toThrow();
  const expiring = pairing.challenge().nonce;
  const successful = pairing.challenge().nonce;
  const { token } = pairing.exchange(successful, sign(successful));
  vi.advanceTimersByTime(60_000);
  expect(() => pairing.exchange(expiring, sign(expiring))).toThrow();
  expect(pairing.resolve(token)).toBe(credential);
  vi.advanceTimersByTime(12 * 60 * 60_000);
  expect(pairing.resolve(token)).toBeUndefined();
});
