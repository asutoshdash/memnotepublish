import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const challengeLifetime = 60_000;
const sessionLifetime = 12 * 60 * 60_000;
const cacheLimit = 128;

// Values are inserted in expiry order because each cache has a fixed lifetime.
function issue(cache: Map<string, number>, lifetime: number): string {
  const now = Date.now();
  for (const [id, expiry] of cache) {
    if (expiry > now && cache.size < cacheLimit) break;
    cache.delete(id);
  }
  const id = randomBytes(32).toString('base64url');
  cache.set(id, now + lifetime);
  return id;
}

export class DashboardPairing {
  readonly #key: Buffer;
  readonly #credential: string;
  readonly #challenges = new Map<string, number>();
  readonly #sessions = new Map<string, number>();

  constructor(key: Buffer, credential: string) {
    if (!Buffer.isBuffer(key) || key.length !== 32 || typeof credential !== 'string' ||
        credential.length < 20 || credential.length > 200 || /[^A-Za-z0-9_-]/.test(credential)) {
      throw new Error('Invalid dashboard pairing configuration');
    }
    this.#key = Buffer.from(key);
    this.#credential = credential;
  }

  challenge(): { nonce: string } {
    return { nonce: issue(this.#challenges, challengeLifetime) };
  }

  exchange(nonce: string, proof: string): { token: string } {
    const expiry = this.#challenges.get(nonce);
    this.#challenges.delete(nonce);
    if (expiry === undefined || expiry <= Date.now() || typeof proof !== 'string' ||
        proof.length !== 64 || /[^0-9a-f]/.test(proof)) {
      throw new Error('Invalid or expired dashboard challenge');
    }
    const expected = createHmac('sha256', this.#key).update(nonce, 'utf8').digest();
    if (!timingSafeEqual(expected, Buffer.from(proof, 'hex'))) {
      throw new Error('Invalid or expired dashboard challenge');
    }
    return { token: issue(this.#sessions, sessionLifetime) };
  }

  resolve(token: string): string | undefined {
    const expiry = this.#sessions.get(token);
    if (expiry === undefined) return undefined;
    if (expiry > Date.now()) return this.#credential;
    this.#sessions.delete(token);
    return undefined;
  }
}
