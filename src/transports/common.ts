import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { ApplicationCommand } from '../contracts/application.js';
import { ErrorCode, Failure } from '../contracts/index.js';
import type { Result } from '../contracts/index.js';
import { DomainError } from '../domain/index.js';

export const MAX_TRANSPORT_BYTES = 1024 * 1024;
export const MCP_AGENT_COMMANDS = Object.freeze([
  'status', 'draft.list', 'draft.show', 'draft.submit', 'draft.edit',
  'release.list', 'release.show', 'release.bundle', 'session.pin', 'retrieve', 'trace.list',
] as const);
export type TransportFailure = { ok: false; error: z.infer<typeof Failure> };

export function transportFailure(code: z.infer<typeof ErrorCode>, message: string, requestId: string = randomUUID()): TransportFailure {
  return { ok: false, error: Failure.parse({ code, message, requestId, retryable: ['conflict', 'storage-unavailable', 'publication-pending'].includes(code) }) };
}

export function safeTransportFailure(error: unknown, requestId: string = randomUUID()): TransportFailure {
  if (error instanceof DomainError && ErrorCode.safeParse(error.code).success) {
    return transportFailure(ErrorCode.parse(error.code), error.message, requestId);
  }
  if (error instanceof z.ZodError) return transportFailure('invalid-input', 'Input does not match the command schema', requestId);
  return transportFailure('storage-unavailable', 'The local operation could not complete', requestId);
}

function omitStorageScope(value: unknown): unknown {
  if (value === null || typeof value !== 'object' || !('projectId' in value)) return value;
  const { projectId: _scope, ...record } = value;
  return record;
}

/** Present operational records without exposing internal storage identity. Release bytes remain exact. */
export function publicCommandResult(command: ApplicationCommand['command'], value: unknown): unknown {
  switch (command) {
    case 'trace.list': return Array.isArray(value) ? value.map(omitStorageScope) : value;
    case 'status': case 'session.pin': case 'retrieve': return omitStorageScope(value);
    default: return value;
  }
}

/** Both network and agent transports delegate to the same authenticated domain. */
export async function executeTransportCommand<Access>(application: { execute(access: Access, command: ApplicationCommand): Promise<unknown> }, credential: NoInfer<Access>, input: unknown, requestId: string = randomUUID()): Promise<Result<unknown>> {
  try {
    const command = ApplicationCommand.parse(input);
    const value = await application.execute(credential, command);
    return { ok: true, value: publicCommandResult(command.command, value) };
  }
  catch (error) { return safeTransportFailure(error, requestId); }
}

export function httpStatusFor(code: z.infer<typeof ErrorCode>): number {
  return { 'invalid-input': 400, unauthenticated: 401, forbidden: 403, 'not-found': 404,
    conflict: 409, 'approval-invalid': 409, 'evidence-insufficient': 422,
    'storage-unavailable': 503, 'publication-pending': 503, 'integrity-error': 500 }[code];
}
