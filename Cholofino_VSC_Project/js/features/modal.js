// js/features/modal.js
import { $, $$, escapeHtml } from "../core/dom.js";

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

function isMp4(url = "") {
  const s = String(url || "").trim();
  if (!s) return false;
  try {
    const u = new URL(s);
    return u.pathname.toLowerCase().endsWith(".mp4");
  } catch {
    return s.toLowerCase().includes(".mp4");
  }
}

function getTikTokVideoId(url) {
  const s = String(url || "");

  // Caso estándar: /@user/video/123...
  const m = s.match(/tiktok\.com\/@[^/]+\/video\/(\d+)/i);
  if (m) return m[1];

  // Caso alternativo: referer_video_id=123...
  try {
    const u = new URL(s);
    const q = u.searchParams.get("referer_video_id");
    if (q && /^\d+$/.test(q) && q !== "0") return q;
  } catch (_) {}

  // Otros links (vm.tiktok.com, etc.) no siempre permiten extraer ID sin resolver redirects
  return null;
}

function getYouTubeVideoId(url) {
  const s = String(url || "").trim();
  if (!s) return null;

  try {
    const u = new URL(s);

    // youtu.be/<id>
    if (u.hostname.includes("youtu.be")) {
      const id = u.pathname.replace("/", "").trim();
      return id || null;
    }

    // youtube.com/watch?v=<id>
    const v = u.searchParams.get("v");
    if (v) return v;

    // youtube.com/shorts/<id>
    const shorts = u.pathname.match(/\/shorts\/([a-zA-Z0-9_-]+)/);
    if (shorts) return shorts[1];

    // youtube.com/embed/<id>
    const emb = u.pathname.match(/\/embed\/([a-zA-Z0-9_-]+)/);
    if (emb) return emb[1];
  } catch {
    // fallback regex
    const m1 = s.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/)([a-zA-Z0-9_-]+)/i);
    if (m1) return m1[1];
    const m2 = s.match(/\/shorts\/([a-zA-Z0-9_-]+)/i);
    if (m2) return m2[1];
    const m3 = s.match(/\/embed\/([a-zA-Z0-9_-]+)/i);
    if (m3) return m3[1];
  }

  return null;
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

  // Param principal
  urlParam = "n",

  // Página artículo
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
  const embedBox = ensureEmbedContainer(modalMedia);

  let lastFocused = null;
  let currentId = null;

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

  const resetMedia = () => {
    // embeds
    if (embedBox) {
      embedBox.innerHTML = "";
      embedBox.style.display = "none";
    }

    // imagen
    if (img) img.style.display = "block";

    // video mp4
    if (video) {
      try { video.pause(); } catch (_) {}
      video.style.display = "none";
      if (videoSource) videoSource.src = "";
      try { video.load(); } catch (_) {}
    }
  };

  const setPrimaryLink = (news) => {
    if (!cta) return;

    // CTA externo (si viene del JSON)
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

  const mountVideo = (news) => {
    resetMedia();

    const v = String(news?.video || "").trim();
    if (!v) return;

    // MP4 nativo (soporta query string)
    if (isMp4(v)) {
      if (!video || !videoSource) return;
      video.style.display = "block";
      videoSource.src = v;
      video.poster = news.poster || news.imagen || "";
      try { video.load(); } catch (_) {}
      if (img) img.style.display = "none";
      return;
    }

    // TikTok
    if (v.includes("tiktok.com")) {
      const id = getTikTokVideoId(v);
      if (!embedBox) return;

      embedBox.style.display = "block";

      if (id) {
        embedBox.innerHTML = `
          <iframe
            src="https://www.tiktok.com/embed/v2/${escapeHtml(id)}"
            title="TikTok"
            allow="autoplay; encrypted-media; picture-in-picture; web-share"
            allowfullscreen
          ></iframe>
        `;
      } else {
        // fallback seguro
        embedBox.innerHTML = `
          <div class="video-error-container">
            <h3>Video de TikTok</h3>
            <p>No se pudo incrustar este enlace. Ábrelo directamente en TikTok.</p>
            <a class="btn btn-primary" href="${escapeHtml(v)}" target="_blank" rel="noopener">Ver en TikTok</a>
          </div>
        `;
      }

      if (img) img.style.display = "none";
      return;
    }

    // YouTube
    if (v.includes("youtube.com") || v.includes("youtu.be")) {
      const id = getYouTubeVideoId(v);
      if (!embedBox) return;

      embedBox.style.display = "block";
      if (id) {
        embedBox.innerHTML = `
          <iframe
            src="https://www.youtube.com/embed/${escapeHtml(id)}?rel=0&modestbranding=1"
            title="YouTube"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            allowfullscreen
          ></iframe>
        `;
        if (img) img.style.display = "none";
      } else {
        embedBox.innerHTML = `
          <div class="video-error-container">
            <h3>Video de YouTube</h3>
            <p>No se pudo detectar el ID del video. Ábrelo desde el enlace.</p>
            <a class="btn btn-primary" href="${escapeHtml(v)}" target="_blank" rel="noopener">Ver en YouTube</a>
          </div>
        `;
        if (img) img.style.display = "none";
      }
    }
  };

  const open = (news) => {
    if (!overlay || !news) return;

    lastFocused = document.activeElement;
    currentId = news.id || null;

    if (titleSmall) titleSmall.textContent = news.titulo || "Detalle";
    if (title) title.textContent = news.titulo || "";
    if (text) text.textContent = news.contenido || "";

    const metaParts = [];
    if (news.zona) metaParts.push(news.zona);
    if (news.categoria) metaParts.push(news.categoria);
    if (news.autor) metaParts.push(`Por ${news.autor}`);
    if (news.fechaISO) metaParts.push(formatDateTime(news.fechaISO));
    if (meta) meta.textContent = metaParts.filter(Boolean).join(" • ");

    if (img) {
      img.src = news.imagen || "assets/img/choloFinoLogo.png";
      img.alt = news.titulo || "Noticia";
      img.style.display = "block";
      img.onerror = () => { img.src = "assets/img/choloFinoLogo.png"; };
    }

    mountVideo(news);
    setPrimaryLink(news);

    overlay.classList.add("is-open");
    overlay.setAttribute("aria-hidden", "false");
    document.body.style.overflow = "hidden";

    if (currentId) setUrlId(currentId);
    btnClose?.focus?.();
  };

  const close = () => {
    if (!overlay) return;

    overlay.classList.remove("is-open");
    overlay.setAttribute("aria-hidden", "true");
    document.body.style.overflow = "";

    resetMedia();
    clearUrlId();

    const lf = lastFocused;
    lastFocused = null;
    currentId = null;

    if (lf && typeof lf.focus === "function") lf.focus();
  };

  // NUEVO: abrir por ID sin que app tenga que buscar manualmente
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

  // Eventos base
  btnClose?.addEventListener("click", close);

  overlay?.addEventListener("click", (e) => {
    if (e.target === overlay) close();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && isOpen()) close();
  });

  // Focus trap
  document.addEventListener("keydown", (e) => {
    if (!isOpen()) return;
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
  });

  // Share / Copy (sin romper tu UX actual)
  async function doShare() {
    const url = buildShareUrl(currentId);
    const ttl = title?.textContent || "Cholofino";

    if (navigator.share) {
      try { await navigator.share({ title: ttl, url }); } catch (_) {}
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      alert("Link copiado.");
    } catch (_) {}
  }

  async function doCopy() {
    const url = buildShareUrl(currentId);
    try {
      await navigator.clipboard.writeText(url);
      alert("Link copiado.");
    } catch (_) {
      alert("No se pudo copiar el link.");
    }
  }

  btnShare?.addEventListener("click", doShare);
  btnCopy?.addEventListener("click", doCopy);

  return {
    open,
    close,
    openById, // NUEVO (opcional)
    isOpen,
    getCurrentId: () => currentId,

    openFromUrl(items = []) {
      const u = new URL(location.href);

      // acepta n o id
      const id = u.searchParams.get(urlParam) || u.searchParams.get("id");
      if (!id) return false;

      return openById(id, items);
    },

    getLatestEditorialDate(items = []) {
      const editorial = (items || []).filter((n) => n && !n.esPatrocinado);
      const latest = editorial.slice().sort((a, b) => toMs(b.fechaISO) - toMs(a.fechaISO))[0];
      return latest?.fechaISO || null;
    },
  };
}

// Wrappers (compatibles con tu código actual)
let __modal = null;

export function initModal(opts = {}) {
  __modal = createModalController(opts);
  return __modal;
}
export function openModal(news) { __modal?.open?.(news); }
export function closeModal() { __modal?.close?.(); }
export function getModal() { return __modal; }
