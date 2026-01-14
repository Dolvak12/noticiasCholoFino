// js/articlePage.js
import { initTheme } from "./features/theme.js";
import { initReadMode } from "./features/readMode.js";
import { initScrollTop } from "./features/scrollTop.js";

document.addEventListener("DOMContentLoaded", () => {
  window.__CF_BOOTSTRAPPED__ = true;

  try { initTheme(); } catch {}
  try { initReadMode(); } catch {}
  try { initScrollTop(); } catch {}
});

