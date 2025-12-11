// js/noticia.js
import { loadNews } from "./data/newsService.js";
import { formatDate } from "./core/date.js";
import { $, escapeHtml } from "./core/dom.js";

const FALLBACK_IMG = "assets/img/choloFinoLogo.png";

function getParam(...names) {
  try {
    const u = new URL(location.href);
    for (const n of names) {
      const v = u.searchParams.get(n);
      if (v) return v;
    }
  } catch {}
  return "";
}

function absUrl(maybeRelative) {
  try {
    return new URL(maybeRelative || "", location.href).toString();
  } catch {
    return "";
  }
}

function setOrCreateMeta(selector, attr, value) {
  if (!value) return;
  let el = document.querySelector(selector);
  if (!el) {
    el = document.createElement("meta");
    const m = selector.match(/meta\[(name|property)="([^"]+)"\]/);
    if (m) el.setAttribute(m[1], m[2]);
    document.head.appendChild(el);
  }
  el.setAttribute(attr, value);
}

function setCanonical(url) {
  if (!url) return;
  let link = document.querySelector('link[rel="canonical"]');
  if (!link) {
    link = document.createElement("link");
    link.setAttribute("rel", "canonical");
    document.head.appendChild(link);
  }
  link.setAttribute("href", url);
}

// ---------- Helpers para video ----------

function parseYouTubeId(raw) {
  if (!raw) return "";
  try {
    const u = new URL(raw);
    const host = (u.hostname || "").toLowerCase();

    // youtu.be/ID
    if (host.includes("youtu.be")) {
      const id = u.pathname.split("/").filter(Boolean)[0] || "";
      return id;
    }

    // youtube.com/watch?v=ID
    if (host.includes("youtube.com") || host.includes("youtube-nocookie.com")) {
      const v = u.searchParams.get("v");
      if (v) return v;

      // /shorts/ID
      const parts = u.pathname.split("/").filter(Boolean);
      const shortsIdx = parts.indexOf("shorts");
      if (shortsIdx >= 0 && parts[shortsIdx + 1]) return parts[shortsIdx + 1];

      // /embed/ID
      const embedIdx = parts.indexOf("embed");
      if (embedIdx >= 0 && parts[embedIdx + 1]) return parts[embedIdx + 1];
    }
  } catch {
    const m = String(raw).match(
      /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/shorts\/|youtube\.com\/embed\/)([a-zA-Z0-9_-]+)/
    );
    return m ? m[1] : "";
  }
  return "";
}

function parseTikTokId(raw) {
  if (!raw) return "";
  const m = String(raw).match(/tiktok\.com\/@[^/]+\/video\/(\d+)/);
  return m ? m[1] : "";
}

function detectVideo(news) {
  const url = String(news?.video || "").trim();
  if (!url) return null;

  const lower = url.toLowerCase();

  // MP4
  if (lower.endsWith(".mp4")) {
    return {
      kind: "mp4",
      openUrl: url,
      poster: news.poster || news.imagen || ""
    };
  }

  // YouTube
  if (lower.includes("youtu.be") || lower.includes("youtube.com")) {
    const id = parseYouTubeId(url);
    if (!id) {
      return { kind: "youtube", openUrl: url, id: "" };
    }
    const embedUrl =
      "https://www.youtube-nocookie.com/embed/" +
      id +
      "?rel=0&modestbranding=1&playsinline=1";
    return { kind: "youtube", openUrl: url, id, embedUrl };
  }

  // TikTok
  if (lower.includes("tiktok.com")) {
    const id = parseTikTokId(url);
    if (!id) {
      // Solo link, sin embed
      return { kind: "tiktok", openUrl: url, id: "" };
    }
    const embedUrl = `https://www.tiktok.com/embed/v2/${id}`;
    return { kind: "tiktok", openUrl: url, id, embedUrl };
  }

  // Otro tipo de link
  return { kind: "link", openUrl: url };
}

function playIconSvg() {
  return `
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M8 5v14l11-7L8 5z"></path>
    </svg>
  `;
}

function platformLabel(kind) {
  if (kind === "youtube") return "YouTube";
  if (kind === "tiktok") return "TikTok";
  if (kind === "mp4") return "Video";
  return "Video";
}

function buildMediaHtml(news) {
  const title = news?.titulo || "Noticia";
  const img = news?.imagen || FALLBACK_IMG;
  const v = detectVideo(news);

  // Video principal con click-to-load
  if (v && (v.kind === "youtube" || v.kind === "tiktok" || v.kind === "mp4")) {
    const thumb = news?.thumbnail || news?.imagen || FALLBACK_IMG;
    const label = platformLabel(v.kind);
    const canEmbed = v.kind === "mp4" ? true : Boolean(v.embedUrl);

    return `
      <div class="article-video-container"
           data-embed="video"
           data-kind="${escapeHtml(v.kind)}"
           data-open-url="${escapeHtml(v.openUrl || "")}"
           data-embed-url="${escapeHtml(v.embedUrl || "")}"
           data-poster="${escapeHtml(v.poster || "")}"
           data-title="${escapeHtml(title)}"
           data-can-embed="${canEmbed ? "1" : "0"}">

        <button class="video-cover-btn" type="button" aria-label="Reproducir video (cargar reproductor)">
          <img class="video-cover-img"
               src="${escapeHtml(thumb)}"
               alt="${escapeHtml(title)}"
               decoding="async"
               loading="eager"
               width="1280"
               height="720"
               onerror="this.onerror=null;this.src='${FALLBACK_IMG}';">
          <span class="video-cover-scrim" aria-hidden="true"></span>

          <span class="video-cover-center" aria-hidden="true">
            <span class="platform-pill">${escapeHtml(label)}</span>
            <span class="play-badge">
              ${playIconSvg()}
              ${canEmbed ? "Cargar y reproducir" : "Abrir video"}
            </span>
          </span>
        </button>
      </div>
    `;
  }

  // Solo imagen
  if (img) {
    return `
      <div class="article-video-container" style="aspect-ratio:auto;">
        <img
          src="${escapeHtml(img)}"
          alt="${escapeHtml(title)}"
          decoding="async"
          loading="eager"
          width="1280"
          height="720"
          style="width:100%; height:auto; max-height: 520px; object-fit: cover; border-radius:16px;"
          onerror="this.onerror=null;this.src='${FALLBACK_IMG}';"
        >
      </div>
    `;
  }

  return "";
}

function wireClickToLoad(root) {
  if (!root) return;

  const containers = Array.from(root.querySelectorAll('[data-embed="video"]'));
  containers.forEach((wrap) => {
    const btn = wrap.querySelector(".video-cover-btn");
    if (!btn) return;

    btn.addEventListener(
      "click",
      () => {
        const kind = wrap.getAttribute("data-kind") || "";
        const openUrl = wrap.getAttribute("data-open-url") || "";
        const embedUrl = wrap.getAttribute("data-embed-url") || "";
        const poster = wrap.getAttribute("data-poster") || "";
        const canEmbed = wrap.getAttribute("data-can-embed") === "1";

        // Sin embed posible → abrir link
        if (!canEmbed) {
          if (openUrl) window.open(openUrl, "_blank", "noopener,noreferrer");
          return;
        }

        wrap.innerHTML = "";

        if (kind === "mp4") {
          const video = document.createElement("video");
          video.controls = true;
          video.preload = "none";
          video.autoplay = true;
          video.playsInline = true;
          if (poster) video.setAttribute("poster", poster);

          const src = document.createElement("source");
          src.src = openUrl;
          src.type = "video/mp4";
          video.appendChild(src);

          wrap.appendChild(video);
          return;
        }

        const iframe = document.createElement("iframe");
        iframe.loading = "lazy";
        iframe.referrerPolicy = "strict-origin-when-cross-origin";

        if (kind === "youtube") {
          const src =
            embedUrl +
            (embedUrl.includes("?") ? "&" : "?") +
            "autoplay=1";
          iframe.src = src;
          iframe.allow =
            "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";
          iframe.allowFullscreen = true;
          wrap.appendChild(iframe);
          return;
        }

        if (kind === "tiktok") {
          iframe.src = embedUrl || "";
          iframe.allow = "encrypted-media; picture-in-picture; web-share";
          wrap.appendChild(iframe);
          return;
        }

        if (openUrl) window.open(openUrl, "_blank", "noopener,noreferrer");
      },
      { once: true }
    );
  });
}

function wireShareButtons(root, { title }) {
  const shareUrl = location.href;
  const btnCopy = root.querySelector("#btnCopy");
  const btnShare = root.querySelector("#btnShare");

  btnCopy?.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      alert("Link copiado.");
    } catch {
      alert("No se pudo copiar el link.");
    }
  });

  btnShare?.addEventListener("click", async () => {
    if (navigator.share) {
      try {
        await navigator.share({ title, url: shareUrl });
      } catch {}
    } else {
      try {
        await navigator.clipboard.writeText(shareUrl);
        alert("Link copiado.");
      } catch {
        alert("No se pudo compartir/copiar.");
      }
    }
  });
}

// ---------- Carga principal del artículo ----------

async function loadArticle() {
  // Solo debe ejecutarse en noticia.html
  if (document.body.getAttribute("data-page") !== "article") return;

  const host = $("#newsContent");
  if (!host) return;

  try {
    const newsId = getParam("n", "id");
    if (!newsId) {
      host.innerHTML = "<h2>No se especificó una noticia</h2>";
      return;
    }

    let items = [];
    try {
      // reutilizamos el mismo servicio de datos que usa app.js
      items = await loadNews();
    } catch (e) {
      console.error(e);
      host.innerHTML = "<h2>Error al cargar la noticia</h2>";
      return;
    }

    const news = items.find((x) => x && String(x.id) === String(newsId));
    if (!news) {
      document.title = "Noticia no encontrada - Cholofino";
      host.innerHTML = "<h2>Noticia no encontrada</h2>";
      return;
    }

    const title = news.titulo || "Noticia";
    const desc = (
      news.resumen ||
      news.contenido ||
      "Noticia en Cholofino."
    ).slice(0, 160);
    const imgRel = news.imagen || FALLBACK_IMG;

    // Metadatos dinámicos (para navegador, compartir, etc.)
    document.title = `${title} - Cholofino`;
    setOrCreateMeta('meta[name="description"]', "content", desc);

    setOrCreateMeta(
      'meta[property="og:title"]',
      "content",
      `${title} - Cholofino`
    );
    setOrCreateMeta(
      'meta[property="og:description"]',
      "content",
      desc
    );
    setOrCreateMeta(
      'meta[property="og:image"]',
      "content",
      absUrl(imgRel)
    );
    setOrCreateMeta('meta[property="og:url"]', "content", location.href);
    setCanonical(location.href);

    setOrCreateMeta(
      'meta[name="twitter:title"]',
      "content",
      `${title} - Cholofino`
    );
    setOrCreateMeta(
      'meta[name="twitter:description"]',
      "content",
      desc
    );
    setOrCreateMeta(
      'meta[name="twitter:image"]',
      "content",
      absUrl(imgRel)
    );

    const kicker = $("#articleKicker");
    if (kicker)
      kicker.textContent = news.esPatrocinado
        ? "Patrocinado"
        : news.categoria || "Noticia";

    const metaParts = [];
    if (news.zona) metaParts.push(news.zona);
    if (news.categoria) metaParts.push(news.categoria);
    if (news.fechaISO) metaParts.push(formatDate(news.fechaISO));
    if (news.autor) metaParts.push(news.autor);
    if (news.fuente) metaParts.push(news.fuente);

    const tagsHtml =
      Array.isArray(news.tags) && news.tags.length
        ? `<div class="tags-row">${news.tags
            .slice(0, 10)
            .map(
              (t) =>
                `<span class="tag-pill">#${escapeHtml(
                  String(t).replace(/^#/, "")
                )}</span>`
            )
            .join("")}</div>`
        : "";

    const videoInfo = detectVideo(news);
    const openButtons = videoInfo?.openUrl
      ? `
      <div class="article-open-row">
        <a class="btn btn-primary" href="${escapeHtml(
          videoInfo.openUrl
        )}" target="_blank" rel="noopener noreferrer">
          Ver en ${escapeHtml(platformLabel(videoInfo.kind))}
        </a>
        ${
          news.esPatrocinado && news.ctaTexto && news.ctaLink
            ? `
          <a class="btn" href="${escapeHtml(
            news.ctaLink
          )}" target="_blank" rel="noopener noreferrer">
            ${escapeHtml(news.ctaTexto)}
          </a>
        `
            : ""
        }
      </div>
    `
      : news.esPatrocinado && news.ctaTexto && news.ctaLink
      ? `
      <div class="article-open-row">
        <a class="btn btn-primary" href="${escapeHtml(
          news.ctaLink
        )}" target="_blank" rel="noopener noreferrer">
          ${escapeHtml(news.ctaTexto)}
        </a>
      </div>
    `
      : "";

    const html = `
      <h1 style="margin: 18px 0 0;">${escapeHtml(title)}</h1>
      <div class="news-meta">${escapeHtml(
        metaParts.filter(Boolean).join(" • ")
      )}</div>

      <div class="article-top">
        <div class="article-media">
          ${buildMediaHtml(news)}
        </div>

        <aside class="article-side" aria-label="Información de la noticia">
          ${
            news.resumen
              ? `<p class="summary">${escapeHtml(news.resumen)}</p>`
              : ""
          }
          ${tagsHtml}

          <div class="article-actions">
            <button class="btn" id="btnShare" type="button">Compartir</button>
            <button class="btn" id="btnCopy" type="button">Copiar link</button>
          </div>

          ${openButtons}

          ${
            news.esPatrocinado
              ? `
            <div style="margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--border);">
              <div class="news-meta" style="margin:0;">Contenido patrocinado</div>
            </div>
          `
              : ""
          }
        </aside>
      </div>

      <div class="news-content">${escapeHtml(news.contenido || "")}</div>
    `;

    host.innerHTML = html;

    wireClickToLoad(host);
    wireShareButtons(host, { title });
  } catch (err) {
    console.error(err);
    host.innerHTML =
      "<h2>Error interno al cargar la noticia</h2>";
  }
}

document.addEventListener("DOMContentLoaded", loadArticle);
