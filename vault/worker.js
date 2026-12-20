import { DurableObject } from 'cloudflare:workers';

const site = 'https://kiryuine.github.io';
const maxSize = 8 * 1024 * 1024;
const headers = {
  'Access-Control-Allow-Origin': site,
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Vary': 'Origin'
};
const reply = (status, body = {}) => Response.json(body, { status, headers });

// The login service validates the signed session. Only this fixed query crosses
// the service binding. No request body or private post is sent to GitHub.
async function authorize(auth, env) {
  if (!auth || !/^Bearer \S{1,512}$/.test(auth)) return 401;
  const r = await env.LOGIN.fetch('https://kiryuine-login.kiryuine.workers.dev/graphql', {
    method: 'POST', redirect: 'manual',
    headers: { Origin: site, Authorization: auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: 'query { viewer { login } }' })
  });
  if (r.status === 401) return 401;
  if (!r.ok) return 503;
  const result = await r.json();
  return !result.errors?.length && result.data?.viewer?.login === 'kiryuine' ? 200 : 503;
}

export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname !== '/') return reply(404);
    if (request.headers.get('Origin') !== site) return reply(403);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (request.method !== 'POST') return reply(405);
    try {
      const status = await authorize(request.headers.get('Authorization'), env);
      if (status !== 200) return reply(status);
      if (Number(request.headers.get('Content-Length')) > maxSize * 2) return reply(413);
      const input = await request.json().catch(() => null);
      if (!input || typeof input.action !== 'string') return reply(400);
      const { status: code, data } = await env.VAULT.getByName('posts').applyAction(input);
      return reply(code, data);
    } catch {
      return reply(503);
    }
  }
};

const ok = data => ({ status: 200, data });
const invalid = { status: 400 };
const conflict = { status: 409 };
const slug = s => typeof s === 'string' && /^[a-z0-9-]{0,80}$/.test(s);
const fields = 'id, title, created, gid, original, archived, version';

export class Vault extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS posts (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, created TEXT NOT NULL,
      gid TEXT NOT NULL, original TEXT NOT NULL, archived INTEGER DEFAULT 0,
      version INTEGER DEFAULT 1, publishing INTEGER DEFAULT 0)`);
    this.sql.exec('CREATE TABLE IF NOT EXISTS parts (post TEXT, seq INTEGER, data BLOB, PRIMARY KEY(post, seq))');
  }

  // Keep metadata and all image/body chunks in the same transaction.
  applyAction(input) {
    return this.ctx.storage.transactionSync(() => this.change(input));
  }

  change({ action, id, version, title, created, gid = '', original = '', html }) {
    const sql = (q, ...v) => this.sql.exec(q, ...v);
    if (action === 'list') return ok({ posts: sql(`SELECT ${fields} FROM posts ORDER BY created DESC, rowid DESC`).toArray() });
    const fresh = action === 'create';
    if (fresh) id = crypto.randomUUID();
    if (!slug(id) || !id) return invalid;
    const post = sql(`SELECT ${fields}, publishing FROM posts WHERE id = ?`, id).toArray()[0];
    if (!fresh && !post) return { status: 404 };
    if (action === 'get') {
      const decoder = new TextDecoder('utf-8', { fatal: true });
      let body = '';
      for (const row of sql('SELECT data FROM parts WHERE post = ? ORDER BY seq', id)) {
        body += decoder.decode(row.data, { stream: true });
      }
      return ok({ ...post, html: body + decoder.decode() });
    }
    if (!fresh && version !== post.version) return conflict;
    // Do not let a stale editor publish an archived or concurrently edited version.
    if (action === 'finish' || action === 'cancel') {
      if (!post.publishing || post.archived) return conflict;
      if (action === 'cancel') {
        sql('UPDATE posts SET publishing = 0 WHERE id = ?', id);
        return ok({ id });
      }
    } else if (post?.publishing > Date.now()) return conflict;

    if (action === 'delete' || action === 'finish') {
      if (action === 'delete' && !post.archived) return conflict;
      sql('DELETE FROM parts WHERE post = ?', id);
      sql('DELETE FROM posts WHERE id = ?', id);
      return ok({ id });
    }
    if (action === 'archive' || action === 'restore') {
      if (!!post.archived === (action === 'archive')) return conflict;
      sql('UPDATE posts SET archived = ?, version = version + 1, publishing = 0 WHERE id = ?', action === 'archive' ? 1 : 0, id);
      return ok({ id });
    }
    if (post?.archived) return conflict;
    if (action === 'begin') {
      sql('UPDATE posts SET publishing = ?, version = version + 1 WHERE id = ?', Date.now() + 120000, id);
      return ok({ id, version: version + 1 });
    }
    if (!fresh && action !== 'edit') return invalid;
    if (typeof title !== 'string' || !title.trim() || title.length > 100 || typeof html !== 'string') return invalid;
    const bytes = new TextEncoder().encode(html);
    if (bytes.length > maxSize) return { status: 413 };
    if (fresh) {
      if (typeof created !== 'string' || !/^\d{4}-\d\d-\d\d(T\d\d:\d\d)?$/.test(created) || !slug(gid) || !slug(original)) return invalid;
      sql('INSERT INTO posts (id, title, created, gid, original) VALUES (?, ?, ?, ?, ?)', id, title, created, gid, original);
    } else {
      sql('UPDATE posts SET title = ?, version = version + 1, publishing = 0 WHERE id = ?', title, id);
      sql('DELETE FROM parts WHERE post = ?', id);
    }
    const size = 256 * 1024;
    for (let i = 0; i < bytes.length; i += size) {
      sql('INSERT INTO parts VALUES (?, ?, ?)', id, i / size, bytes.slice(i, i + size).buffer);
    }
    return ok({ id, version: fresh ? 1 : version + 1 });
  }
}
