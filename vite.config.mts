import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { createRequire } from 'node:module';

// Built after `tsc`, so this fingerprints the daemon code now on disk (see scripts/build-id.cjs).
const buildId = createRequire(import.meta.url)('./scripts/build-id.cjs');

export default defineConfig({
  root: 'src/ui',
  base: './',
  plugins: [react()],
  define: { __DAEMON_BUILD__: JSON.stringify(buildId(process.cwd())) },
  build: { outDir: '../../dist/ui', emptyOutDir: true, chunkSizeWarningLimit: 2000 },
});
