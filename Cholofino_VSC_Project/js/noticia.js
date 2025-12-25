// js/noticia.js
import { formatDate } from "./core/date.js";
import { detectMedia } from "./core/media.js";
import { renderEmbedGate } from "./core/embedGate.js";
import { renderTrustBlock } from "./core/trust.js";
import { loadById } from "./data/newsService.js"; // ✅ este sí se usa
import { initTheme } from "./features/theme.js";
import { initReadMode } from "./features/readMode.js";
import { initScrollTop } from "./features/scrollTop.js";
import { setActiveNav, getQueryId } from "./lib/utils.js";


// ---------- helpers ----------
function pick(...sels) {
  for (const s of sels) {
    const el = document.querySelector(s);
    if (el) return el;
  }
  return null;
}

function bestDateISO(n) {
  return String(n?.actualizadoISO || n?.fechaISO || "").trim();
}

function formatMeta(n) {
  const iso = bestDateISO(n);

  const parts = [
    n?.zona,
    n?.categoria,
    n?.autor ? `Por ${n.autor}` : "",
    iso ? formatDate(iso) : "",
  ].filter(Boolean);

  return parts.join(" • ");
}

function ensureTrustBox(metaEl) {
  let trust = document.getElementById("newsTrust");
  if (trust) return trust;

  trust = document.createElement("div");
  trust.id = "newsTrust";

  if (metaEl && metaEl.parentElement) {
    metaEl.insertAdjacentElement("afterend", trust);
  }
  return trust;
}

function pickPoster(news) {
  // ✅ prioridad: thumbnail (remoto), luego poster/imagen
  const raw =
    news?.thumbnail ||
    news?.poster ||
    news?.imagen ||
    "assets/img/choloFinoLogo.png";

  return String(raw).trim().replace(/\\/g, "/") || "assets/img/choloFinoLogo.png";
}

function setSocialMeta(news, posterUrl) {
  try {
    const url = new URL(location.href);

    const canonical = document.querySelector('link[rel="canonical"]');
    if (canonical) canonical.setAttribute("href", url.toString());

    const ogUrl = document.querySelector('meta[property="og:url"]');
    if (ogUrl) ogUrl.setAttribute("content", url.toString());

    const title = String(news?.titulo || "Noticia").trim();
    const desc = String(news?.resumen || news?.contenido || "Noticia en Cholofino.")
      .trim()
      .slice(0, 200);

    const ogTitle = document.querySelector('meta[property="og:title"]');
    if (ogTitle) ogTitle.setAttribute("content", title);

    const ogDesc = document.querySelector('meta[property="og:description"]');
    if (ogDesc) ogDesc.setAttribute("content", desc);

    const ogImg = document.querySelector('meta[property="og:image"]');
    if (ogImg) ogImg.setAttribute("content", posterUrl);

    const twTitle = document.querySelector('meta[name="twitter:title"]');
    if (twTitle) twTitle.setAttribute("content", title);

    const twDesc = document.querySelector('meta[name="twitter:description"]');
    if (twDesc) twDesc.setAttribute("content", desc);

    const twImg = document.querySelector('meta[name="twitter:image"]');
    if (twImg) twImg.setAttribute("content", posterUrl);
  } catch {}
}

function renderMedia(host, news) {
  if (!host) return;

  const videoUrl = String(news?.video || "").trim();
  const poster = pickPoster(news);

  host.innerHTML = "";
  host.classList.remove("is-image");

  // A) video -> embed gate
  if (videoUrl) {
    const media = detectMedia(videoUrl, news?.tiktokId);
    renderEmbedGate(host, media, { title: news?.titulo || "Video", poster });
    return;
  }

  // B) sin video -> imagen (evita cuadro gigante)
  host.classList.add("is-image");

  const img = document.createElement("img");
  img.src = poster;
  img.alt = news?.titulo || "Noticia";
  img.loading = "eager";
  img.decoding = "async";
  img.onerror = () => (img.src = "assets/img/choloFinoLogo.png");
  host.appendChild(img);
}

function renderNotFound() {
  const titleEl = pick("#newsTitle", "#articleTitle");
  const metaEl = pick("#newsMeta", "#articleMeta");
  const textEl = pick("#newsText", "#articleText", "#newsContent");

  if (titleEl) titleEl.textContent = "Noticia no encontrada";
  if (metaEl) metaEl.textContent = "";
  if (textEl) {
    textEl.textContent =
      "No se pudo encontrar la noticia. Vuelve a la portada y prueba otra vez.";
  }
}

// ---------- main ----------
(async function main() {
  setActiveNav();

  // ✅ no duplicar init (articlePage.js ya lo hace)
  if (!window.__CF_BOOTSTRAPPED__) {
    initTheme();
    initReadMode();
    initScrollTop();
    window.__CF_BOOTSTRAPPED__ = true;
  }

  const titleEl = pick("#newsTitle", "#articleTitle");
  const metaEl = pick("#newsMeta", "#articleMeta");
  const textEl = pick("#newsText", "#articleText", "#newsContent");
  const mediaHost = pick("#newsMediaHost", "#articleMediaHost", '[data-role="media-host"]');

  try {
    const id = getQueryId();
    const news = await loadById(id);


    if (!news) return renderNotFound();

    document.title = `${news.titulo || "Noticia"} — Cholofino`;

    if (titleEl) titleEl.textContent = news.titulo || "";
    if (metaEl) metaEl.textContent = formatMeta(news);
    if (textEl) textEl.textContent = news.contenido || "";

    const trustBox = ensureTrustBox(metaEl);
    if (trustBox) renderTrustBlock(trustBox, news);

    const poster = pickPoster(news);
    setSocialMeta(news, poster);

    renderMedia(mediaHost, news);
  } catch (e) {
    console.error("[noticia.js] error:", e);
    renderNotFound();
  }
})();
