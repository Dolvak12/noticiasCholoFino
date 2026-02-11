import { initModal, getModal } from "./lib/modal.js";
import { detectMedia } from "./core/media.js";
import { formatRelative } from "./core/date.js";
import { initSponsorPopup } from "./features/sponsorPopup.js";
import { loadSponsor, applySponsorSlots, getSlotConfig } from "./data/sponsorService.js";
import { initTicker } from "./features/ticker.js";
import { initTheme } from "./features/theme.js";
import { initToastGlobal } from "./lib/toast.js";
import { scheduleTask } from "./features/scheduler.js"; // ✅ Performance Scheduler
import {
  initSmartHeader,
  initCinematicSearch,
  initRipple,
  showSkeletons,
  initSubtleTilt,
  initNavPill,
  initParallaxHero,
  initReadingTime,
  initCookieConsent
} from "./features/uiImprovements.js";
import { initArchiveSystem, tryRecoverNewsId } from "./features/archiveSystem.js";
import { setupPublisherPack } from "./features/publisherPack.js";
import { initWeather } from "./features/weather.js";
import { initNotifications } from "./features/notifications.js";
import { Security } from "./core/security.js";
Security.lockdown(); // 🛡️ GLOBAL PROTECTION: Freeze prototypes
import "./features/sponsorLogosHook.js";
import { initAdCarousel } from "./features/adCarousel.js";

// 🛡️ OFUSCACIÓN DE CONTACTO (Anti-Scraping)
window.openContact = function () {
  const p = "593";
  const n = "999999999"; // Reemplaza con el número real cuando lo tengas
  const msg = encodeURIComponent("Hola, quiero cotizar un sistema o una pagina web. ¿Me das info?");
  window.open(`https://wa.me/${p}${n}?text=${msg}`, '_blank');
};

// ✅ PWA: REGISTER SERVICE WORKER
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register("./sw.js")
      .then(() => console.log("📲 PWA Check: Service Worker Registered"))
      .catch((err) => console.warn("PWA Fail:", err));
  });
}

const DATA_URL = "data/news.json";
const URL_PARAM = "n";
const ARTICLE_PAGE = "noticia.html";
const PER_PAGE = 9;

// 🚀 PERFORMANCE: Kickoff fetch immediately (Parallel with DOM parse)
if (!window.__NEWS_PROMISE__) {
  // We need fetchNews defined first? No, module scope hoisting doesn't work for const/let functions usually unless function keyword used.
  // Ensure fetchNews is available or move this line below fetchNews definition.
  // Actually, fetchNews definition is far below. We should move the kickoff to the bottom or use function hoisting.
  // Let's rely on the kick-off occurring at the END of the file just before boot, OR defines fetchNews with 'function' keyword (it is).
}

// ✅ Progress Bar Init
function initReadingProgress() {
  const bar = document.getElementById("readingProgress");
  if (!bar) return;

  const update = () => {
    const totalHeight = document.documentElement.scrollHeight - window.innerHeight;
    const progress = window.scrollY;
    // Evita división por cero
    const pct = totalHeight > 0 ? (progress / totalHeight) * 100 : 0;
    bar.style.width = `${Math.min(100, Math.max(0, pct))}%`;
  };

  window.addEventListener("scroll", () => requestAnimationFrame(update), { passive: true });
  update(); // Init state
}

// ✅ Scroll Reveal Init
function initScrollReveal() {
  const observer = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        entry.target.classList.add("visible");
        observer.unobserve(entry.target); // Solo anima una vez
      }
    });
  }, { threshold: 0.1, rootMargin: "50px" });

  // Exponemos función para observar nuevos elementos (cards)
  window.observeReveal = (el) => {
    if (el) observer.observe(el);
  };
}

/**
 * ✅ Utility: Lazy Init Feature
 * Runs a callback when the target element enters the viewport.
 */
function lazyInit(selector, callback, options = { threshold: 0.01, rootMargin: "100px" }) {
  const el = document.querySelector(selector);
  if (!el) return;

  const obs = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        obs.disconnect();
        callback(el);
      }
    });
  }, options);

  obs.observe(el);
}

const qs = (s, r = document) => r.querySelector(s);
const qsa = (s, r = document) => Array.from(r.querySelectorAll(s));
const txt = (v) => (v == null ? "" : String(v));
const norm = (v) => txt(v).trim();

const lower = (v) =>
  norm(v)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

function escapeHtml(s) {
  return Security.sanitize(s);
}

function parseDateMs(iso) {
  const t = Date.parse(iso || "");
  return Number.isFinite(t) ? t : 0;
}

function formatDateTime(iso) {
  // ✅ Usamos la versión relativa de core/date.js
  return formatRelative(iso);
}

function pickPoster(n) {
  const p =
    n?.sponsor?.image ||
    n?.sponsor?.logo ||
    n?.thumbnail ||
    n?.poster ||
    n?.imagen ||
    "assets/img/choloFinoLogo.webp";

  return norm(p).replace(/\\/g, "/") || "assets/img/choloFinoLogo.webp";
}



function isArticlePage() {
  const b = document.body;
  return (
    b?.dataset?.page === "article" ||
    b?.classList?.contains("page-article") ||
    !!qs("#newsTitle") ||
    !!qs("#newsMediaHost")
  );
}

function getCategory() {
  return norm(document.body?.dataset?.category || "Portada") || "Portada";
}

function getQueryId() {
  try {
    const u = new URL(location.href);
    return norm(u.searchParams.get(URL_PARAM) || u.searchParams.get("id") || "");
  } catch {
    return "";
  }
}

async function fetchNews(url = DATA_URL) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`No se pudo cargar ${url} (status ${r.status})`);

  let j;
  const text = (await r.text()).trim();

  // ☸️ Mahoraga Ritual Check
  if (window._MH && window._MH.unritual) {
    j = window._MH.unritual(text);
    // If ritual failed or wasn't needed, try standard JSON
    if (!j && text) {
      try {
        // 🛡️ SECURITY: Safe Parse
        j = Security.safeJSONParse(text);
      } catch (e) { console.error("Ritual data error:", e); }
    }
  } else {
    try {
      // 🛡️ SECURITY: Safe Parse
      j = Security.safeJSONParse(text);
    } catch (e) { console.error("Standard JSON error:", e); }
  }

  const rawItems = Array.isArray(j) ? j : Array.isArray(j?.items) ? j.items : [];

  // ✅ Smart Loader: Separate content from archive metadata
  const contentItems = [];
  if (!window.__ARCHIVE_REFS) window.__ARCHIVE_REFS = [];

  rawItems.filter(Boolean).forEach(item => {
    // Check for metadata object (has 'meta': 'archive' OR 'archiveRef')
    if (item.meta === "archive" || item.archiveRef) {
      const file = item.file || item.archiveRef;
      // Store unique ref
      if (file && !window.__ARCHIVE_REFS.includes(file)) {
        window.__ARCHIVE_REFS.push(file);
      }
    } else {
      contentItems.push(item);
    }
  });

  const out = contentItems;

  // ✅ precálculos (1 sola vez)
  out.forEach((n) => {
    n.__ts = parseDateMs(n.actualizadoISO || n.fechaISO);
    n.__blob = lower(
      `${n.titulo || ""} ${n.resumen || n.summary || ""} ${n.descripcion || ""} ${n.contenido || ""} ${n.zona || ""} ${n.categoria || n.category || ""}`
    );
  });

  return out;
}

function zoneClass(z) {
  const v = lower(z);
  if (v.includes("cuenca")) return "city-badge--cuenca";
  if (v.includes("quito")) return "city-badge--quito";
  if (v.includes("guaya")) return "city-badge--guayaquil";
  if (v.includes("ecuador")) return "city-badge--ecuador";
  return "city-badge--ecuador";
}

/* =========================
  ✅ MODAL: markup + init robusto
========================= */
function ensureModalMarkup() {
  // Si ya existe overlay y modal, no hacemos nada
  const existingOverlay = qs("#modalOverlay");
  const existingModal = qs("#newsModal");
  if (existingOverlay && existingModal) return;

  // Si hay overlay pero no modal (caso raro), lo reutilizamos
  const overlay = existingOverlay || document.createElement("div");
  overlay.id = "modalOverlay";
  overlay.className = "modal-overlay";
  overlay.setAttribute("aria-hidden", "true");

  // Inyecta EXACTAMENTE la estructura/IDs que usas en tus HTML
  overlay.innerHTML = `
    <div id="newsModal" class="modal" role="dialog" aria-modal="true" aria-label="Detalle de noticia">

      <div class="modal-header">
        <h3 id="modalTitleSmall">Detalle</h3>
        <button class="modal-close" id="modalClose" aria-label="Cerrar" type="button">×</button>
      </div>

      <div class="modal-body">
        <div class="modal-video modal-media" id="modalVideoContainer">
          <img id="modalImg" src="assets/img/choloFinoLogo.webp" alt="Contenido">
          <video id="modalVideo" controls preload="none" style="display:none;">
            <source id="modalVideoSource" src="" type="video/mp4">
            Tu navegador no soporta la reproducción de video.
          </video>
          <!-- embedBox lo puede inyectar modal.js si corresponde -->
        </div>

        <div class="modal-info">
          
          <div class="modal-info-header">
            <h2 id="modalTitle">Detalle de la noticia</h2>
            <div class="meta" id="modalMeta"></div>
          </div>

          <div class="modal-article-content">
            <p id="modalText" class="news-content">Contenido...</p>
          </div>

          <div class="modal-actions">
            <button class="btn" id="modalShare" type="button">Compartir</button>
            <button class="btn" id="modalCopy" type="button">Copiar link</button>
            <a class="btn btn-primary hide" id="modalCTA" href="#" target="_blank" rel="noopener">Acción</a>
          </div>
        </div>
      </div>

    </div>
  `;

  if (!existingOverlay) document.body.appendChild(overlay);
}

function ensureModalReady() {
  const m = getModal();
  if (m) return m;

  // ✅ si el HTML no trae el modal, lo creamos
  ensureModalMarkup();

  // ✅ init SIEMPRE que exista modalOverlay
  if (qs("#modalOverlay")) {
    const m = initModal({ urlParam: URL_PARAM, articlePage: ARTICLE_PAGE });
    // Publisher Pack: SEO, Share, Analytics, Audio
    setupPublisherPack(m);
    return m;
  }
  return null;
}

/* =========================
  ✅ SPONSORS: llenar sidebar + popup
========================= */
function normalizePath(p) {
  return norm(p).replace(/\\/g, "/");
}

async function fillSponsorLogos() {
  const host = qs(".sponsor-logos");
  if (!host) return;

  try {
    const payload = await loadSponsor(); // { enabled, slots }
    if (!payload?.enabled || !Array.isArray(payload?.slots) || !payload.slots.length) return;

    const slots = payload.slots.filter(Boolean).slice(0, 8);
    if (!slots.length) return;

    host.innerHTML = "";

    const pickTileImg = (s) =>
      normalizePath(s.logo || s.thumbnail || s.image || "assets/img/choloFinoLogo.webp");

    slots.forEach((s) => {
      const a = document.createElement("a");
      a.href = s.ctaLink || s.website || "#";
      a.target = "_blank";
      a.rel = "noopener";

      const img = document.createElement("img");
      img.src = pickTileImg(s);
      img.alt = s.name || "Sponsor";
      img.loading = "lazy";
      img.decoding = "async";
      img.onerror = () => (img.src = "assets/img/choloFinoLogo.webp");
      a.appendChild(img);

      const name = document.createElement("span");
      name.className = "sponsor-name";
      name.textContent = (s.name || "").trim() || "Sponsor";
      a.appendChild(name);

      a.addEventListener("click", (e) => {
        const m = ensureModalReady();
        if (m && typeof m.openSponsorPopup === "function") {
          e.preventDefault();
          m.openSponsorPopup(s);
        }
      });

      host.appendChild(a);
    });
  } catch (e) {
    console.warn("Sponsors: no se pudo cargar sponsor.json:", e);
  }
}



/* =========================
  HELPERS: Secuenciación de Popups (Nombres únicos para evitar colisiones)
========================= */
function waitPopupClosed(overlay) {
  return new Promise((resolve) => {
    const isClosed = () =>
      !overlay.classList.contains("is-open") &&
      !document.body.classList.contains("modal-open");

    if (isClosed()) return resolve();

    const obs = new MutationObserver(() => {
      if (isClosed()) {
        obs.disconnect();
        resolve();
      }
    });
    obs.observe(overlay, { attributes: true, attributeFilter: ["class"] });
    obs.observe(document.body, { attributes: true, attributeFilter: ["class"] });
  });
}

function waitPopupSequence(overlay) {
  return new Promise((resolve) => {
    // 1. Esperar a que se ABRA
    const waitOpen = () => {
      return new Promise((r) => {
        if (overlay.classList.contains("is-open")) return r();
        const obs = new MutationObserver(() => {
          if (overlay.classList.contains("is-open")) {
            obs.disconnect();
            r();
          }
        });
        obs.observe(overlay, { attributes: true, attributeFilter: ["class"] });
        // Timeout de seguridad por si nunca abre
        setTimeout(() => { obs.disconnect(); r(); }, 5000);
      });
    };

    // 2. Una vez abierto, esperar a que se CIERRE
    waitOpen().then(() => {
      waitPopupClosed(overlay).then(resolve);
    });
  });
}

async function initSponsorAutoPopup() {
  const isHome =
    /(^|\/)index\.html$/i.test(location.pathname) || location.pathname.endsWith("/");

  if (!isHome || isArticlePage()) return;

  // Helper para lanzar notis si no hay popups
  const triggerDelayedNotify = () => {
    console.log("⚠️ [SEQUENCE] Triggering fallback notification (Delay: 1s)");
    import("./features/notifications.js").then(mod => {
      setTimeout(() => {
        if (!document.getElementById("notify-toast")) mod.showSmartPrompt();
      }, 1000);
    });
  };

  // Lee delay/cooldown desde sponsor.json (si existe)
  let delayMs = 800;
  let cooldownMs = 0;

  try {
    const slot = await getSlotConfig("popup");
    delayMs = Number.isFinite(Number(slot?.delayMs)) ? Number(slot.delayMs) : 800;
    cooldownMs = Number.isFinite(Number(slot?.cooldownMs)) ? Number(slot.cooldownMs) : 0;
  } catch { }

  // Cooldown propio (no rompe tu sponsorPopup.js; solo evita repetir la secuencia)
  const COOLDOWN_KEY = "cholofino.popupSequence.lastShownAt";
  const now = Date.now();

  if (cooldownMs > 0) {
    const last = Number(localStorage.getItem(COOLDOWN_KEY) || "0");
    if (Number.isFinite(last) && now - last < cooldownMs) {
      triggerDelayedNotify(); // Si estamos en cooldown de popups, lanzamos notis directo
      return;
    }
  }

  // Espera delay inicial
  await new Promise((r) => setTimeout(r, Math.max(0, delayMs)));

  // Asegura modal listo
  const m = ensureModalReady();
  const overlay = document.getElementById("modalOverlay");
  if (!m || !overlay || typeof m.openSponsorPopup !== "function") {
    // Fallback: deja tu comportamiento anterior intacto
    try {
      await initSponsorPopup({ delayMs: 0, cooldownMs });
    } catch { }
    triggerDelayedNotify();
    return;
  }

  // Si ya hay un modal abierto (por URL, usuario, etc.), espera a que se cierre
  await waitPopupClosed(overlay);

  // ✅ SECUENCIA DOBLE RESTAURADA (Premium Quality):
  // 1. Carga sponsors
  let payload = null;
  try {
    payload = await loadSponsor(); // { enabled, slots }
  } catch { }

  const slots = Array.isArray(payload?.slots) ? payload.slots.filter(Boolean) : [];
  if (!payload?.enabled || !slots.length) {
    try { await initSponsorPopup({ delayMs: 0, cooldownMs }); } catch { }
    triggerDelayedNotify();
    return;
  }

  // 2. Identifica los 2 específicos
  const cholofino = slots.find(s => s.id === "house-cholofino-popup");
  const tecnano = slots.find(s => s.id === "house-tecnano");

  // Si falta alguno, fallback simple
  if (!cholofino || !tecnano) {
    try { await initSponsorPopup({ delayMs: 0, cooldownMs }); } catch { }
    triggerDelayedNotify();
    return;
  }

  // 3. Marca inicio secuencia
  localStorage.setItem(COOLDOWN_KEY, String(Date.now()));

  // 4. PRIMERO: Cholofino (Premium)
  m.openSponsorPopup(cholofino);

  // Espera cierre
  await waitPopupSequence(overlay);

  // Breve pausa para no ser brusco (pero casi instantáneo)
  await new Promise((r) => setTimeout(r, 50));

  // 5. SEGUNDO: TecÑaño (Premium - ahora arreglado)
  m.openSponsorPopup(tecnano);

  // 6. FIN DE SECUENCIA -> Trigger Notifications
  // Esperar a que cierre el último para no encimar
  waitPopupSequence(overlay).then(() => {
    import("./features/notifications.js").then(mod => {
      // Wait a breath (1s) after popup closes, then show toast
      setTimeout(() => mod.showSmartPrompt(), 1000);
    });
  });
}

/* =========================
  BUILD CARD
========================= */
function buildCard(n) {
  const el = document.createElement("article");
  el.className = "news-card scroll-reveal"; // ✅ Animate on scroll
  el.tabIndex = 0;
  el.dataset.id = norm(n.id);

  // 1) Valores RAW (tal como vienen del JSON)
  const titleRaw = norm(n.titulo || "");
  const summaryRaw = norm(n.resumen || n.summary || n.descripcion || "").slice(0, 220);
  const zRaw = norm(n.zona || "Ecuador");
  const catRaw = norm(n.categoria || n.category || "");
  const isoRaw = norm(n.actualizadoISO || n.fechaISO || "");
  const hasVideo = !!norm(n.video || n?.sponsor?.video || "");

  // 2) Valores SAFE (escapados para inyectar en innerHTML)
  const title = escapeHtml(titleRaw);
  const summary = escapeHtml(summaryRaw);
  const z = escapeHtml(zRaw);
  const cat = escapeHtml(catRaw);
  const isoTxt = escapeHtml(formatDateTime(isoRaw)); // lo que se muestra, seguro

  const badges = [];
  if (n.esPatrocinado) badges.push(`<span class="badge badge--sponsored">Patrocinado</span>`);
  if (n.esUltimaHora) badges.push(`<span class="badge badge--breaking">Última hora</span>`);
  if (n.esDestacado) badges.push(`<span class="badge badge--featured">Destacado</span>`);

  el.innerHTML = `
    <div class="news-media media-preview">
      <img class="media-fallback"
        src="assets/img/choloFinoLogo.webp"
        alt="${title || "Noticia"}"
        width="640" height="360"
        loading="lazy"
        decoding="async"
        fetchpriority="low"
        onerror="this.src='assets/img/choloFinoLogo.webp'">

      <div class="media-embed" data-role="preview" aria-hidden="true"></div>

      ${hasVideo ? `<span class="media-chip">Video</span>` : ``}
      <div class="hover-text">Abrir</div>
    </div>

    <div class="news-body">
      ${badges.join("")}
      <h3>${title || "Sin título"}</h3>
      <p>${summary || "—"}</p>

      <div class="news-meta">
        <span class="city-badge ${zoneClass(zRaw)}">${z}</span>
        ${catRaw ? `<span>• ${cat}</span>` : ""}
        ${isoRaw ? `<span>• ${isoTxt}</span>` : ""}
      </div>

      <div class="card-action-row">
        <span class="card-action">Ver</span>
      </div>
    </div>
  `;

  return el;
}

function matchCategory(n, currentCat) {
  if (!currentCat || currentCat === "Portada") return true;

  const nc = lower(n?.categoria || n?.category);
  const c = lower(currentCat);
  return nc === c || nc.includes(c) || c.includes(nc);
}

function applyFilters(items, { q, zone, sort }) {
  let out = items.slice();

  const pageCat = getCategory();
  out = out.filter((n) => matchCategory(n, pageCat));

  const qq = lower(q);
  if (qq) {
    out = out.filter((n) => (n.__blob || "").includes(qq));
  }

  const zz = lower(zone);
  if (zz && zz !== "todos") {
    out = out.filter((n) => lower(n.zona).includes(zz));
  }

  const dir = sort === "old" ? 1 : -1; // old=asc, new=desc
  out.sort((a, b) => {
    const da = a.__ts ?? parseDateMs(a.actualizadoISO || a.fechaISO);
    const db = b.__ts ?? parseDateMs(b.actualizadoISO || b.fechaISO);
    return dir * (da - db);
  });

  return out;
}

/* =========================
  LISTADO + MODAL
========================= */
function renderHero(items) {
  const hero = qs("#hero");
  if (!hero) return;

  const heroImg = qs("#heroImg");
  const heroTitle = qs("#heroTitle");
  const heroSummary = qs("#heroSummary");
  const heroMeta = qs("#heroMeta");
  const heroOpen = qs("#heroOpen");
  const heroBadge = qs("#heroBadge");

  const editorial = (items || []).filter((n) => !n?.esPatrocinado);
  const pick = editorial[0] || (items || [])[0];
  if (!pick) return;

  // ✅ Guardar pick “actual” en el hero para que el handler sea único y siempre use el último
  hero.__cfHeroPick = pick;
  hero.dataset.heroId = norm(pick.id);

  // ✅ Wire SOLO una vez (evita listeners duplicados al filtrar/ordenar)
  if (!hero.__cfHeroWired) {
    hero.__cfHeroWired = true;

    hero.addEventListener("click", (e) => {
      if (e.target.closest("a,button")) return;
      const cur = hero.__cfHeroPick;
      if (!cur) return;

      const m = ensureModalReady();
      if (m) m.open(cur);
      else location.href = `${ARTICLE_PAGE}?${URL_PARAM}=${encodeURIComponent(cur.id)}`;
    });

    // (Opcional) accesibilidad por teclado
    hero.tabIndex = 0;
    hero.setAttribute("role", "button");
    hero.style.cursor = "pointer";
    hero.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      if (e.target.closest("a,button")) return;
      e.preventDefault();

      const cur = hero.__cfHeroPick;
      if (!cur) return;

      const m = ensureModalReady();
      if (m) m.open(cur);
      else location.href = `${ARTICLE_PAGE}?${URL_PARAM}=${encodeURIComponent(cur.id)}`;
    });
  }

  // ✅ Preparar hero-media como preview (solo visual)
  const heroMedia = qs(".hero-media", hero);
  if (heroMedia) {
    heroMedia.classList.add("media-preview");
    clearInlinePreview(heroMedia);
    ensurePreviewBox(heroMedia); // ya crea [data-role="preview"]
  }

  // ✅ Imagen fallback real (poster de la noticia)
  if (heroImg) {
    heroImg.src = pickPoster(pick);
    heroImg.alt = pick.titulo || "Noticia principal";
    // LCP Priority: Eager load + High Priority
    heroImg.loading = "eager";
    heroImg.fetchPriority = "high";
    heroImg.decoding = "sync"; // optional, but eager is main one
    heroImg.width = 1200; // Aspect ratio hint
    heroImg.height = 675; // 16:9
    heroImg.classList.add("media-fallback");
    heroImg.onerror = () => (heroImg.src = "assets/img/choloFinoLogo.webp");
  }

  // ✅ Preview del HERO: solo por scroll (ver función reemplazada abajo)
  if (heroMedia) {
    setupHeroScrollPreview(heroMedia, pick);
  }

  if (heroTitle) heroTitle.textContent = pick.titulo || "—";
  if (heroSummary) heroSummary.textContent = pick.resumen || "—";

  const metaParts = [];
  if (pick.zona) metaParts.push(pick.zona);
  if (pick.categoria) metaParts.push(pick.categoria);
  const iso = pick.actualizadoISO || pick.fechaISO;
  if (iso) metaParts.push(formatDateTime(iso));
  if (heroMeta) heroMeta.textContent = metaParts.join(" • ");

  if (heroBadge) {
    heroBadge.textContent = pick.esUltimaHora ? "Última hora" : "Principal";
    heroBadge.className = `badge ${pick.esUltimaHora ? "badge--breaking" : "badge--featured"}`;
  }

  if (heroOpen) {
    heroOpen.onclick = () => {
      const cur = hero.__cfHeroPick;
      if (!cur) return;

      const m = ensureModalReady();
      if (m) m.open(cur);
      else location.href = `${ARTICLE_PAGE}?${URL_PARAM}=${encodeURIComponent(cur.id)}`;
    };
  }
}

/* =========================
  INLINE PREVIEW (HERO + CARDS)
  - TikTok preview primero
  - Fallback: logo (siempre visible hasta que el iframe cargue)
========================= */

// ✅ tu sugerencia (reemplaza getFallbackImg por algo más general)
function getFallbackEl(hostEl) {
  return hostEl?.querySelector?.(".media-fallback") || hostEl?.querySelector?.("img") || null;
}

function setFallbackVisible(el, on) {
  if (!el) return;
  // Mantiene layout, solo oculta visualmente
  el.style.opacity = on ? "1" : "0";
  el.style.pointerEvents = on ? "" : "none";
}

function ensurePreviewBox(hostEl) {
  if (!hostEl) return null;
  let box = hostEl.querySelector?.('[data-role="preview"]');
  if (!box) {
    box = document.createElement("div");
    box.className = "media-embed";
    box.setAttribute("data-role", "preview");
    box.setAttribute("aria-hidden", "true");
    hostEl.appendChild(box);
  }
  return box;
}

function clearInlinePreview(hostEl) {
  if (!hostEl) return;
  const box = hostEl.querySelector?.('[data-role="preview"]');
  if (box) {
    box.innerHTML = "";
    box.style.display = "none";
  }
  const fallback = getFallbackEl(hostEl);
  setFallbackVisible(fallback, true);
  hostEl.classList.remove("has-preview");
}

function mountIframePreview(hostEl, box, iframe, { timeoutMs = 3500 } = {}) {
  if (!hostEl || !box || !iframe) return;

  // Fallback visible por defecto
  const fallback = getFallbackEl(hostEl);
  setFallbackVisible(fallback, true);

  box.innerHTML = "";
  box.appendChild(iframe);
  box.style.display = "block";

  let done = false;

  const show = () => {
    if (done) return;
    done = true;
    hostEl.classList.add("has-preview");
    setFallbackVisible(fallback, false);
  };

  // Si carga, mostramos preview
  iframe.addEventListener("load", show, { once: true });

  // Si NO carga, no hacemos nada: queda el logo.
  // (El timeout solo evita estados raros; no oculta fallback)
  window.setTimeout(() => {
    if (!done) {
      // dejar fallback visible y no forzar nada
      // (opcional: box.style.display = "none";)
    }
  }, timeoutMs);
}

function loadInlinePreviewFor(hostEl, news, opts = {}) {
  if (!hostEl || !news) return;

  const box = ensurePreviewBox(hostEl);
  if (!box) return;

  // Limpia preview anterior
  clearInlinePreview(hostEl);

  const v = norm(news?.video || news?.sponsor?.video || "");
  if (!v) return; // sin video => logo

  const media = detectMedia(v, news?.tiktokId);

  // 1) TikTok
  if (media.provider === "tiktok" && media.embedUrl) {
    const iframe = document.createElement("iframe");
    iframe.src = media.embedUrl;
    iframe.title = news?.titulo || "TikTok";
    iframe.allow = "autoplay; fullscreen; clipboard-write; encrypted-media; picture-in-picture";
    iframe.referrerPolicy = "no-referrer-when-downgrade";
    iframe.loading = opts.lazy ? "lazy" : "eager";
    mountIframePreview(hostEl, box, iframe, { timeoutMs: 3500 });
    return;
  }

  // 2) YouTube
  if (media.provider === "youtube" && media.embedUrl) {
    const iframe = document.createElement("iframe");
    // Ensure rel=0 is not duplicated if already present
    iframe.src = media.embedUrl.includes("?") ? media.embedUrl : (media.embedUrl + "?rel=0");
    iframe.title = news?.titulo || "YouTube";
    iframe.allow =
      "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture";
    iframe.allowFullscreen = true;
    iframe.referrerPolicy = "no-referrer-when-downgrade";
    iframe.loading = opts.lazy ? "lazy" : "eager";
    mountIframePreview(hostEl, box, iframe, { timeoutMs: 3000 });
    return;
  }

  // 3) Archivo mp4/webm
  if (media.kind === "file") {
    const vid = document.createElement("video");
    vid.muted = true;
    vid.playsInline = true;
    vid.loop = true;
    vid.preload = "metadata";
    vid.src = media.url;
    vid.controls = false;

    box.innerHTML = "";
    box.appendChild(vid);
    box.style.display = "block";

    const fallback = getFallbackEl(hostEl);
    setFallbackVisible(fallback, false);
    hostEl.classList.add("has-preview");

    return;
  }
}

// ✅ HERO: cargar preview al PRIMER SCROLL del usuario (móvil + PC)
// (Fallback opcional: también carga si hacen click o Enter/Espacio)
function setupHeroScrollPreview(heroMedia, news) {
  if (!heroMedia || !news) return;

  const id = norm(news?.id);

  // Evita duplicar wiring si renderHero() corre varias veces con el mismo pick
  if (heroMedia.__cfHeroPreviewFor === id) return;
  heroMedia.__cfHeroPreviewFor = id;

  // Limpia listeners previos si existían
  if (typeof heroMedia.__cfHeroPreviewCleanup === "function") {
    try {
      heroMedia.__cfHeroPreviewCleanup();
    } catch { }
    heroMedia.__cfHeroPreviewCleanup = null;
  }

  heroMedia.classList.add("media-preview");
  clearInlinePreview(heroMedia);
  const box = ensurePreviewBox(heroMedia);

  // ✅ refuerzo: aunque no pongas el CSS, esto evita captura de taps/clicks
  if (box) box.style.pointerEvents = "none";

  const v = norm(news?.video || news?.sponsor?.video || "");
  if (!v) return;

  let loaded = false;

  const load = () => {
    if (loaded) return;
    loaded = true;

    // Crea iframe recién aquí (al primer scroll)
    loadInlinePreviewFor(heroMedia, news, { lazy: false });

    cleanup();
  };

  const onFirstScroll = () => {
    requestAnimationFrame(load);
  };

  const cleanup = () => {
    window.removeEventListener("scroll", onFirstScroll, true);
    window.removeEventListener("wheel", onFirstScroll, true);
    window.removeEventListener("touchmove", onFirstScroll, true);
    heroMedia.__cfHeroPreviewCleanup = null;
  };

  window.addEventListener("scroll", onFirstScroll, { passive: true, capture: true });
  window.addEventListener("wheel", onFirstScroll, { passive: true, capture: true });
  window.addEventListener("touchmove", onFirstScroll, { passive: true, capture: true });

  heroMedia.__cfHeroPreviewCleanup = cleanup;
}

function initInlinePreviews(items, gridEl) {
  if (!gridEl) return;

  // ✅ evita acumular observers al filtrar/ordenar
  if (gridEl.__previewIO) {
    try {
      gridEl.__previewIO.disconnect();
    } catch { }
    gridEl.__previewIO = null;
  }

  const list = Array.isArray(items) ? items : [];
  const byId = new Map(list.map((n) => [norm(n.id), n]));

  const hosts = Array.from(gridEl.querySelectorAll(".news-card .news-media.media-preview"));
  if (!hosts.length) return;

  const io = new IntersectionObserver(
    (entries) => {
      entries.forEach((en) => {
        if (!en.isIntersecting) return;

        const hostEl = en.target;
        const card = hostEl.closest(".news-card");
        const id = norm(card?.dataset?.id || "");
        const n = byId.get(id);

        if (n) loadInlinePreviewFor(hostEl, n, { lazy: true });
        io.unobserve(hostEl);
      });
    },
    { root: null, rootMargin: "250px 0px", threshold: 0.01 }
  );

  gridEl.__previewIO = io;
  hosts.forEach((h) => io.observe(h));
}

function wireGrid(grid, items) {
  if (grid.__cholowired) return;
  grid.__cholowired = true;

  const openByEl = (target) => {
    const card = target.closest?.(".news-card");
    if (!card) return;
    const id = norm(card.dataset.id);
    const n = items.find((x) => norm(x.id) === id);
    if (!n) return;

    const m = ensureModalReady();
    if (m) m.open(n);
    else location.href = `${ARTICLE_PAGE}?${URL_PARAM}=${encodeURIComponent(id)}`;
  };

  grid.addEventListener("click", (e) => openByEl(e.target));
  grid.addEventListener("keydown", (e) => {
    if (e.key === "Enter") openByEl(e.target);
  });
}

function initScrollTop() {
  const btn = qs("#scrollTopBtn");
  if (!btn) return;

  const on = () => {
    btn.style.display = window.scrollY > 350 ? "block" : "none";
  };
  window.addEventListener("scroll", on, { passive: true });
  on();

  btn.addEventListener("click", () => window.scrollTo({ top: 0, behavior: "smooth" }));
}

function initListPage(allItems) {
  const grid = qs("#newsGrid");
  if (!grid) return;

  // ✅ modal listo SIEMPRE
  initAdExamplesBtn();

  // ✅ Patrocinadores arriba en móvil (sin tocar HTML)
  initSponsorsDock();

  const runIdle = (fn) => {
    if ("requestIdleCallback" in window) requestIdleCallback(fn, { timeout: 1500 });
    else setTimeout(fn, 0);
  };

  // ✅ ticker una sola vez
  runIdle(() => {
    try {
      initTicker({
        items: allItems,
        onOpen: (id) => {
          const nid = norm(id);
          if (!nid) return;

          const m = ensureModalReady();

          if (m && typeof m.openById === "function") {
            m.openById(nid, allItems);
            return;
          }

          if (m && typeof m.open === "function") {
            const n = allItems.find((x) => norm(x.id) === nid);
            if (n) m.open(n);
            else location.href = `${ARTICLE_PAGE}?${URL_PARAM}=${encodeURIComponent(nid)}`;
            return;
          }

          location.href = `${ARTICLE_PAGE}?${URL_PARAM}=${encodeURIComponent(nid)}`;
        },
      });
    } catch (e) {
      console.warn("Ticker: no se pudo inicializar:", e);
    }
  });

  const q = qs("#q");
  const zone = qs("#zone");
  const sort = qs("#sort");
  const btnReset = qs("#btnReset");

  const pager = qs("#pager");
  const btnPrev = qs("#btnPrev");
  const btnNext = qs("#btnNext");
  const pagerInfo = qs("#pagerInfo");

  let state = {
    q: "",
    zone: zone ? zone.value : "Todos",
    sort: sort ? sort.value : "new",
    page: 1,
  };

  wireGrid(grid, allItems);

  function renderPage(items) {
    const usePager = !!pager && !!btnPrev && !!btnNext && !!pagerInfo;

    const total = items.length;
    const pages = usePager ? Math.max(1, Math.ceil(total / PER_PAGE)) : 1;
    state.page = Math.min(state.page, pages);

    const start = usePager ? (state.page - 1) * PER_PAGE : 0;
    const end = usePager ? Math.min(start + PER_PAGE, total) : total;

    grid.innerHTML = "";
    const slice = items.slice(start, end);
    slice.forEach((n) => {
      const el = buildCard(n);
      grid.appendChild(el);
      // ✅ Reveal animation
      if (window.observeReveal) window.observeReveal(el);
    });

    if (usePager) {
      pager.classList.toggle("hide", total <= PER_PAGE);
      pagerInfo.textContent = total
        ? `Mostrando ${start + 1}–${end} de ${total}`
        : "Sin resultados";
      btnPrev.disabled = state.page <= 1;
      btnNext.disabled = state.page >= pages;
    }
  }

  function apply() {
    const filtered = applyFilters(allItems, state);
    renderHero(filtered);
    renderPage(filtered);

    // ✅ previews en cards (grid)
    initInlinePreviews(filtered, grid);

    const qid = getQueryId();
    if (qid) {
      const found = filtered.find(n => norm(n.id) === qid);
      if (found) {
        const m = ensureModalReady();
        if (m) m.open(found);
      } else {
        // Link Recovery (Archive)
        console.log("ID no encontrado en feed, buscando en archivos...", qid);
        tryRecoverNewsId(qid, fetchNews, (n) => {
          const m = ensureModalReady();
          if (m) m.open(n);
        });
      }
    }
  }

  function debounce(fn, ms = 120) {
    let t = null;
    return (...args) => {
      clearTimeout(t);
      t = setTimeout(() => fn(...args), ms);
    };
  }

  const onInput = () => {
    const val = q ? q.value : "";
    state.q = window._MH?.sanitizer ? window._MH.sanitizer(val) : val;
    state.page = 1;
    apply();
  };
  const onZone = () => {
    state.zone = zone ? zone.value : "Todos";
    state.page = 1;
    apply();
  };
  const onSort = () => {
    state.sort = sort ? sort.value : "new";
    state.page = 1;
    apply();
  };

  q?.addEventListener("input", debounce(onInput, 140));
  zone?.addEventListener("change", onZone);
  sort?.addEventListener("change", onSort);

  btnReset?.addEventListener("click", () => {
    if (q) q.value = "";
    if (zone) zone.value = "Todos";
    if (sort) sort.value = "new";
    state = { q: "", zone: "Todos", sort: "new", page: 1 };
    apply();
  });

  if (pager && btnPrev && btnNext) {
    btnPrev.addEventListener("click", () => {
      state.page = Math.max(1, state.page - 1);
      apply();
    });
    btnNext.addEventListener("click", () => {
      state.page = state.page + 1;
      apply();
    });
  }

  initScrollTop();
  runIdle(() => fillSponsorLogos());

  // ✅ AHORA se dispara vía cf:first-activation (scroll o click) y SOLO UNA VEZ
  initSponsorAutoPopupOnFirstInteraction();

  apply();
}

function slotBlob(s) {
  const parts = [
    s?.id,
    s?.name,
    s?.title,
    s?.tagline,
    s?.image,
    s?.thumbnail,
    s?.logo,
    s?.ctaText,
    s?.ctaTexto,
    s?.ctaLink,
    s?.website,
  ]
    .filter(Boolean)
    .map((x) => String(x).toLowerCase());
  return parts.join(" ");
}

// Heurística robusta: detecta el popup “Cholofino / Última Hora”
function isCholofinoPriorityPopup(s) {
  const b = slotBlob(s);
  return (
    b.includes("cholofino-popup") ||
    b.includes("última hora") ||
    b.includes("ultima hora") ||
    (b.includes("cholofino") && (b.includes("popup") || b.includes("publicidad")))
  );
}

// Heurística robusta: detecta el popup “TecÑaño”
function isTecnanoPopup(s) {
  const b = slotBlob(s);
  return (
    b.includes("tecnano") ||
    b.includes("tecñano") ||
    b.includes("informaciontecnano") ||
    b.includes("tecnano-banner")
  );
}

function pickSlot(slots, predicate) {
  for (const s of slots) {
    try {
      if (predicate(s)) return s;
    } catch { }
  }
  return null;
}

// Espera a que el overlay esté cerrado (si está abierto por otra cosa)


// Espera: se abre -> luego se cierra (para encadenar)
function waitOverlayOpenedThenClosed(overlay, openTimeoutMs = 1500) {
  if (!overlay) return Promise.resolve();

  return new Promise((resolve) => {
    let opened = overlay.classList.contains("is-open");

    const obs = new MutationObserver(() => {
      const isOpen = overlay.classList.contains("is-open");

      if (!opened && isOpen) {
        opened = true;
        return;
      }
      if (opened && !isOpen) {
        obs.disconnect();
        resolve();
      }
    });

    obs.observe(overlay, { attributes: true, attributeFilter: ["class"] });

    // Fallback: si por alguna razón nunca “marca” abierto, esperamos un poco y luego
    // resolvemos cuando cierre (o ya esté cerrado).
    setTimeout(() => {
      if (!opened) opened = overlay.classList.contains("is-open");
      if (!opened && !overlay.classList.contains("is-open")) {
        try {
          obs.disconnect();
        } catch { }
        resolve();
      }
    }, openTimeoutMs);
  });
}

/* =========================
  ARTÍCULO (noticia.html) — SIMPLE
========================= */
function mountArticleMedia(host, news) {
  if (!host) return;
  host.innerHTML = "";

  const v = norm(news?.video || news?.sponsor?.video || "");
  const poster = pickPoster(news);

  if (v && isFileVideo(v)) {
    const vid = document.createElement("video");
    vid.controls = true;
    vid.preload = "metadata";
    vid.src = v;
    host.appendChild(vid);
    return;
  }

  const tkId = norm(news?.tiktokId) || getTikTokId(v);
  if (v && tkId) {
    const iframe = document.createElement("iframe");
    iframe.src = `https://www.tiktok.com/embed/v2/${encodeURIComponent(tkId)}`;
    iframe.title = news?.titulo || "TikTok";
    iframe.allow = "fullscreen; clipboard-write; encrypted-media";
    iframe.allowFullscreen = true;
    iframe.referrerPolicy = "no-referrer-when-downgrade";
    host.appendChild(iframe);
    return;
  }

  const ytId = v ? getYouTubeId(v) : "";
  if (v && ytId) {
    const iframe = document.createElement("iframe");
    iframe.src = `https://www.youtube.com/embed/${encodeURIComponent(ytId)}?rel=0`;
    iframe.title = news?.titulo || "YouTube";
    iframe.allow =
      "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture";
    iframe.allowFullscreen = true;
    iframe.referrerPolicy = "no-referrer-when-downgrade";
    host.appendChild(iframe);
    return;
  }

  host.classList.add("is-image");
  const img = document.createElement("img");
  img.src = poster;
  img.alt = news?.titulo || "Noticia";
  img.onerror = () => (img.src = "assets/img/choloFinoLogo.webp");
  host.appendChild(img);
}

// ✅ MODIFICADO: initArticlePage con fallback a archivo mensual (Opción B)
async function initArticlePage(items) {
  const id = getQueryId();
  const titleEl = qs("#newsTitle");
  const metaEl = qs("#newsMeta");
  const textEl = qs("#newsText");
  const host = qs("#newsMediaHost");
  const kicker = qs("#articleKicker");

  if (!id) {
    if (titleEl) titleEl.textContent = "Noticia no especificada";
    if (textEl) textEl.textContent = "Falta el parámetro ?n=ID (o ?id=ID) en la URL.";
    if (metaEl) metaEl.textContent = "";
    if (host) mountArticleMedia(host, { imagen: "assets/img/choloFinoLogo.webp" });
    return;
  }

  // 1) Buscar en el FEED (items ya vienen del data/news.json)
  let news = items.find((x) => norm(x.id) === id);

  // 2) ✅ FALLBACK: buscar en ARCHIVO mensual (data/archive/*) usando archiveSystem
  if (!news) {
    try {
      const recovered = await new Promise(resolve => {
        tryRecoverNewsId(id, fetchNews, (n) => resolve(n));
        // Timeout fallback? 
        setTimeout(() => resolve(null), 3000);
      });
      if (recovered) news = recovered;
    } catch { }
  }

  // 3) Si no existe en ningún lado
  if (!news) {
    if (titleEl) titleEl.textContent = "Noticia no encontrada";
    if (textEl) textEl.textContent = `No existe una noticia con id="${id}" en el feed ni en archivo.`;
    if (metaEl) metaEl.textContent = "";
    if (host) mountArticleMedia(host, { imagen: "assets/img/choloFinoLogo.webp" });
    return;
  }

  // 4) Render normal (igual que antes)
  const iso = norm(news.actualizadoISO || news.fechaISO || "");
  const parts = [];
  if (news.zona) parts.push(news.zona);
  if (news.categoria) parts.push(news.categoria);
  if (news.autor) parts.push(`Por ${news.autor}`);
  if (iso) parts.push(formatDateTime(iso));

  if (titleEl) titleEl.textContent = news.titulo || "—";
  if (metaEl) metaEl.textContent = parts.join(" • ");
  if (textEl) textEl.textContent = news.contenido || news.resumen || "—";
  if (kicker) kicker.textContent = news.categoria || "Noticia";

  document.title = `${news.titulo || "Noticia"} - Cholofino`;

  mountArticleMedia(host, news);
  initScrollTop();

  // ✅ Inyectar Navegación (Siguiente / Anterior)
  renderNavIntoArticle(news, items);

  // ✅ Inyectar Botón Compartir (Flotante)
  injectShareButton(news);

  // ✅ TRIGGER DE SCROLL (Smart Prompt)
  const onScroll = () => {
    if (window.scrollY > 400) { // 400px scroll
      import("./features/notifications.js").then(mod => mod.showSmartPrompt());
      window.removeEventListener("scroll", onScroll);
    }
  };
  window.addEventListener("scroll", onScroll, { passive: true });


}



function injectShareButton(news) {
  const container = document.body;
  if (!container || document.getElementById("fab-share")) return;

  const btn = document.createElement("button");
  btn.id = "fab-share";
  btn.className = "fab-share";
  btn.innerHTML = `
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
      <circle cx="18" cy="5" r="3"></circle>
      <circle cx="6" cy="12" r="3"></circle>
      <circle cx="18" cy="19" r="3"></circle>
      <line x1="8.59" y1="13.51" x2="15.42" y2="17.49"></line>
      <line x1="15.41" y1="6.51" x2="8.59" y2="10.49"></line>
    </svg>
    <span>Compartir</span>
  `;

  // Styles (Bottom Right Fixed)
  Object.assign(btn.style, {
    position: "fixed",
    bottom: "24px",
    right: "24px",
    zIndex: "900", // Under popups (999+) but above content
    background: "var(--primary)",
    color: "#fff",
    border: "none",
    borderRadius: "50px",
    padding: "12px 20px",
    display: "flex",
    alignItems: "center",
    gap: "8px",
    boxShadow: "0 4px 14px rgba(0,0,0,0.25)",
    cursor: "pointer",
    fontWeight: "600",
    fontSize: "0.95rem",
    transform: "translateY(100px)",
    transition: "transform 0.3s cubic-bezier(0.175, 0.885, 0.32, 1.275)"
  });

  // Share Logic
  btn.onclick = async () => {
    const shareData = {
      title: news.titulo,
      text: news.resumen || news.titulo,
      url: window.location.href
    };

    if (navigator.share) {
      try {
        await navigator.share(shareData);
      } catch (err) {
        console.log("Share cancelled:", err);
      }
    } else {
      // Fallback: Copy to Clipboard
      try {
        await navigator.clipboard.writeText(window.location.href);
        const original = btn.innerHTML;
        btn.innerHTML = "✅ Copiado";
        setTimeout(() => btn.innerHTML = original, 2000);
      } catch (err) {
        prompt("Copiar enlace:", window.location.href);
      }
    }
  };

  container.appendChild(btn);

  // Animate In
  requestAnimationFrame(() => {
    btn.style.transform = "translateY(0)";
  });
}

function renderNavIntoArticle(current, allItems) {
  const container = qs(".news-body") || qs(".news-article");
  if (!container) return;

  // Limpiar nav previa si existe
  const old = qs(".article-nav", container);
  if (old) old.remove();

  // Encontrar índices
  const idx = allItems.findIndex(x => norm(x.id) === norm(current.id));
  if (idx === -1) return;

  const prev = allItems[idx - 1]; // Anterior (más reciente si está ordenado desc)
  const next = allItems[idx + 1]; // Siguiente (más antiguo)

  if (!prev && !next) return;

  const nav = document.createElement("nav");
  nav.className = "article-nav";

  // Botón Anterior (Izquierda)
  if (prev) {
    const leftBtn = document.createElement("a");
    leftBtn.className = "nav-btn";
    leftBtn.href = `${ARTICLE_PAGE}?${URL_PARAM}=${encodeURIComponent(prev.id)}`;
    leftBtn.innerHTML = `
      <span>← Anterior</span>
      <div class="nav-preview left">
        <img src="${pickPoster(prev)}" loading="lazy">
        <small>Anterior</small>
        <span>${prev.titulo}</span>
      </div>
    `;
    nav.appendChild(leftBtn);
  } else {
    // Spacer vacío
    nav.appendChild(document.createElement("div"));
  }

  // Botón Siguiente (Derecha)
  if (next) {
    const rightBtn = document.createElement("a");
    rightBtn.className = "nav-btn";
    rightBtn.href = `${ARTICLE_PAGE}?${URL_PARAM}=${encodeURIComponent(next.id)}`;
    rightBtn.innerHTML = `
      <span>Siguiente →</span>
      <div class="nav-preview right">
        <img src="${pickPoster(next)}" loading="lazy">
        <small>Siguiente</small>
        <span>${next.titulo}</span>
      </div>
    `;
    nav.appendChild(rightBtn);
  }

  container.appendChild(nav);
}

/* =========================
  MOBILE: "Patrocinadores" arriba (sin tocar HTML)
  - <=1020px: mueve el sidebar-box que contiene .sponsor-logos al .content
  - Desktop: lo devuelve a su lugar original en el <aside>
========================= */
function initSponsorsDock() {
  if (window.__CF_SPONSOR_DOCK__) return;
  window.__CF_SPONSOR_DOCK__ = true;

  const mq = window.matchMedia("(max-width: 1020px)");

  const findSponsorBox = () => {
    const logos = qs(".sponsor-logos");
    return logos?.closest?.(".sidebar-box") || null;
  };

  let placeholder = null;

  const rememberOriginalSpot = (box) => {
    if (placeholder) return;
    const parent = box.parentNode;
    if (!parent) return;

    // Marca el lugar original (justo donde estaba el box)
    placeholder = document.createComment("cf:sponsorBox:placeholder");
    parent.insertBefore(placeholder, box.nextSibling);
  };

  const dockIntoContent = () => {
    const box = findSponsorBox();
    if (!box) return;

    rememberOriginalSpot(box);

    const content = qs("main.page .content") || qs(".content");
    if (!content) return;

    // Preferencia: después de la toolbar; si no existe, antes del grid; si no, al final.
    const toolbar = qs(".content .toolbar") || qs(".toolbar");
    const grid = qs("#newsGrid") || qs(".news-grid");

    if (toolbar && toolbar.parentNode === content) {
      toolbar.insertAdjacentElement("afterend", box);
    } else if (grid && grid.parentNode === content) {
      content.insertBefore(box, grid);
    } else {
      content.appendChild(box);
    }

    box.classList.add("is-mobile-docked");
  };

  const restoreToSidebar = () => {
    const box = findSponsorBox();
    if (!box) return;
    if (!placeholder || !placeholder.parentNode) return;

    // Devuelve el bloque al lugar original (antes del placeholder)
    placeholder.parentNode.insertBefore(box, placeholder);
    box.classList.remove("is-mobile-docked");
  };

  const apply = () => {
    if (mq.matches) dockIntoContent();
    else restoreToSidebar();
  };

  // Listener compatible (algunos navegadores viejos usan addListener)
  if (mq.addEventListener) mq.addEventListener("change", apply);
  else if (mq.addListener) mq.addListener(apply);

  // Por si cambias tamaño sin disparar "change" (raro, pero safe)
  window.addEventListener("resize", apply, { passive: true });

  apply();
}

/* =========================
  MOBILE: "Sidebar Ad" Infiltration
  - Mueve el .ad--sidebar dentro del grid de noticias en móvil para que se vea.
  - Posición estratégica: después del 3er artículo.
========================= */
function initSidebarAdDock() {
  if (window.__CF_SIDEBAR_AD_DOCK__) return;
  window.__CF_SIDEBAR_AD_DOCK__ = true;

  const mq = window.matchMedia("(max-width: 1020px)");
  let placeholder = null;

  const findAdBox = () => qs(".ad--sidebar");

  const rememberSpot = (box) => {
    if (placeholder) return;
    const parent = box.parentNode;
    if (!parent) return;
    placeholder = document.createComment("cf:sidebarAd:placeholder");
    parent.insertBefore(placeholder, box.nextSibling); // Insertar después para mantener orden
  };

  const dockIntoGrid = () => {
    const box = findAdBox();
    if (!box) return;

    rememberSpot(box);

    const grid = qs("#newsGrid");
    if (!grid) return;

    // AVANZADO: Evitar loop infinito del MutationObserver
    if (box.parentNode === grid) {
      // Ya está en el grid... ¿está en la posición correcta?
      // Si ya tiene la clase is-mobile-docked, asumimos que está bien para no chocar
      if (box.classList.contains("is-mobile-docked")) return;
    }

    // Intentar insertar después del 3er hijo (índice 2)
    const items = Array.from(grid.children).filter(c => c !== box); // Ignorarse a sí mismo

    if (items.length >= 3) {
      grid.insertBefore(box, items[3]);
    } else {
      grid.appendChild(box);
    }

    // Ajuste de estilo para que se vea bien en grid (si es necesario)
    box.classList.add("is-mobile-docked");
    // Forzar ancho completo si el grid es de 1 columna
    box.style.gridColumn = "1 / -1";
    box.style.width = "100%";
    box.style.marginBottom = "16px";
  };

  const restoreToSidebar = () => {
    const box = findAdBox();
    if (!box) return;
    if (!placeholder || !placeholder.parentNode) return;

    // Si ya está en su lugar original, no hacemos nada (evita reflows)
    if (box.nextSibling === placeholder) return;

    placeholder.parentNode.insertBefore(box, placeholder);
    box.classList.remove("is-mobile-docked");
    box.style.gridColumn = "";
    box.style.width = "";
    box.style.marginBottom = "";
  };

  const apply = () => {
    if (mq.matches) {
      requestAnimationFrame(dockIntoGrid);
    } else {
      requestAnimationFrame(restoreToSidebar);
    }
  };

  // Force check on resize
  window.addEventListener("resize", () => {
    // Debounce simple
    requestAnimationFrame(apply);
  }, { passive: true });

  // ⚡ PERFORMANCE FIX v3: ELIMINAR MUTATION OBSERVER
  // En lugar de observar cambios (caro), exponemos una función para ser llamada manual
  // cuando el grid cambie.
  window.refreshSidebarDock = () => {
    if (mq.matches) requestAnimationFrame(dockIntoGrid);
  };

  apply();
}

// =========================
// First Activation Gate (A=scroll/move, B=click/interacción) — SOLO UNA VEZ
// =========================
function initFirstActivationGate(onActivate) {
  // Evita re-registrar si ya existe
  if (window.__CF_FIRST_ACTIVATION_GATE__) return;
  window.__CF_FIRST_ACTIVATION_GATE__ = true;

  let activated = false;

  const activate = () => {
    if (activated) return;
    activated = true;

    // Marca global (por si otras partes quieren consultar)
    window.__CF_FIRST_ACTIVATED__ = true;

    // Evento global para desacoplar features
    window.dispatchEvent(new CustomEvent("cf:first-activation"));

    // Callback directo (si lo necesitas)
    try {
      onActivate?.();
    } catch (_) { }
  };

  // Umbral para evitar “scroll fantasma” al cargar/restore
  const startX = window.scrollX || 0;
  const startY = window.scrollY || 0;
  const SCROLL_DELTA = 4;

  // AbortController simplifica remover listeners al activarse
  const ac = typeof AbortController !== "undefined" ? new AbortController() : null;
  const opts = ac ? { passive: true, capture: true, signal: ac.signal } : { passive: true, capture: true };

  const stop = () => {
    if (ac) ac.abort();
    else {
      // Fallback si no hay AbortController
      window.removeEventListener("scroll", onScroll, opts);
      window.removeEventListener("wheel", onAny, opts);
      window.removeEventListener("touchstart", onAny, opts);
      window.removeEventListener("touchmove", onAny, opts);
      document.removeEventListener("pointerdown", onAny, opts);
      document.removeEventListener("keydown", onAny, opts);
      document.removeEventListener("focusin", onAny, opts);
    }
  };

  const onAny = () => {
    stop();
    activate();
  };

  const onScroll = () => {
    const dx = Math.abs((window.scrollX || 0) - startX);
    const dy = Math.abs((window.scrollY || 0) - startY);
    if (dx < SCROLL_DELTA && dy < SCROLL_DELTA) return; // ignora micro-movimientos
    onAny();
  };

  // A) Scroll / movimiento
  window.addEventListener("scroll", onScroll, opts);
  window.addEventListener("wheel", onAny, opts);
  window.addEventListener("touchstart", onAny, opts);
  window.addEventListener("touchmove", onAny, opts);

  // B) Click / interacción (pointer cubre mouse + tap)
  document.addEventListener("pointerdown", onAny, opts);

  // Extra: teclado/navegación accesible
  document.addEventListener("keydown", onAny, opts);
  document.addEventListener("focusin", onAny, opts);
}

/* =========================
  BOOT
========================= */
function boot() {
  if (window.__CHOLO_APP_BOOTED) return;
  window.__CHOLO_APP_BOOTED = true;
  window.__CF_BOOTSTRAPPED__ = true;

  // ✅ 1. CRITICAL UI (Immediate execution)
  initToastGlobal();
  initTheme();
  initReadingProgress();
  initScrollReveal();

  // UI Packs (Immediate for layout stability)
  initSmartHeader();
  showSkeletons();
  initNavPill();

  // Layout Adapters (Mobile Docks)
  initSponsorsDock();
  initSidebarAdDock();

  // ✅ 2. SCHEDULED TASKS (Idle execution)

  // Priority 1: User Experience & Interactive
  scheduleTask(() => {
    initCinematicSearch();
    initRipple();
    initParallaxHero();
    initReadingTime(); // Article specific
  }, "UI Interactive", 1);

  // Priority 2: Data & Integrations (Weather, Notifications, Sponsors)
  scheduleTask(() => {
    // 🌤️ Weather: Lazy Loaded (Only if visible or close)
    lazyInit("#weatherPill", () => {
      initWeather();
    });

    initNotifications();   // 🔔 Pulse System

    try {
      applySponsorSlots(); // Banners

      // 🎡 Carousel (si hay múltiples banners)
      initAdCarousel({ intervalMs: 4000 });
    } catch (e) {
      console.warn("Sponsors boot error:", e);
    }
  }, "Data Integrations", 2);

  // Priority 3: Heavy Logic & Engagement (Popups, Archive)
  scheduleTask(() => {
    initSubtleTilt();      // Mouse listeners
    initCookieConsent();
    initFirstInteractionDetector();
    initSponsorAutoPopupOnFirstInteraction();

    // Archive System (Heavy DOM)
    initArchiveSystem({
      fetchNews,
      renderCards: (items) => {
        const grid = document.getElementById("newsGrid");
        if (grid) {
          grid.innerHTML = "";
          items.forEach(n => grid.appendChild(buildCard(n)));
          enhanceCards(grid); // Re-apply access/lazy
        }
      }
    });
  }, "Heavy Features", 3);

  // Priority 4: PWA Installer (Features)
  scheduleTask(async () => {
    try {
      // PWA Installer (Botón Flotante)
      const { initPWAInstaller } = await import("./features/pwaInstaller.js");
      initPWAInstaller();
    } catch (e) {
      console.warn("PWA Init failed:", e);
    }
  }, "PWA Installer", 4);

  // ✅ Gate global (scroll o click) SOLO una vez para todo el sitio
  initFirstActivationGate();

  // ✅ readMode: si no existe UI, no hace nada relevante
  import("./features/readMode.js").catch(() => { });

  // =========================================================
  // ✅ AQUÍ va el “seguro” para NO romper páginas legales
  // =========================================================
  const PAGE = getCategory();
  const key = lower(PAGE).replace(/\s+/g, "").replace(/-/g, "");

  const isLegal = [
    "privacidad",
    "cookies",
    "terminos",     // Terminos / Términos
    "adspolicy",    // AdsPolicy / Ads Policy / ads-policy
    "publicidad"
  ].includes(key);


  // Solo tiene sentido cargar noticias en:
  // - noticia.html (artículo)
  // - páginas con feed/grid (index + secciones)
  const needsNews =
    isArticlePage() || !!qs("#newsGrid") || !!qs("#hero") || !!qs("#q");

  // En páginas legales o estáticas: NO cargues news.json (evita errores y trabajo innecesario)
  if (isLegal || !needsNews) return;

  // =========================================================
  // ✅ SOLO desde aquí se carga el feed y se inicializa portada/secciones
  // =========================================================

  // 🚀 PERFORMANCE: Use the promise started at file root (Parallel Fetch)
  // If not started yet (edge case), start it now.
  const promise = window.__NEWS_PROMISE__ || fetchNews();

  promise
    .then((items) => {
      const sorted = items.slice().sort((a, b) => (b.__ts ?? 0) - (a.__ts ?? 0));

      if (isArticlePage()) initArticlePage(sorted);
      else {
        initListPage(sorted);
        // ⚡ Layout update for mobile ads (once content is ready)
        if (window.refreshSidebarDock) window.refreshSidebarDock();
      }

      const lastUpdate = qs("#lastUpdate");
      const latest = sorted[0]?.actualizadoISO || sorted[0]?.fechaISO || "";
      if (lastUpdate) lastUpdate.textContent = latest ? formatDateTime(latest) : "hoy";
    })
    .catch((err) => {
      console.error("Cholofino: error cargando datos:", err);

      const grid = qs("#newsGrid");
      if (grid) {
        grid.innerHTML = `
          <div style="padding:16px;border:1px solid var(--border);border-radius:16px;background:var(--surface);">
            <strong>No se pudo cargar data/news.json</strong><br>
            Revisa que estás usando un servidor (Live Server) y que <code>${DATA_URL}</code> existe.
          </div>
        `;
      }

      const titleEl = qs("#newsTitle");
      const textEl = qs("#newsText");
      if (titleEl && textEl) {
        titleEl.textContent = "Error cargando noticia";
        textEl.textContent = "No se pudo cargar data/news.json. Usa Live Server y revisa la ruta.";
      }
    });
}


// 🚀 PERFORMANCE: Kickoff fetch immediately (Parallel with DOM parse)
// Placed here to ensure fetchNews is defined
try {
  if (!window.__NEWS_PROMISE__) {
    window.__NEWS_PROMISE__ = fetchNews();
  }
} catch (e) { console.warn("Pre-fetch failed:", e); }

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot);
} else {
  boot();
}

function initAdExamplesBtn() {
  const btn = qs("#adExamplesBtn");
  if (!btn || btn.__wired) return;
  btn.__wired = true;

  btn.addEventListener("click", (e) => {
    e.preventDefault();

    const video = norm(btn.getAttribute("data-tiktok") || "");
    const m = ensureModalReady();
    if (!m) return;

    m.openAdPopup({
      titulo: "Ver ejemplos",
      contenido:
        "Así se vería un anuncio patrocinado dentro de Cholofino. Si quieres tu marca aquí, pide tu paquete.",
      video,
      ctaTexto: "Pedir paquete",
      ctaLink: "contacto.html",
    });
  });
}

// ✅ MODIFICADO: SECUENCIA DE INTRODUCCIÓN (Welcome -> Ad -> Site)
// ✅ MODIFICADO: SECUENCIA DE INTRODUCCIÓN (Smart Frequency Capping)
// "No invasivo": Welcome 1 vez en la vida. Ad 1 vez cada 6 horas.
function initSponsorAutoPopupOnFirstInteraction() {
  if (window.__CF_SP_POPUP_INTERACTION_WIRED__) return;
  window.__CF_SP_POPUP_INTERACTION_WIRED__ = true;

  const runSequence = async () => {
    const { initSponsorPopup } = await import("./features/sponsorPopup.js");
    const { fetchConfig, buildMap } = await import("./data/sponsorService.js");

    // Configuración de Frecuencia
    const KEY_WELCOME = "cholofino.welcome_seen_v1";
    const KEY_AD_TIME = "cholofino.ad_last_time";
    const AD_COOLDOWN = 0; // 0 = Siempre (Para maximizar sponsors)

    const needsWelcome = !localStorage.getItem(KEY_WELCOME);

    let needsAd = false;
    try {
      const lastAd = Number(localStorage.getItem(KEY_AD_TIME) || 0);
      if (Date.now() - lastAd > AD_COOLDOWN) needsAd = true;
    } catch { needsAd = true; }

    // Si no hace falta nada, salimos (Experiencia limpia)
    if (!needsWelcome && !needsAd) return;

    try {
      const cfg = await fetchConfig();
      const map = buildMap(cfg);
      const ID_WELCOME = "house-cholofino-popup";
      const ID_AD_1 = "house-tecnano"; // Prioridad 1
      const ID_AD_2 = "sponsor-placeholder-2"; // Prioridad 2 (Nuevo Espacio)

      const sWelcome = map.get(ID_WELCOME);
      const sAd1 = map.get(ID_AD_1);
      const sAd2 = map.get(ID_AD_2);

      const showAndWait = async (sponsor) => {
        if (!sponsor || !sponsor.active) return;

        // ✅ FIX: Esperar a ver si realmente abrió
        const opened = await initSponsorPopup({ force: true, sponsor: sponsor, cooldownMs: 0 });
        if (!opened) return; // Si falló (ej. sin video/img), saltamos al siguiente

        return new Promise((resolve) => {
          const onClosed = () => {
            try { window.removeEventListener("cf:sponsor-closed", onClosed); } catch { }
            setTimeout(resolve, 300); // Respiro de 300ms entre anuncios
          };
          window.addEventListener("cf:sponsor-closed", onClosed);
        });
      };

      // 1. AD PRIORITY 1 (TecÑaño)
      if (needsAd && sAd1) {
        await showAndWait(sAd1);
        localStorage.setItem(KEY_AD_TIME, String(Date.now()));
      }

      // 2. AD PRIORITY 2 (Nuevo Sponsor - Queue/Carrusel)
      // Solo sale si está activo en sponsorService (active: true)
      if (needsAd && sAd2 && sAd2.active) {
        await showAndWait(sAd2);
        // No actualizamos KEY_AD_TIME aquí para que compartan el mismo cooldown de sesión
      }

      // 3. WELCOME (Solo una vez en la vida)
      if (needsWelcome && sWelcome) {
        await showAndWait(sWelcome);
        localStorage.setItem(KEY_WELCOME, "true");
      }

      console.log("Smart Sequence complete.");
    } catch (err) {
      console.warn("Error en secuencia:", err);
    }
  };

  const trigger = () => setTimeout(() => runSequence(), 300); // 300ms tras interacción (Instantáneo)

  if (window.__CF_FIRST_ACTIVATED__) {
    trigger();
  } else {
    window.addEventListener("cf:first-activation", trigger, { once: true });
  }
}

function initFirstInteractionDetector() {
  if (window.__CF_FIRST_ACTIVATED__) return;
  const onInteract = () => {
    if (window.__CF_FIRST_ACTIVATED__) return;
    window.__CF_FIRST_ACTIVATED__ = true;
    window.dispatchEvent(new CustomEvent("cf:first-activation"));
    ["click", "keydown", "touchstart", "scroll"].forEach(evt =>
      window.removeEventListener(evt, onInteract, { capture: true, passive: true })
    );
  };
  ["click", "keydown", "touchstart", "scroll"].forEach(evt =>
    window.addEventListener(evt, onInteract, { capture: true, passive: true, once: true })
  );
}

/* =========================================================
   SAFE JS PACK v2 (Integrated & Scheduled)
   - Replaces IIFE with managed calls in boot()
   - Accessibility enhancement for cards
========================================================= */
function enhanceCards(root = document) {
  const cards = root.querySelectorAll(".news-card");
  cards.forEach((card) => {
    if (!card.hasAttribute("tabindex")) card.tabIndex = 0;
    if (!card.hasAttribute("role")) card.setAttribute("role", "link");

    // Lazy-load imágenes dentro de cards
    const imgs = card.querySelectorAll("img");
    imgs.forEach((img) => {
      if (!img.hasAttribute("loading")) img.setAttribute("loading", "lazy");
      if (!img.hasAttribute("decoding")) img.setAttribute("decoding", "async");
      img.draggable = false;
    });
  });
}

function onKeyOpen(e) {
  const key = e.key;
  if (key !== "Enter" && key !== " ") return;
  const card = e.target && e.target.closest && e.target.closest(".news-card");
  if (!card) return;
  e.preventDefault();
  card.click();
}

// Initial enhancement binding
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => enhanceCards());
} else {
  enhanceCards();
}

// Watcher for dynamic content (throttled to avoid jank)
let _enhancePending = false;
const mo = new MutationObserver(() => {
  if (!_enhancePending) {
    _enhancePending = true;
    requestAnimationFrame(() => { enhanceCards(); _enhancePending = false; });
  }
});
mo.observe(document.body, { childList: true, subtree: true });

// Keyboard accessibility
document.addEventListener("keydown", onKeyOpen, true);

