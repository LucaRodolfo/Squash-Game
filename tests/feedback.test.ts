import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error The standalone Worker is deployed as plain JavaScript.
import worker from '../feedback/worker.mjs';

const sample = { category: 'Bug', title: 'A shot', description: "Didn't bounce", version: '0.1.2', severity: 'Minor' };
function submit(data: object, { method = 'POST', origin = 'https://bageled.bageled.workers.dev', limited = false } = {}) {
  const body = method === 'POST' ? JSON.stringify(data) : undefined;
  const request = new Request('https://example.org/reports', {
    method, headers: { Origin: origin, 'Content-Type': 'application/json', 'Content-Length': String(body?.length ?? 0) }, body,
  });
  const bind = vi.fn(() => ({ run: async () => ({ success: true }) }));
  const DB = { prepare: vi.fn(() => ({ bind })) };
  const LIMIT = { limit: async () => ({ success: !limited }) };
  return { response: worker.fetch(request, { DB, LIMIT }) as Promise<Response>, bind, DB };
}

describe('feedback intake', () => {
  it('allows the Render game to preflight and send reports', async () => {
    const origin = 'https://bageled.onrender.com';
    const { response, DB } = submit(sample, { origin, method: 'OPTIONS' });
    const preflight = await response;
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('Access-Control-Allow-Origin')).toBe(origin);
    expect(DB.prepare).not.toHaveBeenCalled();
    expect((await submit(sample, { origin }).response).status).toBe(201);
  });
  it('accepts anonymous reports and stores the text as parameters', async () => {
    const { response, bind } = submit(sample);
    expect((await response).status).toBe(201);
    expect(bind).toHaveBeenCalledWith('Bug', sample.title, sample.description, 'Minor', sample.version, null, null);
  });
  it('rejects reads, unrelated origins, over-limit submissions and invalid fields before writing', async () => {
    for (const [data, options, status] of [
      [sample, { method: 'GET' }, 405], [sample, { origin: 'https://example.org' }, 403],
      [sample, { limited: true }, 429], [{ ...sample, title: '  ' }, {}, 400],
      [{ ...sample, description: 'x'.repeat(2501) }, {}, 400],
    ] as const) {
      const { response, DB } = submit(data, options);
      expect((await response).status).toBe(status);
      expect(DB.prepare).not.toHaveBeenCalled();
    }
  });
});
