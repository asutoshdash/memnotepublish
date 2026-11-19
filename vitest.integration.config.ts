import { defineConfig } from 'vitest/config';
// The W08 acceptance fixtures intentionally execute two 72-cell matrices and
// exercise real Git/SQLite persistence. Loaded CI and constrained developer
// hosts can exceed Vitest's 30-second default without any failed assertion.
export default defineConfig({ test: { testTimeout: 120_000, include: ['tests/**/*.integration.test.ts'] } });
