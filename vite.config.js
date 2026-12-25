import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { defineConfig } from 'vite';

/** Strip the indentation from the copied catalogues; the sources stay diffable. */
function minifyData() {
  let dataDir;
  return {
    name: 'minify-data',
    apply: 'build',
    configResolved(config) { dataDir = resolve(config.root, config.build.outDir, 'data'); },
    async closeBundle() {
      const files = (await readdir(dataDir)).filter(file => file.endsWith('.json'));
      await Promise.all(files.map(async file => {
        const path = join(dataDir, file);
        await writeFile(path, JSON.stringify(JSON.parse(await readFile(path, 'utf8'))));
      }));
    },
  };
}

export default defineConfig({
  plugins: [minifyData()],

  // ─── Dev Server ────────────────────────────────────────────────────────────
  server: {
    proxy: {
      // Proxies /api/steam → Steam Community Market priceoverview endpoint.
      // Bypasses CORS (Steam blocks browser fetch; Vite runs server-side).
      // Production requires VITE_PRICE_API_BASE pointing to a serverless proxy.
      // See ADR-0008.
      '/api/steam': {
        target: 'https://steamcommunity.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/steam/, '/market/priceoverview'),
      },
      '/api/steam-search': {
        target: 'https://steamcommunity.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/steam-search/, '/market/search/render'),
      },
    },
  },

  // ─── Build ─────────────────────────────────────────────────────────────────
  build: {
    outDir: 'dist',
    sourcemap: true,
    rollupOptions: {
      input: ['index.html', 'changelog.html'],
      output: {
        // Translations change less often than app code, so cache them separately.
        manualChunks: id => (id.includes('/src/foundation/languages/') ? 'languages' : undefined),
      },
    },
  },

  // ─── Test (Vitest) ─────────────────────────────────────────────────────────
  // Vitest shares this config — no separate vitest.config.js needed. (ADR-0009)
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./tests/__mocks__/browser-apis.js'],
    include: ['tests/**/*.test.js'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      include: ['src/**/*.js'],
      exclude: ['src/main.js'],
    },
  },
});
