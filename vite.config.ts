import { cpSync } from 'node:fs';
import { defineConfig } from 'vite';
import wasm from 'vite-plugin-wasm';

export default defineConfig({
  base: './',
  server: { host: '127.0.0.1', port: 5188, strictPort: true },
  preview: { host: '127.0.0.1', port: 4188, strictPort: true },
  build: { sourcemap: false, chunkSizeWarningLimit: 4000, target: 'es2022' },
  // Rapier ships as a real .wasm file, so the browser compiles it while it downloads.
  plugins: [wasm(), {
    // /lab compares the retargeted clips with their source animations; the dev server serves those from the
    // project folder, a build needs them copied next to the page.
    name: 'copy-animation-sources',
    closeBundle() { cpSync('tools/anim-src', 'dist/tools/anim-src', { recursive: true }); },
  }],
});
