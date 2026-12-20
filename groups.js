// 기존 묶음은 그대로 두고, 하위 묶음에만 parent로 상위 묶음의 id를 적어요.
// 글이 없는 상위 묶음도 아래에 공개 글이 하나라도 있으면 메뉴에 남겨요.
export function groupTree(groups, include = () => true) {
  const byId = new Map(groups.map((g) => [g.id, g]));
  const parents = new Map(), visible = new Set(), branches = new Map();
  for (const g of groups) {
    const p = byId.get(g.parent);
    if (!p) continue;
    // 잘못된 연결이 들어와도 순환을 만드는 마지막 연결은 무시해요.
    let a = p;
    while (a && a !== g) a = parents.get(a);
    if (!a) parents.set(g, p);
  }
  const parent = (g) => parents.get(g);
  const path = (g) => {
    const parts = [];
    for (let a = g; a; a = parent(a)) parts.push(a);
    return parts.reverse();
  };
  const label = (g) => path(g).map((x) => x.title.trim() || 'Untitled category').join(' › ');
  for (const g of groups) {
    if (include(g)) for (let a = g; a && !visible.has(a); a = parent(a)) visible.add(a);
  }
  for (const g of groups) {
    if (!visible.has(g)) continue;
    const p = parent(g);
    if (!branches.has(p)) branches.set(p, []);
    branches.get(p).push(g);
  }
  const children = (g) => branches.get(g) || [];
  const order = [];
  function visit(g) {
    order.push(g);
    children(g).forEach(visit);
  }
  children().forEach(visit);
  return { parent, path, label, children, order };
}
