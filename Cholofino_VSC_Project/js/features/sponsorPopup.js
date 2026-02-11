// js/features/sponsorPopup.js
// Popup Sponsor robusto (overlay propio) + Modo A (manual) vía sponsorService slot "popup".
// - No deja huecos: si sponsor pagado está OFF o no existe, sponsorService debe entregar fallback (house ad).
// - Soporta video (mp4 / youtube / tiktok / iframe genérico) y fallback de imagen.
// - Soporta mapa embebido si hay embedUrl o address/query o lat/lng.
// - Cooldown / delay / force.
//
// ✅ FIX solicitado:
// 1) Si el CTA del popup apunta a index.html (o está vacío), lo reemplazamos por la última noticia "Última hora":
//    noticia.html?n=ID
// 2) (Color del botón se hace en CSS, ver components.css)
// 3) ✅ NUEVO: prioriza popupImage para el arte del popup (sin afectar banners)
//
// ✅ NUEVO (UX scroll hint):
// - Si hay scroll real, permite “apagar” el hint al primer scroll (overlay.has-scrolled)
// - Micro-nudge opcional (1 vez por sesión) y respeta prefers-reduced-motion

import { getSponsorForSlot } from "../data/sponsorService.js";

const LS_KEY = "cholofino.sponsorPopup.lastShown";
const DEFAULT_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const FALLBACK_IMG = "assets/img/choloFinoLogo.webp";

// ✅ parámetros internos de artículos
const ARTICLE_PAGE = "noticia.html";
const URL_PARAM = "n";

// ✅ guardamos overflow previo por consistencia (por si hay otros overlays)
let __prevBodyOverflow = "";

// ✅ Scroll UX state (para no dejar listeners colgados)
const SS_KEY_NUDGE = "cf_sponsor_nudge_done";
let __spScrollCleanup = null;

function qs(sel, root = document) {
  return root.querySelector(sel);
}

/* =========================================================
   ✅ NUEVO: URL sanitizer (PARCHE SEGURO)
   - Evita javascript:, data:, vbscript:
   - Evita URLs scheme-relative (“//evil.com”)
   - Permite rutas internas (allowRelative)
   - Permite http/https; mailto/tel
   - allowEmbed = true se usa para iframes (sin bloquear por dominio para no romper)
========================================================= */
function safeUrl(raw, { allowRelative = true, allowEmbed = false } = {}) {
  const s = String(raw ?? "").trim();
  if (!s || s === "#") return "";

  const low = s.toLowerCase();
  if (low.startsWith("javascript:")) return "";
  if (low.startsWith("data:")) return "";
  if (low.startsWith("vbscript:")) return "";
  if (s.startsWith("//")) return ""; // evita scheme-relative

  // permitimos mailto/tel
  if (low.startsWith("mailto:") || low.startsWith("tel:")) return s;

  // rutas internas (contacto.html, noticia.html?n=, /ruta)
  if (allowRelative && !/^https?:\/\//i.test(s)) return s;

  // URL absoluta
  try {
    const u = new URL(s);
    const okProto = u.protocol === "http:" || u.protocol === "https:";
    if (!okProto) return "";

    // allowEmbed: dejamos la puerta abierta para endurecer por dominio si algún día quieres
    if (allowEmbed) {
      const host = u.hostname.toLowerCase();
      const isGoogleMaps =
        host.includes("google.com") || host.includes("googleusercontent.com");
      const isYouTube = host.includes("youtube.com") || host.includes("youtu.be");
      const isTikTok = host.includes("tiktok.com");

      // Mantengo SUAVIDAD: no bloqueo por dominio para no romper tu “iframe genérico”.
      // Si quieres endurecer: descomenta la línea de abajo.
      // if (!isGoogleMaps && !isYouTube && !isTikTok) return "";

      void isGoogleMaps;
      void isYouTube;
      void isTikTok;
    }

    return u.toString();
  } catch {
    return "";
  }
}

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function safeStr(v) {
  return String(v ?? "").trim();
}

function normalizePath(p) {
  return safeStr(p).replace(/\\/g, "/");
}

function toWhatsAppLink(phoneOrLink) {
  const raw = safeStr(phoneOrLink);
  if (!raw) return "";
  if (raw.startsWith("http")) return raw;

  const digits = raw.replace(/[^\d+]/g, "");
  const phone = digits.startsWith("+") ? digits.slice(1) : digits;
  return phone ? `https://wa.me/${phone}` : "";
}

/* =========================================================
   Sponsor modal scroll UX helpers (safe add-on)
========================================================= */
function getSponsorScroller(overlay) {
  if (!overlay) return null;
  // En tu HTML el scroller más común es .modal-body (y en tu CSS lo manejas así en móvil)
  return (
    overlay.querySelector(".modal-body") ||
    overlay.querySelector(".modal-content") ||
    overlay.querySelector(".modal")
  );
}

function cleanupSponsorScrollUX(overlay) {
  // apaga estado visual
  try {
    overlay?.classList?.remove("has-scrolled");
  } catch { }

  // remove listeners
  if (typeof __spScrollCleanup === "function") {
    try {
      __spScrollCleanup();
    } catch { }
  }
  __spScrollCleanup = null;

  // opcional: vuelve al top para re-open consistente
  const scroller = getSponsorScroller(overlay);
  if (scroller) {
    try {
      scroller.scrollTop = 0;
    } catch { }
  }
}

function applySponsorScrollUX(overlay) {
  if (!overlay || !overlay.classList.contains("is-sponsor")) return;

  // ✅ SOLO MÓVIL / TOUCH:
  // - Evita hint/nudge en desktop
  // - No rompe nada: si no es móvil, simplemente no hace nada
  const mm = window.matchMedia?.bind(window);
  const isMobileOrTouch =
    mm?.("(hover: none)")?.matches ||
    mm?.("(pointer: coarse)")?.matches ||
    mm?.("(max-width: 768px)")?.matches;

  if (!isMobileOrTouch) return;

  // limpia cualquier estado previo (por si re-abren el popup)
  cleanupSponsorScrollUX(overlay);

  const scroller = getSponsorScroller(overlay);
  if (!scroller) return;

  // Asegura inicio arriba
  try {
    scroller.scrollTop = 0;
  } catch { }

  // Espera layout real antes de medir scrollHeight/clientHeight
  requestAnimationFrame(() => {
    const isScrollable = scroller.scrollHeight - scroller.clientHeight > 8;
    if (!isScrollable) return;

    // Al primer scroll real, apaga hint (tu CSS usa .has-scrolled)
    const onScroll = () => {
      if (scroller.scrollTop > 10) {
        overlay.classList.add("has-scrolled");
        try {
          scroller.removeEventListener("scroll", onScroll);
        } catch { }
        __spScrollCleanup = null;
      }
    };

    try {
      scroller.addEventListener("scroll", onScroll, { passive: true });
    } catch {
      scroller.addEventListener("scroll", onScroll);
    }

    __spScrollCleanup = () => {
      try {
        scroller.removeEventListener("scroll", onScroll);
      } catch { }
    };

    // Micro-nudge (opcional): 1 vez por sesión, respeta reduce-motion
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    if (reduceMotion) return;

    try {
      if (sessionStorage.getItem(SS_KEY_NUDGE) === "1") return;
      sessionStorage.setItem(SS_KEY_NUDGE, "1");
    } catch {
      return; // si el storage falla, no hacemos nudge
    }

    setTimeout(() => {
      // solo si sigue arriba (evita pelear con el usuario)
      if (scroller.scrollTop < 2) {
        try {
          scroller.scrollTo({ top: 48, behavior: "smooth" });
        } catch {
          scroller.scrollTop = 48;
        }
      }
    }, 220);
  });
}

function ensureOverlay() {
  let overlay = document.getElementById("sponsorOverlay");
  if (overlay) return overlay;

  overlay = document.createElement("div");
  overlay.id = "sponsorOverlay";
  overlay.className = "modal-overlay is-sponsor";
  overlay.setAttribute("aria-hidden", "true");

  overlay.innerHTML = `
    <div class="modal" role="dialog" aria-modal="true" aria-label="Publicidad">
      <div class="modal-header">
        <h3>Publicidad</h3>
        <button class="modal-close" type="button" aria-label="Cerrar">×</button>
      </div>

      <div class="modal-body">
        <div class="modal-media">
          <img id="spHero" alt="Sponsor" />
          <div class="video-container" id="spVideoBox" style="display:none;"></div>
        </div>

        <div class="modal-info">
          
          <h2 id="spName"></h2>
          <div class="meta" id="spTagline"></div>
          
          <div class="modal-article-content">
            <p id="spDesc"></p>
            <div class="modal-extra" id="spExtra"></div>
          </div>

          <div class="modal-actions" id="spActions"></div>

          <!-- Andes Network Branding -->
          <div class="anx-popup-managed">
            Gestionado por Andes Network Media <span style="margin:0 4px;color:var(--border);">|</span>
            <a href="https://andesnetwork.media" target="_blank" rel="noopener">Anunciar</a>
          </div>
        </div>
      </div>
    </div>
  `;

  document.body.appendChild(overlay);

  qs(".modal-close", overlay)?.addEventListener("click", close);

  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) close();
  });

  window.addEventListener("keydown", (e) => {
    const ov = document.getElementById("sponsorOverlay");
    if (!ov) return;
    if (e.key === "Escape" && ov.classList.contains("is-open")) close();
  });

  return overlay;
}

function open() {
  const overlay = ensureOverlay();
  const wasOpen = overlay.classList.contains("is-open");

  overlay.classList.add("is-open");
  overlay.setAttribute("aria-hidden", "false");

  // ✅ FIX: Solo capturamos overflow si NO estaba ya abierto este overlay.
  // Evita bug de "freeze" si se fuerza apertura (doble click) y se sobreescribe __prevBodyOverflow con "hidden".
  if (!wasOpen) {
    __prevBodyOverflow = document.body.style.overflow || "";
    document.body.style.overflow = "hidden";
    document.body.classList.add("modal-open");
  }

  window.__CF_SPONSOR_OPENED__ = true;

  // ✅ NUEVO: aplica UX de scroll hint cuando ya está abierto
  applySponsorScrollUX(overlay);
}

function cleanupSponsorPopupMedia() {
  const overlay = document.getElementById("sponsorOverlay");
  if (!overlay) return;

  const videoBox = qs("#spVideoBox", overlay);
  if (videoBox) {
    videoBox.innerHTML = "";
    videoBox.style.display = "none";
  }

  const hero = qs("#spHero", overlay);
  if (hero) {
    hero.removeAttribute("src");
    hero.style.display = "block";
  }
}

function close() {
  const overlay = document.getElementById("sponsorOverlay");
  if (!overlay) return;

  overlay.classList.remove("is-open");
  overlay.setAttribute("aria-hidden", "true");

  // ✅ NUEVO: limpia UX scroll hint
  cleanupSponsorScrollUX(overlay);

  // ✅ mata iframes/videos para liberar recursos
  cleanupSponsorPopupMedia();

  document.body.style.overflow = __prevBodyOverflow;
  __prevBodyOverflow = "";
  document.body.classList.remove("modal-open");

  // ✅ EVENTO PARA CHAINING (Secuencia de Popups)
  window.dispatchEvent(new CustomEvent("cf:sponsor-closed"));
}

function uniqByHref(buttons) {
  const seen = new Set();
  const out = [];
  for (const b of buttons) {
    const k = safeStr(b.href).toLowerCase();
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(b);
  }
  return out;
}

function isIndexLikeHref(href) {
  const h = safeStr(href).toLowerCase();
  if (!h || h === "#") return true;

  const cut = h.split("#")[0].split("?")[0];
  if (cut === "index.html") return true;
  if (cut.endsWith("/index.html")) return true;
  if (cut === "/") return true;

  return false;
}

function isInternalHref(href) {
  const h = safeStr(href);
  if (!h) return true;
  return !/^https?:\/\//i.test(h);
}

/* =========================================================
   ✅ PARCHE: buildButtons (sanea hrefs)
========================================================= */
function buildButtons(s) {
  const out = [];

  const ctaLinkRaw = safeStr(s.ctaLink);
  const ctaText = safeStr(s.ctaText);

  const ctaLink = safeUrl(ctaLinkRaw, { allowRelative: true });
  if (ctaLink) out.push({ label: ctaText || "Ver más", href: ctaLink, primary: true });

  const waRaw = toWhatsAppLink(s.whatsapp || s.phone || s.contact);
  const wa = safeUrl(waRaw, { allowRelative: false });
  if (wa) out.push({ label: "WhatsApp", href: wa, primary: out.length === 0 });

  const igRaw = safeStr(s.instagram);
  const ig = safeUrl(igRaw, { allowRelative: false });
  if (ig) out.push({ label: "Instagram", href: ig });

  const fbRaw = safeStr(s.facebook);
  const fb = safeUrl(fbRaw, { allowRelative: false });
  if (fb) out.push({ label: "Facebook", href: fb });

  const webRaw = safeStr(s.web || s.website);
  const web = safeUrl(webRaw, { allowRelative: false });
  if (web) out.push({ label: "Sitio web", href: web });

  const placeUrlRaw = safeStr(s.maps?.placeUrl || s.maps?.url || s.map || s.location);
  const placeUrl = safeUrl(placeUrlRaw, { allowRelative: false });
  if (placeUrl) out.push({ label: "Ver mapa", href: placeUrl });

  const vidRaw = safeStr(s.video || s.tiktok || s.youtube);
  const vid = safeUrl(vidRaw, { allowRelative: false });
  if (vid) out.push({ label: "Ver video", href: vid });

  return uniqByHref(out);
}

function isFileVideo(url) {
  return /\.(mp4|webm|ogg|m4v)(\?|#|$)/i.test(safeStr(url));
}

function getYouTubeId(url) {
  const u = safeStr(url);
  if (!u) return "";
  try {
    const U = new URL(u, location.href);
    if (U.hostname.includes("youtu.be")) return U.pathname.replace("/", "");
    const v = U.searchParams.get("v");
    if (v) return v;
    const m = U.pathname.match(/\/embed\/([a-zA-Z0-9_-]+)/);
    return m ? m[1] : "";
  } catch {
    return "";
  }
}

function getTikTokId(url) {
  const u = safeStr(url);
  if (!u) return "";
  const m = u.match(/\/video\/(\d+)/);
  return m ? m[1] : "";
}

/* =========================================================
   ✅ PARCHE: setMedia (sanea src de video/iframes)
========================================================= */
function setMedia(s, overlay) {
  const hero = qs("#spHero", overlay);
  const videoBox = qs("#spVideoBox", overlay);

  const videoUrlRaw = safeStr(s.video || s.tiktok || s.youtube || "");
  const videoUrl = safeUrl(videoUrlRaw, { allowRelative: false, allowEmbed: true });

  // ✅ popupImage primero (arte específico del popup)
  const imgRaw = normalizePath(s.popupImage || s.image || s.logo || s.banner || s.hero || "");
  const imgUrl = safeUrl(imgRaw, { allowRelative: true });

  if (videoBox) {
    videoBox.innerHTML = "";
    videoBox.style.display = "none";
  }

  if (videoUrl) {
    if (hero) hero.style.display = "none";

    if (videoBox) {
      videoBox.style.display = "block";

      if (isFileVideo(videoUrl)) {
        videoBox.innerHTML = `
          <video controls playsinline style="width:100%;height:100%;background:#000;">
            <source src="${escapeHtml(videoUrl)}" />
            Tu navegador no soporta video.
          </video>
        `;
        return;
      }

      const yt = getYouTubeId(videoUrl);
      if (yt) {
        const src = `https://www.youtube.com/embed/${encodeURIComponent(yt)}?rel=0`;
        const safeEmbed = safeUrl(src, { allowRelative: false, allowEmbed: true });
        if (!safeEmbed) return breakEmbedFallback();
        videoBox.innerHTML = `
          <iframe
            src="${escapeHtml(safeEmbed)}"
            title="YouTube"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowfullscreen
            referrerpolicy="no-referrer-when-downgrade"
          ></iframe>
        `;
        return;
      }

      const tk = getTikTokId(videoUrl);
      if (tk) {
        const src = `https://www.tiktok.com/embed/v2/${encodeURIComponent(tk)}`;
        const safeEmbed = safeUrl(src, { allowRelative: false, allowEmbed: true });
        if (!safeEmbed) return breakEmbedFallback();
        videoBox.innerHTML = `
          <iframe
            src="${escapeHtml(safeEmbed)}"
            title="TikTok"
            allow="fullscreen; clipboard-write; encrypted-media"
            allowfullscreen
            referrerpolicy="no-referrer-when-downgrade"
          ></iframe>
        `;
        return;
      }

      // iframe genérico
      videoBox.innerHTML = `
        <iframe
          src="${escapeHtml(videoUrl)}"
          title="Video"
          allow="fullscreen; autoplay; clipboard-write; encrypted-media"
          allowfullscreen
          referrerpolicy="no-referrer-when-downgrade"
        ></iframe>
      `;
    }
    return;
  }

  // ✅ fallback a imagen (si no hay video o la URL es inválida)
  const finalImg = imgUrl || FALLBACK_IMG;
  if (hero) {
    hero.style.display = "block";
    hero.src = finalImg;
    hero.onerror = () => {
      hero.src = FALLBACK_IMG;
      hero.style.display = "block";
    };
  }

  function breakEmbedFallback() {
    // si algo se invalida, caemos a imagen sin romper UI
    if (videoBox) {
      videoBox.innerHTML = "";
      videoBox.style.display = "none";
    }
    if (hero) {
      hero.style.display = "block";
      hero.src = imgUrl || FALLBACK_IMG;
    }
  }
}

function buildMapEmbedUrl(s) {
  const embedUrl = safeStr(s.maps?.embedUrl || s.mapsEmbed || s.embedMap);
  if (embedUrl) return embedUrl;

  const lat = safeStr(s.maps?.lat);
  const lng = safeStr(s.maps?.lng);
  if (lat && lng) {
    return `https://www.google.com/maps?q=${encodeURIComponent(`${lat},${lng}`)}&output=embed`;
  }

  const q = safeStr(s.maps?.query || s.address || s.maps?.address);
  if (q) {
    return `https://www.google.com/maps?q=${encodeURIComponent(q)}&output=embed`;
  }

  return "";
}

function isBreakingNews(n) {
  if (!n) return false;

  if (n.esUltimaHora === true) return true;

  const badge = safeStr(n.badge).toLowerCase();
  if (badge.includes("última hora") || badge.includes("ultima hora")) return true;

  const tags = Array.isArray(n.tags) ? n.tags.map((t) => safeStr(t).toLowerCase()) : [];
  if (tags.includes("ultima-hora") || tags.includes("última-hora")) return true;

  return false;
}

function bestDateMs(n) {
  const iso = safeStr(n?.actualizadoISO || n?.fechaISO || "");
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : 0;
}

async function getLatestBreakingHref() {
  try {
    const { loadNews } = await import("../data/newsService.js");
    const items = await loadNews({ force: true });
    const pick = items.find(isBreakingNews) || items[0];
    if (!pick?.id) return "";
    return `${ARTICLE_PAGE}?${URL_PARAM}=${encodeURIComponent(String(pick.id))}`;
  } catch {
    try {
      const r = await fetch("data/news.json", { cache: "no-store" });
      if (!r.ok) return "";
      const j = await r.json();
      const items = Array.isArray(j) ? j : Array.isArray(j?.items) ? j.items : [];
      items.sort((a, b) => bestDateMs(b) - bestDateMs(a));
      const pick = items.find(isBreakingNews) || items[0];
      if (!pick?.id) return "";
      return `${ARTICLE_PAGE}?${URL_PARAM}=${encodeURIComponent(String(pick.id))}`;
    } catch {
      return "";
    }
  }
}

function renderSponsor(s) {
  const overlay = ensureOverlay();

  const name = qs("#spName", overlay);
  const tagline = qs("#spTagline", overlay);
  const desc = qs("#spDesc", overlay);
  const actions = qs("#spActions", overlay);
  const extra = qs("#spExtra", overlay);

  setMedia(s, overlay);



  if (name) name.textContent = s.name || s.title || "Patrocinador";
  if (tagline) tagline.textContent = s.headline || s.tagline || s.subtitle || "";
  if (desc) desc.textContent = s.description || s.desc || s.copy || "";

  if (actions) {
    actions.innerHTML = "";
    const btns = buildButtons(s);


    btns.forEach((b) => {
      const a = document.createElement("a");
      a.className = `btn ${b.primary ? "btn-primary" : ""}`;
      a.href = b.href;

      if (isInternalHref(b.href)) {
        a.target = "_self";
        a.removeAttribute("rel");
      } else {
        a.target = "_blank";
        a.rel = "noopener";
      }

      a.textContent = b.label;

      // ✅ ANALYTICS: "Auditoría de Clics"
      // Detectamos el tipo de botón basándonos en el link o label para clasificarlo
      a.addEventListener("click", () => {
        try {
          // Import dinámico para no romper si analytics falla
          import("./analytics.js").then(({ trackSponsorClick }) => {
            let type = "link";
            const h = b.href.toLowerCase();
            if (h.includes("wa.me") || b.label === "WhatsApp") type = "whatsapp";
            else if (h.includes("instagram")) type = "instagram";
            else if (h.includes("facebook")) type = "facebook";
            else if (h.includes("maps") || b.label === "Ver mapa") type = "map";
            else if (h.includes("youtube") || h.includes("youtu.be") || h.includes("tiktok")) type = "video_click";

            trackSponsorClick(s.name || "Sponsor Desconocido", type, "popup");
          });
        } catch (e) { console.warn("Track fail", e); }
      });

      actions.appendChild(a);
    });
  }

  /* =========================================================
     ✅ PARCHE: mapa embed (sanea iframe src)
  ========================================================= */
  if (extra) {
    extra.innerHTML = "";
    const embed = buildMapEmbedUrl(s);
    const address = safeStr(s.address);

    if (embed) {
      const safeEmbed = safeUrl(embed, { allowRelative: false, allowEmbed: true });

      if (safeEmbed) {
        extra.style.display = "block";
        extra.innerHTML = `
          <div class="modal-map">
            <div class="modal-map-head">
              <div class="modal-map-title">Ubicación</div>
              <div class="modal-map-sub">${escapeHtml(address)}</div>
            </div>
            <iframe
              src="${escapeHtml(safeEmbed)}"
              loading="lazy"
              referrerpolicy="no-referrer-when-downgrade"
            ></iframe>
          </div>
        `;
      } else {
        extra.style.display = "none";
        extra.innerHTML = "";
      }
    } else {
      extra.style.display = "none";
    }
  }
}

export async function initSponsorPopup(opts = {}) {
  const force = !!opts.force;
  const cooldownMs = Number.isFinite(opts.cooldownMs)
    ? Number(opts.cooldownMs)
    : DEFAULT_COOLDOWN_MS;
  const delayMs = Number.isFinite(opts.delayMs) ? Number(opts.delayMs) : 0;

  if (!force && window.__CF_SPONSOR_OPENED__) return false;
  if (!force && document.body.classList.contains("modal-open")) return false;

  let last = 0;
  try {
    last = Number(localStorage.getItem(LS_KEY) || 0);
  } catch { }

  const now = Date.now();
  const ignoreCooldown = cooldownMs <= 0;
  const canShow = force || ignoreCooldown || !last || now - last > cooldownMs;

  if (!canShow) return false;

  let sponsor = opts.sponsor || null;
  if (!sponsor) {
    try {
      sponsor = await getSponsorForSlot("popup");
    } catch (e) {
      console.warn("[SponsorPopup] getSponsorForSlot('popup') falló:", e);
      sponsor = null;
    }
  }

  if (!sponsor) return false;

  try {
    const hrefBreaking = await getLatestBreakingHref();
    if (hrefBreaking) {
      const current = safeStr(sponsor.ctaLink);
      if (!current || isIndexLikeHref(current)) {
        sponsor.ctaLink = hrefBreaking;
        sponsor.ctaText = safeStr(sponsor.ctaText) || "Ver última hora";
      }
    }
  } catch { }

  renderSponsor(sponsor);

  if (delayMs > 0) {
    await new Promise((r) => setTimeout(r, delayMs));
  }

  open();

  try {
    localStorage.setItem(LS_KEY, String(now));
  } catch { }

  return true;
}

export function resetSponsorPopupSeen() {
  try {
    localStorage.removeItem(LS_KEY);
  } catch { }
}

export function forceSponsorPopupNow() {
  resetSponsorPopupSeen();
  return initSponsorPopup({ force: true, cooldownMs: 0, delayMs: 0 });
}
