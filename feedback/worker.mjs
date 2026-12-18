const origins = new Set(['https://bageled.bageled.workers.dev', 'https://bageled.onrender.com', 'null']); // desktop uses file:
const valid = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin');
    if (new URL(request.url).pathname !== '/reports') return new Response(null, { status: 404 });
    if (!origins.has(origin) && !/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin)) {
      return new Response(null, { status: 403 });
    }
    const headers = {
      'Access-Control-Allow-Origin': origin, 'Vary': 'Origin', 'Cache-Control': 'no-store',
      'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type',
    };
    const reply = status => new Response(null, { status, headers });
    if (request.method === 'OPTIONS') return reply(204);
    if (request.method !== 'POST') return reply(405);
    if (request.headers.get('Content-Type') !== 'application/json') return reply(415);
    const bytes = Number(request.headers.get('Content-Length'));
    if (!bytes || bytes > 16384) return reply(413);
    try {
      const limit = await env.LIMIT.limit({ key: request.headers.get('CF-Connecting-IP') || 'unknown' });
      if (!limit.success) return reply(429);
      const data = await request.json().catch(() => null);
      if (!data || !['Bug', 'Suggestion', 'Feedback'].includes(data.category)
        || !valid(data.title, 100) || !valid(data.description, 2500)
        || !valid(data.version, 24) || !/^\d+\.\d+\.\d+$/.test(data.version)
        || (data.contact != null && !valid(data.contact, 150))
        || (data.diagnostics != null && !valid(data.diagnostics, 900))
        || (data.category === 'Bug' && !['Minor', 'Major', 'Game breaking'].includes(data.severity))) return reply(400);
      await env.DB.prepare(`INSERT INTO reports
        (category,title,description,severity,version,diagnostics,contact) VALUES (?,?,?,?,?,?,?)`)
        .bind(data.category, data.title.trim(), data.description.trim(),
          data.category === 'Bug' ? data.severity : null, data.version,
          data.diagnostics ?? null, data.contact?.trim() ?? null).run();
      return reply(201);
    } catch {
      return reply(503);
    }
  },
};
