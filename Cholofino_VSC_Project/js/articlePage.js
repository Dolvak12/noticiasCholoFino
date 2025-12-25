// js/articlePage.js
import { initTheme } from "./features/theme.js";
import { initReadMode } from "./features/readMode.js";
import { initScrollTop } from "./features/scrollTop.js";

document.addEventListener("DOMContentLoaded", () => {
  // ✅ bandera para evitar doble bootstrap
  window.__CF_BOOTSTRAPPED__ = true;

  initTheme();
  initReadMode();
  initScrollTop();
});
