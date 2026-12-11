import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig({
  root: fileURLToPath(new URL('./src/dashboard', import.meta.url)),
  build: { outDir: fileURLToPath(new URL('./dist/dashboard', import.meta.url)), emptyOutDir: true },
  server: { host: '127.0.0.1', port: 5173, strictPort: true, proxy: { '/v1': { target: 'http://127.0.0.1:43123', changeOrigin: true,
    configure(proxy) {
      proxy.on('proxyReq', (outgoing, incoming) => {
        // Preserve the same-origin check for the local development dashboard.
        if (incoming.url === '/v1/dashboard/commands' && incoming.headers.host === '127.0.0.1:5173' &&
            incoming.headers.origin === 'http://127.0.0.1:5173') {
          outgoing.setHeader('Origin', 'http://127.0.0.1:43123');
        }
      });
    },
  } } },
});
