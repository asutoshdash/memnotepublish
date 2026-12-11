import { ensureManagedProject, managedProjectDirectory } from '../project/location.js';
import type { WindowsEnrollment } from './windows-enrollment.js';
import { DashboardPairing } from './pairing.js';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { HrRuns } from '../hr/runs.js';
import { localDashboardReviewer, openWorkspace } from '../domain/index.js';
import { executeTransportCommand, httpStatusFor, MAX_TRANSPORT_BYTES, transportFailure } from '../transports/common.js';
import { dashboardHeaders, loadDashboard } from './assets.js';

/** Canonical, explicit loopback origins only; no paths, credentials, or DNS suffixes. */
export function validateOrigin(origin: string): string {
  const parsed = new URL(origin);
  if (parsed.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname) || parsed.origin !== origin) {
    throw new Error('Expected a canonical loopback HTTP origin');
  }
  return origin;
}

function single(request: IncomingMessage, name: string): string | undefined {
  const values = request.headersDistinct[name];
  if (values && values.length !== 1) throw new Error('Duplicate header');
  return values?.[0];
}

function respond(response: ServerResponse, status: number, value: unknown): void {
  if (response.destroyed || response.writableEnded) return;
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', Connection: 'close' });
  response.end(JSON.stringify(value));
}

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const timeout = setTimeout(() => finish(new Error('Body timeout')), 10_000);
    function finish(error?: Error) {
      clearTimeout(timeout);
      request.off('data', data);
      request.off('end', end);
      request.off('aborted', aborted);
      request.off('error', failed);
      if (error) { request.resume(); reject(error); }
      else resolve(Buffer.concat(chunks).toString('utf8'));
    }
    function data(chunk: Buffer) {
      size += chunk.length;
      if (size > MAX_TRANSPORT_BYTES) finish(new Error('Body exceeds limit'));
      else chunks.push(chunk);
    }
    function end() { finish(); }
    function aborted() { finish(new Error('Request aborted')); }
    function failed(error: Error) { finish(error); }
    request.on('data', data).once('end', end).once('aborted', aborted).once('error', failed);
  });
}

export async function startHttpServer(options: { workspace?: string; projectId?: string; port?: number; allowedOrigins?: string[]; dashboardDirectory?: string; hrOpenAIKey?: string; pairing?: DashboardPairing; windowsEnrollment?: WindowsEnrollment }): Promise<{ url: string; close(): Promise<void> }> {
  const port = options.port ?? 43123;
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid port');
  const origins = new Set((options.allowedOrigins ?? []).map(validateOrigin));
  const enrollment = options.windowsEnrollment;
  if (enrollment && !(options.dashboardDirectory && options.pairing)) throw new Error('Windows enrollment requires dashboard pairing');
  const dashboard = options.dashboardDirectory ? await loadDashboard(options.dashboardDirectory, Boolean(enrollment)) : undefined;
  if (options.workspace !== undefined && options.projectId !== undefined) throw new Error('Choose one project selector');
  const directory = options.workspace ?? (dashboard ? await ensureManagedProject(options.projectId) : managedProjectDirectory(options.projectId));
  const application = await openWorkspace(directory);
  let hr: HrRuns | undefined;
  let authority = '';
  let closing = false;
  const pending = new Set<Promise<void>>();
  const server = createServer({ maxHeaderSize: 16_384, connectionsCheckingInterval: 1_000 }, (request, response) => {
    if (closing || pending.size >= 32) {
      respond(response, 503, transportFailure('storage-unavailable', 'The local service is busy'));
      request.resume();
      return;
    }
    const operation = handle(request, response).finally(() => { pending.delete(operation); });
    pending.add(operation);
  });
  server.headersTimeout = 5_000;
  server.requestTimeout = 15_000;
  server.maxConnections = 64;
  server.maxRequestsPerSocket = 32;
  server.keepAliveTimeout = 1_000;
  server.setTimeout(20_000);
  server.on('timeout', socket => socket.destroy());
  // Node's parser rejects invalid framing before the application sees it.
  server.on('clientError', (_error, socket) => {
    socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
  });

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    try {
      if (single(request, 'host') !== authority) throw new Error('Invalid Host');
      const origin = single(request, 'origin');
      if (origin !== undefined && !origins.has(origin)) throw new Error('Invalid Origin');
      if (single(request, 'cookie') !== undefined) throw new Error('Cookies are unsupported');
      if (origin) { response.setHeader('Access-Control-Allow-Origin', origin); response.setHeader('Vary', 'Origin'); }
      const asset = dashboard?.get(request.url ?? '');
      if ((request.method === 'GET' || request.method === 'HEAD') && asset) {
        response.writeHead(200, { ...dashboardHeaders, 'Content-Type': asset.contentType, 'Content-Length': asset.body.byteLength, Connection: 'close' });
        response.end(request.method === 'HEAD' ? undefined : asset.body);
        return;
      }
      if (request.method === 'GET' && request.url === '/health') {
        respond(response, 200, { ok: true }); return;
      }
      const pairing = options.pairing;
      const enrollRoute = enrollment && (request.url === '/v1/dashboard/enroll' || request.url === '/v1/dashboard/enroll-status');
      if (pairing && (enrollRoute || request.url === '/v1/dashboard/challenge' || request.url === '/v1/dashboard/connect')) {
        if (request.method !== 'POST' || origin !== url || single(request, 'x-memnote-request') !== '1' ||
            single(request, 'content-type')?.split(';')[0] !== 'application/json') throw new Error('Invalid pairing request');
        const input = JSON.parse(await readBody(request));
        if (input === null || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid pairing input');
        if (enrollment && request.url === '/v1/dashboard/enroll' && Object.keys(input).length === 0) {
          try { respond(response, 200, enrollment.begin()); }
          catch { respond(response, 409, transportFailure('conflict', 'A confirmation is already open or was requested recently')); }
          return;
        }
        if (enrollment && request.url === '/v1/dashboard/enroll-status' && typeof input.id === 'string' && Object.keys(input).length === 1) {
          respond(response, 200, enrollment.poll(input.id));
          return;
        }
        if (request.url === '/v1/dashboard/challenge' && Object.keys(input).length === 0) {
          respond(response, 200, pairing.challenge());
          return;
        }
        if (request.url === '/v1/dashboard/connect' && typeof input.nonce === 'string' && typeof input.proof === 'string' && Object.keys(input).length === 2) {
          try { respond(response, 200, pairing.exchange(input.nonce, input.proof)); }
          catch { respond(response, 401, transportFailure('unauthenticated', 'Browser pairing expired or unavailable')); }
          return;
        }
        throw new Error('Invalid pairing input');
      }
      const dashboardCommand = Boolean(dashboard) && request.url === '/v1/dashboard/commands';
      if (!dashboardCommand && request.url !== '/v1/commands') {
        respond(response, 404, transportFailure('not-found', 'Route not found')); return;
      }
      if (dashboardCommand && (origin !== url || request.method !== 'POST' || single(request, 'authorization') !== undefined)) {
        throw new Error('Invalid local dashboard request');
      }
      if (request.method === 'OPTIONS') {
        const headers = single(request, 'access-control-request-headers')?.toLowerCase().split(',').map(value => value.trim());
        if (!origin || single(request, 'access-control-request-method') !== 'POST' || !headers || headers.length !== 3 || new Set(headers).size !== 3 || !headers.every(value => ['authorization', 'content-type', 'x-memnote-request'].includes(value))) throw new Error('Invalid preflight');
        response.setHeader('Access-Control-Allow-Methods', 'POST');
        response.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Memnote-Request');
        response.writeHead(204, { 'Cache-Control': 'no-store', Connection: 'close' }); response.end(); return;
      }
      if (request.method !== 'POST') throw new Error('Invalid method');
      const credential = single(request, 'authorization');
      if (!dashboardCommand && (!credential || !/^Bearer [A-Za-z0-9_-]+$/.test(credential))) {
        respond(response, 401, transportFailure('unauthenticated', 'A bearer credential is required')); return;
      }
      if (single(request, 'x-memnote-request') !== '1' || !/^application\/json(?:;\s*charset=utf-8)?$/i.test(single(request, 'content-type') ?? '') || single(request, 'content-encoding') !== undefined) throw new Error('Invalid request headers');
      const length = single(request, 'content-length');
      if (length !== undefined && (!/^\d+$/.test(length) || Number(length) > MAX_TRANSPORT_BYTES)) throw new Error('Invalid body size');
      const body: unknown = JSON.parse(await readBody(request));
      const isHr = typeof body === 'object' && body !== null && 'command' in body && typeof body.command === 'string' && body.command.startsWith('hr.');
      const bearer = credential?.slice(7) ?? '';
      const sessionCredential = pairing?.resolve(bearer);
      if (sessionCredential && origin !== url) throw new Error('Browser session requires the dashboard origin');
      const workspaceCredential = dashboardCommand ? localDashboardReviewer : sessionCredential ?? bearer;
      const result = isHr
        ? await (hr ??= new HrRuns(directory, options.hrOpenAIKey)).command(workspaceCredential, body)
        : await executeTransportCommand(application, workspaceCredential, body);
      respond(response, result.ok ? 200 : httpStatusFor(result.error.code), result);
    } catch {
      respond(response, 400, transportFailure('invalid-input', 'Invalid HTTP request'));
    } finally { request.resume(); }
  }

  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', () => { server.off('error', reject); resolve(); });
    });
  } catch (error) { await application.close(); throw error; }
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('HTTP address unavailable');
  authority = `127.0.0.1:${address.port}`;
  const url = `http://${authority}`;
  origins.add(url);
  let closePromise: Promise<void> | undefined;
  return { url, close() {
    closePromise ??= (async () => {
      closing = true;
      enrollment?.close();
      const closed = new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      await Promise.allSettled([...pending]);
      server.closeAllConnections();
      await closed;
      await hr?.close();
      await application.close();
    })();
    return closePromise;
  } };
}
