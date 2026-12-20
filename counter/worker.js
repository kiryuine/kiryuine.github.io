import { DurableObject } from 'cloudflare:workers';

const origin = 'https://kiryuine.github.io';
const day = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);

export class Visits extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS counts (id INTEGER PRIMARY KEY, date TEXT, today INTEGER, total INTEGER)');
  }

  count(hit) {
    const date = day();
    if (hit) {
      return this.sql.exec(`INSERT INTO counts VALUES (1, ?, 1, 1)
        ON CONFLICT(id) DO UPDATE SET date = excluded.date,
        today = CASE WHEN date = excluded.date THEN today + 1 ELSE 1 END,
        total = total + 1 RETURNING date, today, total`, date).one();
    }
    const row = this.sql.exec('SELECT * FROM counts WHERE id = 1').toArray()[0];
    return { date, today: row?.date === date ? row.today : 0, total: row?.total ?? 0 };
  }
}

export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname !== '/') return new Response(null, { status: 404 });
    const hit = request.method === 'POST';
    if (!hit && request.method !== 'GET') return new Response(null, { status: 405 });
    if (hit && request.headers.get('Origin') !== origin) return new Response(null, { status: 403 });
    const counts = await env.VISITS.getByName('site').count(hit);
    return Response.json(counts, { headers: { 'Access-Control-Allow-Origin': origin, 'Cache-Control': 'no-store' } });
  }
};
