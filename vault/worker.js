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
    const path = new URL(request.url).pathname;
    if (path !== '/' && path !== '/unlock') return reply(404);
    if (request.headers.get('Origin') !== site) return reply(403);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (request.method !== 'POST') return reply(405);
    try {
      // This is the only reader endpoint. Never dispatch a reader-supplied action.
      if (path === '/unlock') {
        if (!request.headers.get('Content-Type')?.startsWith('application/json')) return reply(415);
        if (Number(request.headers.get('Content-Length')) > 4096) return reply(413);
        const input = await request.json().catch(() => null);
        if (!slug(input?.id) || !input.id || !validPassword(input.password)) return reply(400);
        const { status, data } = await env.VAULT.getByName('posts').unlock(input.id, input.password);
        return reply(status, data);
      }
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
const fields = `id, title, created, gid, original, archived, version,
  EXISTS(SELECT 1 FROM locks WHERE post = posts.id) AS locked`;
const validPassword = s => typeof s === 'string' && s.trim().length > 0 && s.length <= 256;
async function passwordHash(password, salt) {
  const bytes = new TextEncoder().encode(password.normalize('NFC'));
  const key = await crypto.subtle.importKey('raw', bytes, 'PBKDF2', false, ['deriveBits']);
  return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600000 }, key, 256);
}

export class Vault extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS posts (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, created TEXT NOT NULL,
      gid TEXT NOT NULL, original TEXT NOT NULL, archived INTEGER DEFAULT 0,
      version INTEGER DEFAULT 1, publishing INTEGER DEFAULT 0)`);
    this.sql.exec('CREATE TABLE IF NOT EXISTS parts (post TEXT, seq INTEGER, data BLOB, PRIMARY KEY(post, seq))');
    this.sql.exec(`CREATE TABLE IF NOT EXISTS locks (
      post TEXT PRIMARY KEY, salt BLOB NOT NULL, verifier BLOB NOT NULL,
      attempts INTEGER DEFAULT 0, resetAt INTEGER DEFAULT 0)`);
  }

  async unlock(id, password) {
    const sql = (q, ...v) => this.sql.exec(q, ...v);
    const denied = { status: 403 };
    // Reserve an attempt before awaiting PBKDF2 so simultaneous calls share the limit.
    const lock = sql(`SELECT salt, verifier, attempts, resetAt, version FROM locks
      JOIN posts ON posts.id = locks.post WHERE post = ? AND archived = 0`, id).toArray()[0];
    if (!lock) return denied;
    const now = Date.now(), expired = now >= lock.resetAt;
    if (!expired && lock.attempts >= 5) return { status: 429 };
    sql('UPDATE locks SET attempts = ?, resetAt = ? WHERE post = ?',
      expired ? 1 : lock.attempts + 1, expired ? now + 60000 : lock.resetAt, id);
    const candidate = await passwordHash(password, lock.salt);
    if (!crypto.subtle.timingSafeEqual(candidate, lock.verifier)) return denied;
    // A password change or withdrawal while verification was running revokes access.
    const current = sql(`SELECT 1 FROM posts JOIN locks ON posts.id = locks.post
      WHERE id = ? AND version = ? AND archived = 0`, id, lock.version).toArray();
    if (!current.length) return denied;
    sql('UPDATE locks SET attempts = 0, resetAt = 0 WHERE post = ?', id);
    return ok({ html: this.readBody(id) });
  }

  readBody(id) {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let body = '';
    for (const row of this.sql.exec('SELECT data FROM parts WHERE post = ? ORDER BY seq', id)) {
      body += decoder.decode(row.data, { stream: true });
    }
    return body + decoder.decode();
  }

  // Keep metadata and all image/body chunks in the same transaction.
  async applyAction(input) {
    let credentials;
    if (input.action === 'protect') {
      if (!validPassword(input.password)) return invalid;
      const salt = crypto.getRandomValues(new Uint8Array(16));
      credentials = { salt: salt.buffer, verifier: await passwordHash(input.password, salt) };
    }
    return this.ctx.storage.transactionSync(() => this.change(input, credentials));
  }

  change({ action, id, version, title, created, gid = '', original = '', html }, credentials) {
    const sql = (q, ...v) => this.sql.exec(q, ...v);
    if (action === 'list') return ok({ posts: sql(`SELECT ${fields} FROM posts ORDER BY created DESC, rowid DESC`).toArray() });
    const fresh = action === 'create';
    if (fresh) id = crypto.randomUUID();
    if (!slug(id) || !id) return invalid;
    const post = sql(`SELECT ${fields}, publishing FROM posts WHERE id = ?`, id).toArray()[0];
    if (!fresh && !post) return { status: 404 };
    if (action === 'get') return ok({ ...post, html: this.readBody(id) });
    if (!fresh && version !== post.version) return conflict;
    // Do not let a stale editor publish an archived or concurrently edited version.
    if (action === 'finish' || action === 'cancel') {
      if (!post.publishing || post.archived) return conflict;
      if (action === 'cancel') {
        sql('UPDATE posts SET publishing = 0 WHERE id = ?', id);
        return ok({ id });
      }
    } else if (post?.publishing > Date.now()) return conflict;

    if (action === 'protect' || action === 'unprotect') {
      if (post.archived) return conflict;
      if (credentials) {
        sql('INSERT OR REPLACE INTO locks (post, salt, verifier) VALUES (?, ?, ?)', id, credentials.salt, credentials.verifier);
      } else {
        sql('DELETE FROM locks WHERE post = ?', id);
      }
      sql('UPDATE posts SET version = version + 1, publishing = 0 WHERE id = ?', id);
      return ok({ id, version: version + 1 });
    }
    if (post?.locked && action !== 'edit') return conflict;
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
