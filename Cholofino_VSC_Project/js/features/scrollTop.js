// js/features/scrollTop.js
export function initScrollTop() {
  const btn = document.getElementById("scrollTopBtn");
  if (!btn) return;

  if (btn.dataset.cfBound === "1") return;
  btn.dataset.cfBound = "1";

  function onScroll() {
    const y = window.scrollY || document.documentElement.scrollTop || 0;
    btn.style.display = y > 400 ? "inline-flex" : "none";
  }

  btn.addEventListener("click", () => {
    window.scrollTo({ top: 0, behavior: "smooth" });
  });

  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();
}
