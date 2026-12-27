import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { buildConfig } from './src/build-config.generated.ts';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    outDir: 'dist',
    license: { fileName: 'LICENSES.view.md' },
    // Load the main UI upfront and defer the schema editor and diagrams until needed.
    chunkSizeWarningLimit: 2500,
  },
  server: {
    host: '127.0.0.1',
    port: buildConfig.devPort,
    strictPort: true,
    // In development, Vite serves the UI and proxies requests to Core running in Node, including `/api/stream`
    // (SSE).
    proxy: {
      '/api': {
        target: `http://127.0.0.1:${buildConfig.apiPort}`,
        configure(proxy) {
          // A Core restart can leave the browser connected to a dead SSE proxy.
          // Close the downstream stream so EventSource reconnects and refreshes missed events.
          proxy.on('proxyRes', (upstream, request, response) => {
            if (request.url === '/api/stream') upstream.once('aborted', () => response.destroy());
          });
        },
      },
    },
  },
  test: { pool: 'threads', environment: 'jsdom', setupFiles: ['./src/test/setup.ts'], unstubGlobals: true },
});
