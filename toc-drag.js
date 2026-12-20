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
    status.querySelector('output').textContent = selected.size ? `${selected.size} selected` : '';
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
    status.querySelector('.mini').addEventListener('click', clear);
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
      const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
      const lineSelector = '.grow, [data-doc]';
      const key = (el) => el.querySelector('.grip').id;
      let slots, startScroll, origin, lifted, heldSize;
      const parent = !row && tree.parent(source);
      function lift() {
        // 이동 중인 줄의 화면 위치가 아니라 처음 배치를 기준으로 판정해 경계에서 떨리지 않게 해요.
        const lines = [...page.querySelectorAll(lineSelector)];
        for (const line of lines) for (const animation of line.getAnimations()) animation.cancel();
        startScroll = scrollY;
        lifted = row || handle.closest('.grow');
        origin = lifted.getBoundingClientRect();
        const moving = new Set(ids);
        slots = lines.map((el) => {
          const group = groupOf(el), id = el.dataset.doc, rect = el.getBoundingClientRect();
          return { el, group, id, rect, held: row ? moving.has(id) : blocked(group) };
        });
        slots.forEach((s, i) => {
          s.size = (slots[i+1]?.rect.top ?? s.rect.bottom + 20) - s.rect.top;
          if (s.held) s.el.classList.add('in-flight');
        });
        heldSize = slots.reduce((n, s) => n + (s.held ? s.size : 0), 0);
        page.classList.add('reordering');
        ghost = document.createElement('div');
        ghost.className = 'toc-ghost';
        ghost.setAttribute('aria-hidden', 'true');
        const title = document.createElement('span');
        title.textContent = row ? work.docs[row.dataset.doc].title : source.title;
        const count = document.createElement('small');
        count.textContent = row ? (ids.length > 1 ? String(ids.length) : '') : `${list(source).length} ${list(source).length === 1 ? 'post' : 'posts'}`;
        ghost.append(title, count);
        ghost.style.width = origin.width + 'px';
        ghost.style.height = origin.height + 'px';
        page.append(ghost);
      }

      // 부모의 마지막 자식 뒤에 들어갈 빈자리를 계산해요. 이동할 묶음의 높이는 한 번만 빼요.
      function outdent(toRoot) {
        const ref = toRoot ? null : parent;
        const destination = ref ? tree.parent(ref) : undefined;
        const base = ref ? slots.find((s) => s.group === ref) : slots[0];
        let index = slots.length;
        if (ref) {
          index = slots.indexOf(base) + 1;
          while (index < slots.length && tree.path(slots[index].group).includes(ref)) index++;
        }
        const last = slots[index - 1];
        return { el: base.el, zone: 'out', index, root: toRoot, parent: destination,
          left: base.rect.left, top: last.rect.top + last.size - heldSize,
          apply: () => moveGroup(source, destination, ref, true) };
      }

      function targetAt(x, y) {
        const hit = document.elementFromPoint(x, y);
        if (!hit || hit.closest('.toc-status,.savebar,header,.menu,dialog')) return;
        const pos = y + scrollY - startScroll;
        if (pos < slots[0].rect.top) return;
        // 왼쪽으로 빼면 부모 바로 다음에, 목록 끝 아래에 놓으면 최상위 마지막에 놓아요.
        if (parent) {
          const lastSlot = slots.at(-1);
          const bounds = page.getBoundingClientRect();
          // 경계에서 손이 조금 흔들려도 방금 고른 단계가 풀리지 않도록 해요.
          const active = drop?.zone === 'out';
          const below = pos - lastSlot.rect.bottom;
          if (below > (active && drop.root ? 10 : 24) && x >= bounds.left && x <= bounds.right) return outdent(true);
          const staying = active && !drop.root;
          if (e.clientX - x >= (staying ? 8 : touchTap ? 17 : 22) &&
              Math.abs(pos - origin.top - origin.height / 2) < (staying ? 54 : 34)) return outdent(false);
        }
        if (!page.contains(hit)) return;
        let i = slots.findIndex((s) => pos >= s.rect.top && pos <= s.rect.bottom);
        if (i < 0) {
          // 줄 사이의 여백에서 가장 가까운 경계를 골라요.
          let distance = 21;
          slots.forEach((s, index) => {
            if (s.held) return;
            const gap = Math.min(Math.abs(pos-s.rect.top), Math.abs(pos-s.rect.bottom));
            if (gap < distance) { i = index; distance = gap; }
          });
        }
        if (i < 0 || slots[i].held) return;
        const { group: g, id, rect, el } = slots[i];
        const fraction = (pos - rect.top) / rect.height;
        const after = fraction > (rect.top > origin.top ? .42 : .58);
        const zone = after ? 'after' : 'before';
        if (row) {
          if (!id) return { el, zone: 'inside', apply: () => moveDocs(ids, g) };
          return { el, zone, index: i + Number(after), apply: () => moveDocs(ids, g, id, after) };
        }
        // 손잡이를 따라 세로로 끌면 순서 변경, 이름 가운데로 끌면 하위 묶음으로 이동해요.
        if (id || (x > rect.left + 40 && fraction >= .25 && fraction <= .75)) {
          return { el: el.closest('.grp').querySelector('.grow'), zone: 'inside', parent: g, apply: () => moveGroup(source, g) };
        }
        let index = i;
        if (after) {
          index++;
          while (index < slots.length && tree.path(slots[index].group).includes(g)) index++;
        }
        const destination = tree.parent(g);
        return { el, zone, index, parent: destination, apply: () => moveGroup(source, destination, g, after) };
      }
      function makeRoom(index) {
        let offset = 0;
        slots.forEach((s, i) => {
          if (i === index) offset += heldSize;
          if (s.held) offset -= s.size;
          else s.el.style.transform = index != null && offset ? `translateY(${offset}px)` : '';
        });
      }
      function resetPreview(s) {
        s.motion?.cancel();
        s.el.classList.remove('out-preview', 'out-head', 'out-root');
        s.el.style.marginRight = '';
        s.el.style.transform = '';
      }
      function showOutdent(next) {
        const out = next?.zone === 'out';
        const dx = out ? next.left - origin.left : 0;
        const dy = out ? next.top - origin.top : 0;
        const floating = ghost.getBoundingClientRect();
        const prior = drop?.zone === 'out';
        ghost.classList.toggle('docked', out && Math.abs(next.top + startScroll - scrollY - last.clientY) < 100);
        for (const s of slots) {
          if (!s.held) continue;
          const from = prior ? s.el.getBoundingClientRect() : floating;
          resetPreview(s);
          if (!out) continue;
          s.el.classList.add('out-preview');
          if (s.el === lifted) {
            s.el.classList.add('out-head');
            if (!next.parent) s.el.classList.add('out-root');
          }
          s.el.style.marginRight = dx + 'px';
          const end = `translate(${dx}px,${dy}px)`;
          s.el.style.transform = end;
          if (reduced) continue;
          const x = from.left - s.rect.left, y = from.top - s.rect.top + scrollY - startScroll;
          const start = prior || s.el === lifted ? `translate(${x}px,${y}px)` : end;
          s.motion = s.el.animate([{ transform: start, opacity: prior ? 1 : .4 }, { transform: end, opacity: 1 }],
            { duration: 225, easing: 'cubic-bezier(.2,.82,.27,1.05)' });
        }
      }
      function preview() {
        const x = last.clientX, y = last.clientY;
        const next = targetAt(x, y);
        const left = Math.max(6, Math.min(innerWidth - origin.width - 6, origin.left + x - e.clientX));
        const top = origin.top + y - e.clientY - (touchTap ? 24 : 4);
        ghost.style.transform = `translate3d(${left}px,${top}px,0)`;
        if (!row) ghost.classList.toggle('nested', !!(next ? next.parent : parent));
        if (drop?.el !== next?.el || drop?.zone !== next?.zone || drop?.root !== next?.root) {
          if (drop) delete drop.el.dataset.drop;
          if (next) next.el.dataset.drop = next.zone;
          ghost.classList.toggle('nesting', next?.zone === 'inside');
          if (drop?.zone === 'out' || next?.zone === 'out') showOutdent(next);
          makeRoom(next?.index);
        }
        drop = next;
      }
      function scroll() {
        const y = last.clientY;
        const bar = page.querySelector('.savebar');
        const bottom = bar.hidden ? innerHeight : Math.min(innerHeight, bar.getBoundingClientRect().top);
        const delta = y < 66 ? -Math.min(18, (66 - y) / 3) : y > bottom - 52 ? Math.min(18, (y - bottom + 52) / 3) : 0;
        if (delta) {
          const old = scrollY;
          window.scrollBy(0, delta);
          if (scrollY !== old) preview();
        }
        frame = requestAnimationFrame(scroll);
      }
      function stop(commit = false) {
        control.abort();
        cancelDrag = null;
        cancelAnimationFrame(frame);
        if (handle.hasPointerCapture(e.pointerId)) handle.releasePointerCapture(e.pointerId);
        if (!ghost) return;
        const positions = new Map();
        if (!reduced) {
          const floating = ghost.getBoundingClientRect();
          for (const s of slots) positions.set(key(s.el), s.held && drop?.zone !== 'out' ? floating : s.el.getBoundingClientRect());
        }
        if (drop) delete drop.el.dataset.drop;
        ghost.remove();
        page.classList.remove('reordering');
        for (const s of slots) {
          s.el.classList.remove('in-flight');
          resetPreview(s);
        }
        if (commit === true) drop?.apply();
        if (reduced || !section.isConnected) return;
        // 새로 그린 목록도 손을 놓기 직전의 위치에서 이어서 움직여요.
        for (const line of section.querySelectorAll(lineSelector)) {
          const from = positions.get(key(line));
          if (!from) continue;
          const to = line.getBoundingClientRect();
          const dx = from.left - to.left, dy = from.top - to.top;
          if (Math.abs(dx) + Math.abs(dy) < 1) continue;
          const stacked = key(line) !== key(lifted) && from === positions.get(key(lifted));
          line.animate([{ transform: `translate(${dx}px,${dy}px)`, opacity: stacked ? 0 : 1 }, { transform: 'none', opacity: 1 }],
            { duration: 260, easing: 'cubic-bezier(.2,.84,.26,1.04)' });
        }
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
          }
          lift();
          frame = requestAnimationFrame(scroll);
        }
        preview();
      }, opts);
      handle.addEventListener('pointerup', (ev) => {
        if (ev.pointerId !== e.pointerId) return;
        if (ghost) { last = ev; preview(); }
        stop(true);
      }, opts);
      handle.addEventListener('lostpointercapture', stop, opts);
      handle.addEventListener('pointercancel', stop, opts);
      window.addEventListener('blur', stop, opts);
      window.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') stop(); }, opts);
    });
  }
  return {
    list, bind, cancel: () => cancelDrag?.(),
    send: (id, g) => moveDocs(picked(id), g)
  };
}
