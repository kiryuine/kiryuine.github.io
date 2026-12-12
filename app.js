// 읽기 화면 · 메뉴 · 길 찾기. 글쓰기와 관리(admin.js)는 필요할 때만 불러와요.

export const $ = (s, root = document) => root.querySelector(s);
export const main = $('main');
export const state = { site: { groups: [], docs: {} }, admin: null };

const INERT = document.implementation.createHTMLDocument('');   // 여기서 만든 요소는 화면에 붙기 전까지 아무것도 불러오지 않아요
const make = (doc) => (tag, props = {}, ...kids) => {
  const n = doc.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') n.className = v; else if (k in n) n[k] = v; else n.setAttribute(k, v);
  }
  n.append(...kids);
  return n;
};
export const el = make(document);
const ie = make(INERT);

/* ── 본문 정리: 허용한 요소만 새로 만들어요 (읽기 · 붙여넣기 · 저장이 모두 이 함수를 써요) ── */

const SKIP = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'IFRAME', 'OBJECT', 'EMBED', 'NOSCRIPT', 'TITLE', 'META', 'LINK', 'HEAD', 'SVG', 'MATH', 'SELECT', 'TEXTAREA', 'BUTTON', 'INPUT', 'VIDEO', 'AUDIO', 'CANVAS']);
const BLOCK = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'TABLE', 'BLOCKQUOTE', 'HR', 'FIGURE', 'FIGCAPTION', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'PRE', 'DL', 'DT', 'DD']);
const HAS_BLOCK = 'p,div,h1,h2,h3,h4,h5,h6,ul,ol,table,blockquote,hr,figure,section,article,pre';
const DIM = /^(gray|grey|#6e6e73|rgb\(110, ?110, ?115\))$/i;
const IMG_PATH = /^img\/[A-Za-z0-9._-]+$/;
const IMG_DATA = /^data:image\/(jpeg|png|gif);base64,[A-Za-z0-9+/=]+$/;
const tagOf = (n) => n.tagName.toUpperCase();
const text = (s) => s.replace(/\s*\n\s*/g, ' ');

function safeHref(h) {
  h = (h || '').trim();
  if (h.startsWith('#/')) return h;
  try { return /^(https?|mailto|tel):$/.test(new URL(h).protocol) ? h : null; } catch { return null; }
}

function image(n, o) {
  const src = n.getAttribute('src') || '';
  if (!IMG_PATH.test(src) && !(o.draft && IMG_DATA.test(src))) return null;
  const i = ie('img', { alt: n.getAttribute('alt') || '' });
  i.setAttribute('src', src);
  if (n.classList.contains('s')) i.className = 's';
  return i;
}

function one(n, dst, o) {                       // 줄 안 요소 하나
  if (n.nodeType === 3) {
    const t = text(n.data);
    if (!t) return;
    if (!o.dim) return dst.append(t);
    if (dst.lastChild?.nodeName === 'SPAN') dst.lastChild.append(t); else dst.append(ie('span', { class: 'dim' }, t));
    return;
  }
  if (n.nodeType !== 1) return;
  const t = tagOf(n);
  if (SKIP.has(t)) return;
  if (t === 'BR') return dst.append(ie('br'));
  if (t === 'IMG') { const i = image(n, o); if (i) dst.append(i); return; }
  const color = n.getAttribute('color') || n.style?.color || '';
  const dim = n.classList.contains('dim') || (color ? DIM.test(color) : o.dim);
  const weight = n.style?.fontWeight || '';
  let box = dst;
  if (!o.strong && (t === 'B' || t === 'STRONG' || weight === 'bold' || +weight >= 600)) box = ie('strong');
  else if (t === 'A' && !o.a) { const h = safeHref(n.getAttribute('href')); if (h) { box = ie('a', { href: h }); if (/^https?:/i.test(h)) { box.target = '_blank'; box.rel = 'noopener'; } } }
  const inner = { ...o, dim, strong: o.strong || box.nodeName === 'STRONG', a: o.a || box.nodeName === 'A' };
  for (const k of n.childNodes) one(k, box, inner);
  if (box !== dst && box.childNodes.length) dst.append(box);
}

function flat(src, dst, o) {                    // 칸 · 목록 줄: 안쪽 문단은 줄바꿈으로 펴요
  for (const k of src.childNodes) {
    if (k.nodeType === 1 && BLOCK.has(tagOf(k))) {
      if (dst.lastChild && dst.lastChild.nodeName !== 'BR') dst.append(ie('br'));
      flat(k, dst, o);
      if (dst.lastChild && dst.lastChild.nodeName !== 'BR') dst.append(ie('br'));
    } else one(k, dst, o);
  }
}

function trim(box) {                            // 앞뒤 빈 줄바꿈 떼기
  const blank = (n) => n && (n.nodeName === 'BR' || (n.nodeType === 3 && !n.data.trim()));
  while (blank(box.firstChild)) box.firstChild.remove();
  while (blank(box.lastChild)) box.lastChild.remove();
  return box;
}
const filled = (box) => box.textContent.trim() || box.querySelector('img');

function list(n, o) {
  const l = ie(n.tagName.toLowerCase());
  for (const c of n.children) {
    const t = tagOf(c);
    if (t === 'UL' || t === 'OL') { const sub = list(c, o); if (sub) (l.lastElementChild || l).append(...(l.lastElementChild ? [sub] : sub.children)); continue; }
    if (t !== 'LI') continue;
    const li = ie('li'), subs = [];
    for (const k of c.childNodes) {
      if (k.nodeType === 1 && /^(UL|OL)$/.test(tagOf(k))) { const sub = list(k, o); if (sub) subs.push(sub); }
      else if (k.nodeType === 1 && BLOCK.has(tagOf(k))) { if (li.lastChild && li.lastChild.nodeName !== 'BR') li.append(ie('br')); flat(k, li, o); }
      else one(k, li, o);
    }
    trim(li).append(...subs);
    if (li.childNodes.length) l.append(li);
  }
  return l.children.length ? l : null;
}

function table(n, o) {
  const head = ie('thead'), body = ie('tbody');
  for (const r of n.rows) {
    const tr = ie('tr');
    let allTh = true;
    for (const c of r.cells) {
      const th = c.tagName === 'TH';
      allTh = allTh && th;
      const d = ie(th ? 'th' : 'td');
      flat(c, d, o);
      tr.append(trim(d));
    }
    if (tr.children.length) (allTh && !body.children.length ? head : body).append(tr);
  }
  const t = ie('table');
  if (head.children.length) t.append(head);
  if (body.children.length) t.append(body);
  return t.children.length ? t : null;
}

function blocks(src, dst, o) {
  let p = null;
  const flush = () => { if (p && filled(trim(p))) dst.append(p); p = null; };
  for (const n of src.childNodes) {
    if (n.nodeType === 3) { if (n.data.trim() || p) { p = p || ie('p'); one(n, p, o); } continue; }
    if (n.nodeType !== 1) continue;
    const t = tagOf(n);
    if (SKIP.has(t)) continue;
    if (!BLOCK.has(t)) { p = p || ie('p'); one(n, p, o); continue; }
    flush();
    if (/^H[1-6]$/.test(t)) { const s = n.textContent.replace(/\s+/g, ' ').trim(); if (s) dst.append(ie(t <= 'H2' ? 'h2' : 'h3', {}, s)); }
    else if (t === 'UL' || t === 'OL') { const l = list(n, o); if (l) dst.append(l); }
    else if (t === 'TABLE') { const tb = table(n, o); if (tb) dst.append(tb); }
    else if (t === 'HR') dst.append(ie('hr'));
    else if (t === 'BLOCKQUOTE') { const b = ie('blockquote'); blocks(n, b, o); if (b.childNodes.length) dst.append(b); }
    else if (n.querySelector(HAS_BLOCK)) blocks(n, dst, o);
    else { const q = ie('p'); for (const k of n.childNodes) one(k, q, o); if (filled(trim(q))) dst.append(q); }
  }
  flush();
}

export function clean(html, { draft = false } = {}) {
  const src = new DOMParser().parseFromString(String(html || ''), 'text/html').body;
  const out = INERT.createDocumentFragment();
  blocks(src, out, { draft, dim: false, strong: false, a: false });
  return out;
}
export const toHTML = (frag) => [...frag.childNodes].map((n) => n.outerHTML).join('\n');

/* ── 문서 안 목차: 큰 제목 · 작은 제목에서 자동으로 만들어요 ── */

export function outline(body, base) {            // base 가 있으면 주소도 같이 바꿔요 (읽기 화면)
  const hs = [...body.querySelectorAll(':scope > h2, :scope > h3')];
  hs.forEach((h, i) => { h.id = 'h' + (i + 1); });
  if (hs.length < 2) return null;
  const top = el('ol');
  let sub = null;
  for (const h of hs) {
    const a = el('a', { href: base ? `${base}/${h.id}` : '#' }, h.textContent);
    a.addEventListener('click', (e) => {
      e.preventDefault();
      h.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      if (base) history.replaceState(null, '', a.href);
    });
    const li = el('li', {}, a);
    if (h.tagName === 'H2' || !top.lastElementChild) { top.append(li); sub = null; }
    else { if (!sub) { sub = el('ol'); top.lastElementChild.append(sub); } sub.append(li); }
  }
  return el('nav', { class: 'toc', 'aria-label': '목차' }, el('p', {}, '목차'), top);
}

/* ── 알림: 토스트 하나, 막는 팝업 하나 ── */

let toastTimer;
export function toast(msg) {
  let t = $('.toast');
  if (!t) { t = el('div', { class: 'toast', role: 'status' }); document.body.append(t); }
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 3600);
}

export function ask(msg, yes, no = '그대로 두기') {
  return new Promise((done) => {
    const ok = el('button', { class: 'btn pri', type: 'button' }, yes);
    const cancel = el('button', { class: 'btn', type: 'button' }, no);
    const d = el('dialog', {}, el('p', {}, msg), el('div', { class: 'row' }, cancel, ok));
    const close = (v) => { d.close(); d.remove(); done(v); };
    ok.addEventListener('click', () => close(true));
    cancel.addEventListener('click', () => close(false));
    d.addEventListener('cancel', (e) => { e.preventDefault(); close(false); });
    document.body.append(d);
    d.showModal();
  });
}

/* ── 자료 읽기: 방문자는 사이트 파일을, 글쓴이 기기는 저장소의 최신본을 읽어요 ── */

export const isAdmin = () => !!state.admin?.on();
const ID = /^[a-z0-9-]+$/;

async function getSite() {
  if (isAdmin()) { try { return await state.admin.readSite(); } catch { /* 아래 사이트 파일로 */ } }
  const r = await fetch('data/site.json', { cache: 'no-cache' });
  if (!r.ok) throw new Error(r.status);
  return r.json();
}
async function getDoc(id) {
  if (isAdmin()) { try { return await state.admin.readDoc(id); } catch { /* 아래 사이트 파일로 */ } }
  const r = await fetch(`data/docs/${id}.html`, { cache: 'no-cache' });
  return r.ok ? r.text() : null;
}
export function setSite(site) { state.site = site; drawMenu(); }

/* ── 메뉴 ── */

const root = document.documentElement;
const btn = $('.menu-btn');
const menu = $('#menu');
const rest = document.querySelectorAll('main, footer');
const isOpen = () => root.classList.contains('menu-open');
let clearFind = () => {};
const setOpen = (open) => {
  root.classList.toggle('menu-open', open);
  btn.setAttribute('aria-expanded', open);
  btn.setAttribute('aria-label', open ? '메뉴 닫기' : '메뉴 열기');
  rest.forEach((n) => { n.inert = open; });
  if (!open && menu.contains(document.activeElement)) btn.focus();
  if (!open) clearFind();
};
btn.addEventListener('click', () => setOpen(!isOpen()));
$('.backdrop').addEventListener('click', () => setOpen(false));
menu.addEventListener('click', (e) => { if (e.target.closest('a, button')) setOpen(false); });
document.addEventListener('keydown', (e) => {
  if (!isOpen()) return;
  if (e.key === 'Escape') { setOpen(false); btn.focus(); return; }
  if (e.key !== 'Tab') return;
  const stops = [btn, ...menu.querySelectorAll('input, a[href], button')];
  const first = stops[0], last = stops[stops.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
});

export function drawMenu() {                    // 메뉴에는 묶음만. 글은 묶음 화면에서 고르거나 찾기로 바로 가요
  const { groups, docs } = state.site, admin = isAdmin();
  const seen = (id) => docs[id] && !docs[id].hidden;   // 숨긴 글은 보관함에만 보여요
  const find = el('input', { class: 'find', type: 'text', inputMode: 'search', enterKeyHint: 'search', autocomplete: 'off', placeholder: '글 찾기', 'aria-label': '글 찾기' });
  const list = el('ul');
  const draw = () => {
    const words = find.value.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) {
      list.replaceChildren(...groups.filter((g) => admin || g.docs.some(seen)).map((g) => el('li', {}, el('a', { href: `#/g/${g.id}` }, g.title))));
      return mark();
    }
    const found = new Map();
    for (const g of groups) for (const id of g.docs) {
      if (seen(id) && words.every((w) => docs[id].title.toLowerCase().includes(w))) found.set(id, g.title);
    }
    const hits = sortIds([...found.keys()]).map((id) => el('li', {}, el('a', { href: hrefOf(id) }, docs[id].title, el('small', {}, found.get(id)))));
    list.replaceChildren(...hits.slice(0, MAX_HITS));
    if (!hits.length) list.append(el('li', { class: 'none' }, '찾는 글이 없어요.'));
    else if (hits.length > MAX_HITS) list.append(el('li', { class: 'none' }, `${hits.length - MAX_HITS}개 더 있어요. 조금 더 적어 주세요.`));
  };
  find.addEventListener('input', draw);
  find.addEventListener('keydown', (e) => {      // Enter: 맨 위 글로. 한글을 조합하는 중이면 기다려요
    if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;
    const a = find.value.trim() && list.querySelector('a');
    if (a) location.assign(a.href);
  });
  clearFind = () => { if (find.value) { find.value = ''; draw(); } };
  const tools = el('div', { class: 'tools' });
  const act = (label, fn) => { const b = el('button', { type: 'button' }, label); b.addEventListener('click', fn); return b; };
  if (admin) tools.append(el('a', { href: '#/toc' }, '목차'), el('a', { href: '#/box' }, '보관함'), act('로그아웃', () => state.admin.logout()));
  else tools.append(el('a', { href: '#/login' }, '로그인'));
  menu.replaceChildren(find, list, tools);
  draw();
}
const MAX_HITS = 30;
const LINK = /^p\/[a-z0-9-]+\/$/;                // 프레젠테이션처럼 따로 된 페이지: 목록에서 그 페이지로 바로 가요
export const hrefOf = (id) => { const l = state.site.docs[id]?.link; return l && LINK.test(l) ? l : `#/d/${id}`; };

/* 글 순서: 기본은 가나다순, 바꾸면 최신순. 고른 순서는 이 기기에 기억해요 */
const ko = new Intl.Collator('ko', { numeric: true });
let newest = false;
try { newest = localStorage.getItem('kd_sort') === 'new'; } catch { /* 저장소를 못 쓰는 브라우저 */ }
export function sortIds(ids, docs = state.site.docs) {
  const name = (a, b) => ko.compare(docs[a].title, docs[b].title);
  return [...ids].sort(newest ? (a, b) => String(docs[b].updated).localeCompare(String(docs[a].updated)) || name(a, b) : name);
}
function setNewest(v) {
  newest = v;
  try { localStorage.setItem('kd_sort', v ? 'new' : 'name'); } catch { /* 저장소를 못 쓰는 브라우저 */ }
}
const groupOf = (id) => state.site.groups.find((g) => g.docs.includes(id));
function mark() {                                // 지금 보고 있는 묶음을 굵게
  const [, kind, id] = location.hash.split('/');
  const gid = kind === 'g' ? id : kind === 'd' ? groupOf(id)?.id : null;
  for (const a of menu.querySelectorAll('li a')) { if (a.getAttribute('href') === `#/g/${gid}`) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); }
}

/* ── 화면 ── */

export function message(msg) { main.replaceChildren(el('section', { class: 'page' }, el('p', { class: 'note' }, msg))); }

function showGroup(gid) {
  const { groups, docs } = state.site, admin = isAdmin();
  const g = groups.find((x) => x.id === gid);
  const ids = g ? sortIds(g.docs.filter((id) => docs[id] && !docs[id].hidden)) : [];   // 숨긴 글은 보관함에만 보여요
  if (!g || (!ids.length && !admin)) return message('없는 묶음이에요.');
  const meta = el('p', { class: 'meta' }, el('span', {}, `글 ${ids.length}개`));
  if (ids.length > 1) {
    const order = el('span', { class: 'order' });
    for (const [label, v] of [['가나다순', false], ['최신순', true]]) {
      const b = el('button', { type: 'button', 'aria-pressed': String(newest === v) }, label);
      b.addEventListener('click', () => { if (newest !== v) { setNewest(v); showGroup(gid); } });
      order.append(b);
    }
    meta.append(order);
  }
  if (admin) meta.append(el('a', { href: `#/new/${g.id}` }, '글쓰기'));
  const rows = ids.map((id) => el('li', {}, el('a', { href: hrefOf(id) }, el('span', {}, docs[id].title), el('small', {}, docs[id].updated))));
  main.replaceChildren(el('section', { class: 'page' }, el('h1', {}, g.title), meta, rows.length ? el('ul', { class: 'list' }, ...rows) : el('p', { class: 'note' }, '아직 글이 없어요.')));
  document.title = `${g.title} · kiryuine`;
  scrollTo(0, 0);
}

async function showDoc(id, anchor, seq) {
  const d = ID.test(id) && state.site.docs[id];
  if (!d || (d.hidden && !isAdmin())) return message('없는 글이에요.');
  if (hrefOf(id) !== `#/d/${id}`) return location.replace(hrefOf(id));
  const html = await getDoc(id);
  if (seq !== routeSeq) return;                  // 늦게 온 답이 다른 화면을 덮지 않게
  const body = el('div', { class: 'body' });
  body.append(clean(html));
  state.admin?.patchImages(body);
  const meta = el('p', { class: 'meta' }, el('span', {}, `최종 수정 ${d.updated}${d.hidden ? ' · 숨김' : ''}`));
  if (isAdmin()) {
    const hide = el('button', { type: 'button' }, d.hidden ? '보이기' : '숨기기');
    hide.addEventListener('click', () => state.admin.setHidden(id, !d.hidden));
    meta.append(el('a', { href: `#/e/${id}` }, '편집'), hide);
  }
  const g = groupOf(id);
  const crumb = d.hidden ? el('a', { class: 'crumb', href: '#/box' }, '보관함') : g && el('a', { class: 'crumb', href: `#/g/${g.id}` }, g.title);
  const page = el('article', { class: 'page' }, ...(crumb ? [crumb] : []), el('h1', {}, d.title), meta);
  const toc = outline(body, `#/d/${id}`);
  if (toc) page.append(toc);
  page.append(body.childNodes.length ? body : el('p', { class: 'note' }, '아직 내용이 없어요.'));
  main.replaceChildren(page);
  document.title = `${d.title} · kiryuine`;
  const target = anchor && document.getElementById(anchor);
  if (target) target.scrollIntoView(); else scrollTo(0, 0);
}

let routeSeq = 0;
const ADMIN = new Set(['login', 'new', 'e', 'toc', 'box']);
const loadAdmin = async () => (state.admin = state.admin || await import('./admin.js'));

export async function route() {
  const [, kind = '', id = '', sub = ''] = location.hash.split('/').map(decodeURIComponent);
  const seq = ++routeSeq;
  setOpen(false);
  mark();
  try {
    if (ADMIN.has(kind)) { const a = await loadAdmin(); if (seq === routeSeq) await a.show(kind, id); return; }
    await state.admin?.leave();
    if (seq !== routeSeq) return;
    if (kind === 'd') return await showDoc(id, sub, seq);
    if (kind === 'g') return showGroup(id);
    main.replaceChildren();
    document.title = 'kiryuine';
  } catch (e) {
    if (seq === routeSeq) message(e.userMessage || '불러오지 못했어요. 잠시 뒤 다시 해 주세요.');
  }
}

export async function refresh() { setSite(await getSite()); }

addEventListener('hashchange', route);
(async () => {
  let signedIn = false;
  try { signedIn = !!localStorage.getItem('kd_auth'); } catch { /* 저장소를 못 쓰는 브라우저 */ }
  if (signedIn) await loadAdmin().catch(() => {});
  try { await refresh(); } catch { drawMenu(); }
  route();
})();
