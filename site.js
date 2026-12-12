(() => {
  const root = document.documentElement;
  const btn = document.querySelector(".menu-btn");
  const menu = document.getElementById("menu");
  const rest = document.querySelectorAll("main, footer");
  const isOpen = () => root.classList.contains("menu-open");
  const setOpen = (open) => {
    root.classList.toggle("menu-open", open);
    btn.setAttribute("aria-expanded", open);
    btn.setAttribute("aria-label", open ? "메뉴 닫기" : "메뉴 열기");
    rest.forEach((el) => { el.inert = open; });
    if (!open && menu.contains(document.activeElement)) btn.focus();
  };
  btn.addEventListener("click", () => setOpen(!isOpen()));
  document.querySelector(".backdrop").addEventListener("click", () => setOpen(false));
  menu.addEventListener("click", (e) => { if (e.target.closest("a[href]")) setOpen(false); });
  document.addEventListener("keydown", (e) => {
    if (!isOpen()) return;
    if (e.key === "Escape") { setOpen(false); btn.focus(); return; }
    if (e.key !== "Tab") return;
    const stops = [btn, ...menu.querySelectorAll("a[href], button")];
    const first = stops[0], last = stops[stops.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });
})();
