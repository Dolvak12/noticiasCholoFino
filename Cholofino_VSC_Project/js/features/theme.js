import { $ } from "../core/dom.js";
import { storage } from "../core/storage.js";

export function initTheme() {
  const btn = $("#themeToggle");
  const saved = storage.get("cholofino.theme", "");
  const prefersDark = window.matchMedia?.("(prefers-color-scheme: dark)")?.matches;

  let theme = saved || (prefersDark ? "dark" : "light");

  const SunSVG = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 18a6 6 0 1 0 0-12 6 6 0 0 0 0 12Zm0-16a1 1 0 0 1 1 1v1a1 1 0 1 1-2 0V3a1 1 0 0 1 1-1Zm0 18a1 1 0 0 1 1 1v1a1 1 0 1 1-2 0v-1a1 1 0 0 1 1-1Zm10-8a1 1 0 0 1-1 1h-1a1 1 0 1 1 0-2h1a1 1 0 0 1 1 1ZM4 12a1 1 0 0 1-1 1H2a1 1 0 1 1 0-2h1a1 1 0 0 1 1 1Zm14.95 6.36a1 1 0 0 1 0 1.41l-.7.7a1 1 0 1 1-1.41-1.41l.7-.7a1 1 0 0 1 1.41 0ZM7.16 7.16a1 1 0 0 1 0 1.41l-.7.7A1 1 0 1 1 5.05 7.86l.7-.7a1 1 0 0 1 1.41 0Zm11.09-1.41a1 1 0 0 1 1.41 0l.7.7a1 1 0 0 1-1.41 1.41l-.7-.7a1 1 0 0 1 0-1.41ZM6.46 16.84a1 1 0 0 1 1.41 0l.7.7A1 1 0 1 1 7.16 19l-.7-.7a1 1 0 0 1 0-1.41Z"/></svg>`;
  const MoonSVG = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 14.5A8.5 8.5 0 0 1 9.5 3a7 7 0 1 0 11.5 11.5Z"/></svg>`;

  const paint = () => {
    document.documentElement.setAttribute("data-theme", theme);
    if (btn) {
      btn.innerHTML = theme === "dark" ? SunSVG : MoonSVG;
      btn.setAttribute("aria-label", theme === "dark" ? "Cambiar a modo claro" : "Cambiar a modo oscuro");
      btn.setAttribute("title", theme === "dark" ? "Cambiar a modo claro" : "Cambiar a modo oscuro");
    }
  };

  paint();

  if (btn) {
    btn.addEventListener("click", () => {
      theme = theme === "dark" ? "light" : "dark";
      storage.set("cholofino.theme", theme);
      paint();
    });
  }
}
