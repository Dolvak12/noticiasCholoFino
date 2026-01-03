// js/lib/modal.js
import { $, $$, escapeHtml } from "../core/dom.js";
import { detectMedia } from "../core/media.js";
import { renderEmbedGate } from "../core/embedGate.js";
import { renderTrustBlock } from "../core/trust.js";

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
  } catch {}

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

function buildTelLink(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  const num = s.replace(/[^\d+]/g, "");
  return num ? `tel:${num}` : "";
}

function pickPoster(news) {
  const sponsorPopupImage = news?.sponsor?.popupImage;

  const p =
    sponsorPopupImage ||
    news?.sponsor?.image ||
    news?.sponsor?.logo ||
    news?.thumbnail ||
    news?.poster ||
    news?.imagen ||
    "assets/img/choloFinoLogo.png";

  return String(p || "").trim().replace(/\\/g, "/") || "assets/img/choloFinoLogo.png";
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

  const buildArticleUrl = (id) => {
    if (!id) return location.href;
    try {
      const u = new URL(articlePage, location.href);
      u.searchParams.set(urlParam, id);
      u.searchParams.set("id", id);
      return u.toString();
    } catch {
      return location.href;
    }
  };

  const buildShareUrl = (id) => buildArticleUrl(id);

  const setUrlId = (id) => {
    try {
      const u = new URL(location.href);
      if (id) {
        u.searchParams.set(urlParam, id);
        u.searchParams.set("id", id);
      }
      history.replaceState({}, "", u.toString());
    } catch {}
  };

  const clearUrlId = () => {
    try {
      const u = new URL(location.href);
      u.searchParams.delete(urlParam);
      u.searchParams.delete("id");
      history.replaceState({}, "", u.toString());
    } catch {}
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
      try { video.pause(); } catch {}
      video.style.display = "none";
      if (videoSource) videoSource.src = "";
      try { video.load(); } catch {}
    }
  };

  const setPrimaryLink = (news) => {
    if (!cta) return;

    if (news?.hideCta) {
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
     ✅ VIDEO: DIRECT EMBED (TikTok/YT) + MP4
     - evita el "Ver video" gate
  ========================= */
  const mountVideo = (news) => {
    resetMedia();

    const v = String(news?.video || news?.sponsor?.video || "").trim();
    if (!v) return;

    const poster = pickPoster(news);

    if (img) img.style.display = "none";

    // 1) archivo video => <video>
    if (isFileVideo(v) && video && videoSource) {
      videoSource.src = v;
      video.style.display = "block";
      try { video.load(); } catch {}
      return;
    }

    // 2) TikTok => iframe embed directo
    const tkId = String(news?.tiktokId || "").trim() || getTikTokId(v);
    if (tkId && embedBox) {
      embedBox.style.display = "block";
      embedBox.innerHTML = `
        <iframe
          src="https://www.tiktok.com/embed/v2/${encodeURIComponent(tkId)}"
          title="${escapeHtml(news?.titulo || "TikTok")}"
          allow="fullscreen; clipboard-write; encrypted-media"
          allowfullscreen
          referrerpolicy="no-referrer-when-downgrade"
        ></iframe>
      `;
      return;
    }

    // 3) YouTube => iframe embed directo
    const ytId = getYouTubeId(v);
    if (ytId && embedBox) {
      embedBox.style.display = "block";
      embedBox.innerHTML = `
        <iframe
          src="https://www.youtube.com/embed/${encodeURIComponent(ytId)}?rel=0"
          title="${escapeHtml(news?.titulo || "YouTube")}"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
          allowfullscreen
          referrerpolicy="no-referrer-when-downgrade"
        ></iframe>
      `;
      return;
    }

    // 4) fallback: tu sistema actual (embedGate)
    const media = detectMedia(v, news?.tiktokId);
    if (embedBox) {
      embedBox.style.display = "block";
      renderEmbedGate(embedBox, media, { title: news?.titulo || "Video", poster });
    }
  };

  const mountSponsorExtras = (sponsor) => {
  resetSponsorExtras();
  if (!sponsor) return;

  // Ficha sponsor
  if (sponsorInfoBox) {
    const logo =
      sponsor.cardLogo ||
      sponsor.logo ||
      sponsor.image ||
      "assets/img/choloFinoLogo.png";

    sponsorInfoBox.style.display = "block";
    sponsorInfoBox.innerHTML = `
      <div class="sponsor-card">
        <div class="sponsor-brand">
          <img class="sponsor-logo"
               src="${escapeHtml(logo)}"
               alt="${escapeHtml(sponsor.name || "Patrocinador")}"
               onerror="this.src='assets/img/choloFinoLogo.png'">
          <div>
            <div class="sponsor-name">${escapeHtml(sponsor.name || "Patrocinador")}</div>
            ${sponsor.headline ? `<div class="sponsor-tagline">${escapeHtml(sponsor.headline)}</div>` : ""}
            ${sponsor.category ? `<div class="badge badge--sponsored" style="margin-top:8px;">${escapeHtml(sponsor.category)}</div>` : ""}
          </div>
        </div>

        <div class="sponsor-meta">
          ${sponsor.address ? `<div class="sponsor-row"><strong>Dirección:</strong> ${escapeHtml(sponsor.address)}</div>` : ""}
          ${sponsor.hours ? `<div class="sponsor-row"><strong>Horario:</strong> ${escapeHtml(sponsor.hours)}</div>` : ""}
          ${sponsor.phone ? `<div class="sponsor-row"><strong>Tel:</strong> ${escapeHtml(sponsor.phone)}</div>` : ""}
          ${sponsor.whatsapp ? `<div class="sponsor-row"><strong>WhatsApp:</strong> ${escapeHtml(sponsor.whatsapp)}</div>` : ""}
        </div>
      </div>
    `;
  }

  // Acciones
  const wa = buildWhatsAppLink(sponsor.whatsapp || sponsor.ctaLink);
  const tel = buildTelLink(sponsor.phone);
  const hasWA = !!wa;

  const mustLocation = sponsor?.requiresLocation === true;
  const mapsEnabled = mustLocation ? true : sponsor?.maps?.enabled !== false;

  const mapsUrl = String(sponsor?.maps?.placeUrl || "").trim();
  const mapsEmbed = String(sponsor?.maps?.embed || "").trim();

  const showDirections = mapsEnabled && !!mapsUrl;
  const showMapEmbed = mapsEnabled && !!mapsEmbed && !mapsEmbed.includes("PEGAR_AQUI");

  const callEnabled = sponsor.callEnabled === true;
  const callEvenWithWhatsapp = sponsor.callEvenWithWhatsapp === true;
  const showCall = callEnabled && !!tel && (callEvenWithWhatsapp ? true : !hasWA);

  if (sponsorActions) {
    const buttons = [];

    if (showDirections) {
      buttons.push(`<a class="btn" href="${escapeHtml(mapsUrl)}" target="_blank" rel="noopener">Cómo llegar</a>`);
    }
    if (hasWA) {
      buttons.push(`<a class="btn btn-primary" href="${escapeHtml(wa)}" target="_blank" rel="noopener">WhatsApp</a>`);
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

  // Mapa
  if (!mapBox) return;

  if (showMapEmbed) {
    mapBox.style.display = "block";
    mapBox.innerHTML = `
      <div class="modal-map-head">
        <div class="modal-map-title">Ubicación</div>
        <div class="modal-map-sub">${escapeHtml(sponsor.address || "")}${sponsor.hours ? ` • ${escapeHtml(sponsor.hours)}` : ""}</div>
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
        <div class="modal-map-sub">${escapeHtml(sponsor.address || "Dirección pendiente")}${sponsor.hours ? ` • ${escapeHtml(sponsor.hours)}` : ""}</div>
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


  const open = (news) => {
    if (!overlay || !news) return;

    setAdUi(!!(news.__isAd || news.esPatrocinado));

    lastFocused = document.activeElement;
    currentId = news.id || null;

    if (titleSmall) titleSmall.textContent = news.titulo || "Detalle";
    if (title) title.textContent = news.titulo || "";
    if (text) text.textContent = news.contenido || "";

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
      img.onerror = () => { img.src = "assets/img/choloFinoLogo.png"; };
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
  };

  const close = () => {
    if (!overlay) return;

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
      imagen: "assets/img/choloFinoLogo.png",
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
      // pathname puede venir como "/", "/index.html", "/carpeta/", "/carpeta/index.html"
      const p = String(location.pathname || "").replace(/\\/g, "/").toLowerCase().trim();
      if (!p || p === "/") return true;
      if (p.endsWith("/index.html")) return true;

      // cuando se sirve como carpeta (GitHub Pages / Netlify) a veces queda ".../Cholofino_VSC_Project/"
      // No dependemos del nombre exacto: si termina en "/" y no parece un archivo, lo tratamos como home.
      const last = p.split("/").filter(Boolean).slice(-1)[0] || "";
      const looksLikeFile = /\.[a-z0-9]+$/i.test(last);
      if (p.endsWith("/") && !looksLikeFile) return true;

      return false;
    })();

    const isCholofinoHomePopup = isIndexPage && sid === "house-cholofino-popup";

    // anti-doble apertura (si ya hay un modal abierto, no forzamos otro)
    const hasAnyModalOpen = document.body.classList.contains("modal-open");

    if (isCholofinoHomePopup && !hasAnyModalOpen) {
      (async () => {
        try {
          const [{ initSponsorPopup }, { getSlotConfig }] = await Promise.all([
            import("../features/sponsorPopup.js"),
            import("../data/sponsorService.js"),
          ]);

          // tomamos delay/cooldown desde sponsor.json para que no se "desincronice" tu config
          const cfg = await getSlotConfig("popup");
          const cooldownMs = Number.isFinite(Number(cfg?.cooldownMs)) ? Number(cfg.cooldownMs) : 0;
          const delayMs = Number.isFinite(Number(cfg?.delayMs)) ? Number(cfg.delayMs) : 0;

          // force:true para garantizar que sea el popup correcto al abrir index
          await initSponsorPopup({
            force: true,
            cooldownMs,
            delayMs,
          });
        } catch (e) {
          console.warn("[modal] No se pudo abrir sponsorPopup dedicado, usando fallback modal.js:", e);

          // fallback: si el import falla por cualquier razón, abrimos el modal tradicional
          // (no rompemos la UX)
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
              "assets/img/choloFinoLogo.png",
            hideCta: true,
            ctaTexto: sponsor.ctaText || "",
            ctaLink: sponsor.ctaLink || "",
            sponsor,
          });
        }
      })();

      return; // ⛔ IMPORTANTÍSIMO: evitamos abrir el popup #1 en index para este sponsor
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
        "assets/img/choloFinoLogo.png",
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

  async function doShare() {
    const url = buildShareUrl(currentId);
    const ttl = title?.textContent || "Cholofino";

    const notify = (m) => {
      try {
        if (window.choloToast) window.choloToast(m);
        else alert(m);
      } catch {}
    };

    if (navigator.share) {
      try {
        await navigator.share({ title: ttl, url });
        notify("Compartido.");
      } catch {}
      return;
    }

    try {
      await navigator.clipboard.writeText(url);
      notify("Link copiado.");
    } catch {
      notify("No se pudo copiar el link.");
    }
  }

  async function doCopy() {
    const url = buildShareUrl(currentId);

    const notify = (m) => {
      try {
        if (window.choloToast) window.choloToast(m);
        else alert(m);
      } catch {}
    };

    try {
      await navigator.clipboard.writeText(url);
      notify("Link copiado.");
    } catch {
      notify("No se pudo copiar el link.");
    }
  }

  if (btnShare) btnShare.onclick = doShare;
  if (btnCopy) btnCopy.onclick = doCopy;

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
