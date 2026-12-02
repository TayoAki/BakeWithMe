import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// The host app serves this build at /forme/. Only the embedded entry is built; the stand-alone app is not shipped.
// Fonts and stock art keep their root-absolute /art/ paths, which the host also serves from this build.
export default defineConfig({
  base: '/forme/',
  // Shared packages are hoisted beside the host's React; keep every import on this app's own copy.
  resolve: { dedupe: ['react', 'react-dom'] },
  build: { rollupOptions: { input: { embed: resolve(import.meta.dirname, 'embed.html') } } },
});
