// js/features/scrollTop.js
import { $ } from "../core/dom.js";

export function initScrollTop() {
  const btn = $("#scrollTopBtn");
  if (!btn) return;

  const toggle = () => {
    const y = window.scrollY || document.documentElement.scrollTop || 0;
    btn.style.display = y > 600 ? "block" : "none";
  };

  window.addEventListener("scroll", toggle, { passive: true });
  toggle();

  btn.addEventListener("click", () => {
    window.scrollTo({ top: 0, behavior: "smooth" });
  });
}
