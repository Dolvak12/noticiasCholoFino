import { initToastGlobal } from "./lib/toast.js";
import { initMobileCtas } from "./features/mobileCtas.js";
import { initReadingProgress } from "./features/readingProgress.js";
import { Security } from "./core/security.js";

import { initSmartEmbeds } from "./features/smartEmbed.js"; // Feature: Smart Embeds

const CFG = {
  facebookUrl: "https://www.facebook.com/TU_PAGINA_AQUI",
  whatsappUrl: "https://wa.me/593999999999?text=Hola%20Cholofino%2C%20quiero%20info",
  followText: "Sígueme",
};

function onReady(fn) {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", fn, { once: true });
  } else {
    fn();
  }
}

onReady(() => {
  if (window.__CF_MAIN__) return;
  window.__CF_MAIN__ = true;

  initToastGlobal();
  initReadingProgress(); // Feature: Barra de lectura pro
  initSmartEmbeds(); // Feature: Smart Embeds (OEmbed)

  initMobileCtas({
    facebookUrl: CFG.facebookUrl,
    whatsappUrl: CFG.whatsappUrl,
  });

  initFollowFacebookTopbar({
    url: CFG.facebookUrl,
    text: CFG.followText,
  });

  // 🛡️ SECURITY: Soft Lock (Final Step)
  // Ensures all libs are loaded before locking prototypes
  Security.lockdown();
});

function initFollowFacebookTopbar({ url, text = "Facebook" } = {}) {
  url = String(url || "").trim();
  if (!url) return;

  const right = document.querySelector(".topbar-right");
  if (!right) return;

  // Evitar duplicados
  if (document.getElementById("fbFollowTop")) return;

  const a = document.createElement("a");
  a.id = "fbFollowTop";
  a.className = "topbar-link fb-follow";
  a.href = url;
  a.target = "_blank";
  a.rel = "noopener";
  a.title = "Sígueme en Facebook";
  a.setAttribute("aria-label", "Sígueme en Facebook");

  a.innerHTML = `
    <svg class="fb-follow__icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M22 12.06C22 6.5 17.52 2 12 2S2 6.5 2 12.06C2 17.08 5.66 21.2 10.44 22v-7.03H7.9v-2.91h2.54V9.84c0-2.52 1.49-3.91 3.77-3.91 1.09 0 2.23.2 2.23.2v2.47h-1.26c-1.24 0-1.63.78-1.63 1.57v1.89h2.78l-.44 2.91h-2.34V22C18.34 21.2 22 17.08 22 12.06z"></path>
    </svg>
    <span class="fb-follow__text">${Security.sanitize(text)}</span>
  `;

  // Insertar antes del themeToggle si existe (queda ordenado)
  const themeBtn = document.getElementById("themeToggle");
  if (themeBtn && themeBtn.parentElement === right) {
    right.insertBefore(a, themeBtn);
  } else {
    right.appendChild(a);
  }
}

// function escapeHtml(s) { ... } // Replaced by Security.sanitize
