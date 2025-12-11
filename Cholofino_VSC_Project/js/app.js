// js/app.js
import { $, $$ } from "./core/dom.js";

import { loadNews, filterByCategory } from "./data/newsService.js";

import { initTheme } from "./features/theme.js";
import { initScrollTop } from "./features/scrollTop.js";
import { initTicker } from "./features/ticker.js";
import { initHero } from "./features/hero.js";
import { initFilters } from "./features/filters.js";
import { initPager } from "./features/pager.js";
import { renderGrid, bindCardNavigation } from "./features/render.js";
import { initModal } from "./features/modal.js";

function setActiveNav() {
  const path = location.pathname.split("/").pop() || "index.html";
  $$(".navbar a").forEach((a) => {
    const href = (a.getAttribute("href") || "").split("/").pop();
    if (href && href === path) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
}

// Acepta ?n=... o ?id=... (compatibilidad)
function getQueryId() {
  try {
    const params = new URLSearchParams(location.search);
    return params.get("n") || params.get("id") || "";
  } catch {
    return "";
  }
}

// URL estable a noticia.html?n=<id>&id=<id>
function buildShareUrl(id) {
  const key = String(id || "").trim();
  if (!key) return location.href;

  // noticia.html en la misma carpeta que la página actual
  const basePath = location.pathname.replace(/[^/]+$/, "noticia.html");
  const url = new URL(basePath, location.origin);

  // Guardamos ambos params por compatibilidad
  url.searchParams.set("n", key);
  url.searchParams.set("id", key);

  return url.toString();
}

document.addEventListener("DOMContentLoaded", async () => {
  // IMPORTANTE: detectar si estamos en la página de artículo
  const isArticlePage = document.body?.dataset?.page === "article";

  setActiveNav();

  // UI base (tema + botón subir) en todas las páginas
  initTheme();
  initScrollTop();

  const gridEl = $("#newsGrid");
  const pageCategory = document.body?.dataset?.category || "Portada";

  let all = [];
  try {
    all = await loadNews();
  } catch (e) {
    console.error(e);
    if (gridEl) {
      gridEl.innerHTML =
        `<p style="text-align:center;color:var(--muted);padding:22px 0;">` +
        `No se pudo cargar <strong>news.json</strong>` +
        `</p>`;
    }
    // noticia.js se encarga de la página de artículo
    return;
  }

  const pageItems = filterByCategory(all, pageCategory);

  // Modal controller (funciona aunque el overlay no exista en algunas páginas)
  const modal = initModal();
  const hasOverlay = Boolean(document.getElementById("modalOverlay"));

  const onOpen = (id) => {
    const key = String(id || "").trim();
    if (!key) return;

    // Si hay overlay y método, intentamos abrir modal usando el dataset completo
    if (hasOverlay && modal && typeof modal.openById === "function") {
      const opened = modal.openById(key, all);
      if (opened) return;
    }

    // Fallback: ir a la página noticia.html
    location.href = buildShareUrl(key);
  };

  // Ticker + lastUpdate (si existe en el DOM)
  initTicker({ items: pageItems, onOpen });

  // HERO (solo si existe en la página)
  initHero({ items: pageItems, onOpen });

  // Click en tarjetas
  bindCardNavigation(gridEl, onOpen);

  // Render con pager si existe, si no render directo
  const hasPager = Boolean(document.getElementById("pager"));
  if (hasPager) {
    const pager = initPager({
      pageSize: 18,
      onPageItems: (slice) => renderGrid(gridEl, slice),
    });

    initFilters({
      baseItems: pageItems,
      onChange: (view) => pager.setItems(view),
    });
  } else {
    initFilters({
      baseItems: pageItems,
      onChange: (view) => renderGrid(gridEl, view),
    });
  }

  // =========
  // Deep link (?n=... o ?id=...)
  // SOLO en portada / secciones.
  // En noticia.html se encarga js/noticia.js → si no, se hacía un bucle infinito.
  // =========
  if (!isArticlePage) {
    if (hasOverlay && modal && typeof modal.openFromUrl === "function") {
      const opened = modal.openFromUrl(all);
      if (!opened) {
        const qid = getQueryId();
        if (qid) onOpen(qid);
      }
    } else {
      const qid = getQueryId();
      if (qid) onOpen(qid);
    }
  }
});
