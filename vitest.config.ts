import { defineConfig } from 'vitest/config';
// Git lifecycle tests launch many real subprocesses; allow bounded headroom on busy hosts.
export default defineConfig({ test: { testTimeout: 30_000, include: ['tests/**/*.test.ts'], exclude: ['tests/**/*.integration.test.ts'] } });
