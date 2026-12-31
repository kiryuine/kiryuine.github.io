// 글쓴이 기기에서만 불러오는 코드: 로그인, 저장소 읽기·쓰기, 글쓰기, 목차, 보관함, 지난 판.
import { tocMoves } from './toc-drag.js';
import { groupTree } from './groups.js';
import { card, cardPath, shown } from './card.js';

const release = new URL(import.meta.url).search;
const { $, el, main, state, withIcon, postOptions, publicPosts, safeHref, clean, toHTML, plain, setBody, outline, toast, ask, setSite, message, route, refresh, vaultURL } = await import('./app.js' + release);

const REPO = { owner: 'kiryuine', name: 'kiryuine.github.io', branch: 'main' };
const KEY = 'kd_auth';
const pending = new Map(); // Unsaved edits to private posts live in this tab only.
const SITE = 'data/site.json';
const SERVER = (document.querySelector('meta[name=kd-server]')?.content || '').replace(/\/$/, '');   // 로그인 서버 (Cloudflare)
const docPath = (id) => `data/docs/${id}.html`;
const today = () => new Date().toLocaleDateString('sv');        // YYYY-MM-DD (이 기기의 날짜)
const when = (iso) => new Date(iso).toLocaleString('sv').slice(0, 16);   // YYYY-MM-DD HH:mm (이 기기의 시각)
const stamp = () => when(Date.now()).replace(' ', 'T');         // YYYY-MM-DDTHH:mm: 글을 처음 올린 때(created)
const newId = (p) => p + Date.now().toString(36);

document.head.append(el('link', { rel: 'stylesheet', href: 'admin.css' + release }));

/* ── 저장소: 읽기도 쓰기도 로그인 서버를 거쳐 GitHub에 가요. 저장 1번 = 커밋 1개 ── */

const fail = (code, userMessage) => Object.assign(new Error(code), { code, userMessage });

/* ── 로그인: 비밀번호는 로그인 서버가 확인하고, 맞으면 30일짜리 로그인 표를 줘요 ── */

try { localStorage.removeItem('kd_token'); } catch { /* 옛 방식의 토큰은 지워요 */ }
const auth = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };
const forget = () => { pending.clear(); try { localStorage.removeItem(KEY); } catch { /* 저장소를 못 쓰는 브라우저 */ } };
export const on = () => { const a = auth(); return !!a?.t && a.e > Date.now(); };

function checkSession() {
  if (on()) return;
  pending.clear();
  const locked = $('.protected-post.admin-view', main);
  if (!locked && !/^#\/(private|pe|box|new|e|toc|projects|h)(\/|$)/.test(location.hash)) return;
  for (const d of document.querySelectorAll('dialog[open]')) d.dispatchEvent(new Event('cancel', { cancelable: true }));
  main.replaceChildren();
  document.title = 'kiryuine';
  if (locked) return route();
  location.replace('#/login');
}
addEventListener('storage', e => {
  if (e.key && e.key !== KEY) return;
  checkSession();
  if (!on()) refreshAll();
});
addEventListener('pageshow', e => { if (e.persisted) checkSession(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkSession(); });
setInterval(checkSession, 30000);
function token() {
  if (!on()) { forget(); throw fail('auth', '로그인이 풀렸어요. 다시 로그인해 주세요.'); }
  return auth().t;
}

async function login(password) {
  let r;
  try { r = await fetch(SERVER + '/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) }); }
  catch { throw fail('net', 'Unable to connect. Please try again.'); }
  const j = await r.json().catch(() => ({}));
  if (r.ok && j.session) { localStorage.setItem(KEY, JSON.stringify({ t: j.session, e: j.exp })); return; }
  if (j.error === 'locked') throw fail('locked', `Too many attempts. Try again in ${j.minutes} min.`);
  if (j.error === 'wrong') throw fail('wrong', j.left > 0 ? `Incorrect password. Attempts remaining: ${j.left}.` : 'Incorrect password. One attempt left.');
  throw fail('http', `Login failed (${r.status}). Please try again.`);
}

export async function logout() {
  forget();
  main.replaceChildren();
  document.title = 'kiryuine';
  toast('Logged out.');
  await refreshAll();
  const was = location.hash;
  location.replace('#/');
  if (was === '#/') route();
}

async function gql(query, variables, optional = []) {
  let r;
  try {
    r = await fetch(SERVER + '/graphql', { method: 'POST', headers: { Authorization: `Bearer ${token()}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ query, variables }) });
  } catch { throw fail('net', '연결하지 못했어요. 잠시 뒤 다시 해 주세요.'); }
  if (r.status === 401) { forget(); throw fail('auth', '로그인이 풀렸어요. 다시 로그인해 주세요.'); }
  if (r.status === 503) throw fail('token', 'GitHub 출입증이 끝났어요. 로그인 서버에 새 출입증을 넣어야 해요.');
  const j = await r.json().catch(() => null);
  if (!r.ok || !j) throw fail('http', `GitHub가 답하지 않았어요(${r.status}). 잠시 뒤 다시 해 주세요.`);
  // GitHub는 없는 미리보기 카드를 null과 NOT_FOUND로 함께 돌려줘요.
  const errors = j.errors?.filter(e => !(e.type === 'NOT_FOUND' && optional.includes(e.path?.join('.'))));
  const type = errors?.[0]?.type;
  if (type === 'STALE_DATA') throw fail('stale', '그새 저장소가 바뀌었어요. 한 번 더 저장해 주세요.');
  if (type === 'FORBIDDEN') throw fail('forbidden', '저장할 권한이 없어요. GitHub 출입증에 이 저장소의 Contents 읽기·쓰기 권한이 있는지 확인해 주세요.');
  if (errors?.length) throw fail('gql', `GitHub가 거절했어요: ${errors[0].message}`);
  return j.data;
}

async function read(paths, { oidOnly = false } = {}) {   // 삭제할 때는 본문을 받지 않고 파일 유무와 버전만 확인해요
  const vars = { o: REPO.owner, n: REPO.name, b: `refs/heads/${REPO.branch}` };
  paths.forEach((p, i) => { vars['p' + i] = p; });
  const fields = oidOnly ? 'oid' : 'oid object{... on Blob{text isTruncated}}';
  const q = `query($o:String!,$n:String!,$b:String!${paths.map((_, i) => `,$p${i}:String!`).join('')}){repository(owner:$o,name:$n){ref(qualifiedName:$b){target{... on Commit{oid ${paths.map((_, i) => `f${i}:file(path:$p${i}){${fields}}`).join(' ')}}}}}}`;
  const optional = paths.flatMap((path, i) => oidOnly || path.startsWith('d/') ? ['repository.ref.target.f' + i] : []);
  const t = (await gql(q, vars, optional)).repository?.ref?.target;
  if (!t) throw fail('repo', '저장소를 읽지 못했어요.');
  const files = paths.map((_, i) => {
    const f = t['f' + i];
    if (!f) return null;
    if (oidOnly) return { oid: f.oid };
    if (f.object?.isTruncated || f.object?.text == null) throw fail('big', '파일이 너무 커서 읽지 못했어요.');
    return { oid: f.oid, text: f.object.text };
  });
  return { head: t.oid, files, got: new Map(paths.map((p, i) => [p, files[i]])) };   // got: 길로 찾기 (카드가 씀)
}

const b64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };

async function commit(headline, adds, dels, head) {
  const input = {
    branch: { repositoryNameWithOwner: `${REPO.owner}/${REPO.name}`, branchName: REPO.branch },
    message: { headline },
    expectedHeadOid: head,
    fileChanges: { additions: adds.map((a) => ({ path: a.path, contents: a.b64 ?? b64(new TextEncoder().encode(a.text)) })), deletions: dels.map((path) => ({ path })) },
  };
  const saved = await gql('mutation($i:CreateCommitOnBranchInput!){createCommitOnBranch(input:$i){commit{oid}}}', { i: input });
  if (!saved?.createCommitOnBranch?.commit?.oid) throw fail('commit', 'GitHub에 저장됐는지 확인하지 못했어요.');
}

const parseSite = (f) => (f ? JSON.parse(f.text) : { groups: [], docs: {} });
const siteFile = (site) => ({ path: SITE, text: JSON.stringify(site, null, 1) + '\n' });

export async function readSite() { return parseSite((await read([SITE])).files[0]); }
export async function readDoc(id) {
  const file = (await read([docPath(id)])).files[0];
  return { html: file?.text, version: file?.oid };
}

const PAST = 30;                                 // 지난 판은 최근 것부터 30개까지
async function readPast(id) {                    // 이 글 본문을 바꾼 커밋들, 최신부터
  const q = `query($o:String!,$n:String!,$b:String!,$p:String!){repository(owner:$o,name:$n){ref(qualifiedName:$b){target{... on Commit{history(first:${PAST},path:$p){nodes{oid committedDate messageHeadline}}}}}}}`;
  const nodes = (await gql(q, { o: REPO.owner, n: REPO.name, b: `refs/heads/${REPO.branch}`, p: docPath(id) })).repository?.ref?.target?.history?.nodes;
  if (!nodes) throw fail('repo', '저장소를 읽지 못했어요.');
  return nodes;
}
async function readAt(oid, id) {                 // 그 커밋 때의 본문. 그때 파일이 없었으면 null
  const q = 'query($o:String!,$n:String!,$x:String!){repository(owner:$o,name:$n){object(expression:$x){... on Blob{text isTruncated}}}}';
  const f = (await gql(q, { o: REPO.owner, n: REPO.name, x: `${oid}:${docPath(id)}` })).repository?.object;
  if (f && (f.isTruncated || f.text == null)) throw fail('big', '파일이 너무 커서 읽지 못했어요.');
  return f ? f.text : null;
}

/* ── 링크 미리보기 카드(card.js): 방문자에게 보이는 글마다 d/<id>/index.html. 보이는 글이 바뀌는 저장마다 같은 커밋에서 쓰고 지워요 ── */

async function cards(r, before, after, texts = {}) {   // r: 이번 저장이 읽은 것, before: 저장소의 목차, after: 올릴 목차, texts: 이번에 바꾸는 본문 { id: html }
  const ids = [...new Set([...Object.keys(before.docs), ...Object.keys(after.docs)])];
  const hit = ids.filter((id) => id in texts || shown(before, id) !== shown(after, id) || before.docs[id]?.title !== after.docs[id]?.title);   // 지운 글도 제목이 없어져서 여기 들어와요
  const put = hit.filter((id) => shown(after, id)), drop = hit.filter((id) => !shown(after, id));
  const need = [...put.filter((id) => !after.docs[id].locked && !(id in texts)).map(docPath), ...drop.filter(id => before.docs[id]).map(cardPath)].filter((p) => !r.got.has(p));
  if (need.length) {                             // 미리 읽지 않은 것만 더 읽어요. 그새 저장소가 바뀌었으면 다시 저장하게 해요
    const more = await read(need);
    if (more.head !== r.head) throw fail('stale', '그새 저장소가 바뀌었어요. 한 번 더 저장해 주세요.');
    more.got.forEach((f, p) => r.got.set(p, f));
  }
  return {
    adds: put.map((id) => ({ path: cardPath(id), text: card(location.origin, id, after.docs[id].title, after.docs[id].locked ? '' : texts[id] ?? r.got.get(docPath(id))?.text ?? '') })),
    dels: drop.filter((id) => r.got.get(cardPath(id))).map(cardPath),   // 숨기거나 지운 글: 카드가 있을 때만. 없는 파일을 지우려 하면 GitHub가 커밋을 통째로 거절해요
  };
}

const recent = new Map();                       // 방금 올린 사진: 사이트에 배포되기 전에도 이 기기에서는 보이게
const uploaded = new Set();                     // 이번에 이미 올린 사진은 다시 올리지 않아요
export function patchImages(root) { for (const i of root.querySelectorAll('img')) { const d = recent.get(i.getAttribute('src')); if (d) i.src = d; } }

async function run(work, done) {                // 저장 동작 공통: 실패하면 알리고, 성공하면 한마디
  try { await work(); if (done) toast(done); return true; }
  catch (e) { toast(e.userMessage || '하지 못했어요. 잠시 뒤 다시 해 주세요.'); if (e.code === 'auth') location.hash = '#/login'; return false; }
}

// Private content never enters state.site, public search, preview cards or commit messages.
async function vault(action, fields = {}) {
  const session = token();
  let res;
  try {
    res = await fetch(vaultURL, {
      method: 'POST', cache: 'no-store', referrerPolicy: 'no-referrer', redirect: 'error',
      headers: { Authorization: `Bearer ${session}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, ...fields })
    });
  } catch { throw fail('net', '비공개 저장소에 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요.'); }
  if (auth()?.t !== session || !on()) throw fail('auth', '로그인이 바뀌었어요.');
  if (res.status === 401) { forget(); checkSession(); throw fail('auth', '다시 로그인해 주세요.'); }
  if (res.status === 404) throw fail('gone', '글을 찾을 수 없어요.');
  if (res.status === 409) throw fail('stale', '다른 곳에서 변경된 글이에요. 새로고침한 뒤 확인해 주세요.');
  if (res.status === 413) throw fail('big', '비공개 글과 잠금 글은 사진을 포함해 8MB까지 저장할 수 있어요.');
  if (!res.ok) throw fail('private', '비공개 저장소가 응답하지 않아요. 다시 시도해 주세요.');
  return res.json();
}

const ref = ({ id, version }) => ({ id, version });
const privatePath = id => `#/private/${id}`;

export async function readLocked(id) {
  const post = await vault('get', { id });
  return { html: post.locked && !post.archived ? post.html : null, version: post.version };
}

export function changePassword(id) {
  if (pending.has(id)) return toast('Save or discard your edits before changing the password.');
  const at = location.hash;
  return run(async () => {
    const post = await vault('get', { id });
    if (!post.locked || location.hash !== at) return;
    const choice = await publicationDialog();
    if (!choice || location.hash !== at) return;
    await vault('protect', { ...ref(post), password: choice.password });
    toast('Post password changed.');
  });
}

async function withdrawLocked(id) {
  const post = await vault('get', { id });
  const copy = post.locked ? await vault('unprotect', ref(post)) : ref(post);
  // Revoke first. If a public update fails, the old URL still cannot open the body.
  try {
    const r = await read([SITE, cardPath(id)]);
    const site = parseSite(r.files[0]);
    if (site.docs[id]?.locked) {
      delete site.docs[id];
      for (const g of site.groups) g.docs = g.docs.filter(k => k !== id);
      await commit('Unlist locked post', [siteFile(site)], r.files[1] ? [cardPath(id)] : [], r.head);
    }
    setSite(site);
  } catch (e) {
    throw fail(e.code, '본문은 비공개로 바뀌었어요. 공개 목록에서 제목을 지우려면 Make private을 다시 눌러 주세요.');
  }
  return copy;
}

// Keep images with the private copy. Only remove generated files exclusive to this post.
async function privateCopy(html, site, id, head) {
  const frag = clean(html, { draft: true });
  const images = new Set();
  for (const img of frag.querySelectorAll('img')) {
    const src = img.getAttribute('src');
    if (!src.startsWith('img/')) continue;
    let data = recent.get(src);
    if (!data) {
      const res = await fetch(src, { cache: 'no-cache' });
      const mime = res.headers.get('content-type')?.split(';')[0];
      if (!res.ok || !['image/jpeg', 'image/png', 'image/gif'].includes(mime)) throw fail('image', '사진을 가져오지 못했어요. 공개 글은 그대로 두었어요.');
      data = `data:${mime};base64,${b64(new Uint8Array(await res.arrayBuffer()))}`;
    }
    img.setAttribute('src', data);
    if (/^img\/[0-9a-f]{16}\.(jpg|png|gif)$/.test(src)) images.add(src);
  }
  if (images.size) {
    const others = Object.keys(site.docs).filter(k => k !== id && !site.docs[k].link && !site.docs[k].locked);
    for (let i = 0; i < others.length && images.size; i += 20) {
      const r = await read(others.slice(i, i + 20).map(docPath));
      if (r.head !== head) throw fail('stale', '그새 글이 바뀌었어요. 다시 시도해 주세요.');
      for (const src of images) if (r.files.some(f => !f || f.text.includes(src))) images.delete(src);
    }
  }
  return { html: toHTML(frag), images: [...images] };
}

async function withdrawPublic(id) {
  const r = await read([SITE, docPath(id), cardPath(id)]);
  const site = parseSite(r.files[0]), d = site.docs[id];
  if (!d || d.link || d.locked || !r.files[1]) throw fail('gone', '공개 글을 찾을 수 없어요.');
  const gid = site.groups.find(g => g.docs.includes(id))?.id;
  const { html, images } = await privateCopy(r.files[1].text, site, id, r.head);
  const copy = await vault('create', { title: d.title, html, created: d.created || d.updated, gid, original: id });
  delete site.docs[id];
  for (const g of site.groups) g.docs = g.docs.filter(k => k !== id);
  const remove = [docPath(id), ...images];
  if (r.files[2]) remove.push(cardPath(id));
  try { await commit('Move post off the public site', [siteFile(site)], remove, r.head); }
  catch (e) {
    throw fail(e.code, '비공개 사본은 저장했지만 공개 글 삭제를 확인하지 못했어요. 공개 상태를 확인해 주세요.');
  }
  for (const src of images) { recent.delete(src); uploaded.delete(src); }
  setBody(id, '');
  setSite(site);
  return copy;
}

export async function unpublish(id, { archive = false, locked = state.site.docs[id]?.locked } = {}) {
  if (locked && pending.has(id)) return toast('Save or discard your edits first.');
  const at = location.hash;
  const action = archive ? 'Archive' : 'Make private';
  const question = archive ? 'Archive this post? You can restore it as private.' : 'Make this post private?';
  const prompt = question + (locked
    ? ' Password access will stop and the title will leave the public list.'
    : ' Earlier versions remain in GitHub history, caches and saved copies. Shared images stay public.');
  if (!await ask(prompt, action, 'Cancel') || location.hash !== at) return;

  let next;
  await run(async () => {
    const copy = locked ? await withdrawLocked(id) : await withdrawPublic(id);
    next = privatePath(copy.id);
    if (archive) {
      // Keep the private copy recoverable if the final archive request fails.
      try { await vault('archive', ref(copy)); }
      catch (e) {
        throw fail(e.code, '공개 목록에서 내렸지만 보관 여부를 확인하지 못했어요. Archive와 Private을 확인해 주세요.');
      }
      next = '#/box';
    }
  }, (archive ? 'Archived.' : 'Moved to Private.') + ' The public site may take a few minutes to update.');
  // Once unlisted, reopen the saved copy even if the archive request was interrupted.
  if (next && on() && location.hash === at) {
    if (at === next) route();
    else location.replace(next);
  }
}

/* ── 삭제: 메뉴에서 모아 저장하거나 글 화면에서 하나씩 삭제해요. ── */

const stalePost = () => fail('stale', 'The post or menu changed. Reload and check it before deleting.');
const confirmDelete = (title, detail, label = 'Delete') => ask(detail, label, 'Cancel', `Delete “${title}”?`);
const historyNotice = 'GitHub keeps earlier versions. Public images stay online.';
function detach(site, ids) {
  for (const group of site.groups) group.docs = group.docs.filter(id => !ids.has(id));
  for (const id of ids) delete site.docs[id];
}

// The vault accepts only archived posts. Its archive action increments the version
// by one and returns just the ID. Any intervening edit makes the delete fail.
async function deletePrivate(post) {
  const target = ref(post);
  if (!post.archived) {
    await vault('archive', target);
    target.version++;
  }
  try { await vault('delete', target); }
  catch (e) { throw fail(e.code, 'Deletion could not be confirmed. Check Archived before trying again.'); }
  pending.delete(post.id);
}

async function saveListing(site, head, removed, headline) {
  const paths = new Map(), locked = [];
  for (const [id, post] of removed) {
    if (!/^[a-z0-9-]+$/.test(id)) throw stalePost();
    if (post.locked) locked.push(post);
    else paths.set(docPath(id), post.version);
    paths.set(cardPath(id), null);
  }
  const files = [], names = [...paths.keys()];
  for (let i = 0; i < names.length; i += 40) {
    const batch = await read(names.slice(i, i + 40), { oidOnly: true });
    if (batch.head !== head) throw stalePost();
    for (const [path, file] of batch.got) {
      const expected = paths.get(path);
      if (expected && file?.oid !== expected) throw stalePost();
      if (file) files.push(path);
    }
  }

  // Revoke password access first, but keep recoverable copies until GitHub confirms the change.
  try {
    for (const post of locked) {
      if (post.revoked) continue;
      const copy = await vault('unprotect', ref(post));
      post.version = copy.version;
      post.revoked = true;
    }
    await commit(headline, [siteFile(site)], files, head);
  } catch (e) {
    if (!locked.some(post => post.revoked)) throw e;
    throw fail(e.code, 'Save incomplete. Some locked posts may now be in Private. Reload and check before retrying.');
  }
  for (const id of removed.keys()) setBody(id, '');
  setSite(site);
  let notice;
  for (const post of locked) {
    try { await deletePrivate(post); }
    catch { notice = 'Menu saved. Check Private and Archived for locked posts that could not be deleted.'; }
  }
  return notice;
}

export async function deletePost(id, doc, version) {
  const at = location.hash;
  if (pending.has(id)) return toast('Save or discard your edits before deleting.');
  if (!version || doc.link) return toast('Reload the post before deleting it.');
  const detail = 'This deletes the post from all categories. You cannot restore it from Archive. ' + (doc.locked
    ? 'Password access will stop and its private images will be deleted.' : historyNotice);
  if (!await confirmDelete(doc.title, detail) || location.hash !== at || !on()) return;
  await run(async () => {
    const r = await read([SITE]), site = parseSite(r.files[0]);
    const current = site.docs[id];
    if (!current || current.link || current.title !== doc.title || !!current.locked !== !!doc.locked || !!current.hidden !== !!doc.hidden) throw stalePost();
    if (location.hash !== at || !on()) return;
    detach(site, new Set([id]));
    const removed = new Map([[id, { id, locked: current.locked, version }]]);
    const notice = await saveListing(site, r.head, removed, 'Delete post');
    toast(notice || 'Post deleted. The public site may take a few minutes to update.');
    if (location.hash === at) location.replace(doc.hidden ? '#/box' : '#/all');
  });
}

/* ── 이 기기 안 임시 보관 (쓰던 글) ──
   칸 이름: 고치던 글은 글 id, 새 글은 글마다 'new:<번호>' (글 id에는 ':'이 없어서 안 겹쳐요). 예전의 한 칸짜리 'new'도 새 글 하나로 쳐요 */

const drafts = (() => {
  let p;
  const open = () => p || (p = new Promise((res, rej) => {
    const r = indexedDB.open('kd', 1); r.onupgradeneeded = () => r.result.createObjectStore('drafts'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    setTimeout(() => rej(new Error('timeout')), 3000);   // Safari가 가끔 답 없이 멈춰요: 기다리다 화면이 안 뜨지 않게
  }));
  const done = (q) => new Promise((res, rej) => { q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
  const tx = async (mode, fn) => {               // 끝까지 들어가야(complete) 된 거예요: 용량이 모자라면 요청은 성공해도 나중에 취소돼요
    const t = (await open()).transaction('drafts', mode);
    const end = new Promise((res, rej) => { t.oncomplete = res; t.onabort = t.onerror = () => rej(t.error || new Error('abort')); });
    return (await Promise.all([fn(t.objectStore('drafts')), end]))[0];
  };
  return {
    get: (k) => tx('readonly', (s) => done(s.get(k))).catch(() => null),
    set: (k, v) => tx('readwrite', (s) => done(s.put(v, k))),
    del: (k) => tx('readwrite', (s) => done(s.delete(k))).catch(() => {}),
    all: () => tx('readonly', (s) => Promise.all([done(s.getAllKeys()), done(s.getAll())])).then(([ks, vs]) => ks.map((k, i) => [k, vs[i]])).catch(() => []),   // [칸 이름, 글]. 한 번에 읽어서 짝이 어긋나지 않아요
  };
})();
const isNew = (k) => /^new(:[a-z0-9]+)?$/.test(k);
const newSlot = () => 'new:' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);   // 두 탭에서 한꺼번에 열어도 안 겹치게
const unsent = async () => (await drafts.all()).filter(([k, d]) => isNew(k) && (d?.title || d?.html));   // 아직 올리지 않은 새 글. 빈 칸은 빼요

/* ── 화면 갈래 ── */

let active = null;                              // 지금 열린 관리 화면이 치워야 할 것
export async function leave() { const a = active; active = null; document.body.classList.remove('editing'); if (a) await a(); }

export async function show(kind, id, sub) {
  const at = location.hash;
  await leave();                                 // 임시 보관을 기다리는 사이 다른 화면으로 갔으면 그리지 않아요
  if (location.hash !== at) return;
  if (kind === 'login') return loginPage();
  if (!on()) { location.replace('#/login'); return; }
  document.title = 'kiryuine';
  scrollTo(0, 0);
  if (state.site.docs[id]?.locked && (kind === 'e' || kind === 'h')) {
    return location.replace(`#/${kind === 'e' ? 'pe' : 'd'}/${id}`);
  }
  if (kind === 'pe' || (kind === 'private' && id)) {
    message('Loading…');
    const post = await vault('get', { id });
    if (!on() || location.hash !== at) return;
    if (kind === 'pe' && !post.archived) return editor(id, post.gid, null, post);
    if (post.locked && state.site.docs[id]?.locked) return location.replace('#/d/' + id);
    return privatePost(post);
  }
  if (kind === 'new') return editor(null, id, sub);
  if ((kind === 'e' || kind === 'h') && state.site.docs[id]?.link) return location.replace('#/projects');
  if (kind === 'e') return editor(id);
  if (kind === 'projects') return projects.screen();
  if (kind === 'toc') return id === 'projects' ? location.replace('#/projects') : tocScreen();
  if (kind === 'h') return pastScreen(id);
  return box(kind, id);
}

const page = (...kids) => {
  const p = el('section', { class: 'page' }, ...kids);
  main.replaceChildren(p);
  const heading = $('h1', p);
  if (heading) document.title = `${heading.textContent} · kiryuine`;
  return p;
};
const button = (label, fn, cls = 'btn') => { const b = el('button', { type: 'button', class: cls }, label); b.addEventListener('click', fn); return b; };

/* ── 로그인 화면 ── */

function loginPage() {
  if (on()) return location.replace('#/');
  const pw = el('input', { type: 'password', name: 'password', autocomplete: 'current-password' });
  const ok = el('button', { class: 'btn pri' }, 'Log in');
  const form = el('form', { class: 'form' }, el('input', { type: 'text', name: 'username', autocomplete: 'username', value: REPO.owner, hidden: true }),
    el('label', { class: 'field' }, el('span', {}, 'Password'), pw), ok);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!pw.value) return pw.focus();
    if (!SERVER) return toast('로그인 준비가 아직 끝나지 않았어요.');
    ok.disabled = true; ok.textContent = 'Checking…';
    try {
      await login(pw.value);
      toast('Logged in.');
      await refreshAll();
      location.replace('#/');
    } catch (err) {
      toast(err.userMessage || 'Unable to log in.');
      pw.select();
    } finally { ok.disabled = false; ok.textContent = 'Log in'; }
  });
  page(el('h1', {}, 'Log in'), el('p', { class: 'note' }, 'Log in to write and edit posts.'), form);
  pw.focus();
}
const refreshAll = () => refresh().catch(() => {});

/* ── 글쓰기 · 편집 ── */

const DIM_ON = '#6E6E73';                       // 흐리게: 저장하면 이 색만 흐린 글씨(span.dim)가 돼요
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function pasted(html) {                         // 붙여 넣은 서식은 clean()으로 정리해요. 문단을 감싼 줄 안 요소(구글 문서의 <b>, 이름에 -가 든 요소)는 먼저 벗겨요
  html = html.replace(/<[^>]+>/g, (tag) => tag.replace(/([\s/])(on[a-z]+\s*=)/gi, '$1data-$2'));   // onclick 같은 속성은 읽기만 해도 보안 정책(CSP) 경고가 떠서 이름을 바꿔 둬요. 어차피 clean()이 버려요
  const body = new DOMParser().parseFromString(html, 'text/html').body;
  for (const n of body.querySelectorAll('a,b,strong,i,em,u,span,font,:not(:defined)')) if (n.querySelector('p,div,h1,h2,h3,h4,h5,h6,ul,ol,table,blockquote,hr,pre,figure')) n.replaceWith(...n.childNodes);
  for (const i of body.querySelectorAll('img')) {   // 이 사이트 사진은 브라우저가 전체 주소로 복사해요: img/… 로 되돌려야 잘라 붙여 옮길 때 남아요
    try { const u = new URL(i.getAttribute('src'), location.href); if (u.origin === location.origin && /^\/img\/[A-Za-z0-9._-]+$/.test(u.pathname)) i.setAttribute('src', u.pathname.slice(1)); } catch { /* 이상한 주소는 그대로 */ }
  }
  return clean(body.innerHTML);
}
const bare = (root) => {                         // 편집기 안의 인용은 문단마다 <blockquote>글</blockquote>: 이 꼴이어야 브라우저가 인용을 풀 수 있어요. 인용 속 목록 · 표 · 사진 설명은 밖으로. 빈 표 칸에는 커서가 들어가게 <br>
  for (const q of root.querySelectorAll('blockquote')) q.replaceWith(...[...q.childNodes].map((n) => (n.nodeName === 'P' ? el('blockquote', {}, ...n.childNodes) : n)));
  for (const c of root.querySelectorAll('td,th')) if (!c.childNodes.length) c.append(el('br'));
  for (const f of root.querySelectorAll('figure')) f.setAttribute('contenteditable', 'false');   // 사진 설명은 한 덩어리: 안에 글자가 들어가지 않고, 설명은 설명 창에서만 고쳐요
  return root;
};
const gaps = (root, head = true, end = true) => {   // 사진 설명 안에는 글자가 못 들어가요: 맨 앞(head) · 맨 뒤(end) · 사진 사이에 쓸 자리(빈 문단)를 둬요. 빈 문단은 저장할 때 빠져요
  for (const f of root.querySelectorAll(':scope > figure')) {
    if (f.previousSibling ? f.previousSibling.nodeName === 'FIGURE' : head) f.before(el('p', {}, el('br')));
    if (!f.nextSibling && end) f.after(el('p', {}, el('br')));
  }
  return root;
};

/* 마크다운 붙여넣기: AI 답의 복사 단추 · 코드 편집기는 서식 없이 마크다운 글자만 줘요. 그 글자를 HTML로 바꿔 clean()에 넘겨요 */
const MD = /<(h[1-6]|ul|ol|blockquote|hr|table|strong)\b|<a href="https?:/i;   // 마크다운이 분명할 때: 제목 · 목록 · 인용 · 구분선 · 표 줄이나 **굵게** · [글](http…)가 있어요. 글자는 이스케이프해서 < 는 모두 md()가 만든 태그예요
const shaped = (f) => [...(f?.querySelectorAll('h2,h3,ul,ol,table,blockquote,hr,strong,a,img,.dim') || [])].some((n) => n.nodeName !== 'STRONG' || !/[*_#]/.test(n.textContent));   // 서식이 살아 있는 HTML. 코드 편집기가 굵게 칠한 ## · ** 기호는 서식으로 치지 않아요

function mdText(s) {                             // 줄 안: **굵게** · [링크](주소)만 살리고 `코드` · *기울임*은 기호만 떼요. 사진은 빼요
  const keep = [], hold = (h) => `<${keep.push(h) - 1}>`, put = (x) => x.replace(/<(\d+)>/g, (_, i) => put(keep[i]));   // 먼저 이스케이프해서 글자에는 < 가 없어요: <번호>는 잠시 맡겨 둔 자리
  return put(esc(s)
    .replace(/(`+)(.+?)\1(?!`)/g, (_, q, c) => hold(c))                        // `코드`: 안은 그대로
    .replace(/\\([!-/:;=?@[-`{-~])/g, (_, c) => hold(c))                       // \* 같은 이스케이프
    .replace(/!\[[^\]]*\]\([^)]*\)/g, () => hold('<img alt="">'))              // 사진: clean()이 빼고, 붙여넣기가 알려요
    .replace(/\[((?:[^[\]]|\[[^[\]]*\])+)\]\(\s*((?:[^()\s]|\([^()\s]*\))+)(?:\s+&quot;.*?&quot;)?\s*\)/g, (_, t, u) => hold(`<a href="${u}">`) + t + hold('</a>'))   // 쓸 수 있는 주소인지는 clean()이 골라요
    .replace(/https?:\/\/[^\s<*]+/g, hold)                                      // 맨 주소 속 _ · * 는 그대로
    .replace(/\*\*(?=[^\s*])(.*?[^\s*])\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^\p{L}\p{N}_])__(?=[^\s_])(.*?[^\s_])__(?![\p{L}\p{N}_])/gu, '$1<b>$2</b>')
    .replace(/(^|[^A-Za-z0-9*])\*(?=[^\s*])([^*]*?[^\s*])\*(?![A-Za-z0-9*])/g, '$1$2')        // 2*3 의 * 는 그대로
    .replace(/(^|[^\p{L}\p{N}_])_(?=[^\s_])([^_]*?[^\s_])_(?![\p{L}\p{N}_])/gu, '$1$2'));     // snake_case 의 _ 는 그대로
}

const item = (s) => mdText(s.replace(/^\[([ xX])\]\s+/, (_, c) => (c === ' ' ? '☐ ' : '☑ ')));   // 목록 줄: - [ ] 할 일 → ☐ 할 일

function md(src) {                               // 마크다운 글자 → [HTML, 글 제목]. 줄 하나는 문단 하나(글자로 붙일 때처럼), 목록 · 인용 안의 줄바꿈은 <br>
  const out = [], lists = [], hs = [], lines = src.replace(/\r\n?/g, '\n').split('\n');
  let quote = null, fence = '', gap = false;
  const width = (l) => l.match(/^\s*/)[0].replace(/\t/g, '    ').length;
  const cells = (l) => l.trim().replace(/\\\|/g, '\0').replace(/^\||\|$/g, '').split('|').map((c) => c.replace(/\0/g, '|').trim());
  const shut = (k = 0) => { while (lists.length > k) out.push(`</li></${lists.pop().tag}>`); };
  const flush = () => { if (quote) out.push(`<blockquote>${quote.filter((p) => p.length).map((p) => `<p>${p.join('<br>')}</p>`).join('')}</blockquote>`); quote = null; };
  const end = () => { shut(); flush(); };
  const within = (n) => { while (lists.length && lists.at(-1).ind >= n) shut(lists.length - 1); return lists.length; };   // n칸 들여 쓴 줄이 이어 갈 목록 줄이 남았는지
  for (let i = 0; i < lines.length; i++) {
    const s = lines[i].trim(), n = width(lines[i]), after = gap;
    if (fence) {                                 // 코드: 바꾸지 않고 줄마다 글자로
      if (s.length >= fence.length && s === fence[0].repeat(s.length)) fence = '';
      else if (s) out.push(lists.length ? `<br>${esc(s)}` : `<p>${esc(s)}</p>`);
      continue;
    }
    if (!s) { gap = true; flush(); continue; }
    gap = false;
    const f = s.match(/^(`{3,})[^`]*$|^(~{3,})/), h = s.match(/^(#{1,6})(?:\s+(.*))?$/);
    if (f) { if (!(n && lists.length && within(n))) end(); fence = f[1] || f[2]; continue; }   // 목록 안에 들여 쓴 코드는 그 목록 줄에
    if (h) {                                     // 가장 얕은 제목은 큰 제목, 더 깊은 제목은 모두 작은 제목
      end();
      const t = (h[2] || '').replace(/(^|\s)#+$/, '').trim();
      if (t) { hs.push({ i: out.length, n: h[1].length, t }); out.push(`<h${h[1].length}>${mdText(t)}</h${h[1].length}>`); }
      continue;
    }
    if (/^([-*_])(\s*\1){2,}$/.test(s)) { end(); out.push('<hr>'); continue; }
    const head = s.includes('|') && cells(s), sep = head && cells(lines[i + 1] || '');
    if (head && sep.length === head.length && sep.every((c) => /^:?-+:?$/.test(c))) {   // 표: 첫 줄은 제목 칸(th), 나머지는 칸(td). 표 단추가 만드는 모양과 같아요
      end();
      const row = (cs, tag) => `<tr>${head.map((_, k) => `<${tag}>${mdText(cs[k] || '')}</${tag}>`).join('')}</tr>`;
      let rows = row(head, 'th');
      for (i += 2; lines[i]?.includes('|'); i++) rows += row(cells(lines[i]), 'td');
      out.push(`<table><tbody>${rows}</tbody></table>`);
      i--;
      continue;
    }
    if (/^>+(\s|$)/.test(s)) {                   // 이어진 > 줄은 인용 하나, 빈 > 줄은 문단 나누기. >_< 같은 이모티콘은 글자예요
      shut();
      const c = s.replace(/^(>\s?)+/, '').trim();
      quote = quote || [[]];
      if (c) quote.at(-1).push(mdText(c)); else quote.push([]);
      continue;
    }
    const m = s.match(/^([-*+]|(\d{1,9})[.)])\s+(.*)$/);
    if (m && !(m[2] && /^\d+[.)](\s|$)/.test(m[3]))) {   // 2026. 12. 13. 같은 날짜는 목록이 아니에요
      while (lists.length && lists.at(-1).ind > n + 1) shut(lists.length - 1);
      const tag = m[2] ? 'ol' : 'ul', t = lists.at(-1), same = t && n <= t.ind + 1;   // 더 들여 쓰면 안쪽 목록
      if (same && t.tag === tag) { out.push(`</li><li>${item(m[3])}`); continue; }
      if (!m[2] || +m[2] === 1) {                // clean()은 시작 번호를 버려요: 1이 아닌 번호로 시작하면 번호까지 글자로 둬요
        if (same) shut(lists.length - 1);
        flush();
        lists.push({ ind: n, tag });
        out.push(`<${tag}><li>${item(m[3])}`);
        continue;
      }
    }
    if (lists.length && (!after || within(n))) out.push(`<br>${mdText(s)}`);   // 목록 줄에 이어지는 줄: 바로 다음 줄이거나, 빈 줄 뒤에 들여 쓴 줄
    else { end(); out.push(`<p>${mdText(s)}</p>`); }
  }
  end();
  const lead = hs[0]?.i === 0 && hs[0].n === 1 && hs.length > 1 && hs.slice(1).every((x) => x.n > 1);   // 맨 앞에 하나뿐인 # 제목은 글 제목: 그래야 ## · ### 가 큰 제목 · 작은 제목으로 남아요
  if (lead) out[0] = '';
  const top = Math.min(...hs.slice(lead ? 1 : 0).map((x) => x.n));
  return [out.join('').replace(/<(\/?)h([1-6])>/g, (_, c, k) => `<${c}h${+k === top ? 2 : 3}>`), lead ? clean(mdText(hs[0].t)).textContent.trim() : ''];
}

async function shrink(file) {                   // 올리기 전에 줄여요: 긴 변 1600px JPEG. 움직이는 GIF는 그대로
  if (file.type === 'image/gif') {
    if (file.size > 3e6) throw fail('big', 'GIF는 3MB까지 넣을 수 있어요.');
    return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(file); });
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
    const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = el('canvas', { width: Math.round(img.naturalWidth * k), height: Math.round(img.naturalHeight * k) });
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.8);
  } finally { URL.revokeObjectURL(url); }
}

function askText(title, input, remove) {         // 한 줄 묻기 → 글자 | '' (지우기) | null (취소). remove: 지우기 단추 이름 (없으면 단추도 없어요)
  return new Promise((done) => {
    const row = el('div', { class: 'row' });
    const d = el('dialog', {}, el('p', {}, title), input, row);
    const close = (v) => { d.close(); d.remove(); done(v); };
    if (remove) row.append(button(remove, () => close('')));
    row.append(button('취소', () => close(null)), button('넣기', () => close(input.value.trim() || null), 'btn pri'));
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); close(input.value.trim() || null); } });
    d.addEventListener('cancel', (e) => { e.preventDefault(); close(null); });
    document.body.append(d);
    d.showModal();
  });
}
// A single URL can be pasted over text. In the picker, accept bare domains too.
function linkAddress(value, typing = false) {
  const text = value.trim();
  if (!text || /\s/.test(text)) return null;
  if (/^(https?:\/\/|mailto:|tel:|#\/).+/i.test(text)) return safeHref(text);
  if ((typing || /^www\./i.test(text)) && /^[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+(?::\d+)?(?:[/?#]|$)/u.test(text)) {
    return safeHref('https://' + text);
  }
  return null;
}

function askLink(anchor, range) {
  const rect = range.getBoundingClientRect();
  const current = anchor?.getAttribute('href') || '';
  const posts = [...publicPosts()].map(id => ({ id, title: state.site.docs[id].title }));
  const hint = '주소 붙여넣기 또는 글 검색';
  const input = el('input', { type: 'text', value: current, placeholder: hint, 'aria-label': hint,
    autocomplete: 'off', autocapitalize: 'off', spellcheck: false, enterKeyHint: 'go' });
  const label = el('input', { type: 'text', placeholder: '표시할 텍스트 (선택)', 'aria-label': '표시할 텍스트', autocomplete: 'off' });
  const results = el('div', { class: 'link-results' });
  const dialog = el('dialog', { class: 'link-picker', lang: 'ko', 'aria-label': '링크' }, input);
  if (range.collapsed && !anchor) dialog.append(label);

  return new Promise(resolve => {
    function finish(result = null) {
      removeEventListener('hashchange', cancel);
      dialog.close();
      dialog.remove();
      resolve(result);
    }
    const cancel = () => finish();
    const choose = (href, title) => finish({ href, text: label.value.trim() || title || href });
    const apply = button(anchor ? '변경' : '연결', () => {
      const href = linkAddress(input.value, true);
      if (href) choose(href);
      else results.querySelector('button')?.click();
    }, 'btn pri');
    const actions = el('div', { class: 'row' }, button('취소', cancel), apply);
    if (anchor) {
      actions.prepend(button('링크 해제', () => finish({ href: null }), 'unlink'));
      const href = safeHref(current);
      if (href) actions.prepend(el('a', { href, target: '_blank', rel: 'noopener noreferrer' }, '열기'));
    }
    dialog.append(results, actions);
    const fold = text => text.normalize('NFC').toLowerCase().replace(/\s+/g, '');
    function draw() {
      const query = fold(input.value);
      const href = linkAddress(input.value, true);
      apply.disabled = !href;
      results.hidden = !!href;
      results.replaceChildren();
      if (href) return;
      for (const post of posts) {
        if (fold(post.title).includes(query)) {
          results.append(button(post.title, () => choose('#/d/' + post.id, post.title), 'link-result'));
        }
      }
      if (!results.childElementCount) results.append(el('span', {}, query ? '주소나 글 제목을 확인해 주세요.' : '연결할 글이 없어요.'));
      else if (query && results.childElementCount === 1) apply.disabled = false;
    }
    input.addEventListener('input', () => { draw(); position(); });
    dialog.addEventListener('keydown', e => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter' && (e.target === input || e.target === label)) {
        e.preventDefault();
        if (!apply.disabled) apply.click();
        else if (input.value.trim()) results.querySelector('button')?.click();
      }
      if (results.hidden || (e.target !== input && !results.contains(e.target))) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const down = e.key === 'ArrowDown';
        const next = e.target === input ? (down ? results.firstElementChild : results.lastElementChild)
          : down ? e.target.nextElementSibling : e.target.previousElementSibling;
        (next || input).focus();
      }
    });
    dialog.addEventListener('cancel', e => { e.preventDefault(); cancel(); });
    dialog.addEventListener('click', e => {
      if (e.target !== dialog) return;
      const box = dialog.getBoundingClientRect();
      if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) cancel();
    });
    addEventListener('hashchange', cancel);
    draw();
    document.body.append(dialog);
    dialog.showModal();
    function position() {
      if (innerWidth <= 600 || !rect.height) return;
      const { width, height } = dialog.getBoundingClientRect();
      const top = rect.bottom + 10 + height <= innerHeight ? rect.bottom + 10 : rect.top - height - 10;
      dialog.style.margin = '0';
      dialog.style.top = Math.max(12, top) + 'px';
      dialog.style.left = Math.max(12, Math.min(rect.left, innerWidth - width - 12)) + 'px';
    }
    position();
    input.focus();
    input.select();
  });
}
const askCaption = (value) => askText('사진 설명', el('input', { type: 'text', value, maxLength: 120, placeholder: '사진 아래에 작게 보여요', 'aria-label': '사진 설명', enterKeyHint: 'done' }), value && '설명 지우기');   // 글자만, 120자까지

async function editor(id, gid, slot, privatePost = null) {
  const at = location.hash;                      // 불러오는 사이 다른 화면으로 갔으면 그리지 않아요
  let base = null, title = '', html = '';
  const meta = id ? state.site.docs[id] : null;
  if (privatePost) {
    ({ title, html } = privatePost);
    base = privatePost.version;
  } else if (id) {
    if (!meta) return message('없는 글이에요.');
    if (meta.hidden) return message('Make this legacy post private before editing.');
    message('불러오는 중…');
    const f = (await read([docPath(id)])).files[0];
    base = f?.oid ?? null; html = f?.text ?? ''; title = meta.title;
  }
  const mine = !id && isNew(slot) ? await drafts.get(slot) : null;   // 새 글: 주소의 칸에 쓰던 글이 있으면 이어 써요
  const key = id || (mine ? slot : newSlot());   // 없으면 새 칸. 칸은 처음 보관할 때 생겨요
  if (mine) { title = mine.title; html = mine.html; gid = mine.gid ?? gid; }
  const draft = privatePost ? pending.get(id) : id && await drafts.get(id);      // 고치던 글은 지금처럼 물어요
  if (privatePost && draft?.title === title && draft.html === html) pending.delete(id);
  if (draft && (draft.title !== title || draft.html !== toHTML(clean(html, { draft: true })))) {
    const v = await ask('저장하지 않은 글이 있어요.', '이어 쓰기', '버리기');
    if (v === false) { if (privatePost) pending.delete(id); else await drafts.del(key); }      // 버리기를 눌렀을 때만 지워요. Esc · 뒤로 가기로 닫으면 이어 써요
    else { title = draft.title; html = draft.html; base = draft.base ?? base; gid = draft.gid ?? gid; }
  }
  const others = id || mine ? 0 : (await unsent()).length;   // 새로 쓸 때만 알려요: 이 기기에 쓰던 다른 새 글
  if (!on() || location.hash !== at) return;
  if (!id) history.replaceState(null, '', `#/new/${gid || ''}/${key}`);   // 이 글의 주소: 새로 고치거나 뒤로 와도 이 글이 열려요

  const ed = el('div', { class: 'body', contentEditable: 'true', role: 'textbox', 'aria-multiline': 'true', 'aria-label': '본문', 'data-ph': '여기에 쓰세요' });
  const titleBox = el('textarea', { class: 'title', rows: 1, placeholder: '제목', maxLength: 100, value: title, 'aria-label': '제목', enterKeyHint: 'next' });
  const err = el('p', { class: 'err', hidden: true }, '제목을 적어 주세요');
  const tocBox = el('div');
  let dirty = false, busy = false, saved = null, timer = 0, warned = false, seq = 0, asText = false;   // asText: Cmd/Ctrl+Shift+V로 붙이는 중

  document.execCommand('defaultParagraphSeparator', false, 'p');
  ed.append(bare(clean(html, { draft: true })));
  gaps(ed);
  if (!ed.childNodes.length) ed.append(el('p', {}, el('br')));
  patchImages(ed);

  /* 선택 영역 · 명령: 모든 변경은 브라우저 편집 명령으로 해서 되돌리기가 한 줄로 이어져요 */
  const inEd = (n) => n && ed.contains(n);
  const here = () => { const s = getSelection(); const n = s.rangeCount && inEd(s.anchorNode) ? s.anchorNode : null; return n && (n.nodeType === 1 ? n : n.parentElement); };
  const restore = () => { if (here()) return; ed.focus(); if (saved) { const s = getSelection(); s.removeAllRanges(); s.addRange(saved); } };
  const cmd = (name, value = null) => { restore(); document.execCommand(name, false, value); changed(); };
  const caretIn = (node, atEnd = false) => { const r = document.createRange(); r.selectNodeContents(node); r.collapse(!atEnd); const s = getSelection(); s.removeAllRanges(); s.addRange(r); };
  const pick = (node) => { const r = document.createRange(); r.selectNode(node); const s = getSelection(); s.removeAllRanges(); s.addRange(r); };
  const topOf = (n) => { while (n && n.parentNode !== ed) n = n.parentNode; return n; };   // 본문 바로 아래 덩어리 (문단 · 제목 · 표 · 사진 설명 …)

  const block = (tag) => { restore(); if (acrossFig() || (tag !== 'p' && quoted())) return; const cur = here()?.closest('h2,h3'); cmd('formatBlock', `<${cur && cur.tagName.toLowerCase() === tag ? 'p' : tag}>`); };
  const ink = () => getComputedStyle(here()?.closest('blockquote') || ed).color;   // 지금 자리의 글자색 (밝은 · 어두운 화면, 인용마다 달라요)
  const isDim = () => document.queryCommandValue('foreColor') !== ink();
  const dim = () => { restore(); cmd('foreColor', isDim() ? ink() : DIM_ON); };   // 풀 때는 지금 글자색으로 덮어요

  const nested = () => { const no = !!here()?.closest('li,td,th'); if (no) toast('목록이나 표 안에서는 쓸 수 없어요.'); return no; };   // 인용 · 구분선은 목록 · 표 밖에서만
  const quoted = () => { const no = !!here()?.closest('blockquote'); if (no) toast('인용 안에서는 쓸 수 없어요. 인용을 먼저 풀어 주세요.'); return no; };   // 제목 · 구분선은 인용 밖에서만 (브라우저가 인용 속에 넣어 버려요)
  const acrossFig = () => {                      // 본문 · 제목 · 목록은 사진 설명을 걸친 선택에 쓰지 않아요: 브라우저가 문단을 하나로 합쳐 사진 앞으로 옮겨요
    const s = getSelection(), r = s.rangeCount && !s.isCollapsed && s.getRangeAt(0);
    const no = !!r && [...ed.querySelectorAll(':scope > figure')].some((f) => r.intersectsNode(f));
    if (no) toast('사진 설명이 든 곳은 사진 앞뒤로 나눠서 바꿔 주세요.');
    return no;
  };
  function quote() {                             // 인용 켜고 끄기. 줄바꿈이 든 문단은 통째로 바꿔요 (아니면 브라우저가 한 줄만 떼어 내요)
    restore();
    if (nested()) return;
    const n = here(), q = n?.closest('blockquote'), box = q || n?.closest('p,h2,h3'), s = getSelection(), whole = s.isCollapsed && box?.querySelector('br');
    const r = s.rangeCount ? s.getRangeAt(0) : null, bs = r && !r.collapsed ? [...ed.children].filter((b) => r.intersectsNode(b)) : [];
    if (bs.length > 1) {                         // 여러 문단: 한꺼번에 바꾸면 브라우저가 한 인용으로 합쳐요. 문단마다 바꿔요. 목록 · 표 · 구분선은 그대로
      const hit = q ? /^BLOCKQUOTE$/ : /^(P|H2|H3)$/;
      for (const b of bs) if (hit.test(b.nodeName)) { const k = document.createRange(); k.selectNodeContents(b); s.removeAllRanges(); s.addRange(k); document.execCommand('formatBlock', false, q ? '<p>' : '<blockquote>'); }
      s.collapseToEnd();
      return changed();
    }
    if (whole) { const k = document.createRange(); k.selectNodeContents(box); s.removeAllRanges(); s.addRange(k); }
    cmd('formatBlock', q ? '<p>' : '<blockquote>');
    if (whole) getSelection().collapseToEnd();
  }
  const insertRule = () => { restore(); if (!nested() && !quoted()) cmd('insertHTML', '<hr><p><br></p>'); };   // 구분선 아래 빈 문단에서 이어 써요

  function applyLink({ href, text }) {
    const selection = getSelection();
    if (!href) cmd('unlink');
    else if (!selection.isCollapsed) cmd('createLink', href);
    else cmd('insertHTML', el('a', { href }, text).outerHTML);
    selection.collapseToEnd();
    sync();
  }

  async function link() {
    restore();
    const s = getSelection();
    if (!s.rangeCount || !inEd(s.anchorNode) || !inEd(s.focusNode) || acrossFig()) return;
    const range = s.getRangeAt(0).cloneRange();
    const anchor = here()?.closest('a');
    const current = anchor?.contains(range.commonAncestorContainer) ? anchor : null;
    const result = await askLink(current, range);
    if (!ed.isConnected || !on()) return;
    ed.focus();
    if (result && current) range.selectNodeContents(current);
    s.removeAllRanges();
    s.addRange(range);
    if (result) applyLink(result);
  }

  const cellHTML = (c) => `<${c.h ? 'th' : 'td'}>${c.html || '<br>'}</${c.h ? 'th' : 'td'}>`;
  const placed = (k) => ed.querySelector(`[data-k="${k}"]`);               // 방금 넣은 표 · 사진 찾기 (표식은 저장할 때 사라져요)
  function insertTable() {
    const k = 't' + (++seq);
    cmd('insertHTML', `<table data-k="${k}"><tbody><tr><th><br></th><th><br></th></tr><tr><td><br></td><td><br></td></tr></tbody></table><p><br></p>`);
    const to = placed(k)?.rows[0].cells[0];
    if (to) caretIn(to);
    sync();
  }
  function tableOp(op, firstCol = false) {
    restore();
    const cell = here()?.closest('td,th'), tb = cell?.closest('table');
    if (!tb || !inEd(tb)) return;
    const rows = [...tb.rows].map((tr) => [...tr.cells].map((c) => ({ h: c.tagName === 'TH', html: c.innerHTML })));
    let r = cell.parentElement.rowIndex, c = cell.cellIndex;
    if (op === 'row+') rows.splice(++r, 0, rows[r - 1].map(() => ({ h: false, html: '' })));
    if (op === 'col+') { rows.forEach((row) => row.splice(c + 1, 0, { h: row[Math.min(c, row.length - 1)].h, html: '' })); c++; }
    if (op === 'row-') { rows.splice(r, 1); r = Math.min(r, rows.length - 1); }
    if (op === 'col-') { rows.forEach((row) => row.splice(c, 1)); c = Math.max(0, c - 1); }
    pick(tb);
    if (op === 'del' || !rows.length || !rows[0].length) return cmd('delete');
    const k = 't' + (++seq);
    cmd('insertHTML', `<table data-k="${k}"><tbody>${rows.map((row) => `<tr>${row.map(cellHTML).join('')}</tr>`).join('')}</tbody></table>`);
    const to = placed(k)?.rows[r]?.cells[firstCol ? 0 : c];
    if (to) caretIn(to);
    sync();
  }

  let curImg = null;
  const selectImg = (img) => { curImg?.classList.remove('sel'); curImg = img; img?.classList.add('sel'); sync(); };
  const drop = (n) => { selectImg(null); pick(n); cmd(n.nodeName === 'FIGURE' ? 'insertHTML' : 'delete', ''); };   // 사진 지우기. 사진 설명은 통째로: 'delete'는 앞뒤 문단까지 합쳐 버려서 빈 글자로 바꿔 넣어요
  const filled = (r) => { const c = r.cloneContents(); return !!(c.textContent || c.querySelector('img')); };   // 범위 안에 글자나 사진이 있는지
  const room = (back) => {                       // 붙여 넣는 자리 앞(뒤)에 글이 남는지: 같은 덩어리의 커서 앞(뒤) 글자나, 사진 설명이 아닌 앞(뒤) 덩어리. 모르면 없다고 봐요
    const s = getSelection(), r = s.rangeCount && s.getRangeAt(0), b = r && topOf(back ? r.startContainer : r.endContainer);
    if (!b) return false;
    const k = document.createRange();
    if (back) { k.setStart(b, 0); k.setEnd(r.startContainer, r.startOffset); } else { k.setStart(r.endContainer, r.endOffset); k.setEnd(b, b.childNodes.length); }
    const n = back ? b.previousSibling : b.nextSibling;
    return filled(k) || (!!n && n.nodeName !== 'FIGURE');
  };
  async function caption() {                     // 사진 설명 달기 · 고치기 · 지우기: 사진 설명(figure)을 통째로 새로 넣어요. 편집 명령 한 번이라 되돌리기로 돌아가요
    const img = curImg;
    if (!inEd(img)) return;
    if (img.closest('li,td,th,blockquote,h2,h3')) return toast('목록 · 표 · 인용 안의 사진에는 설명을 달 수 없어요.');
    const fig = img.closest('figure'), old = fig?.querySelector('figcaption')?.textContent || '';
    const s = (await askCaption(old))?.replace(/\s+/g, ' ');   // '' 이면 설명 지우기
    ed.focus();
    if (s == null || !inEd(img) || s === old) return;
    const k = 'f' + (++seq), i = img.cloneNode();
    i.classList.remove('sel'); i.dataset.k = k;
    let html = el('figure', { contenteditable: 'false' }, i, ...(s ? [el('figcaption', {}, s)] : [])).outerHTML;
    let t = fig || img;
    const b = topOf(img);
    if (!fig && b !== img) {                     // 문단 속 사진: 브라우저가 문단을 사진 앞뒤로 나눠요. 사진이 맨 앞 · 맨 뒤 · 다른 사진 옆에 오면 쓸 자리(빈 문단)도 같이 넣어요
      while (t.parentNode !== b && t.parentNode.childNodes.length === 1) t = t.parentNode;   // 사진만 감싼 링크 · 굵게도 같이 바꿔요
      const side = (back) => { const r = document.createRange(); r.selectNodeContents(b); if (back) r.setEndBefore(t); else r.setStartAfter(t); const n = back ? b.previousSibling : b.nextSibling; return filled(r) || (n && n.nodeName !== 'FIGURE'); };
      html = (side(true) ? '' : '<p><br></p>') + html + (side(false) ? '' : '<p><br></p>');
    }
    pick(t);
    cmd('insertHTML', html);
    selectImg(placed(k));
  }
  async function addFiles(files) {
    for (const f of files) {
      if (!/^image\/(jpeg|png|gif|webp|heic|heif|bmp|avif)$/.test(f.type)) { toast('이 파일은 넣을 수 없어요.'); continue; }
      try { const url = await shrink(f); cmd('insertHTML', `<p><img src="${url}" alt=""></p>`); }
      catch (e) { toast(e.userMessage || '사진을 열지 못했어요.'); }
    }
  }
  const file = el('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true });
  file.addEventListener('change', () => { addFiles([...file.files]); file.value = ''; });

  /* 단추줄 */
  const tools = [
    ['본문', () => block('p'), 'p'], ['큰 제목', () => block('h2'), 'h2'], ['작은 제목', () => block('h3'), 'h3'],
    ['굵게', () => cmd('bold'), 'b'], ['흐리게', dim, 'dim'], ['링크', link, 'a'],
    ['점 목록', () => { restore(); if (!acrossFig()) cmd('insertUnorderedList'); }, 'ul'], ['번호 목록', () => { restore(); if (!acrossFig()) cmd('insertOrderedList'); }, 'ol'], ['인용', quote, 'q'], ['구분선', insertRule],
    ['표', insertTable], ['사진', () => file.click()], ['되돌리기', () => cmd('undo')], ['다시 실행', () => cmd('redo')],
  ];
  const ctxTable = [['줄 더하기', () => tableOp('row+')], ['줄 빼기', () => tableOp('row-')], ['칸 더하기', () => tableOp('col+')], ['칸 빼기', () => tableOp('col-')], ['표 지우기', () => tableOp('del')]];
  const ctxImg = [['작게 · 크게', () => { curImg.classList.toggle('s'); changed(); }], ['설명', caption], ['사진 지우기', () => drop(curImg.closest('figure') || curImg)]];
  const tool = ([label, fn, k]) => { const b = el('button', { type: 'button', class: 'tool' }, label); if (k) b.dataset.k = k; b.addEventListener('mousedown', (e) => e.preventDefault()); b.addEventListener('click', fn); return b; };
  const toolRow = el('div', { class: 'tools', role: 'toolbar', 'aria-label': '서식' }, ...tools.map(tool));
  const linkButton = $('[data-k="a"]', toolRow);
  linkButton.title = '링크 (⌘K / Ctrl+K)';
  linkButton.setAttribute('aria-keyshortcuts', 'Meta+K Control+K');
  const ctxRow = el('div', { class: 'tools ctx', hidden: true });
  const updateEdges = row => {
    row.classList.toggle('scroll-left', row.scrollLeft > 1);
    row.classList.toggle('scroll-right', row.scrollWidth - row.clientWidth - row.scrollLeft > 1);
  };
  const toolResize = new ResizeObserver(entries => entries.forEach(entry => updateEdges(entry.target)));
  const toolScroll = e => updateEdges(e.currentTarget);
  for (const row of [toolRow, ctxRow]) {
    toolResize.observe(row);
    row.addEventListener('scroll', toolScroll, { passive: true });
  }
  function sync() {                              // 지금 자리에 맞춰 단추 켜기, 표 · 사진 단추 보이기
    if (!inEd(curImg)) curImg = null;            // 되돌리기 등으로 빠진 사진
    const n = here();
    const blockTag = n?.closest('h2,h3')?.tagName.toLowerCase() || 'p';
    const st = { p: blockTag === 'p', h2: blockTag === 'h2', h3: blockTag === 'h3', b: !!n && document.queryCommandState('bold'), dim: !!n && isDim(), a: !!n?.closest('a'), ul: !!n?.closest('ul'), ol: !!n?.closest('ol'), q: !!n?.closest('blockquote') };
    for (const b of toolRow.children) if (b.dataset.k) b.setAttribute('aria-pressed', !!(n && st[b.dataset.k]));
    const ctx = curImg ? ctxImg : n?.closest('td,th') ? ctxTable : null;
    const kind = ctx ? ctx[0][0] : '';
    if (ctxRow.dataset.for !== kind) {
      ctxRow.dataset.for = kind;
      ctxRow.replaceChildren(...(ctx || []).map(tool));
      ctxRow.hidden = !ctx;
      ctxRow.scrollLeft = 0;
      if (ctx) updateEdges(ctxRow);
    }
  }
  const onSel = () => { const s = getSelection(); if (s.rangeCount && inEd(s.anchorNode)) { saved = s.getRangeAt(0).cloneRange(); if (curImg && !s.isCollapsed) selectImg(null); sync(); } };
  document.addEventListener('selectionchange', onSel);

  /* 글이 바뀔 때: 목차 다시 그리기, 이 기기에 임시 보관 */
  const snapshot = () => ({ title: titleBox.value.trim(), html: toHTML(clean(ed.innerHTML, { draft: true })), base, gid, t: Date.now() });
  const keep = async () => {                     // 다 비운 새 글은 칸을 두지 않아요: 열었다 나가기만 하면 남는 게 없어요
    clearTimeout(timer);
    if (!dirty) return;
    const s = snapshot();
    if (privatePost) {
      if (s.title === privatePost.title && s.html === privatePost.html) pending.delete(id);
      else if (on()) pending.set(id, s);
      return;
    }
    try { await (id || s.title || s.html ? drafts.set(key, s) : drafts.del(key)); } catch { if (!warned) { warned = true; toast(`이 기기에 임시 보관하지 못했어요. ${id ? '저장을' : '올리기를'} 눌러 주세요.`); } }
  };
  const placeholder = () => ed.classList.toggle('empty', !ed.textContent.trim() && !ed.querySelector('img,table,li,hr,blockquote'));
  ed.addEventListener('blur', placeholder);
  const redraw = () => { placeholder(); tocBox.replaceChildren(...[outline(ed)].filter(Boolean)); };
  function changed() { dirty = true; clearTimeout(timer); timer = setTimeout(() => { redraw(); keep(); }, 700); }
  const onHide = () => { if (document.visibilityState === 'hidden') keep(); };
  document.addEventListener('visibilitychange', onHide);
  addEventListener('pagehide', keep);
  const unsaved = e => { if (privatePost && dirty) { e.preventDefault(); e.returnValue = true; } };
  addEventListener('beforeunload', unsaved);

  ed.addEventListener('input', changed);
  // 긴 제목은 화면 너비에 맞춰 접되 저장할 제목은 한 줄로 유지해요.
  function fitTitle() {
    if (CSS.supports('field-sizing: content')) return;
    titleBox.style.height = 'auto';
    titleBox.style.height = titleBox.scrollHeight + 'px';
  }
  titleBox.addEventListener('input', () => {
    if (titleBox.value.includes('\n')) titleBox.value = titleBox.value.replace(/\n+/g, ' ');
    fitTitle();
    err.hidden = true;
    changed();
  });
  titleBox.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); ed.focus(); } });
  ed.addEventListener('click', (e) => {          // 사진을 누르면 사진 단추줄, 사진 설명을 누르면 설명 창
    if (e.target.closest('a') && !e.target.closest('img') && !e.metaKey && !e.ctrlKey && getSelection().isCollapsed) {
      e.preventDefault();
      return link();
    }
    const cap = e.target.closest('figcaption');
    selectImg(e.target.tagName === 'IMG' ? e.target : cap?.parentElement.querySelector('img') || null);
    if (cap) caption();
  });
  ed.addEventListener('paste', (e) => {          // 사진 파일은 사진으로, 주소 한 줄은 링크로, 서식은 clean()을 거쳐서, 서식 없이 온 마크다운도 서식으로. 표 칸 · 제목 · 인용 안에는 글자만
    e.preventDefault();
    const t = e.clipboardData.getData('text/plain'), only = asText;
    asText = false;
    if (only) { if (t) cmd('insertText', t); return; }   // Cmd/Ctrl+Shift+V: 아무것도 바꾸지 않고 글자 그대로
    const html = e.clipboardData.getData('text/html');
    let rich = html ? pasted(html) : null, src = html;
    const files = [...e.clipboardData.files].filter((f) => f.type.startsWith('image/'));
    if (files.length && !rich?.textContent.trim()) return addFiles(files);   // 엑셀 · 워드는 고른 곳을 찍은 그림도 같이 줘요: 글자가 있으면 글자로
    const href = linkAddress(t);
    if (href && !getSelection().isCollapsed && getSelection().toString().trim()) {
      if (!acrossFig()) applyLink({ href });
      return;
    }
    if (href && !here()?.closest('a')) return applyLink({ href, text: t.trim() });
    const box = here()?.closest('td,th,h2,h3,blockquote'), blank = box && !box.matches('td,th') && !box.textContent.trim() && !box.querySelector('img');   // 빈 제목 · 인용 줄은 빈 문단처럼 받아요
    const flat = blank ? null : box, [mark, head] = flat || shaped(rich) ? ['', ''] : md(t), fence = /^\s*(`{3,}|~{3,})/m.test(t);
    if (mark && (MD.test(mark) || fence)) {      // 서식 없이 온 마크다운 (코드 블록만 있어도): 서식 붙여넣기와 같은 길로
      const lead = head && titleBox.value.trim() ? `<p><strong>${esc(head)}</strong></p>` : '';   // 글 제목은 빈 제목 칸으로, 제목이 있으면 굵은 문단으로
      if (head && !lead) { titleBox.value = head; fitTitle(); err.hidden = true; }
      rich = clean(lead + mark); src += mark;
    }
    const frag = flat ? null : rich;
    for (const h of frag?.querySelectorAll('h2,h3') || []) if (h.firstChild?.nodeType === 3) h.firstChild.data = h.firstChild.data.replace(/^\d{1,2}(?:\.\d{1,2})*[.)]\s+(?!\d{1,2}[.)](\s|$))/, '');   // 사이트가 제목 번호를 달아요: 붙여 넣은 번호는 떼요
    if (frag?.querySelector('h3') && !frag.querySelector('h2') && ![...ed.querySelectorAll(':scope > h2')].some((h) => h.compareDocumentPosition(here() || ed) & Node.DOCUMENT_POSITION_FOLLOWING)) {
      for (const h of frag.querySelectorAll('h3')) h.replaceWith(el('h2', {}, ...h.childNodes));   // 앞에 큰 제목이 없으면 작은 제목이 0.1.이 돼요
    }
    if (/<img\b/i.test(src) && !frag?.querySelector('img')) toast('사진은 빼고 붙였어요. 사진은 따로 넣어 주세요.');
    const one = frag?.children.length === 1 && frag.firstChild.nodeName === 'P' && !frag.firstChild.children.length;   // 꾸밈 없는 문단 하나: 지금처럼 글자로
    if (frag?.children.length && !(one && t)) {   // 명령 한 번이라 되돌리기도 한 번. toHTML()의 줄바꿈은 빈 문단이 돼서 빼요
      if (blank) document.execCommand('formatBlock', false, '<p>');   // 빈 제목 안에 넣으면 문단들이 제목 속으로 들어가요
      cmd('insertHTML', gaps(el('div', {}, bare(frag)), !room(true), !room(false)).innerHTML);   // 붙인 사진 설명 앞뒤 · 사이에도 쓸 자리
    } else if (t) cmd('insertText', fence && mark && frag ? frag.textContent : t);   // 한 줄짜리 코드 블록은 ``` 없이
  });
  ed.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); });
  ed.addEventListener('drop', (e) => { if (e.dataTransfer.files.length) { e.preventDefault(); addFiles([...e.dataTransfer.files]); } });
  ed.addEventListener('keyup', () => { asText = false; });   // 키를 떼면 잊어요: 그 단축키가 없는 브라우저에서 다음 붙여넣기까지 남지 않게
  ed.addEventListener('keydown', (e) => {
    asText = (e.metaKey || e.ctrlKey) && e.shiftKey && e.code === 'KeyV';   // 글자 그대로 붙이기 단축키: 바로 다음 붙여넣기에서 써요. 적어 두기만 해서 한글 조합 중에 눌러도 끼어들지 않아요
    if (e.isComposing || e.keyCode === 229) return;          // 한글 조합 중에는 끼어들지 않아요
    const mod = e.metaKey || e.ctrlKey;
    if (mod && !e.altKey && !e.shiftKey && e.code === 'KeyK') { e.preventDefault(); return link(); }
    if (mod && e.code === 'KeyS') {
      e.preventDefault();
      if (id) save();
      else { dirty = true; keep().then(() => { if (!warned) toast('이 기기에 보관했어요. 올리려면 올리기를 눌러 주세요.'); }); }   // 새 글은 바로 올리지 않아요: 손버릇으로 눌러도 쓰다 만 글이 공개되지 않게
    }
    else if (mod && (e.code === 'KeyI' || e.code === 'KeyU')) e.preventDefault();
    else if (e.key === 'Enter' && !e.shiftKey && !mod) {
      const q = here()?.closest('blockquote');
      if (q && !q.textContent.trim() && !q.querySelector('img')) { e.preventDefault(); quote(); }   // 빈 인용 줄에서 Enter: 인용을 풀어요 (목록처럼)
    }
    else if ((e.key === 'Backspace' || e.key === 'Delete') && getSelection().isCollapsed) {   // 사진 설명 바로 뒤 · 앞에서 지우면 사진만 지워요. 브라우저에 맡기면 앞뒤 문단까지 하나로 합쳐요
      const back = e.key === 'Backspace', b = topOf(here()), f = back ? b?.previousSibling : b?.nextSibling;
      if (f?.nodeName !== 'FIGURE' || !b.matches('p,h2,h3,blockquote')) return;
      const r = getSelection().getRangeAt(0).cloneRange();
      if (back) r.setStart(b, 0); else r.setEnd(b, b.childNodes.length);
      if (filled(r)) return;                     // 글자 중간: 브라우저대로
      e.preventDefault();
      drop(f);
      if (b.isConnected) caretIn(b, !back);      // 빈 줄이었으면 브라우저가 그 줄도 같이 치워요. 그때는 브라우저가 둔 자리에
    }
    else if (e.key === 'Tab') {
      const cell = here()?.closest('td,th');
      if (!cell) return;
      e.preventDefault();
      const all = [...cell.closest('table').querySelectorAll('td,th')], to = all[all.indexOf(cell) + (e.shiftKey ? -1 : 1)];
      if (to) caretIn(to, true); else if (!e.shiftKey) tableOp('row+', true);
    }
  });

  /* 저장 */
  const saveBtn = button(privatePost?.locked ? '잠금 글 저장' : privatePost ? '비공개 저장' : id ? '저장' : '발행 설정', () => save(), 'btn pri');
  const privateBtn = id ? null : button('비공개 저장', () => save(true));
  async function save(asPrivate = false) {
    if (busy) return;
    const { title, html } = snapshot();
    if (!title) { err.hidden = false; titleBox.focus(); return toast('제목을 적어 주세요.'); }
    busy = true; editorPage.inert = true;
    const pressed = asPrivate ? privateBtn : saveBtn, label = pressed.textContent;
    const saving = () => { pressed.textContent = '저장 중…'; };
    if (id || asPrivate) saving();
    try {
      let next, notice;
      if (privatePost?.locked) {
        notice = await editLocked({ id, version: base, title, html });
        next = '#/d/' + id;
      } else if (privatePost || asPrivate) {
        const result = privatePost
          ? await vault('edit', { id, version: base, title, html })
          : await vault('create', { title, html, gid, created: stamp() });
        next = privatePath(result.id);
        notice = '비공개로 저장했어요.';
      } else {
        const result = await savePublic({ id, gid, title, html, base }, bar, null, saving);
        if (!result) return;
        next = `#/d/${result.id}`;
        notice = result.notice || `${id ? '저장했어요' : '공개했어요'}. 다른 사람에게는 몇 분 뒤 보여요.`;
      }
      dirty = false; clearTimeout(timer);
      if (privatePost) pending.delete(id); else await drafts.del(key);
      if (bar.isConnected && on()) {
        toast(notice);
        location.replace(next);
      }
    } catch (e) {
      dirty = true;
      await keep();
      toast((e.userMessage || '저장하지 못했어요.') + (privatePost ? ' 저장하기 전에 탭을 닫지 마세요.' : warned ? '' : ' 이 기기에 임시 보관했어요.'));
      if (e.code === 'auth') location.hash = '#/login';
    } finally { busy = false; editorPage.inert = false; pressed.textContent = label; }
  }

  /* 화면 */
  const bar = el('div', { class: 'bar' },
    el('div', { class: 'bar1' }, el('a', { class: 'link', href: privatePost && !privatePost.locked ? privatePath(id) : id ? `#/d/${id}` : gid ? `#/g/${gid}` : '#/' }, '나가기'), el('span', { class: 'sp' }), ...[privateBtn, saveBtn].filter(Boolean)),
    toolRow, ctxRow);
  const note = others ? [el('p', { class: 'meta' }, el('span', {}, `이 기기에 쓰던 글이 ${others}개 있어요.`), el('a', { href: '#/box/drafts' }, '보기'))] : [];
  const editorPage = el('div', { class: 'ed', lang: 'ko' }, bar, el('section', { class: 'page' }, ...note, titleBox, err, tocBox, ed, file));
  main.replaceChildren(editorPage);
  document.body.classList.add('editing');
  document.title = (id ? '편집' : '글쓰기') + ' · kiryuine';
  redraw();
  fitTitle();
  addEventListener('resize', fitTitle);
  const vv = window.visualViewport;              // iPhone: 키보드가 올라와 화면이 밀려도 단추줄이 보이는 곳에
  const pin = () => { bar.style.transform = vv.offsetTop > 0 ? `translateY(${vv.offsetTop}px)` : ''; };
  vv?.addEventListener('scroll', pin); vv?.addEventListener('resize', pin);
  if (!id && !title) titleBox.focus();

  active = async () => {
    removeEventListener('resize', fitTitle);
    toolResize.disconnect();
    for (const row of [toolRow, ctxRow]) row.removeEventListener('scroll', toolScroll);
    document.removeEventListener('selectionchange', onSel);
    document.removeEventListener('visibilitychange', onHide);
    removeEventListener('pagehide', keep);
    removeEventListener('beforeunload', unsaved);
    vv?.removeEventListener('scroll', pin); vv?.removeEventListener('resize', pin);
    await keep();
  };
}

// With no category list, the same password fields change an existing lock.
function publicationDialog(groups, gid, republish) {
  const changing = !groups;
  return new Promise(resolve => {
    const dialog = el('dialog', { class: 'destination', lang: 'ko', 'aria-label': changing ? '글 비밀번호 변경' : '발행 설정' });
    const field = (label, input) => el('label', { class: 'field' }, label, input);
    const category = el('select', { 'aria-label': '저장할 카테고리' });
    const visibility = el('select', { 'aria-label': '공개 범위' },
      el('option', { value: 'public' }, '전체 공개'), el('option', { value: 'locked' }, '잠금 · 비밀번호 필요'));
    if (groups) {
      const tree = groupTree(groups);
      category.append(el('option', { value: '', disabled: true }, '카테고리 선택'),
        ...tree.order.map(g => el('option', { value: g.id }, tree.label(g))));
      category.value = groups.some(g => g.id === gid) ? gid : '';
      dialog.append(field('저장할 카테고리', category), field('공개 범위', visibility));
    }
    const secret = () => el('input', { type: 'password', autocomplete: 'new-password', maxLength: 256 });
    const password = secret(), repeat = secret();
    const warning = el('p', { class: 'hint' }, '본문과 사진이 공개 GitHub 저장소에 올라갑니다. 다시 비공개로 바꿔도 공개 기록은 남아요.');
    const error = el('p', { class: 'mismatch', role: 'alert', hidden: true }, '비밀번호가 일치하지 않아요.');
    const access = el('div', {},
      el('p', { class: 'hint' }, changing ? '저장하면 이전 비밀번호는 사용할 수 없어요.' : '제목은 공개되고, 본문과 사진은 비밀번호를 입력해야 볼 수 있어요.'),
      field(changing ? '새 글 비밀번호' : '글 비밀번호', password), field('비밀번호 확인', repeat), error);
    const locked = () => changing || visibility.value === 'locked';
    let choice = null;
    const ok = button('', () => {
      if (ok.disabled) return;
      choice = { destination: groups?.find(g => g.id === category.value), password: locked() ? password.value : null };
      dialog.close();
    }, 'btn pri');
    const update = () => {
      const protect = locked();
      warning.hidden = protect || !republish;
      access.hidden = !protect;
      if (!protect) password.value = repeat.value = '';
      const match = password.value === repeat.value;
      error.hidden = !protect || !repeat.value || match || (document.activeElement === repeat && password.value.startsWith(repeat.value));
      ok.disabled = (!changing && !category.value) || (protect && (!password.value.trim() || !match));
      ok.textContent = changing ? '변경' : protect ? '잠금 발행' : '공개 발행';
    };
    const cancel = () => dialog.close();
    dialog.append(warning, access, el('div', { class: 'row' }, button('취소', cancel), ok));
    dialog.addEventListener('input', update);
    dialog.addEventListener('change', update);
    repeat.addEventListener('blur', update);
    dialog.addEventListener('cancel', cancel);
    dialog.addEventListener('close', () => {
      removeEventListener('hashchange', cancel);
      password.value = repeat.value = '';
      dialog.remove();
      resolve(choice);
    }, { once: true });
    addEventListener('hashchange', cancel);
    update();
    document.body.append(dialog);
    dialog.showModal();
  });
}

// Only metadata and a title-only preview card can cross into the public repository.
async function writeLockedMetadata(site, head, id) {
  const preview = { path: cardPath(id), text: card(location.origin, id, site.docs[id].title, '') };
  await commit('Update locked post listing', [siteFile(site), preview], [], head);
  setSite(site);
}

async function publishLocked(site, head, { title, html, at, fromPrivate, destination, password }) {
  const saved = fromPrivate ? ref(fromPrivate) : await vault('create', { title, html, created: at, gid: destination.id });
  const { id } = saved;
  if (site.docs[id]) throw fail('stale', '이 글이 이미 목록에 있어요. 새로고침 후 확인해 주세요.');
  let lock;
  try { lock = await vault('protect', { ...saved, password }); }
  catch (e) {
    if (fromPrivate) throw e;
    throw fail(e.code, '본문은 저장했지만 잠금 설정을 확인하지 못했어요. Private에서 확인해 주세요.');
  }
  site.docs[id] = { title, created: fromPrivate?.created || at, updated: at.slice(0, 10), locked: true, hidden: false };
  destination.docs.push(id);
  try {
    await writeLockedMetadata(site, head, id);
  } catch (e) {
    // Fail closed even if GitHub accepted the commit but its response was lost.
    try { await vault('unprotect', lock); }
    catch { throw fail(e.code, '잠금 상태를 확인하지 못했어요. 글 목록과 Private에서 확인해 주세요.'); }
    throw fail(e.code, '제목을 목록에 올리지 못해 본문을 Private에 저장했어요.');
  }
  pending.delete(id);
  return { id, notice: '잠금 글로 발행했어요. 목록에는 몇 분 뒤에 보여요.' };
}

async function editLocked({ id, version, title, html }) {
  const r = await read([SITE]);
  const site = parseSite(r.files[0]), meta = site.docs[id];
  if (!meta?.locked) throw fail('stale', '잠금 상태가 바뀌었어요. 새로고침한 뒤 확인해 주세요.');
  await vault('edit', { id, version, title, html });
  if (meta.title !== title || meta.updated !== today()) {
    meta.title = title;
    meta.updated = today();
    try { await writeLockedMetadata(site, r.head, id); }
    catch { return '잠금 글은 저장했지만 목록에 반영하지 못했어요. 다시 편집해 저장해 주세요.'; }
  }
  return '잠금 글을 저장했어요.';
}

// Send content to GitHub only after an explicit public publish or public edit.
async function savePublic({ id, gid, title, html, base }, root, fromPrivate = null, onConfirm = () => {}) {
  const docId = id || fromPrivate?.original || newId('d');
  const r = await read(id ? [SITE, docPath(id), cardPath(id)] : [SITE]);
  const before = parseSite(r.files[0]), site = structuredClone(before), old = site.docs[docId], at = stamp();
  if (!root.isConnected) return;
  if (id && (!old || old.hidden || old.locked || !r.files[1])) throw fail('gone', '공개 상태가 바뀌었어요. 새로고침한 뒤 확인해 주세요.');
  if (id && base && r.files[1].oid !== base && !(await ask('다른 곳에서 바뀌었어요. 내 글로 덮어쓸까요?', '덮어쓰기'))) return;
  if (!id && old) throw fail('stale', '같은 주소의 글이 이미 공개되어 있어요. 공개 글을 확인해 주세요.');
  if (!site.groups.length) site.groups.push({ id: newId('g'), title: '글', docs: [] });
  if (!id) {
    const choice = await publicationDialog(site.groups, gid, !!fromPrivate);
    if (!choice || !root.isConnected || !on()) return;
    onConfirm();
    if (choice.password) return publishLocked(site, r.head, { title, html, at, fromPrivate, ...choice });
    choice.destination.docs.push(docId);
  }
  const frag = clean(html, { draft: true }), adds = [];
  for (const img of frag.querySelectorAll('img')) {       // 새 사진은 내용에서 이름을 지어 글과 한 번에 올려요
    const m = (img.getAttribute('src') || '').match(/^data:image\/(\w+);base64,(.+)$/);
    if (!m) continue;
    const bytes = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].slice(0, 8).map((b) => b.toString(16).padStart(2, '0')).join('');
    const path = `img/${hash}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`;
    recent.set(path, img.getAttribute('src'));
    if (!uploaded.has(path) && !adds.some((a) => a.path === path)) adds.push({ path, b64: m[2] });
    img.setAttribute('src', path);
  }
  site.docs[docId] = old ? { ...old, title, updated: at.slice(0, 10) }
    : { title, created: fromPrivate?.created || at, updated: at.slice(0, 10), hidden: false };
  if (id && !site.groups.some(g => g.docs.includes(id))) site.groups[0].docs.push(id);
  const text = toHTML(frag) + '\n', c = await cards(r, before, site, { [docId]: text });
  if (!root.isConnected || !on()) return;
  const lock = fromPrivate && await vault('begin', ref(fromPrivate));
  try {
    await commit(`글 저장: ${title}`, [{ path: docPath(docId), text }, siteFile(site), ...adds, ...c.adds], c.dels, r.head);
  } catch (e) {
    if (lock) await vault('cancel', lock).catch(() => {});
    throw e;
  }
  for (const a of adds) uploaded.add(a.path);
  setBody(docId, plain(frag));
  setSite(site);
  if (lock) {
    pending.delete(fromPrivate.id);
    try { await vault('finish', lock); }
    catch { return { id: docId, notice: '공개됐어요. 비공개 사본이 남아 있는지 확인해 주세요.' }; }
  }
  return { id: docId };
}

/* ── 목차: 묶음의 순서 · 이름, 글 옮기기 · 비공개 전환 ── */

export function categoryHeading(group) {
  const name = button(group.title, edit, 'category-name');
  name.title = 'Rename category';
  const heading = el('h1', { class: 'category-heading' }, name);

  function edit() {
    if (!on()) return route();
    const input = el('input', { type: 'text', value: group.title, maxLength: 40,
      'aria-label': 'Category name', enterKeyHint: 'done', autocomplete: 'off' });
    const icon = (label, path, fn) => {
      const b = withIcon(button('', fn, 'post-icon'), path);
      b.title = label;
      b.setAttribute('aria-label', label);
      return b;
    };
    const cancel = () => {
      heading.removeEventListener('keydown', keys);
      heading.replaceChildren(name);
      name.focus();
    };
    async function save() {
      if (heading.inert) return;
      const title = input.value.trim();
      if (!title) { input.focus(); return toast('Enter a category name.'); }
      if (title === group.title) return cancel();
      heading.inert = true;
      const ok = await run(async () => {
        // Merge only this name into the latest menu, preserving moves and new posts.
        const r = await read([SITE]);
        const site = parseSite(r.files[0]);
        const current = site.groups.find(g => g.id === group.id);
        if (!current || (current.title !== group.title && current.title !== title)) {
          throw fail('stale', 'This category changed elsewhere. Reload before renaming it.');
        }
        if (current.title !== title) {
          current.title = title;
          await commit('Rename category', [siteFile(site)], [], r.head);
        }
        if (on()) setSite(site);
      }, 'Category renamed.');
      heading.inert = false;
      if (!heading.isConnected) return;
      if (!ok) return input.focus();
      await route();
      $('.category-name', main)?.focus({ preventScroll: true });
    }
    heading.replaceChildren(input, icon('Cancel', 'M6 6l12 12M18 6 6 18', cancel),
      icon('Save', 'M4 12l5 5L20 6', save));
    heading.addEventListener('keydown', keys);
    function keys(e) {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape') { e.preventDefault(); cancel(); }
      if (e.key === 'Enter' && e.target === input) { e.preventDefault(); save(); }
    }
    input.focus();
    input.select();
  }
  return heading;
}

const { projectManager } = await import('./projects.js' + release);
const projects = projectManager({ el, main, state, postOptions, button, page, message, toast, ask,
  run, fail, on, read, commit, gql, REPO, SITE, siteFile, setSite, route, today, esc, shrink });
export const addProjectOptions = projects.addOptions;

async function tocScreen() {
  const at = location.hash;
  if (active) await leave();
  if (location.hash !== at) return;
  message('Loading…');
  const r = await read([SITE]);
  if (location.hash !== at) return;
  const loaded = r.files[0]?.oid ?? null, work = parseSite(r.files[0]);
  const removed = new Map();
  let changes = 0;
  const open = new Set(work.groups.length === 1 ? [work.groups[0].id] : []);     // 글은 묶음을 펼쳤을 때만 보여요
  const touch = () => { changes++; draw(); };
  const moves = tocMoves(work, open, touch);
  const menu = $('#menu');
  function beforeProjects(event) {
    if (changes && event.target.closest('a[href="#/projects"]') && !event.metaKey && !event.ctrlKey) {
      event.preventDefault();
      toast('Save or cancel your category changes first.');
    }
  }
  menu.addEventListener('click', beforeProjects);
  active = () => { menu.removeEventListener('click', beforeProjects); moves.cancel(); };
  function grip(id, title) {
    return el('button', { type: 'button', class: 'grip', id, 'aria-label': 'Move ' + title,
      title: 'Drag to move · ⌥ + ↑ or ↓', 'aria-keyshortcuts': 'Alt+ArrowUp Alt+ArrowDown' });
  }
  const mini = (label, fn, off) => { const b = button(label, fn, 'mini'); b.disabled = !!off; return b; };

  async function save(bar) {
    if (work.groups.some((g) => !g.title.trim())) return toast('Enter a category name.');
    work.groups = groupTree(work.groups).order;
    bar.closest('.toc-edit').inert = true;
    $('.pri', bar).textContent = 'Saving…';
    const ok = await run(async () => {
      const now = await read([SITE]);
      if ((now.files[0]?.oid ?? null) !== loaded) throw fail('stale', 'Posts or categories changed elsewhere. Reload before editing the menu.');
      // A same-day body edit can leave site.json unchanged.
      if (removed.size && now.head !== r.head) throw stalePost();
      const notice = await saveListing(work, now.head, removed, '목차 고침');
      toast(notice || 'Saved. Changes may take a few minutes to appear.');
    });
    if (location.hash !== at) return;
    if (ok) tocScreen(); else draw();
  }

  async function stageDelete(section, title, ids, branch = null) {
    const keep = branch && work.groups.filter(g => !branch.has(g));
    // When deleting a category, keep posts still listed outside its subtree.
    const shared = branch && new Set(keep.flatMap(g => g.docs));
    const targets = [...ids].filter(id => !shared?.has(id));
    const posts = targets.filter(id => !work.docs[id].link);
    const links = targets.length - posts.length;
    const locked = posts.filter(id => work.docs[id].locked);
    if (locked.some(id => pending.has(id))) return toast('Save or discard your edits before deleting.');
    const children = branch ? branch.size - 1 : 0;
    const items = ['this category'];
    if (children) items.push(`${children} ${children === 1 ? 'subcategory' : 'subcategories'}`);
    if (posts.length) items.push(`${posts.length} ${posts.length === 1 ? 'post' : 'posts'}`);
    const scope = branch ? new Intl.ListFormat('en').format(items) : 'this post from all categories';
    let detail = `When you select Save, you’ll delete ${scope}.`;
    if (links) detail += ` ${links} ${links === 1 ? 'project' : 'projects'} will be unlisted. Project links will still work.`;
    if (ids.size > targets.length) detail += ' Posts listed in other categories will stay.';
    if (posts.length) detail += ' You cannot restore deleted posts from Archive.';
    if (locked.length) detail += ' Password access will stop and private images will be deleted.';
    if (posts.length > locked.length) detail += ' ' + historyNotice;
    section.inert = true;
    try {
      await run(async () => {
        // Pin vault versions before asking, so edits made during the warning survive.
        const versions = new Map();
        if (locked.length) {
          const list = await vault('list');
          for (const p of list.posts) {
            if (p.locked && !p.archived && p.title === work.docs[p.id]?.title) versions.set(p.id, p.version);
          }
          if (locked.some(id => !versions.has(id))) throw stalePost();
        }
        if (!section.isConnected || !on() || !await confirmDelete(title, detail)) return;
        if (!section.isConnected || location.hash !== at || !on()) return;
        for (const id of posts) removed.set(id, { id, locked: work.docs[id].locked, version: versions.get(id) });
        if (branch) work.groups = keep;
        detach(work, new Set(targets));
        touch();
      });
    } finally { section.inert = false; }
  }

  function addGroup() {
    const g = { id: newId('g'), title: 'New category', docs: [] };
    work.groups.push(g);
    touch();
    const input = document.getElementById('name-' + g.id);
    input.focus();
    input.select();
    input.scrollIntoView({ block: 'nearest' });
  }

  function draw() {
    const tree = groupTree(work.groups);
    const add = button('+', addGroup, 'add-root');
    add.title = 'Add category';
    add.setAttribute('aria-label', add.title);
    const status = el('div', { class: 'toc-status' },
      el('h1', {}, 'Menu settings'),
      el('output', { 'aria-live': 'polite' }),
      el('button', { type: 'button', class: 'mini' }, 'Clear selection'), add);
    const kids = [status];
    let branch;
    const options = (groups) => groups.map((g) => el('option', { value: g.id }, tree.label(g)));
    for (const g of tree.order) {
      const parent = tree.parent(g);
      const handle = grip('drag-group-' + g.id, g.title);
      const name = el('input', { type: 'text', value: g.title, id: 'name-' + g.id, maxLength: 40, 'aria-label': 'Category name' });
      name.addEventListener('input', () => { g.title = name.value; changes++; drawBar(); });
      name.addEventListener('change', () => {    // 이름을 고친 뒤 옮기기 목록에도 새 경로를 보여요
        handle.setAttribute('aria-label', 'Move ' + g.title);
        const titles = new Map(tree.order.map((x) => [x.id, tree.label(x)]));
        for (const o of main.querySelectorAll('.grp option')) if (titles.has(o.value)) o.textContent = titles.get(o.value);
      });
      g.docs = g.docs.filter((id) => work.docs[id]);
      const shown = open.has(g.id);
      const others = tree.order.filter((x) => x !== g);
      const ids = moves.list(g);
      const rows = !shown ? [] : ids.map((id) => {
        const d = work.docs[id];
        const to = el('select', { class: 'mini', 'aria-label': 'Move to another category' }, el('option', { value: '' }, 'Move'), ...options(others));
        to.addEventListener('change', () => {
          const t = others.find((x) => x.id === to.value);
          if (t) moves.send(id, t);
        });
        return el('li', { 'data-doc': id }, grip('drag-doc-' + id, d.title),
          el('button', { type: 'button', class: 'doc-title', id: 'pick-' + id }, d.title),
          ...(others.length ? [to] : []),
          ...(d.link ? [] : [lockButton(id), deleteButton(id)]));
      });
      function deleteButton(id) {
        const remove = button('', () => stageDelete(section, work.docs[id].title, new Set([id])), 'mini danger delete-post');
        remove.title = 'Delete';
        remove.setAttribute('aria-label', 'Delete ' + work.docs[id].title);
        return withIcon(remove, 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7');
      }
      function lockButton(id) {
        const lock = mini('', async e => {
          if (changes) return toast('Save your menu changes first.');
          const root = e.currentTarget.closest('.toc-edit');
          root.inert = true;
          try { await unpublish(id); } finally { root.inert = false; }
        });
        lock.classList.add('make-private');
        lock.title = 'Make private';
        lock.setAttribute('aria-label', lock.title);
        return withIcon(lock, 'M6 10h12a1 1 0 0 1 1 1v9H5v-9a1 1 0 0 1 1-1ZM8 10V7a4 4 0 1 1 8 0v3M12 14v2');
      }
      const fold = mini(String(ids.length), () => { if (shown) open.delete(g.id); else open.add(g.id); draw(); }, !ids.length);
      fold.setAttribute('aria-label', `${ids.length} ${ids.length === 1 ? 'post' : 'posts'}`);
      fold.setAttribute('aria-expanded', shown);
      const field = el('div', { class: 'group-actions' }, name, fold);
      const group = el('div', { class: 'grp', 'data-group': g.id },
        el('div', { class: 'grow' }, handle, field,
          button('Delete', () => {
            const branch = tree.order.filter(x => tree.path(x).includes(g));
            return stageDelete(section, tree.label(g), new Set(branch.flatMap(moves.list)), new Set(branch));
          }, 'mini danger')),
        ...(rows.length ? [el('ul', {}, ...rows)] : []));
      if (tree.children(g).length) group.classList.add('has-children');
      if (parent) {
        group.classList.add('nested');
        group.style.setProperty('--depth', tree.path(parent).length);
      } else {
        // tree.order visits each root immediately before all of its descendants.
        branch = el('div', { class: 'category-tree' });
        kids.push(branch);
      }
      branch.append(group);
    }
    kids.push(el('div', { class: 'savebar', hidden: true }));
    const section = page(...kids);
    section.classList.add('toc-edit');
    moves.bind(section, tree);
    drawBar();
  }
  function drawBar() {
    const bar = $('.savebar', main);
    bar.hidden = !changes;
    bar.replaceChildren(button('Cancel', () => tocScreen()), button('Save', () => save(bar), removed.size ? 'btn pri danger' : 'btn pri'));
    if (removed.size) bar.prepend(el('span', { role: 'status' }, `${removed.size} ${removed.size === 1 ? 'post' : 'posts'} to delete`));
  }
  draw();
}

/* ── Published (public or locked) / Private / Archived ── */

export function postTabs(current) {
  return el('nav', { class: 'post-tabs', 'aria-label': 'Post status' },
    ...[['all', 'Published'], ['private', 'Private'], ['box', 'Archived']].map(([key, name]) =>
      el('a', { href: '#/' + key, ...(key === current ? { 'aria-current': 'page' } : {}) }, name)));
}

function privatePost(post) {
  const { id, archived, title, html, created, gid } = post;
  // Keep the title out of browser history.
  document.title = (archived ? 'Archive' : 'Private') + ' · kiryuine';
  const body = el('div', { class: 'body', lang: 'ko' });
  body.append(clean(html, { draft: true }));
  const toc = outline(body);
  if (toc) body.classList.add('numbered');
  const actions = el('div', { class: 'meta post-meta private-actions' }, el('time', { dateTime: created }, created.replace('T', ' ')));
  const article = el('article', { class: 'page' },
    el('a', { class: 'crumb', href: archived ? '#/box' : '#/private' }, archived ? 'Archived' : post.locked ? 'Locked · Unlisted' : 'Private'),
    el('h1', {}, title), actions,
    ...(post.original && state.site.docs[post.original] ? [el('p', { class: 'note' }, 'A public copy of this post still exists.')] : []),
    ...[toc].filter(Boolean),
    body.childNodes.length ? body : el('p', { class: 'note' }, 'No content yet.'));
  const action = (label, fn, cls = '') => button(label, async () => {
    article.inert = true;
    try { await run(fn); } finally { article.inert = false; }
  }, cls);
  const update = async (op, next, notice) => {
    await vault(op, ref(post));
    pending.delete(id);
    if (!article.isConnected) return;
    toast(notice);
    if (location.hash === next) route(); else location.replace(next);
  };
  const remove = action(archived ? 'Delete forever' : 'Delete', async () => {
    if (pending.has(id)) return toast('Save or discard your edits before deleting.');
    const history = post.original ? ' Earlier public versions remain in GitHub history.' : '';
    const detail = 'This will permanently delete the post and its private images. You cannot undo this.' + history;
    if (!await confirmDelete(title, detail, 'Delete forever') || !article.isConnected || !on()) return;
    await deletePrivate(post);
    if (!article.isConnected) return;
    toast('Deleted permanently.');
    location.replace(archived ? '#/box' : '#/private');
  }, 'danger');
  if (post.locked) {
    actions.append(action('Make private', () => unpublish(id, { locked: true })));
  } else if (state.site.docs[id]?.locked) {
    actions.append(action('Remove public title', () => unpublish(id, { locked: true })));
  } else if (archived) {
    actions.append(postOptions(
      action('Restore', () => update('restore', privatePath(id), 'Restored to Private.')), remove));
  } else {
    actions.append(postOptions(el('a', { href: '#/pe/' + id }, 'Edit'),
      action('Publish', async () => {
        if (pending.has(id)) return toast('Save or discard your edits before publishing.');
        const result = await savePublic({ title, html, gid }, article, post);
        if (!result || !article.isConnected) return;
        toast(result.notice || 'Published. The public site may take a few minutes to update.');
        location.replace(`#/d/${result.id}`);
      }),
      action('Archive', async () => {
        if (pending.has(id)) return toast('Save or discard your edits before archiving.');
        await update('archive', '#/box', 'Archived.');
      }), remove));
  }
  main.replaceChildren(article);
}

async function box(kind, focus) {
  const at = location.hash, archived = kind === 'box';
  message('Loading…');
  const { posts } = await vault('list');
  const mine = archived ? (await unsent()).sort((a, b) => (b[1].t || 0) - (a[1].t || 0)) : [];
  if (location.hash !== at || !on()) return;
  const rows = posts.filter(d => !!d.archived === archived && !(d.locked && state.site.docs[d.id]?.locked)).map(d =>
    el('li', {}, el('a', { href: privatePath(d.id) }, el('span', {}, d.title), el('small', {}, d.locked ? 'Locked · Unlisted' : d.created.replace('T', ' ')))));
  const drafted = mine.map(([k, d]) => el('li', {}, el('a', { href: `#/new/${d.gid || ''}/${k}` }, d.title || 'Untitled', el('small', {}, when(d.t))),
    el('a', { class: 'mini', href: `#/new/${d.gid || ''}/${k}` }, 'Resume'),
    button('Discard', async () => {
      if (!(await ask('Discard this draft? This cannot be undone.', 'Discard', 'Cancel'))) return;
      await drafts.del(k);
      toast('Draft discarded.');
      if (location.hash === at) route();
    }, 'mini')));
  const head = drafted.length ? el('h2', {}, 'Drafts') : null;
  const legacy = Object.entries(state.site.docs).filter(([, d]) => d.hidden && !d.link);
  page(el('h1', {}, archived ? 'Archive' : 'Private posts'), postTabs(kind),
    rows.length ? el('ul', { class: 'list' }, ...rows)
      : el('p', { class: 'note' }, archived ? 'No archived posts.' : 'No private posts.'),
    ...(archived && legacy.length ? [el('h2', {}, 'Hidden on this site only'),
      el('p', { class: 'note' }, 'These older posts are still public on GitHub.'),
      el('ul', { class: 'rows' }, ...legacy.map(([id, d]) => el('li', {},
        el('a', { href: '#/d/' + id }, d.title), button('Make private', () => unpublish(id), 'mini'))))] : []),
    ...(head ? [head, el('p', { class: 'note' }, 'Drafts are stored in this browser only.'), el('ul', { class: 'rows' }, ...drafted)] : []));
  if (focus === 'drafts') head?.scrollIntoView();
}

/* ── 지난 판: 본문이 바뀐 커밋마다 한 판. 골라서 보고, 그 판으로 되돌릴 수 있어요 ── */

async function pastScreen(id) {
  const d = state.site.docs[id];
  if (!d) return message('없는 글이에요.');
  let gone = false;
  active = () => { gone = true; };               // 다른 화면으로 가면 늦게 온 답은 버려요
  message('불러오는 중…');
  const nodes = await readPast(id);
  if (gone) return;
  if (location.hash !== `#/h/${id}`) history.replaceState(null, '', `#/h/${id}`);   // 판 주소로 들어와도 목록 주소에서 시작해요: 그래야 '목록으로'가 늘 목록에 닿아요
  document.title = '지난 판 · kiryuine';
  const top = () => [el('a', { class: 'crumb', href: `#/d/${id}` }, d.title), el('h1', {}, '지난 판')];

  function list(y = 0) {                         // 맨 위가 지금 판이에요. 줄마다 때가 먼저: 한 글의 저장 기록은 이름이 다 '글 저장: 제목'이라서
    const rows = nodes.map((c, i) => {
      const b = el('button', { type: 'button' }, el('span', {}, when(c.committedDate)), el('small', {}, (i ? '' : '지금 판 · ') + c.messageHeadline.split(': ')[0]));
      b.addEventListener('click', () => view(c, !i));
      return el('li', {}, b);
    });
    page(...top(), rows.length ? el('ul', { class: 'list' }, ...rows) : el('p', { class: 'note' }, '지난 판이 없어요.'),
      ...(rows.length >= PAST ? [el('p', { class: 'note' }, `최근 ${PAST}개까지 보여요.`)] : []));
    scrollTo(0, y);
  }

  async function view(c, now) {
    const y = scrollY;
    let html = null;
    message('불러오는 중…');
    const ok = await run(async () => { html = await readAt(c.oid, id); });
    if (gone) return;
    if (!ok) return list(y);
    const body = el('div', { class: 'body' }, clean(html));
    if (body.querySelectorAll(':scope > h2, :scope > h3').length > 1) body.classList.add('numbered');
    patchImages(body);
    const meta = el('p', { class: 'meta' }, el('span', {}, `${now ? '지금 판 · ' : ''}${when(c.committedDate)} · ${c.messageHeadline}`));
    if (!now && html != null) { const back = button('이 판으로 되돌리기', () => restore(html, back), ''); meta.append(back); }
    meta.append(button('목록으로', () => history.back(), ''));
    page(...top(), meta, body.childNodes.length ? body : el('p', { class: 'note' }, '이 판에는 본문이 없어요.'));
    scrollTo(0, 0);
    history.pushState(null, '', `#/h/${id}/${c.oid}`);   // 판마다 주소를 하나 더해요: 뒤로 가면 목록으로 돌아가요
  }

  async function restore(html, b) {              // 커밋 1개: 본문 · 목차의 날짜
    if (!(await ask('이 판으로 되돌릴까요? 지금 글도 지난 판에 남아요.', '되돌리기'))) return;
    b.disabled = true;
    const ok = await run(async () => {
      const r = await read([SITE, docPath(id), cardPath(id)]);
      const before = parseSite(r.files[0]), site = structuredClone(before);
      if (!site.docs[id] || site.docs[id].locked) throw fail('gone', '공개 글을 찾을 수 없어요.');
      if (r.files[1]?.text === html) throw fail('same', '지금 판과 같아요.');
      site.docs[id].updated = today();           // 제목 · 숨김 · 묶음은 그대로 두고 날짜만 바꿔요
      const c = await cards(r, before, site, { [id]: html });
      await commit(`되돌림: ${site.docs[id].title}`, [{ path: docPath(id), text: html }, siteFile(site), ...c.adds], c.dels, r.head);
      setBody(id, plain(clean(html)));
      setSite(site);
    }, d.hidden ? '되돌렸어요.' : '되돌렸어요. 다른 사람에게는 몇 분 뒤 보여요.');
    if (ok && !gone) location.hash = `#/d/${id}`; else b.disabled = false;
  }

  list();
}
