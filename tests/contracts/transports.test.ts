import { expect, it } from 'vitest';
import { DomainError } from '../../src/domain/index.js';
import { executeTransportCommand, safeTransportFailure } from '../../src/transports/common.js';

it('validates transport commands before dispatch and never accepts caller roles', async () => {
  let calls = 0;
  const application = { execute: async () => { calls++; return {}; }, close: async () => {} };
  const response = await executeTransportCommand(application, 'credential', { command: 'status', role: 'reviewer' });
  expect(response).toMatchObject({ ok: false, error: { code: 'invalid-input' } });
  expect(calls).toBe(0);
});

it('preserves domain error semantics without exposing unexpected exception details', async () => {
  const application = { execute: async () => { throw new DomainError('forbidden', 'Reviewer access required'); }, close: async () => {} };
  expect(await executeTransportCommand(application, 'secret-token', { command: 'status' })).toMatchObject({ ok: false, error: { code: 'forbidden', message: 'Reviewer access required', retryable: false } });
  const response = safeTransportFailure(new Error('credential=secret-token /private/path'));
  expect(response.error.code).toBe('storage-unavailable');
  expect(JSON.stringify(response)).not.toContain('secret-token');
  expect(JSON.stringify(response)).not.toContain('/private/path');
});
