// O pacote de publicação gera central-page.js com export default do conteúdo de index.html.
import centralPage from './central-page.js';

const allowedOrigins = ['https://ct7-bx.github.io', 'https://bx-hen-central-visits.4rt949zpj8.workers.dev'];
const timezone = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit'
});

export default {
  async fetch(request, env) {
    const pathname = new URL(request.url).pathname;
    if (pathname === '/' || pathname === '/index.html') {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
      }
      return new Response(request.method === 'HEAD' ? null : centralPage, { headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-cache',
        'X-Content-Type-Options': 'nosniff'
      } });
    }
    const origin = request.headers.get('Origin');
    const allowed = allowedOrigins.includes(origin);
    const headers = {
      Vary: 'Origin',
      'Cache-Control': 'no-store',
      'Content-Type': 'application/json; charset=utf-8'
    };
    if (allowed) headers['Access-Control-Allow-Origin'] = origin;
    function reply(body, status = 200) {
      return new Response(JSON.stringify(body), { status, headers });
    }
    if (pathname !== '/visits') return reply({ error: 'not_found' }, 404);
    if (request.method !== 'GET' && request.method !== 'POST') return reply({ error: 'method' }, 405);
    if (request.method === 'POST' && (!allowed ||
        request.headers.get('Content-Type') !== 'text/plain;charset=UTF-8')) {
      return reply({ error: 'origin' }, 403);
    }
    const day = timezone.format(new Date());
    try {
      const row = request.method === 'POST'
        ? await env.VISITS.prepare(
            'INSERT INTO daily_visits(day, visits) VALUES (?, 1) ON CONFLICT(day) DO UPDATE SET visits = visits + 1 RETURNING visits'
          ).bind(day).first()
        : await env.VISITS.prepare('SELECT visits FROM daily_visits WHERE day = ?').bind(day).first();
      return reply({ day, visits: row ? row.visits : 0 });
    } catch {
      return reply({ error: 'unavailable' }, 503);
    }
  }
};
