// js/lib/modal.js
import { $, $$, escapeHtml } from "../core/dom.js";
import { detectMedia } from "../core/media.js";
import { renderEmbedGate } from "../core/embedGate.js";
import { renderTrustBlock } from "../core/trust.js";

// ✅ Recomendación: usar toast + helpers consistentes (share/copy + URL canónica)
import { toast } from "./toast.js";
import {
  buildCanonicalArticleUrl,
  buildShareText,
  shareOrCopy,
  copyTextToClipboard,
} from "./utils.js";

const toMs = (iso) => {
  const t = Date.parse(iso || "");
  return Number.isFinite(t) ? t : 0;
};

const formatDateTime = (iso) => {
  if (!iso) return "";
  try {
    const d = new Date(iso);
    return new Intl.DateTimeFormat("es-EC", {
      year: "numeric",
      month: "short",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).format(d);
  } catch {
    return "";
  }
};

/* =========================
   DIRECT EMBED HELPERS
========================= */
function getTikTokId(url) {
  const cleanUrl = String(url || "").trim();
  if (!cleanUrl) return "";

  const patterns = [
    /tiktok\.com\/@[^\/]+\/video\/(\d+)/i,
    /tiktok\.com\/[^\/]+\/video\/(\d+)/i,
    /tiktok\.com\/t\/video\/(\d+)/i,
    /m\.tiktok\.com\/v\/(\d+)\.html/i,
    /\/video\/(\d+)/i,
  ];

  for (const p of patterns) {
    const m = cleanUrl.match(p);
    if (m && m[1]) return m[1];
  }

  try {
    const u = new URL(cleanUrl, location.href);
    const videoId =
      u.searchParams.get("video_id") ||
      u.searchParams.get("referer_video_id") ||
      u.searchParams.get("id");
    if (videoId && /^\d+$/.test(videoId)) return videoId;

    const parts = u.pathname.split("/");
    for (const part of parts) {
      if (/^\d{16,}$/.test(part)) return part;
    }
  } catch { }

  const last = cleanUrl.match(/(\d{16,})/);
  return last ? last[1] : "";
}

function getYouTubeId(url) {
  const s = String(url || "").trim();
  if (!s) return "";
  try {
    const u = new URL(s, location.href);
    if (u.hostname.includes("youtu.be")) return u.pathname.replace("/", "");
    const v = u.searchParams.get("v");
    if (v) return v;
    const m = u.pathname.match(/\/embed\/([a-zA-Z0-9_-]+)/);
    return m ? m[1] : "";
  } catch {
    return "";
  }
}
function isFileVideo(url) {
  return /\.(mp4|webm|ogg)(\?|#|$)/i.test(String(url || "").trim());
}

function ensureEmbedContainer(modalMediaEl) {
  if (!modalMediaEl) return null;
  let box = modalMediaEl.querySelector('[data-role="embed"]');
  if (!box) {
    box = document.createElement("div");
    box.className = "video-container";
    box.setAttribute("data-role", "embed");
    box.style.display = "none";
    modalMediaEl.appendChild(box);
  }
  return box;
}

function ensureSponsorInfoBox(overlay) {
  if (!overlay) return null;
  const actions = $(".modal-actions", overlay);
  if (!actions) return null;

  let box = overlay.querySelector('[data-role="sponsor-info"]');
  if (!box) {
    box = document.createElement("div");
    box.className = "modal-extra";
    box.setAttribute("data-role", "sponsor-info");
    box.style.display = "none";
    actions.insertAdjacentElement("beforebegin", box);
  }
  return box;
}

function ensureTrustContainer(overlay) {
  if (!overlay) return null;

  const meta = overlay.querySelector("#modalMeta");
  const text = overlay.querySelector("#modalText");

  let trust = overlay.querySelector("#modalTrust");
  if (!trust) {
    trust = document.createElement("div");
    trust.id = "modalTrust";
    trust.className = "modal-trust";

    if (meta && meta.parentElement) meta.insertAdjacentElement("afterend", trust);
    else if (text && text.parentElement) text.insertAdjacentElement("beforebegin", trust);
    else overlay.querySelector(".modal")?.appendChild(trust);
  }
  return trust;
}

function ensureMapContainer(overlay) {
  if (!overlay) return null;
  const actions = $(".modal-actions", overlay);
  if (!actions) return null;

  let map = overlay.querySelector('[data-role="sponsor-map"]');
  if (!map) {
    map = document.createElement("div");
    map.className = "modal-map";
    map.setAttribute("data-role", "sponsor-map");
    map.style.display = "none";
    actions.insertAdjacentElement("beforebegin", map);
  }
  return map;
}

function ensureSponsorActions(overlay) {
  if (!overlay) return null;
  const actions = $(".modal-actions", overlay);
  if (!actions) return null;

  let row = overlay.querySelector('[data-role="sponsor-actions"]');
  if (!row) {
    row = document.createElement("div");
    row.className = "modal-sponsor-actions";
    row.setAttribute("data-role", "sponsor-actions");
    row.style.display = "none";
    actions.insertAdjacentElement("beforebegin", row);
  }
  return row;
}

function buildWhatsAppLink(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  if (s.startsWith("http")) return s;
  const num = s.replace(/[^\d]/g, "");
  return num ? `https://wa.me/${num}` : "";
}

function safeUrl(raw, { allowRelative = true, allowEmbed = false } = {}) {
  const s = String(raw ?? "").trim();
  if (!s || s === "#") return "";

  const low = s.toLowerCase();
  if (low.startsWith("javascript:")) return "";
  if (low.startsWith("data:")) return "";
  if (low.startsWith("vbscript:")) return "";
  if (s.startsWith("//")) return "";

  if (low.startsWith("mailto:") || low.startsWith("tel:")) return s;

  if (allowRelative && !/^https?:\/\//i.test(s)) return s;

  try {
    const u = new URL(s);
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";

    // embed suave: no bloqueamos dominio para no romper
    void allowEmbed;

    return u.toString();
  } catch {
    return "";
  }
}

function buildTelLink(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  const num = s.replace(/[^\d+]/g, "");
  return num ? `tel:${num}` : "";
}

function pickPoster(news) {
  const FALLBACK = "assets/img/choloFinoLogo.webp";

  // Solo permitimos imágenes “pesadas” en ADS/sponsor (si tú quieres).
  const isAd = !!(news?.__isAd || news?.esPatrocinado);

  if (!isAd) return FALLBACK;

  const p =
    news?.sponsor?.popupImage ||
    news?.sponsor?.image ||
    news?.sponsor?.logo ||
    FALLBACK;

  return String(p || "").trim().replace(/\\/g, "/") || FALLBACK;
}

// ✅ handler global reemplazable para evitar duplicados
let __docKeyHandler = null;

export function createModalController({
  overlayId = "modalOverlay",
  closeId = "modalClose",
  titleSmallId = "modalTitleSmall",
  titleId = "modalTitle",
  metaId = "modalMeta",
  textId = "modalText",
  imgId = "modalImg",
  videoId = "modalVideo",
  videoSourceId = "modalVideoSource",
  btnShareId = "modalShare",
  btnCopyId = "modalCopy",
  ctaId = "modalCTA",
  urlParam = "n",
  articlePage = "noticia.html",
} = {}) {
  const overlay = document.getElementById(overlayId);
  const btnClose = document.getElementById(closeId);

  const titleSmall = document.getElementById(titleSmallId);
  const title = document.getElementById(titleId);
  const meta = document.getElementById(metaId);
  const text = document.getElementById(textId);

  const img = document.getElementById(imgId);
  const video = document.getElementById(videoId);
  const videoSource = document.getElementById(videoSourceId);

  const btnShare = document.getElementById(btnShareId);
  const btnCopy = document.getElementById(btnCopyId);
  const cta = document.getElementById(ctaId);

  const modalMedia = overlay ? $(".modal-media", overlay) : null;
  const modalRoot = overlay ? $(".modal", overlay) : null;

  const embedBox = ensureEmbedContainer(modalMedia);
  const trustBox = ensureTrustContainer(overlay);

  const mapBox = ensureMapContainer(overlay);
  const sponsorActions = ensureSponsorActions(overlay);
  const sponsorInfoBox = ensureSponsorInfoBox(overlay);

  let lastFocused = null;
  let currentId = null;

  const setAdUi = (isAd) => {
    if (!overlay) return;
    overlay.classList.toggle("is-ad", !!isAd);
    if (btnShare) btnShare.classList.toggle("hide", !!isAd);
    if (btnCopy) btnCopy.classList.toggle("hide", !!isAd);
  };

  const isOpen = () => !!(overlay && overlay.classList.contains("is-open"));

  // ✅ Recomendación: URL canónica centralizada (noticia.html?n=ID sin id=)
  const buildArticleUrl = (id) => {
    return buildCanonicalArticleUrl(id, { articlePage, urlParam });
  };
  const buildShareUrl = (id) => buildArticleUrl(id);

  // ✅ Recomendación: no duplicar id= en la URL del navegador
  const setUrlId = (id) => {
    try {
      const u = new URL(location.href);
      const key = String(id || "").trim();
      if (key) {
        u.searchParams.set(urlParam, key);
        // ✅ canonical: no duplicar
        u.searchParams.delete("id");
      }
      history.replaceState({}, "", u.toString());
    } catch { }
  };

  const clearUrlId = () => {
    try {
      const u = new URL(location.href);
      u.searchParams.delete(urlParam);
      u.searchParams.delete("id");
      history.replaceState({}, "", u.toString());
    } catch { }
  };

  const resetSponsorExtras = () => {
    if (mapBox) {
      mapBox.innerHTML = "";
      mapBox.style.display = "none";
    }
    if (sponsorActions) {
      sponsorActions.innerHTML = "";
      sponsorActions.style.display = "none";
    }
    if (sponsorInfoBox) {
      sponsorInfoBox.innerHTML = "";
      sponsorInfoBox.style.display = "none";
    }
  };

  const resetMedia = () => {
    if (modalRoot) modalRoot.classList.remove("modal--no-media");

    resetSponsorExtras();

    if (embedBox) {
      embedBox.innerHTML = "";
      embedBox.style.display = "none";
    }

    if (img) img.style.display = "block";

    if (video) {
      try {
        video.pause();
      } catch { }
      video.style.display = "none";
      if (videoSource) videoSource.src = "";
      try {
        video.load();
      } catch { }
    }
  };

  const setPrimaryLink = (news) => {
    if (!cta) return;

    if (news?.hideCta && !news.esPatrocinado) {
      // Feature 30: En noticias normales, IGNORAMOS hideCta. Siempre mostramos el botón.
    } else if (news?.hideCta) {
      cta.classList.add("hide");
      cta.removeAttribute("href");
      cta.removeAttribute("target");
      cta.removeAttribute("rel");
      return;
    }

    const hasExternalCTA = !!(news?.ctaTexto && news?.ctaLink);

    cta.classList.remove("hide");

    if (hasExternalCTA) {
      cta.textContent = news.ctaTexto;
      cta.setAttribute("href", news.ctaLink);
      cta.setAttribute("target", "_blank");
      cta.setAttribute("rel", "noopener");
    } else {
      cta.textContent = "Abrir noticia completa";
      cta.setAttribute("href", buildArticleUrl(news?.id));
      cta.removeAttribute("target");
      cta.removeAttribute("rel");
    }
  };

  /* =========================
   ✅ VIDEO: ON-DEMAND (MEJOR PERFORMANCE)
   - No crea iframes al abrir el modal
   - Usa embedGate: poster + botón "Cargar"
========================= */
  const mountVideo = (news) => {
    resetMedia();

    const v = String(news?.video || news?.sponsor?.video || "").trim();
    if (!v) {
      // sin video: dejamos imagen normal
      return;
    }

    const poster = pickPoster(news);

    // Si hay video, ocultamos la imagen “normal” del modal
    if (img) img.style.display = "none";

    // MP4/WEBM/OGG: directo como <video>
    if (isFileVideo(v) && video && videoSource) {
      videoSource.src = v;
      video.style.display = "block";
      try {
        video.load();
      } catch { }
      return;
    }

    // TikTok/YT/otros: por gate (on-demand)
    const media = detectMedia(v, news?.tiktokId);
    if (embedBox) {
      embedBox.style.display = "block";
      renderEmbedGate(embedBox, media, {
        title: news?.titulo || "Video",
        poster,
      });
    }
  };

  const mountSponsorExtras = (sponsor) => {
    resetSponsorExtras();
    if (!sponsor) return;

    // =======================
    // Ficha sponsor (logo seguro)
    // =======================
    if (sponsorInfoBox) {
      const logoRaw =
        sponsor.cardLogo ||
        sponsor.logo ||
        sponsor.image ||
        "assets/img/choloFinoLogo.webp";

      const logo =
        safeUrl(logoRaw, { allowRelative: true }) ||
        "assets/img/choloFinoLogo.webp";

      sponsorInfoBox.style.display = "block";
      sponsorInfoBox.innerHTML = `
        <div class="sponsor-card">
          <div class="sponsor-brand">
            <img class="sponsor-logo"
                 src="${escapeHtml(logo)}"
                 alt="${escapeHtml(sponsor.name || "Patrocinador")}"
                 onerror="this.src='assets/img/choloFinoLogo.webp'">
            <div>
              <div class="sponsor-name">${escapeHtml(
        sponsor.name || "Patrocinador"
      )}</div>
              ${sponsor.headline
          ? `<div class="sponsor-tagline">${escapeHtml(
            sponsor.headline
          )}</div>`
          : ""
        }
              ${sponsor.category
          ? `<div class="badge badge--sponsored" style="margin-top:8px;">${escapeHtml(
            sponsor.category
          )}</div>`
          : ""
        }
            </div>
          </div>

          <div class="sponsor-meta">
            ${sponsor.address
          ? `<div class="sponsor-row"><strong>Dirección:</strong> ${escapeHtml(
            sponsor.address
          )}</div>`
          : ""
        }
            ${sponsor.hours
          ? `<div class="sponsor-row"><strong>Horario:</strong> ${escapeHtml(
            sponsor.hours
          )}</div>`
          : ""
        }
            ${sponsor.phone
          ? `<div class="sponsor-row"><strong>Tel:</strong> ${escapeHtml(
            sponsor.phone
          )}</div>`
          : ""
        }
            ${sponsor.whatsapp
          ? `<div class="sponsor-row"><strong>WhatsApp:</strong> ${escapeHtml(
            sponsor.whatsapp
          )}</div>`
          : ""
        }
          </div>
        </div>
      `;
    }

    // =======================
    // Acciones (hrefs seguros)
    // =======================
    const waRaw = buildWhatsAppLink(sponsor.whatsapp || sponsor.ctaLink);
    const wa = safeUrl(waRaw, { allowRelative: false });
    const telRaw = buildTelLink(sponsor.phone);
    const tel = safeUrl(telRaw, { allowRelative: false });

    // Social & Web
    const igRaw = String(sponsor.instagram || "").trim();
    const ig = safeUrl(igRaw, { allowRelative: false });

    const fbRaw = String(sponsor.facebook || "").trim();
    const fb = safeUrl(fbRaw, { allowRelative: false });

    const webRaw = String(sponsor.web || sponsor.website || "").trim();
    const web = safeUrl(webRaw, { allowRelative: false });

    const hasWA = !!wa;

    const mustLocation = sponsor?.requiresLocation === true;
    const mapsEnabled = mustLocation ? true : sponsor?.maps?.enabled !== false;

    const mapsUrlRaw = String(sponsor?.maps?.placeUrl || "").trim();
    const mapsUrl = safeUrl(mapsUrlRaw, { allowRelative: false });

    const mapsEmbedRaw = String(sponsor?.maps?.embed || "").trim();
    const mapsEmbed = safeUrl(mapsEmbedRaw, {
      allowRelative: false,
      allowEmbed: true,
    });

    const showDirections = mapsEnabled && !!mapsUrl;
    const showMapEmbed =
      mapsEnabled && !!mapsEmbed && !mapsEmbedRaw.includes("PEGAR_AQUI");

    const callEnabled = sponsor.callEnabled === true;
    const callEvenWithWhatsapp = sponsor.callEvenWithWhatsapp === true;
    const showCall =
      callEnabled && !!tel && (callEvenWithWhatsapp ? true : !hasWA);

    if (sponsorActions) {
      const buttons = [];

      if (showDirections) {
        buttons.push(
          `<a class="btn" href="${escapeHtml(
            mapsUrl
          )}" target="_blank" rel="noopener">Cómo llegar</a>`
        );
      }

      if (hasWA) {
        buttons.push(
          `<a class="btn btn-primary" href="${escapeHtml(
            wa
          )}" target="_blank" rel="noopener">WhatsApp</a>`
        );
      }

      if (!!ig) {
        buttons.push(
          `<a class="btn" href="${escapeHtml(
            ig
          )}" target="_blank" rel="noopener">Instagram</a>`
        );
      }

      if (!!fb) {
        buttons.push(
          `<a class="btn" href="${escapeHtml(
            fb
          )}" target="_blank" rel="noopener">Facebook</a>`
        );
      }

      if (!!web) {
        buttons.push(
          `<a class="btn" href="${escapeHtml(
            web
          )}" target="_blank" rel="noopener">Sitio Web</a>`
        );
      }

      if (showCall) {
        buttons.push(`<a class="btn" href="${escapeHtml(tel)}">Llamar</a>`);
      }

      if (buttons.length) {
        sponsorActions.style.display = "flex";
        sponsorActions.innerHTML = buttons.join("");
      } else {
        sponsorActions.style.display = "none";
        sponsorActions.innerHTML = "";
      }
    }

    // =======================
    // Mapa (iframe src seguro)
    // =======================
    if (!mapBox) return;

    if (showMapEmbed) {
      mapBox.style.display = "block";
      mapBox.innerHTML = `
        <div class="modal-map-head">
          <div class="modal-map-title">Ubicación</div>
          <div class="modal-map-sub">${escapeHtml(
        sponsor.address || ""
      )}${sponsor.hours ? ` • ${escapeHtml(sponsor.hours)}` : ""}</div>
        </div>
        <iframe
          src="${escapeHtml(mapsEmbed)}"
          loading="lazy"
          referrerpolicy="no-referrer-when-downgrade"
          allowfullscreen
        ></iframe>
      `;
      return;
    }

    if (mustLocation) {
      mapBox.style.display = "block";
      mapBox.innerHTML = `
        <div class="modal-map-head">
          <div class="modal-map-title">Ubicación</div>
          <div class="modal-map-sub">${escapeHtml(
        sponsor.address || "Dirección pendiente"
      )}${sponsor.hours ? ` • ${escapeHtml(sponsor.hours)}` : ""}</div>
        </div>
        <div style="padding:12px 14px;color:var(--muted);font-weight:650;line-height:1.45;">
          Falta configurar Google Maps para este patrocinador. Agrega <strong>maps.placeUrl</strong> o <strong>maps.embed</strong> en <code>sponsor.json</code>.
        </div>
      `;
      return;
    }

    mapBox.style.display = "none";
    mapBox.innerHTML = "";
  };

  /* =========================
     🚫 WAKE LOCK (Pantalla Encendida)
     ========================= */
  let wakeLock = null;

  const requestWakeLock = async () => {
    try {
      if ("wakeLock" in navigator) {
        wakeLock = await navigator.wakeLock.request("screen");
        wakeLock.addEventListener("release", () => {
          // console.log("Wake Lock released");
        });
      }
    } catch (err) {
      // console.error(`${err.name}, ${err.message}`);
    }
  };

  const releaseWakeLock = () => {
    if (wakeLock) {
      wakeLock.release().then(() => {
        wakeLock = null;
      });
    }
  };

  // Re-acquire lock if page visibility changes (tab switch)
  const handleVisibilityChange = async () => {
    if (wakeLock !== null && document.visibilityState === "visible") {
      await requestWakeLock();
    }
  };
  document.addEventListener("visibilitychange", handleVisibilityChange);

  // ✅ Core Open Logic (separated for View Transitions)
  const _open = (news) => {
    if (!overlay || !news) return;

    setAdUi(!!(news.__isAd || news.esPatrocinado));

    lastFocused = document.activeElement;
    currentId = news.id || null;

    if (titleSmall) titleSmall.textContent = news.titulo || "Detalle";
    if (title) title.textContent = news.titulo || "";

    // ✅ FEATURE 30: TEASER MODE (Solo resumen en modal, click para leer todo)
    // Excepción: Los anuncios/patrocinados SÍ muestran todo el contenido.
    // Excepción PC: En Desktop ("Theater Mode") mostramos TODO el contenido.
    const isAd = !!(news.__isAd || news.esPatrocinado);
    const isDesktop = window.matchMedia("(min-width: 1025px)").matches;

    // 💰 BITCOIN WIDGET HELPER
    const getCryptoWidget = () => {
      const BTC_ADDR = "bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh"; // Change this!
      return `
        <div class="crypto-widget">
           <div class="crypto-title">
              <svg class="crypto-icon" viewBox="0 0 24 24"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8zm.31-8.86c-1.77-.45-2.34-.94-2.34-1.67 0-.84.79-1.43 2.1-1.43 1.38 0 1.9.66 1.94 1.64h1.71c-.05-1.34-.87-2.57-2.49-2.97V5H10.9v1.69c-1.51.32-2.72 1.3-2.72 2.81 0 1.79 1.49 2.69 3.66 3.21 1.95.46 2.34 1.15 2.34 1.87 0 .53-.39 1.39-2.1 1.39-1.6 0-2.23-.72-2.32-1.64H8.04c.1 1.7 1.36 2.66 2.86 2.97V19h2.34v-1.67c1.52-.29 2.72-1.16 2.73-2.77-.01-2.2-1.9-2.96-3.66-3.42z"/></svg>
              Apoya al Periodismo Independiente
           </div>
           <p class="crypto-desc">
              Tu aporte en Bitcoin mantiene este proyecto libre de censura.
           </p>
           <div class="crypto-box" onclick="navigator.clipboard.writeText('${BTC_ADDR}').then(() => alert('¡Dirección BTC copiada!'))">
               <img class="crypto-qr" src="https://api.qrserver.com/v1/create-qr-code/?size=150x150&data=${BTC_ADDR}" alt="QR">
               <div class="crypto-address-group">
                  <div class="crypto-label">Bitcoin (BTC)</div>
                  <div class="crypto-address" data-mg-protect="${BTC_ADDR}">${BTC_ADDR}</div>
               </div>
               <button class="crypto-copy-btn" title="Copiar">
                  <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z"/></svg>
               </button>
           </div>
        </div>
      `;
    };

    if (isAd || isDesktop) {
      // Anuncio o PC: Mostrar todo, pero CON EL CTA AL FINAL
      const content = (news.contenido || "").replace(/\n/g, "<br>");

      const reservoirCta = `
          <!-- ✅ RESERVOIR STRATEGY: Conversion CTA (Desktop/Full) -->
          <div class="reservoir-cta" style="margin-top:24px; padding:16px; background:var(--bg-subtle); border:1px solid var(--border); border-radius:12px; border-left:4px solid #229ED9;">
            <div style="font-weight:bold; margin-bottom:8px; color:var(--text-main);">¿Tienes más datos sobre esto?</div>
            <p style="font-size:0.9rem; margin-bottom:12px; color:var(--muted);">Ayúdanos a verificar o ampliar esta información enviando evidencias.</p>
            <a href="https://t.me/CholofinoSoporteBot?start=web_modal_article_${news.id || 'general'}" target="_blank" class="btn btn-telegram">
               <svg viewBox="0 0 24 24" style="width:22px;height:22px;margin-right:8px;">
                  <path d="M20.665 3.717l-17.73 6.837c-1.21.486-1.203 1.161-.222 1.462l4.552 1.42 10.532-6.645c.498-.303.953-.14.579.192l-8.533 7.701h-.002l-.002.001-.314 4.692c.46 0 .663-.211.921-.46l2.211-2.15 4.599 3.397c.848.467 1.457.227 1.668-.785l3.019-14.228c.309-1.239-.473-1.8-1.282-1.434z" fill="currentColor"></path>
               </svg>
               Enviar a redacción
            </a>
          </div>
      `;

      if (text) text.innerHTML = content + reservoirCta + getCryptoWidget();
    } else {
      // Móvil Normal: Mostrar SOLO RESUMEN + "..."
      const summary = news.resumen || news.summary || news.contenido || "";
      // Cortar si es muy largo (ej. 150 chars) para forzar el click
      const teaser = summary.length > 200 ? summary.substring(0, 200) + "..." : summary;

      if (text) {
        text.innerHTML = `
                <p class="teaser-text" style="font-size:1.1rem; color:var(--text-main); line-height:1.6;">
                    ${escapeHtml(teaser)}
                </p>
                <div style="margin-top:16px; font-style:italic; color:var(--muted); font-size:0.9rem;">
                   Continúa leyendo en la versión completa...
                </div>

                <!-- ✅ RESERVOIR STRATEGY: Conversion CTA (Mobile Teaser) -->
                <div class="reservoir-cta" style="margin-top:24px; padding:16px; background:var(--bg-subtle); border:1px solid var(--border); border-radius:12px; border-left:4px solid #229ED9;">
                  <div style="font-weight:bold; margin-bottom:8px; color:var(--text-main);">¿Tienes más datos sobre esto?</div>
                  <p style="font-size:0.9rem; margin-bottom:12px; color:var(--muted);">Ayúdanos a verificar o ampliar esta información enviando evidencias.</p>
                  <a href="https://t.me/CholofinoSoporteBot?start=web_modal_article_${news.id || 'general'}" target="_blank" class="btn btn-telegram">
                     <svg viewBox="0 0 24 24" style="width:22px;height:22px;margin-right:8px;">
                        <path d="M20.665 3.717l-17.73 6.837c-1.21.486-1.203 1.161-.222 1.462l4.552 1.42 10.532-6.645c.498-.303.953-.14.579.192l-8.533 7.701h-.002l-.002.001-.314 4.692c.46 0 .663-.211.921-.46l2.211-2.15 4.599 3.397c.848.467 1.457.227 1.668-.785l3.019-14.228c.309-1.239-.473-1.8-1.282-1.434z" fill="currentColor"></path>
                     </svg>
                     Enviar a redacción
                  </a>
                </div>
                ${getCryptoWidget()}
            `;
      }
    }

    const metaParts = [];
    const iso = String(news.actualizadoISO || news.fechaISO || "").trim();

    if (news.zona) metaParts.push(news.zona);
    if (news.categoria) metaParts.push(news.categoria);
    if (news.autor) metaParts.push(`Por ${news.autor}`);
    if (iso) metaParts.push(formatDateTime(iso));
    if (meta) meta.textContent = metaParts.filter(Boolean).join(" • ");

    if (trustBox) renderTrustBlock(trustBox, news);

    if (img) {
      img.src = pickPoster(news);
      img.alt = news.titulo || "Noticia";
      img.style.display = "block";
      img.onerror = () => {
        img.src = "assets/img/choloFinoLogo.webp";
      };
    }

    mountVideo(news);
    mountSponsorExtras(news.sponsor || null);
    setPrimaryLink(news);

    overlay.classList.add("is-open");
    overlay.setAttribute("aria-hidden", "false");
    document.body.style.overflow = "hidden";
    document.body.classList.add("modal-open");

    if (currentId) setUrlId(currentId);
    btnClose?.focus?.();

    // 💡 Keep screen on
    requestWakeLock();
  };

  const open = (news) => {
    // ✨ VIEW TRANSITION API (Chrome 111+)
    if (document.startViewTransition) {
      document.startViewTransition(() => _open(news));
    } else {
      _open(news);
    }
  };

  const _close = () => {
    if (!overlay) return;

    // 💡 Release screen lock
    releaseWakeLock();

    overlay.classList.remove("is-open");
    overlay.setAttribute("aria-hidden", "true");
    document.body.style.overflow = "";
    document.body.classList.remove("modal-open");

    setAdUi(false);
    resetMedia();

    if (trustBox) trustBox.innerHTML = "";

    clearUrlId();

    const lf = lastFocused;
    lastFocused = null;
    currentId = null;

    if (lf && typeof lf.focus === "function") lf.focus();
  };

  const close = () => {
    // ✨ VIEW TRANSITION API
    if (document.startViewTransition) {
      document.startViewTransition(() => _close());
    } else {
      _close();
    }
  };

  const openById = (id, items = []) => {
    const key = String(id || "").trim();
    if (!key) return false;
    const found = (items || []).find((x) => x && String(x.id) === key);
    if (found) {
      open(found);
      return true;
    }
    return false;
  };

  const openAdPopup = ({
    titulo = "Anúnciate en Cholofino",
    contenido = "Tu negocio puede aparecer aquí. Mira este ejemplo.",
    video = "",
    ctaTexto = "Pedir paquete",
    ctaLink = "contacto.html",
  } = {}) => {
    open({
      __isAd: true,
      id: "",
      titulo,
      contenido,
      video,
      zona: "Patrocinado",
      categoria: "",
      autor: "",
      fechaISO: "",
      actualizadoISO: "",
      imagen: "assets/img/choloFinoLogo.webp",
      hideCta: false,
      ctaTexto,
      ctaLink,
      sponsor: null,
    });
  };

  const openSponsorPopup = (sponsor) => {
    if (!overlay || !sponsor) return;

    /* =========================================================
       ✅ FIX ROBUSTO (mejorado):
       - Si estamos en index (home) y el sponsor es el "popup" de Cholofino,
         abrimos el overlay dedicado de sponsorPopup.js (Imagen 2) y NO el modal (Imagen 1).
       - Sin romper el comportamiento existente para otros sponsors.
       ========================================================= */

    const sid = String(sponsor?.id || "").trim();

    const isIndexPage = (() => {
      const p = String(location.pathname || "").replace(/\\/g, "/").toLowerCase().trim();
      if (!p || p === "/") return true;
      if (p.endsWith("/index.html")) return true;

      const last = p.split("/").filter(Boolean).slice(-1)[0] || "";
      const looksLikeFile = /\.[a-z0-9]+$/i.test(last);
      if (p.endsWith("/") && !looksLikeFile) return true;

      return false;
    })();

    // ✅ FIX: Permitimos que CUALQUIER sponsor en el slot "popup" use el renderer dedicado.
    // Relajamos 'hasAnyModalOpen' para permitir secuencias (popup 1 -> popup 2).
    const useDedicatedPopup = isIndexPage;

    // Si es un popup dedicado de la home, intentamos usar siempre sponsorPopup.js
    if (useDedicatedPopup) {
      (async () => {
        try {
          const [{ initSponsorPopup }, { getSlotConfig }] = await Promise.all([
            import("../features/sponsorPopup.js"),
            import("../data/sponsorService.js"),
          ]);

          const cfg = await getSlotConfig("popup");
          const cooldownMs = Number.isFinite(Number(cfg?.cooldownMs))
            ? Number(cfg.cooldownMs)
            : 0;
          const delayMs = Number.isFinite(Number(cfg?.delayMs))
            ? Number(cfg.delayMs)
            : 0;

          await initSponsorPopup({
            force: true,
            cooldownMs,
            delayMs,
            sponsor, // ✅ Pasamos el sponsor específico (TecÑaño, etc.)
          });
        } catch (e) {
          console.warn(
            "[modal] No se pudo abrir sponsorPopup dedicado, usando fallback modal.js:",
            e
          );

          const titulo = sponsor.headline
            ? `${sponsor.name} — ${sponsor.headline}`
            : sponsor.name || "Patrocinado";

          const contenido = sponsor.description || "";

          open({
            __isAd: true,
            id: "",
            titulo,
            contenido,
            video: sponsor.video || "",
            zona: "Patrocinado",
            categoria: sponsor.category || "",
            autor: "",
            fechaISO: "",
            actualizadoISO: "",
            imagen:
              sponsor.popupImage ||
              sponsor.image ||
              sponsor.logo ||
              "assets/img/choloFinoLogo.webp",
            hideCta: true,
            ctaTexto: sponsor.ctaText || "",
            ctaLink: sponsor.ctaLink || "",
            sponsor,
          });
        }
      })();

      return; // ⛔ evita abrir el popup #1 en index para este sponsor
    }

    /* =========================================================
       ✅ COMPORTAMIENTO ORIGINAL (sin cambios) para el resto
       ========================================================= */

    const titulo = sponsor.headline
      ? `${sponsor.name} — ${sponsor.headline}`
      : sponsor.name || "Patrocinado";

    const contenido = sponsor.description || "";

    open({
      __isAd: true,
      id: "",
      titulo,
      contenido,
      video: sponsor.video || "",
      zona: "Patrocinado",
      categoria: sponsor.category || "",
      autor: "",
      fechaISO: "",
      actualizadoISO: "",
      imagen:
        sponsor.popupImage ||
        sponsor.image ||
        sponsor.logo ||
        "assets/img/choloFinoLogo.webp",
      hideCta: true,
      ctaTexto: sponsor.ctaText || "",
      ctaLink: sponsor.ctaLink || "",
      sponsor,
    });
  };

  // ✅ binds “limpios” (sin duplicar)
  if (btnClose) btnClose.onclick = close;

  if (overlay) {
    overlay.onclick = (e) => {
      if (e.target === overlay) close();
    };
  }

  // ✅ reemplaza handler global anterior
  if (__docKeyHandler) document.removeEventListener("keydown", __docKeyHandler);

  __docKeyHandler = (e) => {
    if (!isOpen()) return;

    if (e.key === "Escape") {
      close();
      return;
    }

    if (e.key !== "Tab") return;

    const modal = overlay ? $(".modal", overlay) : null;
    if (!modal) return;

    const focusables = $$(
      'a[href], button:not([disabled]), textarea, input, select, [tabindex]:not([tabindex="-1"])',
      modal
    ).filter((el) => el.offsetParent !== null);

    if (!focusables.length) return;

    const first = focusables[0];
    const last = focusables[focusables.length - 1];

    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  document.addEventListener("keydown", __docKeyHandler);

  // ✅ Recomendación: notificador único + share/copy real usando helpers
  // ✅ Recomendación: notificador único + share/copy real usando helpers
  const notify = (msg) => {
    try {
      if (typeof toast === "function") toast(msg);
      else if (window.choloToast) window.choloToast(msg);
      else console.log(msg);
    } catch { }
  };

  const doShare = async () => {
    const id = String(currentId || "").trim();
    if (!id) return;

    const url = buildShareUrl(id); // ✅ canónica
    const ttl = String(title?.textContent || "Cholofino").trim();
    const text = buildShareText({ title: ttl, url });

    await shareOrCopy(
      { title: ttl, url, text },
      {
        onShared: () => notify("Compartido"),
        onCopied: () => notify("Copiado"),
        onError: () => notify("No se pudo compartir"),
      }
    );
  };

  const doCopy = async () => {
    const id = String(currentId || "").trim();
    if (!id) return;

    const url = buildShareUrl(id); // ✅ canónica
    const ttl = String(title?.textContent || "Cholofino").trim();

    // En modal normalmente tienes el “contenido” corto en text.textContent
    const sum = String(text?.textContent || "").trim();

    const finalText = buildShareText({
      title: ttl,
      summary: sum,
      url,
      sourceLabel: "Fuente: Cholofino Noticias",
      maxSummaryChars: 220,
    });

    const ok = await copyTextToClipboard(finalText);
    notify(ok ? "Copiado (texto + link)" : "No se pudo copiar");
  };


  if (btnShare) btnShare.onclick = doShare;
  if (btnCopy) btnCopy.onclick = doCopy;


  /* =========================
     GLOW UP: SCROLL INDICATOR
     ========================= */
  /* =========================
     GLOW UP: SCROLL INDICATOR
     ========================= */
  // Element is now in index.html (#scrollHint)

  const checkScroll = () => {
    const isDesktop = window.matchMedia("(min-width: 961px)").matches;
    // Query freshly to ensure we get the right element
    const box = isDesktop
      ? (overlay ? $(".modal-info", overlay) : null)
      : (overlay ? $(".modal-body", overlay) : null);

    if (!box) return;

    const left = box.scrollHeight - box.scrollTop - box.clientHeight;
    // Show if more than 60px remaining
    const shouldShow = left > 60;

    // Toggle class on modal root
    if (modalRoot) modalRoot.classList.toggle("can-scroll", shouldShow);
  };

  const mBody = overlay ? $(".modal-body", overlay) : null;
  const mInfo = overlay ? $(".modal-info", overlay) : null;

  if (mBody) mBody.addEventListener("scroll", checkScroll, { passive: true });
  if (mInfo) mInfo.addEventListener("scroll", checkScroll, { passive: true });

  if (modalRoot) modalRoot.addEventListener("transitionend", checkScroll);
  window.addEventListener("resize", checkScroll, { passive: true });


  return {
    open,
    close,
    openById,
    openAdPopup,
    openSponsorPopup,
    isOpen,
    getCurrentId: () => currentId,

    openFromUrl(items = []) {
      const u = new URL(location.href);
      const id = u.searchParams.get(urlParam) || u.searchParams.get("id");
      if (!id) return false;
      return openById(id, items);
    },

    getLatestEditorialDate(items = []) {
      const editorial = (items || []).filter((n) => n && !n.esPatrocinado);
      const latest = editorial
        .slice()
        .sort(
          (a, b) =>
            toMs(b.actualizadoISO || b.fechaISO) -
            toMs(a.actualizadoISO || a.fechaISO)
        )[0];

      return latest?.actualizadoISO || latest?.fechaISO || null;
    },
  };
}

// singleton
let __modal = null;

export function initModal(opts = {}) {
  __modal = createModalController(opts);
  return __modal;
}
export function openModal(news) {
  __modal?.open?.(news);
}
export function closeModal() {
  __modal?.close?.();
}
export function getModal() {
  return __modal;
}
