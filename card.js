// 링크 미리보기 카드: 방문자에게 보이는 글마다 d/<id>/index.html 하나. 카톡 같은 미리보기 봇은 스크립트를 돌리지 않아서 #/d/<id> 주소로는 글 제목을 못 봐요.
// 글쓴이 기기(admin.js)가 저장할 때 만들어요. DOM 없이 글자만 다뤄서 어디서 만들어도 같은 파일이 나와요.

const ID = /^[a-z0-9-]+$/;
const IMG = /^img\/[A-Za-z0-9._-]+$/;            // app.js의 IMG_PATH와 같아요
export const cardPath = (id) => `d/${id}/index.html`;
export const shown = (site, id) => { const d = site.docs[id]; return !!d && !d.hidden && !d.link && site.groups.some((g) => g.docs.includes(id)); };   // 카드가 있는 글: 묶음에 있고, 숨기지 않았고, 따로 된 페이지(프레젠테이션)가 아닌 글

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const unent = (s) => s.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (m, d, x, n) => { const c = d ? +d : x ? parseInt(x, 16) : -1; return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : ENT[n] ?? m; });
const TAG = /<\/?([a-z][a-z0-9-]*)\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi;
const GAP = /^(p|div|h[1-6]|ul|ol|li|table|thead|tbody|tr|th|td|blockquote|hr|br|img|figure|figcaption|section|article|header|footer|pre|dl|dt|dd)$/i;   // 사이를 한 칸 띄우는 요소 (app.js의 plain()처럼)

export function text(html, heads = true) {       // 본문 HTML → 글자만. 빈칸은 모두 한 칸. heads가 false면 제목(h1~h6)과 사진 설명은 빼요
  let s = String(html || '').replace(/<!--[\s\S]*?-->|<(script|style|template|title)\b[\s\S]*?<\/\1\s*>/gi, ' ');
  if (!heads) s = s.replace(/<(h[1-6]|figcaption)\b[\s\S]*?<\/\1\s*>/gi, ' ');
  return unent(s.replace(TAG, (_, t) => (GAP.test(t) ? ' ' : ''))).replace(/\s+/g, ' ').trim().normalize('NFC');
}

const letters = (s) => (typeof Intl.Segmenter === 'function' ? [...new Intl.Segmenter('ko', { granularity: 'grapheme' }).segment(s)].map((g) => g.segment) : [...s]);
export function summary(html, max = 100) {        // 설명: 본문 앞 100자쯤. 글마다 맨 앞에 있는 '개요' 같은 제목은 빼요 (제목뿐인 글이면 제목으로). 글자 중간은 자르지 않고, 가까운 띄어쓰기가 있으면 거기서 끊어요
  const s = text(html, false) || text(html), l = letters(s);
  if (l.length <= max) return s;
  const cut = l.slice(0, max).join(''), sp = cut.lastIndexOf(' ');
  return (sp > cut.length - 20 ? cut.slice(0, sp) : cut).trimEnd() + '…';
}

export function photo(html) {                    // 본문의 첫 사진 (img/…). 없으면 null
  for (const [tag] of String(html || '').matchAll(/<img\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)) {
    const m = tag.match(/\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i), src = m && unent(m[1] ?? m[2] ?? m[3]);
    if (src && IMG.test(src)) return src;
  }
  return null;
}

/* 카드 HTML. 스타일은 해시로만 허용해요: STYLE을 고치면 STYLE_HASH도 바꿔야 해요 (STYLE 글자의 sha256을 base64로 적어요) */
export const STYLE = 'body{max-width:34em;margin:0 auto;padding:48px 20px;font:16px/1.7 -apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo",sans-serif;color:#1D1D1F;background:#FFF;word-break:keep-all;overflow-wrap:anywhere}h1{margin:0 0 8px;font-size:24px;line-height:1.4}p{margin:0 0 12px;color:#6E6E73}a{display:inline-block;padding:10px 0;color:inherit;text-underline-offset:3px}@media (prefers-color-scheme:dark){body{color:#F5F5F7;background:#161618}p{color:#98989D}}';
export const STYLE_HASH = 'sha256-det7y8ww4y6j38MxP2AIUq782j6HELjb9Rk6tx78kDs=';

export function card(origin, id, title, html) {  // origin: https://kiryuine.github.io 처럼 끝에 / 없이
  if (!ID.test(id)) throw new Error(`bad id: ${id}`);
  const url = `${origin}/d/${id}/`, desc = summary(html), img = photo(html);
  const meta = (attr, key, v) => (v ? `<meta ${attr}="${key}" content="${esc(v)}">\n` : '');
  return '<!doctype html>\n<html lang="ko">\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<meta name="color-scheme" content="light dark">\n<meta name="robots" content="noindex">\n'
    + `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src '${STYLE_HASH}'; img-src 'self'; base-uri 'none'; form-action 'none'">\n`
    + `<title>${esc(title)} · kiryuine</title>\n`
    + meta('name', 'description', desc)
    + `<link rel="canonical" href="${esc(url)}">\n<link rel="icon" type="image/svg+xml" href="/favicon.svg">\n`
    + meta('property', 'og:type', 'article') + meta('property', 'og:site_name', 'kiryuine') + meta('property', 'og:title', title) + meta('property', 'og:description', desc) + meta('property', 'og:url', url)
    + meta('property', 'og:image', `${origin}/${img || 'og.png'}`) + (img ? '' : meta('property', 'og:image:width', '1200') + meta('property', 'og:image:height', '630'))   // 크기는 기본 그림만 알아요
    + meta('name', 'twitter:card', 'summary_large_image')
    + `<style>${STYLE}</style>\n<script src="/go.js"></script>\n`   // 사람은 바로 글로 넘어가요
    + `<h1>${esc(title)}</h1>\n${desc ? `<p>${esc(desc)}</p>\n` : ''}<a href="/#/d/${id}">글 보기</a>\n</html>\n`;
}
