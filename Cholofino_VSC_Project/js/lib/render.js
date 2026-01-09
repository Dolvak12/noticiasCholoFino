// js/lib/render.js
import { escapeHtml, delegate, $$ } from "../core/dom.js";
import { formatDate } from "../core/date.js";

function detectVideoLabel(videoUrl = "") {
  const v = String(videoUrl || "").toLowerCase();
  if (!v) return "";
  if (v.includes("tiktok.com")) return "TikTok";
  if (v.includes("youtu.be") || v.includes("youtube.com")) return "YouTube";
  return "Video";
}

function mediaFallbackHtml(n) {
  const thumb = String(n.thumbnail || "").trim();

  // ✅ Con thumbnail remoto: úsalo como fallback real (para que preview lo oculte al cargar)
  if (thumb) {
    return `
      <img
        class="media-fallback"
        src="${escapeHtml(thumb)}"
        alt="${escapeHtml(n.titulo || "Noticia")}"
        loading="lazy"
        decoding="async"
        fetchpriority="low"
        width="1280"
        height="720"
        data-remote-thumb="1"
      >
    `;
  }

  // ✅ Sin thumbnail: placeholder (sin assets) PERO compatible con preview
  return `<div class="thumb-placeholder media-fallback" aria-hidden="true"></div>`;
}

export function cardTemplate(n) {
  const badgeLower = String(n.badge || "").toLowerCase();
  const badgeClass =
    badgeLower.includes("última") || badgeLower.includes("ultima") || badgeLower.includes("breaking")
      ? "badge badge--breaking media-badge"
      : badgeLower.includes("dest")
      ? "badge badge--featured media-badge"
      : n.badge
      ? "badge media-badge"
      : "";

  const cityClass =
    `city-badge${
      n.zona === "Cuenca" ? " city-badge--cuenca"
      : n.zona === "Quito" ? " city-badge--quito"
      : n.zona === "Guayaquil" ? " city-badge--guayaquil"
      : " city-badge--ecuador"
    }`;

  const vLabel = detectVideoLabel(n.video);

  // ✅ IMPORTANTÍSIMO: data-id (para app.js) + data-news-id (compat legacy)
  return `
    <article
      class="news-card"
      data-id="${escapeHtml(n.id)}"
      data-news-id="${escapeHtml(n.id)}"
      role="link"
      tabindex="0"
      aria-label="Abrir noticia: ${escapeHtml(n.titulo || "")}"
    >
      <div class="news-media media-preview">
        ${mediaFallbackHtml(n)}
        <div class="media-embed" data-role="preview" aria-hidden="true"></div>

        ${vLabel ? `<span class="media-chip">${escapeHtml(vLabel)}</span>` : ""}
        ${n.badge ? `<span class="${badgeClass}">${escapeHtml(n.badge)}</span>` : ""}

        <span class="hover-text">Ver detalle</span>
      </div>

      <div class="news-body">
        <h3>${escapeHtml(n.titulo || "—")}</h3>
        <p>${escapeHtml(n.resumen || "—")}</p>
        <div class="news-meta">
          <span class="${cityClass}">${escapeHtml(n.zona || "")}</span>
          <span class="muted">${formatDate(n.fechaISO)}</span>
        </div>
      </div>
    </article>
  `;
}

function bindRemoteThumbFallback(rootEl) {
  if (!rootEl) return;
  const imgs = $$('img[data-remote-thumb="1"]', rootEl);

  imgs.forEach((img) => {
    img.addEventListener("error", () => {
      // ✅ si falla el thumbnail remoto, placeholder SIN assets pero compatible con preview
      const ph = document.createElement("div");
      ph.className = "thumb-placeholder media-fallback";
      img.replaceWith(ph);
    }, { once: true });
  });
}

export function renderGrid(gridEl, items = []) {
  if (!gridEl) return;

  const view = Array.isArray(items) ? items : [];
  if (view.length === 0) {
    gridEl.innerHTML = `<p style="text-align:center;color:var(--muted);padding:22px 0;">No hay resultados.</p>`;
    return;
  }

  gridEl.innerHTML = view.map(cardTemplate).join("");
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
