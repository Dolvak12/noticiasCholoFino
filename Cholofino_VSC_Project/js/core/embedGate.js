// js/core/embedGate.js
import { escapeHtml } from "./dom.js";

function safeUrl(u) {
  const s = String(u || "").trim();
  return s || "";
}

function iframeHtml(embedUrl, title = "Video") {
  const src = safeUrl(embedUrl);
  if (!src) return "";
  return `
    <iframe
      class="embed-iframe"
      src="${escapeHtml(src)}"
      title="${escapeHtml(title)}"
      loading="lazy"
      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
      allowfullscreen
      referrerpolicy="strict-origin-when-cross-origin"
    ></iframe>
  `;
}

/**
 * Render bonito: preview + botón "Cargar" + link externo.
 * Si el usuario no quiere embeds, igual puede abrir afuera.
 */
export function renderEmbedGate(host, media, { title = "Video", poster = "" } = {}) {
  if (!host) return;

  const kind = media?.kind || "none";
  const label = media?.label || "Video";
  const openUrl = safeUrl(media?.openUrl || media?.url);
  const embedUrl = safeUrl(media?.embedUrl);

  // MP4: directo (no gate)
  if (kind === "mp4") {
    host.innerHTML = `
      <video controls preload="metadata" style="width:100%;height:100%;border-radius:18px;background:#000;">
        <source src="${escapeHtml(media.url)}" type="video/mp4">
        Tu navegador no soporta video.
      </video>
      ${openUrl ? `<div style="margin-top:10px;text-align:center;">
        <a class="link--embed" href="${escapeHtml(openUrl)}" target="_blank" rel="noopener noreferrer">Abrir video en otra pestaña</a>
      </div>` : ""}
    `;
    return;
  }

  // Sin embed posible: solo link externo
  if (!embedUrl) {
    host.innerHTML = `
      <div class="video-error-container" style="height:100%;">
        <h3>${escapeHtml(label)}</h3>
        <p>Este enlace no se puede incrustar aquí. Ábrelo afuera.</p>
        ${openUrl ? `<a class="btn btn-primary" href="${escapeHtml(openUrl)}" target="_blank" rel="noopener noreferrer">Abrir en ${escapeHtml(label)}</a>` : ""}
      </div>
    `;
    return;
  }

  // Gate bonito usando tu CSS
  host.innerHTML = `
    <div class="embed-gate-host">
      <div class="embed-gate" data-role="gate">
        ${poster ? `<img class="embed-gate__cover" src="${escapeHtml(poster)}" alt="Vista previa">` : ""}
        <div class="embed-gate__scrim"></div>

        <div class="embed-gate__panel">
          <div class="embed-gate__pill">${escapeHtml(label)} • Vista previa</div>
          <button class="btn btn-primary embed-gate__btn" type="button" data-action="load">
            Cargar ${escapeHtml(label)}
          </button>

          <div class="embed-gate__note">
            Si no carga por restricciones del navegador, abre el enlace externo.
          </div>

          ${
            openUrl
              ? `<a class="embed-gate__link" href="${escapeHtml(openUrl)}" target="_blank" rel="noopener noreferrer">
                  Ver en ${escapeHtml(label)} (abrir afuera)
                </a>`
              : ""
          }
        </div>
      </div>
    </div>
  `;

  // ✅ Fallback: si el poster (cover) falla, evita la imagen rota en el modal
  const cover = host.querySelector(".embed-gate__cover");
  if (cover) {
    cover.addEventListener(
      "error",
      () => {
        const fallback = "assets/img/choloFinoLogo.png";

        // evita loops si también falla el fallback
        if (cover.getAttribute("data-fallback") === "1") {
          cover.remove();
          return;
        }
        cover.setAttribute("data-fallback", "1");
        cover.src = fallback;
      },
      { once: true }
    );
  }

  const btn = host.querySelector('[data-action="load"]');
  if (!btn) return;

  btn.addEventListener("click", (e) => {
    e.stopPropagation();

    // Reemplaza el gate por el iframe (y deja link externo abajo)
    host.innerHTML = `
      ${iframeHtml(embedUrl, title)}
      ${openUrl ? `<div style="margin-top:10px;text-align:center;">
        <a class="link--embed" href="${escapeHtml(openUrl)}" target="_blank" rel="noopener noreferrer">
          Abrir en ${escapeHtml(label)} (si el embed falla)
        </a>
      </div>` : ""}
    `;
  });
}
