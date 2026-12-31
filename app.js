// 읽기 화면 · 메뉴 · 길 찾기. 글쓰기와 관리(admin.js)는 필요할 때만 불러와요.

import { groupTree } from './groups.js';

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
const act = (label, fn, props = {}) => { const b = el('button', { type: 'button', ...props }, label); b.addEventListener('click', fn); return b; };

/* ── 본문 정리: 허용한 요소만 새로 만들어요 (읽기 · 붙여넣기 · 저장이 모두 이 함수를 써요) ── */

const SKIP = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'IFRAME', 'OBJECT', 'EMBED', 'NOSCRIPT', 'TITLE', 'META', 'LINK', 'HEAD', 'SVG', 'MATH', 'SELECT', 'TEXTAREA', 'BUTTON', 'INPUT', 'VIDEO', 'AUDIO', 'CANVAS']);
const BLOCK = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'TABLE', 'BLOCKQUOTE', 'HR', 'FIGURE', 'FIGCAPTION', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'PRE', 'DL', 'DT', 'DD']);
const HAS_BLOCK = 'p,div,h1,h2,h3,h4,h5,h6,ul,ol,table,blockquote,hr,figure,section,article,pre';
const DIM = /^(gray|grey|#6e6e73|rgb\(110, ?110, ?115\))$/i;
const IMG_PATH = /^img\/[A-Za-z0-9._-]+$/;
const IMG_DATA = /^data:image\/(jpeg|png|gif);base64,[A-Za-z0-9+/=]+$/;
const tagOf = (n) => n.tagName.toUpperCase();
const text = (s) => s.replace(/\s*\n\s*/g, ' ');
const textIn = (n) => [...n.childNodes].map((k) => (k.nodeType === 3 ? k.data : k.nodeName === 'BR' ? '\n' : k.nodeType === 1 && !SKIP.has(tagOf(k)) ? textIn(k) : '')).join('');   // 글자만: 단추 · 아이콘 · 스타일 속 글자는 빼요

export function safeHref(h) {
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

function figure(n, o) {                         // 사진 설명: <figure>에 사진 하나와 설명(figcaption) 하나까지만, 그 밖에 글자가 없을 때. 설명은 글자만 남겨요
  const imgs = [...n.querySelectorAll('img')].filter((i) => !i.closest('noscript')), caps = n.querySelectorAll('figcaption'), rest = n.cloneNode(true);
  rest.querySelector('figcaption')?.remove();
  if (imgs.length !== 1 || caps.length > 1 || caps[0]?.contains(imgs[0]) || textIn(rest).trim()) return null;   // 다른 꼴은 예전처럼 풀어요
  const i = image(imgs[0], o), s = caps[0] ? textIn(caps[0]).replace(/\s+/g, ' ').trim() : '';
  return i ? ie('figure', {}, i, ...(s ? [ie('figcaption', {}, s)] : [])) : s ? ie('p', {}, s) : INERT.createDocumentFragment();   // 사진이 빠지면 설명은 문단으로 남겨요 (출처 같은 글이 말없이 사라지지 않게). 둘 다 없으면 빈 조각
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
  const thin = /^(normal|lighter|[1-5]\d\d)$/.test(weight);   // 굵기를 일부러 푼 자리: 구글 문서는 복사한 글을 통째로 <b style="font-weight:normal">에 담아요
  let box = dst;
  if (t === 'A' && !o.a) { const h = safeHref(n.getAttribute('href')); if (h) { box = ie('a', { href: h }); if (/^https?:/i.test(h)) { box.target = '_blank'; box.rel = 'noopener'; } } }
  else if (!o.strong && !thin && (t === 'B' || t === 'STRONG' || weight === 'bold' || +weight >= 600)) box = ie('strong');
  const inner = { ...o, dim, strong: o.strong || box.nodeName === 'STRONG', a: o.a || box.nodeName === 'A' };
  for (const k of n.childNodes) one(k, box, inner);
  if (box !== dst && box.childNodes.length) dst.append(box);
}

function flat(src, dst, o) {                    // 칸 · 목록 줄: 안쪽 문단은 줄바꿈으로 펴요
  if (tagOf(src) === 'FIGURE' && figure(src, o)?.childNodes.length === 0) return;   // 남는 게 없는 사진 설명은 건너뛰어요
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
  let p = null, f;
  const flush = () => { if (p && filled(trim(p))) dst.append(p); p = null; };
  for (const n of src.childNodes) {
    if (n.nodeType === 3) { if (n.data.trim() || p) { p = p || ie('p'); one(n, p, o); } continue; }
    if (n.nodeType !== 1) continue;
    const t = tagOf(n);
    if (SKIP.has(t)) continue;
    if (!BLOCK.has(t)) { p = p || ie('p'); one(n, p, o); continue; }
    flush();
    if (/^H[1-6]$/.test(t)) {
      const s = textIn(n).replace(/\s+/g, ' ').trim();
      if (!s) continue;
      const heading = ie(o.q ? 'p' : t <= 'H2' ? 'h2' : 'h3');
      if (n.querySelector('a[href]')) flat(n, heading, o);
      else heading.textContent = s;
      dst.append(heading);
    }
    else if (t === 'UL' || t === 'OL') { const l = list(n, o); if (l) dst.append(l); }
    else if (t === 'TABLE') { const tb = table(n, o); if (tb) dst.append(tb); }
    else if (t === 'HR') { if (!o.q) dst.append(ie('hr')); }   // 인용 속 구분선은 빼요
    else if (t === 'BLOCKQUOTE') { const b = ie('blockquote'); blocks(n, b, { ...o, q: true }); if (b.childNodes.length) dst.append(b); }
    else if (t === 'PRE') { for (const line of textIn(n.querySelector('code') || n).split('\n')) if (line.trim()) dst.append(ie('p', {}, line.trim())); }   // 코드: 줄마다 문단
    else if (t === 'FIGURE' && (f = figure(n, o))) dst.append(f);   // 사진 설명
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

const GAP = new Set([...BLOCK, 'TR', 'TH', 'TD', 'BR', 'IMG']);
export function plain(node) {                    // 찾기용 본문 글자: 문단 · 칸 · 줄바꿈 사이는 한 칸 띄워요
  const walk = (n) => {
    if (n.nodeType === 3) return n.data;
    const s = [...n.childNodes].map(walk).join('');
    return n.nodeType === 1 && GAP.has(tagOf(n)) ? ` ${s} ` : s;
  };
  return walk(node).replace(/\s+/g, ' ').trim().normalize('NFC');
}

/* ── 문서 안 목차: 큰 제목 · 작은 제목에서 자동으로 만들어요 ── */

export function outline(body, base) {            // base 가 있으면 주소도 같이 바꿔요 (읽기 화면)
  const hs = [...body.querySelectorAll(':scope > h2, :scope > h3')];
  hs.forEach((h, i) => { h.id = 'h' + (i + 1); });
  const titled = hs.filter(h => h.textContent.trim());
  if (titled.length < 2) return null;
  const top = el('ol');
  let sub = null;
  for (const h of titled) {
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
  const nav = el('nav', { class: 'toc', 'aria-label': 'Contents' });
  if (titled.length < 5 || body.contentEditable === 'true') {
    nav.append(el('p', {}, 'Contents'), top);
    return nav;
  }
  // Keep the text searchable and the disclosure keyboard-accessible with native details.
  const compact = matchMedia('screen and (max-width: 600px)');
  let small = compact.matches;
  const details = el('details', { open: !small }, el('summary', {}, 'Contents'), top);
  nav.classList.add('foldable');
  nav.append(details);
  const resize = new ResizeObserver(() => {
    if (!nav.isConnected) return resize.disconnect();
    if (small === compact.matches) return;
    small = compact.matches;
    details.open = !small;
  });
  resize.observe(nav);
  return nav;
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

export function ask(msg, yes, no = '그대로 두기', warning = '') {   // 예 true · 아니요 false · Esc나 뒤로 가기로 닫으면 null
  return new Promise((done) => {
    const ok = el('button', { class: warning ? 'btn pri danger' : 'btn pri', type: 'button' }, yes);
    const cancel = el('button', { class: 'btn', type: 'button' }, no);
    const d = el('dialog', warning ? { class: 'delete-warning', 'aria-label': warning, 'aria-describedby': 'delete-detail' } : {});
    if (warning) d.append(el('h2', {}, warning));
    d.append(el('p', warning ? { id: 'delete-detail' } : {}, msg), el('div', { class: 'row' }, cancel, ok));
    const dismiss = () => close(null);
    const close = (v) => { removeEventListener('hashchange', dismiss); d.close(); d.remove(); done(v); };
    addEventListener('hashchange', dismiss);
    ok.addEventListener('click', () => close(true));
    cancel.addEventListener('click', () => close(false));
    d.addEventListener('cancel', (e) => { e.preventDefault(); close(null); });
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
const siteDoc = async (id) => { const r = await fetch(`data/docs/${id}.html`, { cache: 'no-cache' }); return r.ok ? r.text() : null; };   // 사이트에 올라간 본문 (없으면 null)
async function getDoc(id) {
  if (isAdmin()) { try { return await state.admin.readDoc(id); } catch { /* 아래 사이트 파일로 */ } }
  return { html: await siteDoc(id) };
}
let loaded = false;                              // 목차(site.json)를 한 번이라도 읽었는지: 못 읽었으면 '글이 없다'고 하지 않아요
export function setSite(site) { state.site = site; loaded = true; drawMenu(); }

/* ── 메뉴 ── */

const root = document.documentElement;
const btn = $('.menu-btn');
const menu = $('#menu');
const rest = document.querySelectorAll('main, footer');
const isOpen = () => root.classList.contains('menu-open');
let clearFind = () => {};
// 직접 펼친 묶음만 새로고침 전까지 기억해요. 현재 위치에 따라 열린 묶음은 따로 처리해요.
const opened = new Set();
const expandMenu = new WeakMap();
const setOpen = (open) => {
  root.classList.toggle('menu-open', open);
  btn.setAttribute('aria-expanded', open);
  btn.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
  rest.forEach((n) => { n.inert = open; });
  if (!open && menu.contains(document.activeElement)) btn.focus();
  if (open) menu.scrollTop = 0;
  else clearFind();
};
btn.addEventListener('click', () => setOpen(!isOpen()));
$('.backdrop').addEventListener('click', () => setOpen(false));
menu.addEventListener('pointerdown', () => menu.classList.add('pointer-focus'));
menu.addEventListener('click', (e) => { if (e.target.closest('a, .tools button')) setOpen(false); });
document.addEventListener('keydown', (e) => {
  if (!isOpen()) return;
  if (['Tab', 'Enter', ' '].includes(e.key)) menu.classList.remove('pointer-focus');
  if (e.key === 'Escape') { setOpen(false); btn.focus(); return; }
  if (e.key !== 'Tab') return;
  const stops = [btn, ...menu.querySelectorAll('input, a[href], button')];
  const first = stops[0], last = stops[stops.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
});

/* 본문 찾기: 찾기 칸을 처음 누르면 보이는 글의 본문을 한꺼번에 받아 이 페이지에 둬요. 못 받은 글은 제목으로만 찾아요 */
const fold = (s) => s.normalize('NFC').toLowerCase();
const pair = (s) => { s = String(s).normalize('NFC'); return [s, s.toLowerCase()]; };   // [보여 줄 글자, 견줄 글자]
const bodies = new Map(), tried = new Set();     // 한 번 받아 본 글은 다시 받지 않아요
let findAgain = () => {}, fetching = 0;         // fetching: 본문을 받는 중이면 1 이상. 그동안은 '없어요' 대신 'Searching…'
export function setBody(id, s) { tried.add(id); bodies.set(id, pair(s)); }   // 이 탭에서 저장 · 되돌린 본문: 배포되기 전에도 바로 찾아져요
async function loadBodies() {                    // 묶음에 있고 숨기지 않은 글만. 프레젠테이션은 본문 파일이 없어요
  const { groups, docs } = state.site;
  const ids = [...new Set(groups.flatMap((g) => g.docs))].filter((id) => docs[id] && !docs[id].hidden && !docs[id].link && !docs[id].locked && !tried.has(id));
  if (!ids.length) return;
  for (const id of ids) tried.add(id);
  fetching++;
  await Promise.allSettled(ids.map(async (id) => {
    const html = await siteDoc(id).catch(() => null);
    if (html == null) tried.delete(id);   // 연결이 끊겨 못 받은 글은 다음 글자를 칠 때 다시 받아요
    if (html != null && !bodies.has(id)) bodies.set(id, pair(plain(clean(html))));   // 그새 이 탭에서 저장한 본문이 있으면 그쪽이 새것이에요
  }));
  fetching--;
  findAgain();                                   // 다 오면 지금 찾는 말로 한 번 더 찾아요
}
function snip([s, low], w) {                     // 본문에서 찾은 낱말 둘레 한 줄. 자른 쪽에는 …
  const i = low.indexOf(w), j = i + w.length;
  let a = Math.max(0, i - 16);
  const sp = s.indexOf(' ', a);
  if (a && sp > -1 && sp < i) a = sp + 1;        // 낱말 중간에서 시작하지 않게
  const b = Math.max(j, a + 50);
  return el('small', { class: 'snip' }, (a ? '…' : '') + s.slice(a, i), el('mark', {}, s.slice(i, j)), b < s.length ? s.slice(j, b).trimEnd() + '…' : s.slice(j));
}

export function withIcon(control, path) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const shape = document.createElementNS(ns, 'path');
  shape.setAttribute('d', path);
  svg.append(shape);
  control.prepend(svg);
  return control;
}

export function publicPosts() {
  const { groups, docs } = state.site;
  return new Set(groups.flatMap(g => g.docs.filter(id => docs[id] && !docs[id].hidden)));
}

// 메뉴와 카테고리 페이지 모두 하위 글까지 포함하고, 같은 글은 한 번만 센다.
function categories() {
  const { groups, docs } = state.site, admin = isAdmin();
  const seen = (id) => docs[id] && !docs[id].hidden;   // 숨긴 글은 보관함에만 보여요
  const tree = groupTree(groups, (g) => admin || g.docs.some(seen));
  const counts = new Map();
  function collect(g) {
    const ids = new Set(g.docs.filter(seen));
    for (const child of tree.children(g)) for (const id of collect(child)) ids.add(id);
    counts.set(g, ids.size);
    return ids;
  }
  tree.children().forEach(collect);
  return { tree, counts, seen };
}
const postCount = n => `${n} ${n === 1 ? 'post' : 'posts'}`;

export function drawMenu() {
  const { groups, docs } = state.site, admin = isAdmin();
  const { tree, counts, seen } = categories();
  const count = n => el('span', { class: 'post-count' }, n.toLocaleString('en-US'));
  function branch(g) {
    const link = el('a', { href: `#/g/${g.id}` }, g.title);
    const children = tree.children(g);
    if (!children.length) {
      link.append(count(counts.get(g)));
      return el('li', {}, link);
    }
    const sub = el('ul', { hidden: true }, ...children.map(branch));
    const toggle = act('', () => {
      if (sub.hidden) opened.add(g.id); else opened.delete(g.id);
      expand(sub.hidden);
    }, {
      class: 'branch-toggle', 'aria-label': `Subcategories of ${g.title}, ${postCount(counts.get(g))}`, 'aria-expanded': !sub.hidden
    });
    toggle.append(count(counts.get(g)));
    function expand(open) {
      sub.hidden = !open;
      toggle.setAttribute('aria-expanded', open);
    }
    expandMenu.set(sub, (current) => expand(current || opened.has(g.id)));
    return el('li', {}, el('div', { class: 'branch' }, link, toggle), sub);
  }
  const find = el('input', { class: 'find', type: 'search', inputMode: 'search', enterKeyHint: 'search', autocomplete: 'off', placeholder: 'Search posts', 'aria-label': 'Search posts' });
  const list = el('ul');
  const draw = () => {
    const words = fold(find.value).split(/\s+/).filter(Boolean);
    list.classList.toggle('categories', !words.length);
    if (!words.length) {
      const all = el('a', { href: '#/all' }, 'All posts', count(publicPosts().size));
      list.replaceChildren(el('li', {}, all), ...tree.children().map(branch));
      return mark();
    }
    const where = new Map(), titled = [], inBody = new Map();   // 제목에 낱말이 다 있는 글이 먼저, 본문에서 찾은 글은 그다음
    for (const g of groups) for (const id of g.docs) if (seen(id)) where.set(id, tree.label(g));
    for (const id of where.keys()) {
      const t = fold(docs[id].title), w = words.find((x) => !t.includes(x)), b = bodies.get(id);   // w: 제목에 없는 첫 낱말
      if (!w) titled.push(id);
      else if (!docs[id].locked && b && words.every((x) => t.includes(x) || b[1].includes(x))) inBody.set(id, w);
    }
    const ids = [...sortIds(titled), ...sortIds([...inBody.keys()])];
    list.replaceChildren(...ids.slice(0, MAX_HITS).map((id, i) => el('li', {}, el('a', { href: hrefOf(id) }, postTitle(docs[id]),
      i < titled.length ? el('small', {}, where.get(id)) : snip(bodies.get(id), inBody.get(id))))));
    if (!ids.length) list.append(el('li', { class: 'none' }, fetching ? 'Searching…' : 'No posts found.'));
    else if (ids.length > MAX_HITS) list.append(el('li', { class: 'none' }, `${ids.length - MAX_HITS} more. Refine your search.`));
  };
  find.addEventListener('focus', loadBodies, { once: true });   // 글자를 치기 전에 미리 받아 둬요
  find.addEventListener('input', () => { loadBodies(); draw(); });   // 받기를 먼저 시작해야 draw가 'Searching…'을 알아요
  find.addEventListener('keydown', (e) => {      // Enter: 맨 위 글로. 한글을 조합하는 중이면 기다려요
    if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;
    const a = find.value.trim() && list.querySelector('a');
    if (a) { e.preventDefault(); a.click(); }
  });
  clearFind = () => { if (find.value) { find.value = ''; draw(); } };
  findAgain = () => { if (find.value.trim()) draw(); };
  const tools = el('div', { class: admin ? 'tools admin-tools' : 'tools' });
  if (admin) tools.append(
    withIcon(el('a', { href: '#/new/' }, 'Write'), 'M14 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-8 M10 14l.7-3.3 8-8a1.85 1.85 0 0 1 2.6 2.6l-8 8Z'),
    withIcon(el('a', { href: '#/toc' }, 'Edit menu'), 'M4 5.5h.6M4 12h.6M4 18.5h.6M9 5.5h11M9 12h11M9 18.5h11'),
    withIcon(el('a', { href: '#/projects' }, 'Projects'), 'M3 6a2 2 0 0 1 2-2h5l2.5 3H19a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z M3 10h18'),
    withIcon(el('a', { href: '#/box' }, 'Archive'), 'M3 4h18v4H3z M4.5 8v10a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V8 M10 12h4'),
    withIcon(act('Log out', () => state.admin.logout()), 'M11 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5 M10 12h11m-4-4 4 4-4 4')
  );
  else tools.append(el('a', { href: '#/login' }, 'Log in'));
  menu.replaceChildren(find, list, tools, $('#visits'));
  draw();
}
const MAX_HITS = 30;
const LINK = /^(?:p\/[a-z0-9-]+|runport-simulator|yougo)\/$/;                // 프레젠테이션처럼 따로 된 페이지: 목록에서 그 페이지로 바로 가요
export const hrefOf = (id) => { const l = state.site.docs[id]?.link; return l && LINK.test(l) ? l : `#/d/${id}`; };

const written = doc => (doc.created || doc.updated || '').replace('T', ' ');

/* 직접 배치한 묶음은 목차순이 기본이에요. 가나다순 · 최신순도 계속 고를 수 있어요. */
const ko = new Intl.Collator('ko', { numeric: true });
const orders = { kd_sort: 'name', kd_toc_sort: 'toc' };
try {
  for (const key in orders) {
    const saved = localStorage.getItem(key);
    if (saved === 'name' || saved === 'new') orders[key] = saved;
  }
} catch { /* 저장소를 못 쓰는 브라우저 */ }
const sortKey = (g) => g.manualOrder ? 'kd_toc_sort' : 'kd_sort';
export function sortIds(ids, order = orders.kd_sort) {
  if (order === 'toc') return ids;
  const { docs } = state.site, name = (a, b) => ko.compare(docs[a].title, docs[b].title);
  return [...ids].sort(order === 'new' ? (a, b) => written(docs[b]).localeCompare(written(docs[a])) || name(a, b) : name);
}
function groupIds(g) {
  const { docs } = state.site;
  return sortIds(g.docs.filter((id) => docs[id] && !docs[id].hidden), orders[sortKey(g)]);
}
function setOrder(key, value) {
  orders[key] = value;
  try { localStorage.setItem(key, value); } catch { /* 저장소를 못 쓰는 브라우저 */ }
}
const groupOf = (id) => state.site.groups.find((g) => g.docs.includes(id));
function mark() {                                // 현재 카테고리를 표시하고 상위 메뉴를 펼쳐요
  const [, kind, id] = location.hash.split('/');
  const gid = kind === 'g' ? id : kind === 'd' ? groupOf(id)?.id : null;
  const current = kind === 'all' ? '#/all' : gid ? `#/g/${gid}` : null;
  for (const a of menu.querySelectorAll('li a')) {
    if (a.getAttribute('href') === current) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  for (const sub of menu.querySelectorAll('li > ul')) {
    expandMenu.get(sub)?.(!!sub.querySelector('a[aria-current]'));
  }
}

/* ── 화면 ── */

export function message(msg) { main.replaceChildren(el('section', { class: 'page' }, el('p', { class: 'note' }, msg))); }
function row(id, date) {
  const doc = state.site.docs[id];
  const item = el('li', {}, el('a', { href: hrefOf(id) }, postTitle(doc), ...(date ? [el('small', {}, date)] : [])));
  if (doc.link && isAdmin()) state.admin.addProjectOptions(item, id);
  return item;
}

function problem(msg, retry = false) {
  document.title = `${msg} · kiryuine`;
  const action = retry ? act('Try again', () => location.reload(), { class: 'link' })
    : el('a', { href: '#/all', class: 'link' }, 'All posts');
  main.replaceChildren(el('section', { class: 'page' }, el('p', { class: 'note' }, msg), action));
  scrollTo(0, 0);
}

function showAll() {
  const ids = sortIds(publicPosts(), 'new');
  const rows = ids.map(id => row(id, written(state.site.docs[id])));
  main.replaceChildren(el('section', { class: 'page' }, el('h1', {}, 'All posts'),
    ...(isAdmin() ? [state.admin.postTabs('all')] : []),
    rows.length ? el('ul', { class: 'list' }, ...rows) : el('p', { class: 'note' }, 'No posts yet.')));
  document.title = 'All posts · kiryuine';
  scrollTo(0, 0);
}

function showHome() {
  main.replaceChildren();
  document.title = 'kiryuine';
  scrollTo(0, 0);
}

function crumbs(path) {
  if (!path.length) return [];
  const links = path.map((g) => el('a', { class: 'crumb', href: `#/g/${g.id}` }, g.title));
  return [el('nav', { class: 'crumbs', 'aria-label': 'Parent categories' }, ...links)];
}

function showGroup(gid) {
  const { docs } = state.site, admin = isAdmin();
  const { tree, counts } = categories();
  const g = tree.order.find((x) => x.id === gid);
  if (!g) return problem('Category not found.');
  const ids = groupIds(g), children = tree.children(g);
  const count = [];
  if (children.length) count.push(`${children.length} ${children.length === 1 ? 'subcategory' : 'subcategories'}`);
  count.push(postCount(counts.get(g)));
  const meta = el('div', { class: 'meta group-meta' }, el('span', {}, count.join(' · ')));
  const controls = el('div', { class: 'group-controls' });
  const subgroups = children.map((child) => el('li', {}, el('a', { class: 'subgroup', href: `#/g/${child.id}` },
    el('span', {}, child.title), el('small', {}, postCount(counts.get(child))))));
  const list = el('ul', { class: 'list' });
  const showRows = posts => list.replaceChildren(...subgroups, ...posts.map(id => row(id, written(docs[id]))));
  showRows(ids);
  if (ids.length > 1) {
    const key = sortKey(g), choices = [['A–Z', 'name'], ['Newest', 'new']];
    if (g.manualOrder) choices.unshift(['Menu order', 'toc']);
    const order = el('select', { 'aria-label': 'Sort posts' },
      ...choices.map(([label, value]) => el('option', { value }, label)));
    order.value = orders[key];
    order.addEventListener('change', () => {
      setOrder(key, order.value);
      showRows(groupIds(g));
    });
    controls.append(el('span', { class: 'order' }, order));
  }
  if (admin) controls.append(el('a', { href: `#/new/${g.id}` }, 'Write here'));
  if (controls.childElementCount) meta.append(controls);
  const heading = admin ? state.admin.categoryHeading(g) : el('h1', {}, g.title);
  main.replaceChildren(el('section', { class: 'page' }, ...crumbs(tree.path(tree.parent(g))), heading, meta, list.childElementCount ? list : el('p', { class: 'note' }, 'No posts yet.')));
  document.title = `${g.title} · kiryuine`;
  scrollTo(0, 0);
}

/* 공유 · 링크 복사: 복사가 막힌 브라우저면 주소창에서 복사하도록 알려요 */
const urlOf = (hash) => location.origin + location.pathname + hash;
const cardOf = (id) => {                         // 카드(d/<id>/)가 있는 글은 카드 주소로 나눠요: 카톡 같은 미리보기에 제목 · 첫 줄이 떠요. card.js의 shown()과 같은 규칙
  const { groups, docs } = state.site, d = docs[id];
  return d && !d.hidden && !d.link && groups.some((g) => g.docs.includes(id)) ? `${location.origin}/d/${id}/` : null;
};
async function copy(url, done) {
  try { await navigator.clipboard.writeText(url); toast(done); } catch { toast('Copy the URL from the address bar.'); }
}
async function share(title, url) {              // 공유 창이 있으면 공유 창, 없으면 링크 복사
  if (navigator.share) {
    try { return await navigator.share({ title, url }); } catch (e) { if (e.name === 'AbortError') return; }   // 닫은 건 그대로 둬요
  }
  copy(url, 'Link copied.');
}

function headLinks(body, id) {                   // 제목 끝 # 단추: 누르면 그 제목 주소를 복사해요. 손가락 · 마우스용이라 Tab · 화면 읽기에서는 빠져요 (목차 링크가 주소를 바꿔 줘요)
  const c = cardOf(id);
  for (const h of body.querySelectorAll(':scope > h2, :scope > h3')) {
    const hash = `#/d/${id}/${h.id}`;
    h.append(act('#', () => { history.replaceState(null, '', hash); copy(c ? `${c}#${h.id}` : urlOf(hash), 'Section link copied.'); }, { class: 'hl', tabIndex: -1, 'aria-hidden': 'true' }));
  }
}

function prevNext(id) {                          // 같은 묶음의 앞뒤 글: 묶음 화면과 같은 순서로
  const { docs } = state.site, g = groupOf(id);
  const ids = g && !docs[id].hidden ? groupIds(g) : [];
  const i = ids.indexOf(id);
  if (i < 0 || ids.length < 2) return null;
  const side = (x, label, cls) => x && el('a', { class: cls, href: hrefOf(x) }, el('small', {}, label), postTitle(docs[x]));
  return el('nav', { class: 'pn', 'aria-label': 'Post navigation' }, ...[side(ids[i - 1], 'Previous', 'prev'), side(ids[i + 1], 'Next', 'next')].filter(Boolean));
}

function postMeta(id, d, version) {
  const time = el('time', { dateTime: d.created || d.updated, 'aria-label': `Published ${written(d)}` }, written(d));
  const meta = el('div', { class: 'meta post-meta' }, time);
  if (d.hidden) time.append(' · Hidden');
  else {
    const button = act('', () => share(d.title, cardOf(id) || urlOf(`#/d/${id}`)),
      { class: 'post-icon', 'aria-label': 'Share', title: 'Share' });
    meta.append(withIcon(button, 'M12 14V3m-4 4 4-4 4 4M7 10H5a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-9a1 1 0 0 0-1-1h-2'));
  }
  if (!isAdmin()) return meta;

  const action = (label, fn, cls = '') => act(label, async () => {
    options.inert = true;
    try { await fn(); } finally { options.inert = false; }
  }, { class: cls });
  const extra = d.locked ? act('Change password', () => state.admin.changePassword(id))
    : el('a', { href: `#/h/${id}` }, 'History');
  const options = postOptions(el('a', { href: `#/${d.locked ? 'pe' : 'e'}/${id}` }, 'Edit'), extra,
    action('Make private', () => state.admin.unpublish(id)),
    action('Archive', () => state.admin.unpublish(id, { archive: true })),
    action('Delete', () => state.admin.deletePost(id, d, version), 'danger'));
  meta.append(options);
  return meta;
}

export function postOptions(...items) {
  const summary = withIcon(el('summary', { class: 'post-icon', 'aria-label': 'Post options', title: 'Post options' }),
    'M5 12h.8m5.8 0h.8m5.8 0h.8');
  const more = el('details', { class: 'post-more' }, summary);
  const panel = el('div', { class: 'post-options' }, ...items);
  panel.addEventListener('click', () => { more.open = false; });
  more.append(panel);
  return more;
}

document.addEventListener('click', e => {
  const more = $('.post-more[open]');
  if (more && !more.contains(e.target)) more.open = false;
});
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  const more = $('.post-more[open]');
  if (more) { more.open = false; $('summary', more).focus(); }
});

// Passwords and unlocked bodies stay out of URLs, search indexes and browser storage.
export const vaultURL = 'https://kiryuine-private.kiryuine.workers.dev/';
const lockPath = 'M6 10h12a1 1 0 0 1 1 1v9H5v-9a1 1 0 0 1 1-1ZM8 10V7a4 4 0 1 1 8 0v3M12 14v2';
function postTitle(d) {
  const label = el('span', {}, d.title);
  if (d.locked) label.prepend(withIcon(el('span', { class: 'lock-icon', role: 'img', 'aria-label': 'Password protected' }), lockPath));
  return label;
}

function passwordForm(id, onOpen) {
  const password = el('input', { type: 'password', autocomplete: 'off', maxLength: 256, required: true,
    'aria-label': 'Post password', placeholder: 'Post password' });
  const submit = el('button', { type: 'submit', class: 'btn pri' }, 'Unlock');
  const error = el('p', { role: 'alert', hidden: true });
  const form = el('form', { class: 'unlock', autocomplete: 'off' }, password, submit, error);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled || !password.value.trim()) return;
    error.hidden = true;
    submit.disabled = true;
    submit.textContent = 'Opening…';
    try {
      const request = fetch(vaultURL + 'unlock', {
        method: 'POST', cache: 'no-store', referrerPolicy: 'no-referrer', redirect: 'error',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, password: password.value })
      });
      password.value = '';
      const response = await request;
      if (response.ok) {
        const result = await response.json();
        if (typeof result.html !== 'string') throw new Error();
        if (form.isConnected) onOpen(result.html);
        return;
      }
      error.textContent = response.status === 429 ? 'Too many attempts. Try again in one minute.'
        : response.status === 403 ? 'Incorrect password or post no longer available.' : 'Unable to open this post. Try again.';
    } catch { error.textContent = 'Unable to open this post. Try again.'; }
    finally { submit.disabled = false; submit.textContent = 'Unlock'; }
    error.hidden = false;
    password.focus();
  });
  return form;
}

async function showDoc(id, anchor, seq) {
  const d = ID.test(id) && state.site.docs[id];
  if (!d || (d.hidden && !isAdmin())) return problem('Post not found.');
  if (hrefOf(id) !== `#/d/${id}`) return location.replace(hrefOf(id));
  // Tie the delete confirmation to the body version the author actually opened.
  const post = d.locked ? (isAdmin() && await state.admin.readLocked(id)) : await getDoc(id);
  if (seq !== routeSeq) return;
  const g = groupOf(id);
  const trail = d.hidden ? [el('a', { class: 'crumb', href: '#/box' }, 'Archive')] : crumbs(groupTree(state.site.groups).path(g));
  const page = el('article', { class: 'page' }, ...trail, el('h1', {}, postTitle(d)), postMeta(id, d, post?.version));
  function display(html) {
    if (seq !== routeSeq) return;
    if (html == null) return problem('Unable to load this post.', true);
    const body = el('div', { class: 'body', lang: 'ko' });
    body.append(clean(html, { draft: !!d.locked }));
    if (!d.locked) state.admin?.patchImages(body);
    const toc = outline(body, `#/d/${id}`);
    if (toc) {
      body.classList.add('numbered');
      page.append(toc);
      headLinks(body, id);
    }
    page.append(body.childNodes.length ? body : el('p', { class: 'note' }, 'No content yet.'));
    const pn = prevNext(id);
    if (pn) page.append(pn);
    main.replaceChildren(page);
    document.title = `${d.title} · kiryuine`;
    const target = anchor && document.getElementById(anchor);
    if (target) target.scrollIntoView(); else scrollTo(0, 0);
  }
  if (!d.locked) return display(post.html);
  page.classList.add('protected-post');
  if (isAdmin()) {
    page.classList.add('admin-view');
    return display(post.html);
  }
  const form = passwordForm(id, html => { form.remove(); display(html); });
  page.append(form);
  main.replaceChildren(page);
  document.title = `${d.title} · kiryuine`;
  scrollTo(0, 0);
}

// A page restored from the back-forward cache must ask the reader again.
addEventListener('pagehide', () => {
  if ($('.protected-post', main)) main.replaceChildren();
});
addEventListener('pageshow', event => {
  if (event.persisted && !main.childNodes.length && location.hash.startsWith('#/d/')) route();
});

let routeSeq = 0;
const ADMIN = new Set(['login', 'new', 'e', 'toc', 'projects', 'box', 'private', 'pe', 'h']);
// Use the same release for the reader, editor and its stylesheet.
const release = new URL(import.meta.url).search;
const loadAdmin = async () => (state.admin = state.admin || await import('./admin.js' + release));

export async function route() {
  const [, kind = '', id = '', sub = ''] = location.hash.split('/').map(part => {
    try { return decodeURIComponent(part); } catch { return ''; }
  });
  const seq = ++routeSeq;
  // 첫 로딩을 기다리는 동안 이미 연 메뉴는 화면 이동 때만 닫아요.
  if (seq > 1 || ADMIN.has(kind)) setOpen(false);
  mark();
  try {
    if (ADMIN.has(kind)) { const a = await loadAdmin(); if (seq === routeSeq) await a.show(kind, id, sub); return; }
    await state.admin?.leave();
    if (seq !== routeSeq) return;
    if (!loaded) return problem('Unable to load.', true);
    if (kind === 'd') return await showDoc(id, sub, seq);
    if (kind === 'g') return showGroup(id);
    if (kind === 'all') return showAll();
    showHome();
  } catch (e) {
    if (seq === routeSeq) problem(e.userMessage || 'Unable to load.', true);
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
