// js/features/mobileCtas.js
import { storage } from "../core/storage.js";

const KEY_DISMISS_UNTIL = "cholofino.mobilecta.dismissUntil";
const DEFAULTS = {
  facebookUrl: "https://www.facebook.com/TU_PAGINA_AQUI",
  whatsappUrl: "https://wa.me/593999999999?text=Hola%20Cholofino%2C%20quiero%20info",
  labelLeft: "Sígueme en FB",
  labelRight: "WhatsApp",
};

function now() {
  return Date.now();
}

function isDismissed() {
  const t = Number(storage.get(KEY_DISMISS_UNTIL, "0"));
  return Number.isFinite(t) && t > now();
}

function dismiss(days = 7) {
  const until = now() + days * 24 * 60 * 60 * 1000;
  storage.set(KEY_DISMISS_UNTIL, String(until));
}

function shouldRun() {
  // Solo móvil/tablet
  return window.matchMedia && window.matchMedia("(max-width: 760px)").matches;
}

function buildBar(opts) {
  const bar = document.createElement("div");
  bar.id = "mobileCtaBar";
  bar.className = "mobile-cta hide";
  bar.innerHTML = `
    <button class="mobile-cta__close" type="button" aria-label="Cerrar" title="Cerrar">×</button>
    <a class="mobile-cta__btn" href="${opts.facebookUrl}" target="_blank" rel="noopener">
      ${opts.labelLeft}
    </a>
    <a class="mobile-cta__btn mobile-cta__btn--primary" href="${opts.whatsappUrl}" target="_blank" rel="noopener">
      ${opts.labelRight}
    </a>
  `;
  document.body.appendChild(bar);
  return bar;
}

export function initMobileCtas(userOpts = {}) {
  const opts = { ...DEFAULTS, ...userOpts };

  if (!shouldRun()) return null;
  if (isDismissed()) return null;

  const bar = buildBar(opts);

  const btnClose = bar.querySelector(".mobile-cta__close");
  btnClose?.addEventListener("click", () => {
    bar.classList.add("hide");
    dismiss(7);
  });

  // Mostrar cuando el usuario baja un poco
  let lastY = window.scrollY || 0;
  let shownOnce = false;

  const show = () => {
    bar.classList.remove("hide");
    bar.classList.add("is-in");
  };

  const hide = () => {
    bar.classList.add("hide");
    bar.classList.remove("is-in");
  };

  const onScroll = () => {
    const y = window.scrollY || 0;

    // no molestes arriba del todo
    if (y < 240) {
      hide();
      lastY = y;
      return;
    }

    // primera vez: aparece
    if (!shownOnce) {
      shownOnce = true;
      show();
      lastY = y;
      return;
    }

    // si baja -> esconder; si sube -> mostrar
    if (y > lastY + 12) hide();
    if (y < lastY - 12) show();

    lastY = y;
  };

  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  return { show, hide };
}
