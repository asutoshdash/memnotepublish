import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { digest } from '../contracts/index.js';

/** Hash actual service executables and installed production dependency bytes.
 * The lockfile alone cannot detect a locally modified installed dependency.
 * Paths are part of the digest; additions/removals and lock changes invalidate it.
 */
export async function serviceCodeDigest(root = fileURLToPath(new URL('../../', import.meta.url)), serviceDirectory = import.meta.url.endsWith('.ts') ? 'src' : 'dist') {
  const files: string[] = [];
  async function collect(directory: string, service: boolean) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isSymbolicLink()) throw new Error('Symlink in frozen executable closure is unsupported');
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || (service && entry.name === 'dashboard')) continue;
        await collect(path, service);
      } else if (entry.isFile() && (!service || /\.(?:[cm]?js|tsx?)$/.test(entry.name) && !entry.name.endsWith('.d.ts'))) files.push(path);
    }
  }
  await collect(join(root, serviceDirectory), true);
  const lockPath = join(root, 'package-lock.json');
  const lock = JSON.parse(await readFile(lockPath, 'utf8')) as { packages: Record<string, { dev?: boolean; optional?: boolean }> };
  files.push(lockPath, join(root, 'package.json'));
  const dependencyPresence: Record<string, string> = {};
  for (const [path, dependency] of Object.entries(lock.packages)) {
    if (!path || dependency.dev) continue;
    if (!path.startsWith('node_modules/') || path.split('/').includes('..')) throw new Error('Unsupported dependency path in lockfile');
    try { await collect(join(root, path), false); dependencyPresence[path] = 'installed'; }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || !dependency.optional) throw error;
      dependencyPresence[path] = 'optional-not-installed';
    }
  }
  const entries = [];
  for (const path of [...new Set(files)].sort()) entries.push({ path: relative(root, path), sha256: createHash('sha256').update(await readFile(path)).digest('hex') });
  return digest({ node: process.version, platform: process.platform, architecture: process.arch, serviceDirectory, dependencyPresence, entries });
}
