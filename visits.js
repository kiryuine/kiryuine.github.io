// 한국 날짜는 서버 기준. 같은 브라우저의 여러 탭이 동시에 열려도 한 번만 집계한다.
const endpoint = 'https://kiryuine-visits.kiryuine.workers.dev/';
const key = 'kd_visit_day';
const box = document.getElementById('visits');
const [today, total] = box.querySelectorAll('b');
let last = '', busy = false;

async function request(method) {
  const res = await fetch(endpoint, { method, credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error('counter');
  const counts = await res.json();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(counts.date) || !Number.isSafeInteger(counts.today) ||
      !Number.isSafeInteger(counts.total) || counts.today < 0 || counts.total < counts.today) throw new Error('counter');
  return counts;
}

async function update() {
  let counts = await request('GET');
  try { last = localStorage.getItem(key) || last; } catch { /* 이 탭에서만 기억 */ }
  if (last !== counts.date) {
    counts = await request('POST');
    last = counts.date;
    try { localStorage.setItem(key, last); } catch { /* 저장소 차단 */ }
  }
  today.textContent = counts.today.toLocaleString('ko-KR');
  total.textContent = counts.total.toLocaleString('ko-KR');
  box.hidden = false;
}

async function refresh() {
  if (busy || document.hidden) return;
  busy = true;
  try {
    if (navigator.locks) await navigator.locks.request(key, update);
    else await update();
  } catch { /* 집계 서버에 문제가 있어도 페이지는 그대로 둔다. */ }
  finally { busy = false; }
}

refresh();
document.addEventListener('visibilitychange', refresh);
setInterval(refresh, 60000);
