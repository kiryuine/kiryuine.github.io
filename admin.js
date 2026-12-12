// 글쓴이 기기에서만 불러오는 코드: 로그인, 저장소 읽기·쓰기, 글쓰기, 목차, 보관함.
import { $, el, main, state, clean, toHTML, outline, toast, ask, setSite, message, route, refresh } from './app.js';

const REPO = { owner: 'kiryuine', name: 'kiryuine.github.io', branch: 'main' };
const KEY = 'kd_auth';
const SITE = 'data/site.json';
const LOCK = 'data/key.json';                 // 비밀번호로 잠근 출입증 (공개돼도 비밀번호 없이는 못 열어요)
const docPath = (id) => `data/docs/${id}.html`;
const today = () => new Date().toLocaleDateString('sv');        // YYYY-MM-DD (이 기기의 날짜)
const newId = (p) => p + Date.now().toString(36);

document.head.append(el('link', { rel: 'stylesheet', href: 'admin.css' }));

/* ── 저장소: 읽기도 쓰기도 요청 한 종류(GraphQL)예요. 저장 1번 = 커밋 1개 ── */

const fail = (code, userMessage) => Object.assign(new Error(code), { code, userMessage });

/* ── 로그인: 저장소에 둔 '잠긴 출입증'을 비밀번호로 풀어 이 기기에 둬요 ── */

try { localStorage.removeItem('kd_token'); } catch { /* 옛 방식의 토큰은 지워요 */ }
const auth = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };
const forget = () => { try { localStorage.removeItem(KEY); } catch { /* 저장소를 못 쓰는 브라우저 */ } };
const keepToken = (t) => localStorage.setItem(KEY, JSON.stringify({ t }));
export const on = () => !!auth()?.t;
function token() {
  const a = auth();
  if (!a?.t) throw fail('auth', '로그인이 필요해요.');
  return a.t;
}

const ROUNDS = 600_000;                         // 비밀번호를 한 번 맞혀 보는 데 드는 품을 크게 해서 마구 맞히기 어렵게
const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const cleanPw = (pw) => pw.normalize('NFC').trim();
async function lockKey(pw, salt, rounds) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(cleanPw(pw)), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: rounds, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
export async function seal(tok, pw) {           // 출입증을 비밀번호로 잠가요
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await lockKey(pw, salt, ROUNDS), new TextEncoder().encode(tok)));
  return { v: 1, rounds: ROUNDS, salt: b64(salt), iv: b64(iv), data: b64(data) };
}
async function unseal(box, pw) {                // 비밀번호가 틀리면 null
  try {
    const key = await lockKey(pw, fromB64(box.salt), box.rounds);
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(box.iv) }, key, fromB64(box.data)));
  } catch { return null; }
}
async function readLock() {                     // 방금 바꾼 것도 바로 보이게 GitHub에서 먼저 읽어요
  try {
    const r = await fetch(`https://api.github.com/repos/${REPO.owner}/${REPO.name}/contents/${LOCK}?ref=${REPO.branch}`, { headers: { Accept: 'application/vnd.github.raw+json' }, cache: 'no-store' });
    if (r.status === 404) return null;
    if (r.ok) return await r.json();
  } catch { /* 아래 사이트 파일로 */ }
  const r = await fetch(LOCK, { cache: 'no-cache' }).catch(() => null);
  if (r?.status === 404) return null;
  if (!r?.ok) throw fail('net', '연결하지 못했어요. 잠시 뒤 다시 해 주세요.');
  return r.json();
}

export async function logout() {
  forget();
  toast('로그아웃했어요.');
  await refreshAll();
  const was = location.hash;
  location.replace('#/');
  if (was === '#/') route();
}

async function gql(query, variables) {
  let r;
  try {
    r = await fetch('https://api.github.com/graphql', { method: 'POST', headers: { Authorization: `bearer ${token()}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ query, variables }) });
  } catch { throw fail('net', '연결하지 못했어요. 잠시 뒤 다시 해 주세요.'); }
  if (r.status === 401) { forget(); throw fail('auth', '출입증의 기한이 지났거나 지워졌어요. 새 출입증으로 비밀번호를 다시 정해 주세요.'); }
  const j = await r.json().catch(() => null);
  if (!r.ok || !j) throw fail('http', `GitHub가 답하지 않았어요(${r.status}). 잠시 뒤 다시 해 주세요.`);
  const type = j.errors?.[0]?.type;
  if (type === 'STALE_DATA') throw fail('stale', '그새 저장소가 바뀌었어요. 한 번 더 저장해 주세요.');
  if (type === 'FORBIDDEN') throw fail('forbidden', '저장할 권한이 없어요. 출입증을 만들 때 이 저장소와 Contents 읽기·쓰기를 골랐는지 확인해 주세요.');
  if (j.errors?.length) throw fail('gql', `GitHub가 거절했어요: ${j.errors[0].message}`);
  return j.data;
}

async function read(paths) {                    // 머리 커밋과 그 커밋의 파일들을 한 번에
  const vars = { o: REPO.owner, n: REPO.name, b: `refs/heads/${REPO.branch}` };
  paths.forEach((p, i) => { vars['p' + i] = p; });
  const q = `query($o:String!,$n:String!,$b:String!${paths.map((_, i) => `,$p${i}:String!`).join('')}){repository(owner:$o,name:$n){ref(qualifiedName:$b){target{... on Commit{oid ${paths.map((_, i) => `f${i}:file(path:$p${i}){oid object{... on Blob{text isTruncated}}}`).join(' ')}}}}}}`;
  const t = (await gql(q, vars)).repository?.ref?.target;
  if (!t) throw fail('repo', '저장소를 읽지 못했어요.');
  return {
    head: t.oid,
    files: paths.map((_, i) => {
      const f = t['f' + i];
      if (!f) return null;
      if (f.object?.isTruncated || f.object?.text == null) throw fail('big', '파일이 너무 커서 읽지 못했어요.');
      return { oid: f.oid, text: f.object.text };
    }),
  };
}

const b64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };

async function commit(headline, adds, dels, head) {
  const input = {
    branch: { repositoryNameWithOwner: `${REPO.owner}/${REPO.name}`, branchName: REPO.branch },
    message: { headline },
    expectedHeadOid: head,
    fileChanges: { additions: adds.map((a) => ({ path: a.path, contents: a.b64 ?? b64(new TextEncoder().encode(a.text)) })), deletions: dels.map((path) => ({ path })) },
  };
  await gql('mutation($i:CreateCommitOnBranchInput!){createCommitOnBranch(input:$i){commit{oid}}}', { i: input });
}

const parseSite = (f) => (f ? JSON.parse(f.text) : { groups: [], docs: {} });
const siteFile = (site) => ({ path: SITE, text: JSON.stringify(site, null, 1) + '\n' });

export async function readSite() { return parseSite((await read([SITE])).files[0]); }
export async function readDoc(id) { return (await read([docPath(id)])).files[0]?.text ?? null; }

async function saveSite(headline, change, dels = []) {     // 최신 목차를 받아 그 위에 고친 뒤 저장
  const r = await read([SITE]);
  const site = parseSite(r.files[0]);
  change(site);
  await commit(headline, [siteFile(site)], dels, r.head);
  setSite(site);
  return site;
}

const recent = new Map();                       // 방금 올린 사진: 사이트에 배포되기 전에도 이 기기에서는 보이게
const uploaded = new Set();                     // 이번에 이미 올린 사진은 다시 올리지 않아요
export function patchImages(root) { for (const i of root.querySelectorAll('img')) { const d = recent.get(i.getAttribute('src')); if (d) i.src = d; } }

async function run(work, done) {                // 저장 동작 공통: 실패하면 알리고, 성공하면 한마디
  try { await work(); if (done) toast(done); return true; }
  catch (e) { toast(e.userMessage || '하지 못했어요. 잠시 뒤 다시 해 주세요.'); if (e.code === 'auth') location.hash = '#/login'; return false; }
}

export async function setHidden(id, hidden) {
  const title = state.site.docs[id]?.title;
  if (await run(() => saveSite(`${hidden ? '숨김' : '보임'}: ${title}`, (s) => { if (s.docs[id]) s.docs[id].hidden = hidden; }), hidden ? '숨겼어요. 보관함에서 다시 보이게 할 수 있어요.' : '다시 보이게 했어요.')) route();
}

/* ── 이 기기 안 임시 보관 (쓰던 글) ── */

const drafts = (() => {
  let p;
  const open = () => p || (p = new Promise((res, rej) => { const r = indexedDB.open('kd', 1); r.onupgradeneeded = () => r.result.createObjectStore('drafts'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }));
  const tx = async (mode, fn) => { const d = await open(); return new Promise((res, rej) => { const q = fn(d.transaction('drafts', mode).objectStore('drafts')); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); };
  return { get: (k) => tx('readonly', (s) => s.get(k)).catch(() => null), set: (k, v) => tx('readwrite', (s) => s.put(v, k)), del: (k) => tx('readwrite', (s) => s.delete(k)).catch(() => {}) };
})();

/* ── 화면 갈래 ── */

let active = null;                              // 지금 열린 관리 화면이 치워야 할 것
export async function leave() { const a = active; active = null; document.body.classList.remove('editing'); if (a) await a(); }

export async function show(kind, id) {
  await leave();
  if (kind === 'login') return loginPage();
  if (kind === 'setup') return setupPage();
  if (!on()) { location.replace('#/login'); return; }
  document.title = 'kiryuine';
  scrollTo(0, 0);
  if (kind === 'new') return editor(null, id);
  if (kind === 'e') return editor(id);
  if (kind === 'toc') return tocScreen();
  return box();
}

const page = (...kids) => { const p = el('section', { class: 'page' }, ...kids); main.replaceChildren(p); return p; };
const button = (label, fn, cls = 'btn') => { const b = el('button', { type: 'button', class: cls }, label); b.addEventListener('click', fn); return b; };

/* ── 로그인 · 비밀번호 정하기 ── */

const field = (label, attrs) => { const i = el('input', { type: 'password', autocomplete: 'off', ...attrs }); return [i, el('label', { class: 'field' }, el('span', {}, label), i)]; };
const busyBtn = async (b, label, work) => { b.disabled = true; const was = b.textContent; b.textContent = label; try { await work(); } finally { b.disabled = false; b.textContent = was; } };

function loginPage() {
  if (on()) return location.replace('#/');
  const [pw, pwBox] = field('비밀번호', { name: 'password', autocomplete: 'current-password' });
  const ok = el('button', { class: 'btn pri' }, '로그인');
  const form = el('form', { class: 'form' }, el('input', { type: 'text', name: 'username', autocomplete: 'username', value: REPO.owner, hidden: true }), pwBox, ok);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!pw.value.trim()) return pw.focus();
    busyBtn(ok, '확인 중…', async () => {
      let box;
      try { box = await readLock(); } catch (err) { return toast(err.userMessage); }
      if (!box) return toast('아직 비밀번호를 정하지 않았어요. 아래 \'비밀번호 정하기\'를 눌러 주세요.');
      const tok = await unseal(box, pw.value);
      if (!tok) { pw.select(); return toast('비밀번호가 맞지 않아요.'); }
      keepToken(tok);
      try { await read([SITE]); } catch (err) { forget(); return toast(err.userMessage || '로그인하지 못했어요.'); }
      toast('로그인했어요.');
      await refreshAll();
      location.replace('#/');
    });
  });
  page(el('h1', {}, '로그인'), el('p', { class: 'note' }, '비밀번호를 넣으면 이 기기에서 글을 쓰고 고칠 수 있어요.'), form,
    el('p', { class: 'note small' }, el('a', { class: 'link', href: '#/setup' }, '비밀번호 정하기'), ' · 처음이거나 비밀번호를 잊었을 때'));
  pw.focus();
}

function setupPage() {
  const signedIn = on();
  const make = 'https://github.com/settings/personal-access-tokens/new?' + new URLSearchParams({ name: 'kiryuine-site', description: '사이트 글쓰기용 출입증', expires_in: 'none', contents: 'write' });
  const [tok, tokBox] = field('GitHub 출입증', { placeholder: 'github_pat_…' });
  const [pw, pwBox] = field('새 비밀번호', { name: 'new-password', autocomplete: 'new-password' });
  const [pw2, pw2Box] = field('한 번 더', { autocomplete: 'new-password' });
  const ok = el('button', { class: 'btn pri' }, '저장');
  const form = el('form', { class: 'form' }, el('input', { type: 'text', name: 'username', autocomplete: 'username', value: REPO.owner, hidden: true }), ...(signedIn ? [] : [tokBox]), pwBox, pw2Box, ok);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const t = signedIn ? token() : tok.value.trim();
    if (!t) { tok.focus(); return toast('GitHub 출입증을 붙여 넣어 주세요.'); }
    if (cleanPw(pw.value).length < 12) { pw.focus(); return toast('비밀번호는 12자 이상으로 정해 주세요. 낱말 여러 개를 띄어 쓰면 쉬워요.'); }
    if (pw.value !== pw2.value) { pw2.select(); return toast('두 비밀번호가 달라요.'); }
    busyBtn(ok, '저장 중…', async () => {
      const before = auth();
      keepToken(t);
      try {
        const r = await read([SITE]);
        await commit('비밀번호 정함', [{ path: LOCK, text: JSON.stringify(await seal(t, pw.value)) + '\n' }], [], r.head);
      } catch (err) {
        if (before) localStorage.setItem(KEY, JSON.stringify(before)); else forget();
        return toast(err.code === 'auth' ? '출입증이 맞지 않아요. 다시 복사해 붙여 넣어 주세요.' : err.userMessage || '저장하지 못했어요.');
      }
      toast(signedIn ? '비밀번호를 바꿨어요.' : '비밀번호를 정했어요. 이제 어느 기기에서든 이 비밀번호로 로그인해요.');
      await refreshAll();
      location.replace('#/');
    });
  });
  const steps = signedIn ? [el('p', { class: 'note' }, '새 비밀번호를 정해요. 다른 기기에서도 다음 로그인부터 새 비밀번호를 써요.')] : [
    el('p', { class: 'note' }, '처음 한 번만 해요. GitHub 출입증을 이 사이트 비밀번호로 잠가 두면, 그다음부터는 비밀번호만으로 로그인해요.'),
    el('ol', { class: 'note' },
      el('li', {}, el('a', { href: make, target: '_blank', rel: 'noopener', class: 'link' }, 'GitHub 출입증 만들기'), '를 열어요.'),
      el('li', {}, `Repository access에서 Only select repositories를 누르고 ${REPO.name}를 골라요.`),
      el('li', {}, '맨 아래 Generate token을 누르고, 나온 값을 복사해 아래에 붙여 넣어요.'))];
  page(el('h1', {}, signedIn ? '비밀번호 바꾸기' : '비밀번호 정하기'), ...steps, form,
    el('p', { class: 'note small' }, '비밀번호는 낱말 네 개쯤을 띄어 쓰면 좋아요. 예: 유고 산책 화요일 커피'));
  (signedIn ? pw : tok).focus();
}
const refreshAll = () => refresh().catch(() => {});

/* ── 글쓰기 · 편집 ── */

const DIM_ON = '#6E6E73', DIM_OFF = '#1D1D1F';
const isDim = () => /^(rgb\(110, ?110, ?115\)|#6e6e73)$/i.test(document.queryCommandValue('foreColor'));
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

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

function askLink(value, canRemove) {            // 주소 묻기 → 주소 | '' (지우기) | null (취소)
  return new Promise((done) => {
    const input = el('input', { type: 'url', value, placeholder: 'https://', 'aria-label': '주소' });
    const row = el('div', { class: 'row' });
    const d = el('dialog', {}, el('p', {}, '링크 주소'), input, row);
    const close = (v) => { d.close(); d.remove(); done(v); };
    if (canRemove) row.append(button('링크 지우기', () => close('')));
    row.append(button('취소', () => close(null)), button('넣기', () => close(input.value.trim() || null), 'btn pri'));
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); close(input.value.trim() || null); } });
    d.addEventListener('cancel', (e) => { e.preventDefault(); close(null); });
    document.body.append(d);
    d.showModal();
  });
}

async function editor(id, gid) {
  let base = null, title = '', html = '';
  const meta = id ? state.site.docs[id] : null;
  if (id) {
    if (!meta) return message('없는 글이에요.');
    message('불러오는 중…');
    const f = (await read([docPath(id)])).files[0];
    base = f?.oid ?? null; html = f?.text ?? ''; title = meta.title;
  }
  const key = id || 'new';
  const draft = await drafts.get(key);
  if (draft && (draft.title !== title || draft.html !== toHTML(clean(html)))) {
    if (await ask(id ? '저장하지 않은 글이 있어요.' : '쓰던 글이 있어요.', '이어 쓰기', id ? '버리기' : '새로 쓰기')) { title = draft.title; html = draft.html; base = draft.base ?? base; gid = draft.gid ?? gid; }
    else await drafts.del(key);
  }

  const ed = el('div', { class: 'body', contentEditable: 'true', role: 'textbox', 'aria-multiline': 'true', 'aria-label': '본문', 'data-ph': '여기에 쓰세요' });
  const titleBox = el('input', { class: 'title', type: 'text', placeholder: '제목', maxLength: 100, value: title, 'aria-label': '제목', enterKeyHint: 'next' });
  const err = el('p', { class: 'err', hidden: true }, '제목을 적어 주세요');
  const tocBox = el('div');
  let dirty = false, busy = false, saved = null, timer = 0, warned = false, seq = 0;

  document.execCommand('defaultParagraphSeparator', false, 'p');
  ed.append(clean(html, { draft: true }));
  if (!ed.childNodes.length) ed.append(el('p', {}, el('br')));
  for (const c of ed.querySelectorAll('td, th')) if (!c.childNodes.length) c.append(el('br'));
  patchImages(ed);

  /* 선택 영역 · 명령: 모든 변경은 브라우저 편집 명령으로 해서 되돌리기가 한 줄로 이어져요 */
  const inEd = (n) => n && ed.contains(n);
  const here = () => { const s = getSelection(); const n = s.rangeCount && inEd(s.anchorNode) ? s.anchorNode : null; return n && (n.nodeType === 1 ? n : n.parentElement); };
  const restore = () => { if (here()) return; ed.focus(); if (saved) { const s = getSelection(); s.removeAllRanges(); s.addRange(saved); } };
  const cmd = (name, value = null) => { restore(); document.execCommand(name, false, value); changed(); };
  const caretIn = (node, atEnd = false) => { const r = document.createRange(); r.selectNodeContents(node); r.collapse(!atEnd); const s = getSelection(); s.removeAllRanges(); s.addRange(r); };
  const pick = (node) => { const r = document.createRange(); r.selectNode(node); const s = getSelection(); s.removeAllRanges(); s.addRange(r); };

  const block = (tag) => { restore(); const cur = here()?.closest('h2,h3'); cmd('formatBlock', `<${cur && cur.tagName.toLowerCase() === tag ? 'p' : tag}>`); };
  const dim = () => { restore(); cmd('foreColor', isDim() ? DIM_OFF : DIM_ON); };

  async function link() {
    restore();
    const range = getSelection().rangeCount ? getSelection().getRangeAt(0).cloneRange() : null;
    const a = here()?.closest('a');
    const v = await askLink(a?.getAttribute('href') || '', !!a);
    ed.focus();
    if (range) { const s = getSelection(); s.removeAllRanges(); s.addRange(range); }
    if (v === null) return;
    if (a) { const r = document.createRange(); r.selectNodeContents(a); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
    if (v === '') return cmd('unlink');
    const url = /^(https?:|mailto:|tel:|#\/)/i.test(v) ? v : 'https://' + v;
    if (getSelection().isCollapsed) cmd('insertHTML', `<a href="${esc(url)}">${esc(url)}</a>`); else cmd('createLink', url);
  }

  const cellHTML = (c) => `<${c.h ? 'th' : 'td'}>${c.html || '<br>'}</${c.h ? 'th' : 'td'}>`;
  const placed = (k) => ed.querySelector(`table[data-k="${k}"]`);          // 방금 넣은 표 찾기 (표식은 저장할 때 사라져요)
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
    ['점 목록', () => cmd('insertUnorderedList'), 'ul'], ['번호 목록', () => cmd('insertOrderedList'), 'ol'],
    ['표', insertTable], ['사진', () => file.click()], ['되돌리기', () => cmd('undo')], ['다시 실행', () => cmd('redo')],
  ];
  const ctxTable = [['줄 더하기', () => tableOp('row+')], ['줄 빼기', () => tableOp('row-')], ['칸 더하기', () => tableOp('col+')], ['칸 빼기', () => tableOp('col-')], ['표 지우기', () => tableOp('del')]];
  const ctxImg = [['작게 · 크게', () => { curImg.classList.toggle('s'); changed(); }], ['사진 지우기', () => { const i = curImg; selectImg(null); pick(i); cmd('delete'); }]];
  const tool = ([label, fn, k]) => { const b = el('button', { type: 'button', class: 'tool' }, label); if (k) b.dataset.k = k; b.addEventListener('mousedown', (e) => e.preventDefault()); b.addEventListener('click', fn); return b; };
  const toolRow = el('div', { class: 'tools', role: 'toolbar', 'aria-label': '서식' }, ...tools.map(tool));
  const ctxRow = el('div', { class: 'tools ctx', hidden: true });
  function sync() {                              // 지금 자리에 맞춰 단추 켜기, 표 · 사진 단추 보이기
    const n = here();
    const blockTag = n?.closest('h2,h3')?.tagName.toLowerCase() || 'p';
    const st = { p: blockTag === 'p', h2: blockTag === 'h2', h3: blockTag === 'h3', b: !!n && document.queryCommandState('bold'), dim: !!n && isDim(), a: !!n?.closest('a'), ul: !!n?.closest('ul'), ol: !!n?.closest('ol') };
    for (const b of toolRow.children) if (b.dataset.k) b.setAttribute('aria-pressed', !!(n && st[b.dataset.k]));
    const ctx = curImg ? ctxImg : n?.closest('td,th') ? ctxTable : null;
    if (ctxRow.dataset.for !== (ctx ? ctx[0][0] : '')) { ctxRow.dataset.for = ctx ? ctx[0][0] : ''; ctxRow.replaceChildren(...(ctx || []).map(tool)); }
    ctxRow.hidden = !ctx;
  }
  const onSel = () => { const s = getSelection(); if (s.rangeCount && inEd(s.anchorNode)) { saved = s.getRangeAt(0).cloneRange(); if (curImg && !s.isCollapsed) selectImg(null); sync(); } };
  document.addEventListener('selectionchange', onSel);

  /* 글이 바뀔 때: 목차 다시 그리기, 이 기기에 임시 보관 */
  const snapshot = () => ({ title: titleBox.value.trim(), html: toHTML(clean(ed.innerHTML, { draft: true })), base, gid, t: Date.now() });
  const keep = async () => { clearTimeout(timer); if (!dirty) return; try { await drafts.set(key, snapshot()); } catch { if (!warned) { warned = true; toast('이 기기에 임시 보관하지 못했어요. 저장을 눌러 주세요.'); } } };
  const redraw = () => { ed.classList.toggle('empty', !ed.textContent.trim() && !ed.querySelector('img,table,li,hr')); tocBox.replaceChildren(...[outline(ed)].filter(Boolean)); };
  function changed() { dirty = true; clearTimeout(timer); timer = setTimeout(() => { redraw(); keep(); }, 700); }
  const onHide = () => { if (document.visibilityState === 'hidden') keep(); };
  document.addEventListener('visibilitychange', onHide);
  addEventListener('pagehide', keep);

  ed.addEventListener('input', changed);
  titleBox.addEventListener('input', () => { err.hidden = true; changed(); });
  titleBox.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); ed.focus(); } });
  ed.addEventListener('click', (e) => selectImg(e.target.tagName === 'IMG' ? e.target : null));
  ed.addEventListener('paste', (e) => {          // 글자만 받아요. 사진 파일은 사진으로, 주소 한 줄은 링크로
    e.preventDefault();
    const files = [...e.clipboardData.files].filter((f) => f.type.startsWith('image/'));
    if (files.length) return addFiles(files);
    const t = e.clipboardData.getData('text/plain');
    if (/^https?:\/\/\S+$/.test(t.trim()) && !here()?.closest('a')) cmd('insertHTML', `<a href="${esc(t.trim())}">${esc(t.trim())}</a>`);
    else if (t) cmd('insertText', t);
  });
  ed.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); });
  ed.addEventListener('drop', (e) => { if (e.dataTransfer.files.length) { e.preventDefault(); addFiles([...e.dataTransfer.files]); } });
  ed.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return;          // 한글 조합 중에는 끼어들지 않아요
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.code === 'KeyS') { e.preventDefault(); save(meta ? meta.hidden : false); }
    else if (mod && (e.code === 'KeyI' || e.code === 'KeyU')) e.preventDefault();
    else if (e.key === 'Tab') {
      const cell = here()?.closest('td,th');
      if (!cell) return;
      e.preventDefault();
      const all = [...cell.closest('table').querySelectorAll('td,th')], to = all[all.indexOf(cell) + (e.shiftKey ? -1 : 1)];
      if (to) caretIn(to, true); else if (!e.shiftKey) tableOp('row+', true);
    }
  });

  /* 저장 */
  const saveBtn = button(id ? '저장' : '올리기', () => save(meta ? meta.hidden : false), 'btn pri');
  const hideBtn = id ? null : button('숨겨서 저장', () => save(true));
  async function save(hidden) {
    if (busy) return;
    const t = titleBox.value.trim();
    if (!t) { err.hidden = false; titleBox.focus(); return toast('제목을 적어 주세요'); }
    busy = true; saveBtn.disabled = true; if (hideBtn) hideBtn.disabled = true;
    const label = saveBtn.textContent; saveBtn.textContent = '저장 중…';
    try {
      const frag = clean(ed.innerHTML, { draft: true }), adds = [];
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
      const docId = id || newId('d');
      const r = await read([SITE, docPath(docId)]);
      if (id && base && r.files[1] && r.files[1].oid !== base && !(await ask('다른 곳에서 바뀌었어요. 내 글로 덮어쓸까요?', '덮어쓰기'))) return;
      const site = parseSite(r.files[0]);
      site.docs[docId] = { title: t, updated: today(), hidden: site.docs[docId] ? !!site.docs[docId].hidden : hidden };
      if (!site.groups.some((g) => g.docs.includes(docId))) {
        if (!site.groups.length) site.groups.push({ id: newId('g'), title: '글', docs: [] });
        (site.groups.find((g) => g.id === gid) || site.groups[0]).docs.push(docId);
      }
      await commit(`글 저장: ${t}`, [{ path: docPath(docId), text: toHTML(frag) + '\n' }, siteFile(site), ...adds], [], r.head);
      for (const a of adds) uploaded.add(a.path);
      dirty = false; clearTimeout(timer);
      await drafts.del(key);
      setSite(site);
      toast(site.docs[docId].hidden ? '숨김으로 저장했어요. 보관함에 있어요.' : '저장했어요. 다른 사람에게는 몇 분 뒤 보여요.');
      location.hash = `#/d/${docId}`;
    } catch (e) {
      toast((e.userMessage || '저장하지 못했어요.') + ' 쓰신 글은 이 기기에 남아 있어요.');
      dirty = true; keep();
      if (e.code === 'auth') location.hash = '#/login';
    } finally { busy = false; saveBtn.disabled = false; saveBtn.textContent = label; if (hideBtn) hideBtn.disabled = false; }
  }

  /* 화면 */
  const bar = el('div', { class: 'bar' },
    el('div', { class: 'bar1' }, el('a', { class: 'link', href: id ? `#/d/${id}` : gid ? `#/g/${gid}` : '#/' }, '나가기'), el('span', { class: 'sp' }), ...[hideBtn, saveBtn].filter(Boolean)),
    toolRow, ctxRow);
  main.replaceChildren(el('div', { class: 'ed' }, bar, el('section', { class: 'page' }, titleBox, err, tocBox, ed, file)));
  document.body.classList.add('editing');
  document.title = (id ? '편집' : '글쓰기') + ' · kiryuine';
  redraw();
  const vv = window.visualViewport;              // iPhone: 키보드가 올라와 화면이 밀려도 단추줄이 보이는 곳에
  const pin = () => { bar.style.transform = vv.offsetTop > 0 ? `translateY(${vv.offsetTop}px)` : ''; };
  vv?.addEventListener('scroll', pin); vv?.addEventListener('resize', pin);
  if (!id && !title) titleBox.focus();

  active = async () => {
    document.removeEventListener('selectionchange', onSel);
    document.removeEventListener('visibilitychange', onHide);
    removeEventListener('pagehide', keep);
    vv?.removeEventListener('scroll', pin); vv?.removeEventListener('resize', pin);
    await keep();
  };
}

/* ── 목차: 묶음과 글의 순서 · 이름 · 보이기 ── */

async function tocScreen() {
  message('불러오는 중…');
  const r = await read([SITE]);
  const loaded = r.files[0]?.oid ?? null, work = parseSite(r.files[0]);
  let changes = 0;
  const open = new Set(work.groups.length === 1 ? [work.groups[0].id] : []);     // 글은 묶음을 펼쳤을 때만 보여요
  const touch = () => { changes++; draw(); };
  const move = (arr, i, d) => { [arr[i], arr[i + d]] = [arr[i + d], arr[i]]; };
  const mini = (label, fn, off) => { const b = button(label, fn, 'mini'); b.disabled = !!off; return b; };

  async function save(bar) {
    if (work.groups.some((g) => !g.title.trim())) return toast('묶음 이름을 적어 주세요');
    for (const b of bar.querySelectorAll('button')) b.disabled = true;
    const ok = await run(async () => {
      const now = await read([SITE]);
      if ((now.files[0]?.oid ?? null) !== loaded && !(await ask('다른 곳에서 목차가 바뀌었어요. 내 것으로 덮어쓸까요?', '덮어쓰기'))) throw fail('skip', '저장하지 않았어요.');
      await commit('목차 고침', [siteFile(work)], [], now.head);
      setSite(work);
    }, '저장했어요. 다른 사람에게는 몇 분 뒤 보여요.');
    if (ok) tocScreen(); else draw();
  }

  function draw() {
    const kids = [el('h1', {}, '목차')];
    work.groups.forEach((g, gi) => {
      const name = el('input', { type: 'text', value: g.title, maxLength: 40, 'aria-label': '묶음 이름' });
      name.addEventListener('input', () => { g.title = name.value; changes++; drawBar(); });
      g.docs = g.docs.filter((id) => work.docs[id]);
      const shown = open.has(g.id);
      const others = work.groups.filter((x) => x !== g);
      const rows = !shown ? [] : g.docs.map((id, di) => {
        const d = work.docs[id];
        const to = el('select', { class: 'mini', 'aria-label': '다른 묶음으로 옮기기' }, el('option', { value: '' }, '옮기기'), ...others.map((x) => el('option', { value: x.id }, x.title || '이름 없는 묶음')));
        to.addEventListener('change', () => { const t = work.groups.find((x) => x.id === to.value); if (!t) return; g.docs.splice(di, 1); t.docs.push(id); touch(); });
        return el('li', { class: d.hidden ? 'off' : '' }, el('span', {}, d.title + (d.hidden ? ' · 숨김' : '')),
          mini('↑', () => { move(g.docs, di, -1); touch(); }, !di),
          mini('↓', () => { move(g.docs, di, 1); touch(); }, di === g.docs.length - 1),
          ...(others.length ? [to] : []),
          mini(d.hidden ? '보이기' : '숨기기', () => { d.hidden = !d.hidden; touch(); }));
      });
      const fold = mini(`글 ${g.docs.length}개 · ${shown ? '접기' : '펼치기'}`, () => { if (shown) open.delete(g.id); else open.add(g.id); draw(); }, !g.docs.length);
      fold.setAttribute('aria-expanded', shown);
      kids.push(el('div', { class: 'grp' },
        el('div', { class: 'grow' }, name,
          mini('↑', () => { move(work.groups, gi, -1); touch(); }, !gi),
          mini('↓', () => { move(work.groups, gi, 1); touch(); }, gi === work.groups.length - 1),
          mini('지우기', () => { if (g.docs.length) return toast('글이 남아 있는 묶음은 지울 수 없어요. 글을 먼저 옮겨 주세요.'); work.groups.splice(gi, 1); touch(); })),
        fold, ...(rows.length ? [el('ul', {}, ...rows)] : [])));
    });
    kids.push(button('+ 묶음', () => { work.groups.push({ id: newId('g'), title: '새 묶음', docs: [] }); touch(); const i = main.querySelectorAll('.grow input'); i[i.length - 1].select(); }),
      el('div', { class: 'savebar', hidden: true }));
    page(...kids).classList.add('toc-edit');
    drawBar();
  }
  function drawBar() {
    const bar = $('.savebar', main);
    bar.hidden = !changes;
    bar.replaceChildren(el('span', {}, '바뀐 곳이 있어요'), button('취소', () => tocScreen()), button('저장', () => save(bar), 'btn pri'));
  }
  draw();
}

/* ── 보관함: 숨긴 글 ── */

function box() {
  const { docs } = state.site;
  const ids = Object.keys(docs).filter((id) => docs[id].hidden);
  const rows = ids.map((id) => el('li', {}, el('a', { href: `#/d/${id}` }, docs[id].title),
    button('보이기', async () => { if (await run(() => saveSite(`보임: ${docs[id].title}`, (s) => { if (s.docs[id]) s.docs[id].hidden = false; }), '다시 보이게 했어요.')) box(); }, 'mini'),
    button('지우기', async () => {
      if (!(await ask(`'${docs[id].title}' 글을 지울까요? 사이트에서 사라지고 되돌릴 수 없어요.`, '지우기'))) return;
      const ok = await run(async () => {
        const r = await read([SITE, docPath(id)]);
        const site = parseSite(r.files[0]);
        delete site.docs[id];
        for (const g of site.groups) g.docs = g.docs.filter((x) => x !== id);
        await commit(`글 삭제: ${docs[id].title}`, [siteFile(site)], r.files[1] ? [docPath(id)] : [], r.head);
        await drafts.del(id);
        setSite(site);
      }, '지웠어요.');
      if (ok) box();
    }, 'mini')));
  page(el('h1', {}, '보관함'), el('p', { class: 'note' }, '숨긴 글이 모여요. 사이트 메뉴에는 나오지 않아요.'),
    rows.length ? el('ul', { class: 'rows' }, ...rows) : el('p', { class: 'note' }, '숨긴 글이 없어요.'));
}
