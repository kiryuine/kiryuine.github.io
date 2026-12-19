// 목차 편집의 선택과 이동. 화면에 보이는 순서로 모은 뒤 작업 사본에만 반영해요.
export function tocMoves(work, open, touch) {
  const selected = new Set();
  let anchor, section, tree, cancelDrag;
  const byTitle = new Intl.Collator('ko', { numeric: true });
  function list(g) {
    const ids = g.docs.filter((id) => !work.docs[id].hidden);
    return g.manualOrder ? ids : ids.sort((a, b) => byTitle.compare(work.docs[a].title, work.docs[b].title));
  }
  const rows = () => [...section.querySelectorAll('[data-doc]')];
  const visible = () => rows().map((row) => row.dataset.doc);
  const picked = (id) => selected.has(id) ? visible().filter((x) => selected.has(x)) : [id];

  function paint() {
    for (const row of rows()) {
      const on = selected.has(row.dataset.doc);
      row.classList.toggle('selected', on);
      row.querySelector('.doc-title').setAttribute('aria-pressed', on);
    }
    const status = section.querySelector('.toc-status');
    status.classList.toggle('selecting', selected.size > 0);
    status.querySelector('output').textContent = selected.size ? `글 ${selected.size}개 선택` : '';
  }
  function clear() {
    selected.clear();
    anchor = null;
    paint();
  }
  function select(id, e, touchTap = false) {
    const toggle = e.metaKey || e.ctrlKey || touchTap;
    const ids = visible(), a = ids.indexOf(anchor), b = ids.indexOf(id);
    if (!toggle) selected.clear();
    if (e.shiftKey && a >= 0) {
      for (const x of ids.slice(Math.min(a, b), Math.max(a, b) + 1)) selected.add(x);
    } else {
      if (toggle && selected.has(id)) selected.delete(id); else selected.add(id);
      anchor = selected.size ? id : null;
    }
    paint();
  }

  // 먼저 선택한 글을 빼고 남은 글을 기준으로 삽입해야 같은 묶음 안에서도 위치가 맞아요.
  function moveDocs(ids, target, ref, after = false) {
    const moving = new Set(ids);
    if (!ids.length || moving.has(ref)) return;
    const before = list(target), next = before.filter((id) => !moving.has(id));
    const index = ref ? next.indexOf(ref) : next.length;
    if (index < 0) return;
    next.splice(index + Number(after), 0, ...ids);
    if (next.length === before.length && next.every((id, i) => id === before[i])) return;
    for (const g of work.groups) {
      if (g !== target) g.docs = g.docs.filter((id) => !moving.has(id));
    }
    // 보관함에 숨겨 둔 글은 위치까지 유지해요.
    target.docs.forEach((id, i) => { if (work.docs[id].hidden) next.splice(i, 0, id); });
    target.docs = next;
    target.manualOrder = true;
    open.add(target.id);
    clear();
    touch();
  }

  function moveGroup(g, parent, ref, after = false) {
    if (ref === g || tree.path(parent).includes(g)) return;
    if (parent === tree.parent(g)) {
      const siblings = tree.children(parent), i = siblings.indexOf(g);
      if (ref ? siblings[i + (after ? -1 : 1)] === ref : i === siblings.length - 1) return;
    }
    const next = tree.order.filter((x) => x !== g);
    const index = ref ? next.indexOf(ref) : next.length;
    if (index < 0) return;
    next.splice(index + Number(after), 0, g);
    if (parent) g.parent = parent.id; else delete g.parent;
    // 하위 묶음의 parent는 그대로라서 함께 이동해요.
    work.groups = next;
    touch();
  }

  function bind(page, hierarchy) {
    section = page;
    tree = hierarchy;
    const groups = new Map(tree.order.map((g) => [g.id, g]));
    const groupOf = (el) => groups.get(el.closest('.grp')?.dataset.group);
    const current = new Set(visible());
    for (const id of selected) if (!current.has(id)) selected.delete(id);
    if (!current.has(anchor)) anchor = null;
    paint();
    const status = page.querySelector('.toc-status');
    status.querySelector('button').addEventListener('click', clear);
    let suppress = false, touchTap = false;
    page.addEventListener('click', (e) => {
      const row = e.target.closest('[data-doc]');
      if (row && (!suppress || !e.detail) && !e.target.closest('select, .mini')) select(row.dataset.doc, e, touchTap && e.detail > 0);
    });
    page.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !cancelDrag) clear();
      if (!e.altKey || !['ArrowUp','ArrowDown'].includes(e.key) || !e.target.closest('.grip,.doc-title')) return;
      e.preventDefault();
      const g = groupOf(e.target), down = e.key === 'ArrowDown', row = e.target.closest('[data-doc]');
      const all = row ? list(g) : tree.children(tree.parent(g));
      const items = row ? picked(row.dataset.doc) : [g];
      const here = all.filter((x) => items.includes(x));
      const ref = all[all.indexOf(down ? here.at(-1) : here[0]) + (down ? 1 : -1)];
      if (!ref) return;
      if (row) moveDocs(items, g, ref, down); else moveGroup(g, tree.parent(g), ref, down);
      document.getElementById(e.target.id)?.focus();
    });

    // 6점 손잡이는 터치로도 끌 수 있고, 마우스는 글 제목으로도 끌 수 있어요.
    page.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !e.isPrimary || cancelDrag) return;
      suppress = false;
      touchTap = e.pointerType === 'touch';
      const handle = e.target.closest('.grip, .doc-title');
      if (!handle || (e.pointerType === 'touch' && !handle.matches('.grip'))) return;
      const row = handle.closest('[data-doc]'), source = groupOf(handle);
      const control = new AbortController(), opts = { signal: control.signal };
      let ids, ghost, frame, last = e, drop;
      const blocked = (g) => tree.path(g).includes(source);
      function targetAt(x, y) {
        const hit = document.elementFromPoint(x, y);
        if (!hit || !page.contains(hit)) return;
        const root = hit.closest('.toc-status,.add-root');
        if (root && !row) return { el: root, zone: 'inside', label: '최상위 맨 아래', apply: () => moveGroup(source) };
        // 묶음 사이의 여백에 놓을 때도 가까운 경계로 맞춰요.
        let boxGroup = hit.closest('.grp');
        if (hit === page && !row) {
          let distance = 22;
          for (const el of page.querySelectorAll('.grp')) {
            if (blocked(groupOf(el))) continue;
            const rect = el.getBoundingClientRect();
            const gap = Math.min(Math.abs(y - rect.top), Math.abs(y - rect.bottom));
            if (gap < distance) { distance = gap; boxGroup = el; }
          }
        }
        if (!boxGroup) return;
        const g = groupOf(boxGroup);
        const title = g.title.trim() || '새 묶음';
        const header = boxGroup.querySelector('.grow');
        const item = hit.closest('[data-doc]');
        if (row) {
          if (!item) return { el: header, zone: 'inside', label: title + ' 안으로', apply: () => moveDocs(ids, g) };
          const ref = item.dataset.doc;
          if (ids.includes(ref)) return;
          const box = item.getBoundingClientRect(), after = y > box.top + box.height / 2;
          return { el: item, zone: after ? 'after' : 'before', label: work.docs[ref].title + (after ? ' 뒤' : ' 앞'),
            apply: () => moveDocs(ids, g, ref, after) };
        }
        if (blocked(g)) return;
        const box = header.getBoundingClientRect();
        const bottom = boxGroup.getBoundingClientRect().bottom;
        if ((y >= box.top + box.height * .25 && y <= box.bottom - box.height * .25) ||
            (y > box.bottom && y < bottom - 12)) {
          return { el: header, zone: 'inside', label: title + ' 안으로', apply: () => moveGroup(source, g) };
        }
        const after = y > box.top + box.height / 2;
        return { el: y > box.bottom ? boxGroup : header, zone: after ? 'after' : 'before', label: title + (after ? ' 뒤' : ' 앞'),
          apply: () => moveGroup(source, tree.parent(g), g, after) };
      }
      function preview() {
        const x = last.clientX, y = last.clientY;
        const next = targetAt(x, y);
        if (drop?.el !== next?.el || drop?.zone !== next?.zone) {
          if (drop) delete drop.el.dataset.drop;
          if (next) next.el.dataset.drop = next.zone;
        }
        drop = next;
        const what = row ? (ids.length > 1 ? `글 ${ids.length}개` : work.docs[ids[0]].title) : source.title;
        const label = drop ? what + ' → ' + drop.label : what;
        if (ghost.textContent !== label) ghost.textContent = label;
        ghost.style.left = Math.max(6, Math.min(x + 14, innerWidth - ghost.offsetWidth - 6)) + 'px';
        ghost.style.top = (y < 58 ? y + 16 : y - ghost.offsetHeight - 12) + 'px';
      }
      function scroll() {
        const y = last.clientY;
        const bar = page.querySelector('.savebar');
        const bottom = bar.hidden ? innerHeight : Math.min(innerHeight, bar.getBoundingClientRect().top);
        const delta = y < 66 ? -Math.min(18, (66 - y) / 3) : y > bottom - 52 ? Math.min(18, (y - bottom + 52) / 3) : 0;
        if (delta && (drop?.el !== status || y < 24)) {
          const old = scrollY;
          window.scrollBy(0, delta);
          if (scrollY !== old) preview();
        }
        frame = requestAnimationFrame(scroll);
      }
      function stop() {
        control.abort();
        cancelDrag = null;
        cancelAnimationFrame(frame);
        if (handle.hasPointerCapture(e.pointerId)) handle.releasePointerCapture(e.pointerId);
        if (!ghost) return;
        if (drop) delete drop.el.dataset.drop;
        ghost.remove();
        page.classList.remove('moving-group', 'moving-doc');
        for (const el of page.querySelectorAll('.in-flight')) el.classList.remove('in-flight');
      }
      cancelDrag = stop;
      handle.setPointerCapture(e.pointerId);
      handle.addEventListener('pointermove', (ev) => {
        if (ev.pointerId !== e.pointerId) return;
        last = ev;
        if (!ghost) {
          if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 5) return;
          suppress = true;
          if (row) {
            if (!selected.has(row.dataset.doc)) select(row.dataset.doc, e);
            ids = picked(row.dataset.doc);
            for (const el of rows()) if (ids.includes(el.dataset.doc)) el.classList.add('in-flight');
          } else {
            for (const el of page.querySelectorAll('.grp')) if (blocked(groupOf(el))) el.classList.add('in-flight');
          }
          page.classList.add(row ? 'moving-doc' : 'moving-group');
          ghost = document.createElement('div');
          ghost.className = 'toc-ghost';
          page.append(ghost);
          frame = requestAnimationFrame(scroll);
        }
        preview();
      }, opts);
      handle.addEventListener('pointerup', (ev) => {
        if (ev.pointerId !== e.pointerId) return;
        if (ghost) { last = ev; preview(); }
        stop();
        drop?.apply();
      }, opts);
      handle.addEventListener('lostpointercapture', stop, opts);
      handle.addEventListener('pointercancel', stop, opts);
      window.addEventListener('blur', stop, opts);
      window.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') stop(); }, opts);
    });
  }
  return {
    list, bind, cancel: () => cancelDrag?.(),
    into: (g, parent) => moveGroup(g, parent),
    send: (id, g) => moveDocs(picked(id), g)
  };
}
