import { existsSync, readdirSync } from 'node:fs';
import { defineConfig } from 'vite';
export default defineConfig({
  define: { __COURT_FILES__: JSON.stringify(existsSync('public/models/courts') ? readdirSync('public/models/courts') : []) },
  base: './',
  build: { outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 2000 },
  test: { include: ['tests/**/*.test.ts'] },
} as any);
