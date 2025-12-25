// js/features/theme.js
const KEY = "cholofino.theme";

function getPreferredTheme() {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === "dark" || saved === "light") return saved;
  } catch (_) {}

  const prefersDark =
    window.matchMedia &&
    window.matchMedia("(prefers-color-scheme: dark)").matches;

  return prefersDark ? "dark" : "light";
}

function setTheme(theme) {
  const t = theme === "dark" ? "dark" : "light";
  document.documentElement.setAttribute("data-theme", t);
  document.documentElement.style.colorScheme = t;

  try {
    localStorage.setItem(KEY, t);
  } catch (_) {}

  paintThemeButtons(t);
}

function iconSvg(theme) {
  // dark => mostrar "sol" (para pasar a light)
  // light => mostrar "luna" (para pasar a dark)
  if (theme === "dark") {
    return `
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M6.76 4.84l-1.8-1.79-1.41 1.41 1.79 1.8 1.42-1.42zM1 13h3v-2H1v2zm10 10h2v-3h-2v3zm9-10v-2h3v2h-3zM17.24 4.84l1.42 1.42 1.79-1.8-1.41-1.41-1.8 1.79zM12 6a6 6 0 100 12 6 6 0 000-12zm0 10a4 4 0 110-8 4 4 0 010 8zm5 7.16l1.8 1.79 1.41-1.41-1.79-1.8-1.42 1.42zM4.24 19.16l-1.42 1.42 1.41 1.41 1.8-1.79-1.79-1.8z"/>
      </svg>
    `;
  }
  return `
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12.76 2a9.5 9.5 0 008.24 14.24A9 9 0 1112.76 2z"/>
    </svg>
  `;
}

function paintThemeButtons(currentTheme) {
  const btns = document.querySelectorAll("#themeToggle");
  btns.forEach((btn) => {
    btn.innerHTML = iconSvg(currentTheme);
    btn.setAttribute("aria-pressed", currentTheme === "dark" ? "true" : "false");
    btn.setAttribute("title", currentTheme === "dark" ? "Cambiar a claro" : "Cambiar a oscuro");
  });
}

export function initTheme() {
  // evitar doble init
  if (window.__CF_THEME_INIT__) return;
  window.__CF_THEME_INIT__ = true;

  const initial = getPreferredTheme();
  setTheme(initial);

  // bind botones existentes (en cada página)
  const btns = document.querySelectorAll("#themeToggle");
  btns.forEach((btn) => {
    if (btn.dataset.cfBound === "1") return;
    btn.dataset.cfBound = "1";

    btn.addEventListener("click", () => {
      const now = document.documentElement.getAttribute("data-theme") || "light";
      setTheme(now === "dark" ? "light" : "dark");
    });
  });
}
