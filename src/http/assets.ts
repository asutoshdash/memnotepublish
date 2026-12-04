import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

const mime: Record<string, string> = { js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', svg: 'image/svg+xml', png: 'image/png', webp: 'image/webp', ico: 'image/x-icon', woff2: 'font/woff2' };
export interface DashboardAsset { body: Buffer; contentType: string }

/** Snapshot only the public build entry and flat Vite assets, never arbitrary paths. */
export async function loadDashboard(directory: string, windowsEnrollment = false): Promise<ReadonlyMap<string, DashboardAsset>> {
  const root = await realpath(directory);
  const assets = new Map<string, DashboardAsset>();
  let total = 0;
  async function load(name: string, contentType: string) {
    const path = await realpath(join(root, name));
    const rel = relative(root, path);
    if (rel === '..' || rel.startsWith(`..${sep}`) || !(await stat(path)).isFile()) throw new Error('Invalid dashboard asset');
    const size = (await stat(path)).size;
    if (size > 5 * 1024 * 1024 || total + size > 20 * 1024 * 1024) throw new Error('Dashboard asset limit exceeded');
    const body = await readFile(path);
    total += body.byteLength;
    if (body.byteLength > 5 * 1024 * 1024 || total > 20 * 1024 * 1024) throw new Error('Dashboard asset limit exceeded');
    assets.set(`/${name}`, { body, contentType });
  }
  await load('index.html', 'text/html; charset=utf-8');
  const index = assets.get('/index.html')!;
  if (windowsEnrollment) {
    index.body = Buffer.from(index.body.toString('utf8').replace('</head>', '<meta name="memnote-enrollment" content="windows"></head>'));
  }
  assets.set('/', index);
  for (const entry of await readdir(join(root, 'assets'), { withFileTypes: true })) {
    if (!entry.isFile() || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9]+$/.test(entry.name)) continue;
    const contentType = mime[entry.name.split('.').at(-1)!];
    if (contentType) await load(`assets/${entry.name}`, contentType);
  }
  return assets;
}

export const dashboardHeaders = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Frame-Options': 'DENY',
};
