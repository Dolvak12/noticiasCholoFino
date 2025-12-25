// js/lib/toast.js
let _host = null;

function ensureHost() {
  if (_host) return _host;

  const host = document.createElement("div");
  host.id = "toastHost";
  host.className = "toast-host";
  host.setAttribute("aria-live", "polite");
  host.setAttribute("aria-atomic", "true");

  document.body.appendChild(host);
  _host = host;
  return host;
}

export function toast(message, { ms = 2400 } = {}) {
  const msg = String(message || "").trim();
  if (!msg) return;

  const host = ensureHost();

  const el = document.createElement("div");
  el.className = "toast";
  el.setAttribute("role", "status");
  el.textContent = msg;

  host.appendChild(el);

  // animación de entrada
  requestAnimationFrame(() => el.classList.add("is-in"));

  const kill = () => {
    el.classList.remove("is-in");
    el.classList.add("is-out");
    setTimeout(() => el.remove(), 260);
  };

  const t = setTimeout(kill, ms);
  el.addEventListener("click", () => {
    clearTimeout(t);
    kill();
  });

  return { close: kill };
}

/**
 * Opcional: expone un global para usar sin imports.
 * Útil si quieres llamar desde módulos grandes sin tocar imports.
 */
export function initToastGlobal() {
  window.choloToast = (m, opts) => toast(m, opts);
}
