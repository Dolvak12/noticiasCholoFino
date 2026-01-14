// js/lib/render.js
import { delegate, $$, safeUrl, safeId } from "../core/dom.js";
import { formatDate } from "../core/date.js";

function detectVideoLabel(videoUrl = "") {
  const v = String(videoUrl || "").toLowerCase();
  if (!v) return "";
  if (v.includes("tiktok.com")) return "TikTok";
  if (v.includes("youtu.be") || v.includes("youtube.com")) return "YouTube";
  return "Video";
}

function makeThumb(n) {
  const thumb = safeUrl(String(n?.thumbnail || "").trim(), { allowRelative: true });

  if (thumb) {
    const img = document.createElement("img");
    img.className = "media-fallback";
    img.src = thumb;
    img.alt = String(n?.titulo || "Noticia");
    img.loading = "lazy";
    img.decoding = "async";
    img.setAttribute("fetchpriority", "low");
    img.width = 1280;
    img.height = 720;
    img.dataset.remoteThumb = "1";
    return img;
  }

  const ph = document.createElement("div");
  ph.className = "thumb-placeholder media-fallback";
  ph.setAttribute("aria-hidden", "true");
  return ph;
}

function computeBadgeClass(n) {
  const badgeLower = String(n?.badge || "").toLowerCase();
  if (!n?.badge) return "";

  if (
    badgeLower.includes("última") ||
    badgeLower.includes("ultima") ||
    badgeLower.includes("breaking")
  ) return "badge badge--breaking media-badge";

  if (badgeLower.includes("dest")) return "badge badge--featured media-badge";

  return "badge media-badge";
}

function computeCityClass(n) {
  const z = String(n?.zona || "");
  return `city-badge${
    z === "Cuenca" ? " city-badge--cuenca"
    : z === "Quito" ? " city-badge--quito"
    : z === "Guayaquil" ? " city-badge--guayaquil"
    : " city-badge--ecuador"
  }`;
}

function buildCardNode(n) {
  const cleanId = safeId(n?.id) || String(n?.id || "");

  const article = document.createElement("article");
  article.className = "news-card";
  article.setAttribute("data-id", cleanId);
  article.setAttribute("data-news-id", cleanId);
  article.setAttribute("role", "link");
  article.tabIndex = 0;
  article.setAttribute("aria-label", `Abrir noticia: ${String(n?.titulo || "")}`);

  // media
  const mediaWrap = document.createElement("div");
  mediaWrap.className = "news-media media-preview";

  // fallback (img o placeholder)
  mediaWrap.appendChild(makeThumb(n));

  // preview host
  const embed = document.createElement("div");
  embed.className = "media-embed";
  embed.dataset.role = "preview";
  embed.setAttribute("aria-hidden", "true");
  mediaWrap.appendChild(embed);

  // chips/badges
  const vLabel = detectVideoLabel(n?.video);
  if (vLabel) {
    const chip = document.createElement("span");
    chip.className = "media-chip";
    chip.textContent = vLabel;
    mediaWrap.appendChild(chip);
  }

  if (n?.badge) {
    const badge = document.createElement("span");
    badge.className = computeBadgeClass(n);
    badge.textContent = String(n.badge);
    mediaWrap.appendChild(badge);
  }

  const hover = document.createElement("span");
  hover.className = "hover-text";
  hover.textContent = "Ver detalle";
  mediaWrap.appendChild(hover);

  // body
  const body = document.createElement("div");
  body.className = "news-body";

  const h3 = document.createElement("h3");
  h3.textContent = String(n?.titulo || "—");

  const p = document.createElement("p");
  p.textContent = String(n?.resumen || "—");

  const meta = document.createElement("div");
  meta.className = "news-meta";

  const city = document.createElement("span");
  city.className = computeCityClass(n);
  city.textContent = String(n?.zona || "");

  const date = document.createElement("span");
  date.className = "muted";
  date.textContent = formatDate(n?.fechaISO);

  meta.appendChild(city);
  meta.appendChild(date);

  body.appendChild(h3);
  body.appendChild(p);
  body.appendChild(meta);

  article.appendChild(mediaWrap);
  article.appendChild(body);

  return article;
}

function bindRemoteThumbFallback(rootEl) {
  if (!rootEl) return;
  const imgs = $$('img[data-remote-thumb="1"]', rootEl);

  imgs.forEach((img) => {
    img.addEventListener("error", () => {
      const ph = document.createElement("div");
      ph.className = "thumb-placeholder media-fallback";
      img.replaceWith(ph);
    }, { once: true });
  });
}

function clearEl(el) {
  if (!el) return;
  while (el.firstChild) el.removeChild(el.firstChild);
}

export function renderGrid(gridEl, items = []) {
  if (!gridEl) return;

  const view = Array.isArray(items) ? items : [];
  clearEl(gridEl);

  if (view.length === 0) {
    const p = document.createElement("p");
    p.style.textAlign = "center";
    p.style.color = "var(--muted)";
    p.style.padding = "22px 0";
    p.textContent = "No hay resultados.";
    gridEl.appendChild(p);
    return;
  }

  const frag = document.createDocumentFragment();
  view.forEach((n) => frag.appendChild(buildCardNode(n)));
  gridEl.appendChild(frag);

  bindRemoteThumbFallback(gridEl);
}

export function bindCardNavigation(gridEl, onOpen) {
  if (!gridEl) return;

  // ✅ acepta data-id o data-news-id
  delegate(gridEl, "click", ".news-card[data-id], .news-card[data-news-id]", (_e, card) => {
    const id = card.getAttribute("data-id") || card.getAttribute("data-news-id");
    if (id) onOpen(id);
  });

  delegate(gridEl, "keydown", ".news-card[data-id], .news-card[data-news-id]", (e, card) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    const id = card.getAttribute("data-id") || card.getAttribute("data-news-id");
    if (id) onOpen(id);
  });
}
