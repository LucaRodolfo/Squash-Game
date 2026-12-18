// Prepare a standalone Worker so static game deployments never replace the API.
import { mkdir, copyFile, writeFile } from 'node:fs/promises';
const root = '.cloudflare/feedback/.cloudflare/output/v1';
const worker = root + '/workers/default';
await mkdir(worker + '/bundle', { recursive: true });
await copyFile('feedback/worker.mjs', worker + '/bundle/index.mjs');
await writeFile(root + '/config.json', JSON.stringify({ producer: { name: 'bageled', version: '1.0.0' }, buildContext: { isPreview: false } }));
await writeFile(worker + '/worker.config.json', JSON.stringify({
  name: 'bageled-feedback', compatibilityDate: '2026-12-08',
  manifest: { type: 'partial', modules: {}, mainModule: 'index.mjs' },
  env: {
    DB: { type: 'd1', id: '01d80b67-be30-4f9d-bc40-86ba3db78784' },
    LIMIT: { type: 'rate-limit', namespace: '172914', simple: { limit: 5, period: 60 } },
  },
}));
