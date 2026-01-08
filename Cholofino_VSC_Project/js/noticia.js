// js/noticia.js
import { formatDate } from "./core/date.js";
import { detectMedia } from "./core/media.js";
import { renderEmbedGate } from "./core/embedGate.js";
import { renderTrustBlock } from "./core/trust.js";
import { loadById, loadNews } from "./data/newsService.js";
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

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function estimateReadingTime(text) {
  const t = String(text || "").trim();
  if (!t) return "";
  const words = t.split(/\s+/).filter(Boolean).length;
  const minutes = Math.max(1, Math.round(words / 200)); // ~200 wpm
  return `${minutes} min de lectura`;
}

function contentToHtml(text) {
  const raw = String(text || "").trim();
  if (!raw) return "";

  // Divide por párrafos reales (líneas en blanco)
  const blocks = raw.split(/\n{2,}/g).map((p) => p.trim()).filter(Boolean);

  // Render: <p> + respeta saltos dentro de un párrafo con <br>
  return blocks
    .map((p) => {
      const safe = escapeHtml(p).replace(/\n/g, "<br>");
      return `<p>${safe}</p>`;
    })
    .join("");
}

function formatMetaPieces(n) {
  const publishedISO = String(n?.fechaISO || "").trim();
  const updatedISO = String(n?.actualizadoISO || "").trim();

  const published = publishedISO ? formatDate(publishedISO) : "";
  const updated = updatedISO ? formatDate(updatedISO) : "";

  const pieces = [];

  if (n?.zona) pieces.push({ label: "Zona", value: n.zona });
  if (n?.categoria) pieces.push({ label: "Categoría", value: n.categoria });
  if (n?.autor) pieces.push({ label: "Autor", value: `Por ${n.autor}` });

  if (published) pieces.push({ label: "Publicado", value: published });

  // Solo mostrar “Actualizado” si existe y es distinto
  if (updated && updated !== published) {
    pieces.push({ label: "Actualizado", value: updated });
  }

  return pieces;
}

function renderMeta(metaEl, n) {
  if (!metaEl) return;

  metaEl.innerHTML = "";
  const pieces = formatMetaPieces(n);

  pieces.forEach((p, idx) => {
    const span = document.createElement("span");
    span.className = "meta-item";
    span.textContent = p.value;
    metaEl.appendChild(span);

    if (idx < pieces.length - 1) {
      const dot = document.createElement("span");
      dot.className = "meta-dot";
      dot.textContent = "•";
      metaEl.appendChild(dot);
    }
  });
}

function ensureTrustBox() {
  // En tu HTML nuevo ya existe; si no existe, lo creamos igual
  let trust = document.getElementById("newsTrust");
  if (trust) return trust;

  const metaEl = pick("#newsMeta", "#articleMeta");
  trust = document.createElement("div");
  trust.id = "newsTrust";
  if (metaEl && metaEl.parentElement) metaEl.insertAdjacentElement("afterend", trust);
  return trust;
}

function pickPoster(news) {
  const raw = news?.thumbnail || news?.poster || news?.imagen || "assets/img/choloFinoLogo.png";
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

    const md = document.querySelector('meta[name="description"]');
    if (md) md.setAttribute("content", desc);
  } catch {}
}

function detectVideoLabel(videoUrl = "") {
  const v = String(videoUrl || "").toLowerCase();
  if (!v) return "";
  if (v.includes("tiktok.com")) return "TikTok";
  if (v.includes("youtu.be") || v.includes("youtube.com")) return "YouTube";
  return "Video";
}

function renderMedia(host, news) {
  if (!host) return;

  const videoUrl = String(news?.video || "").trim();
  const poster = pickPoster(news);

  host.innerHTML = "";
  host.classList.remove("is-image");

  if (videoUrl) {
    // ✅ si es archivo, render directo como <video>
    if (/\.(mp4|webm|ogg)(\?.*)?$/i.test(videoUrl)) {
      const mime = videoUrl.toLowerCase().includes(".webm")
        ? "video/webm"
        : videoUrl.toLowerCase().includes(".ogg")
        ? "video/ogg"
        : "video/mp4";

      host.innerHTML = `
        <video controls preload="metadata" style="width:100%;border-radius:18px;background:#000;">
          <source src="${escapeHtml(videoUrl)}" type="${mime}">
          Tu navegador no soporta video.
        </video>
      `;
      return;
    }

    const media = detectMedia(videoUrl, news?.tiktokId);
    renderEmbedGate(host, media, { title: news?.titulo || "Video", poster });
    return;
  }

  // sin video -> imagen
  host.classList.add("is-image");
  const img = document.createElement("img");
  img.src = poster;
  img.alt = news?.titulo || "Noticia";
  img.loading = "eager";
  img.decoding = "async";
  img.onerror = () => (img.src = "assets/img/choloFinoLogo.png");
  host.appendChild(img);
}

function renderBreadcrumbs(el, news) {
  if (!el) return;

  const cat = String(news?.categoria || "").trim();
  const catLower = cat.toLowerCase();

  const map = {
    "actualidad": "actualidad.html",
    "política": "politica.html",
    "politica": "politica.html",
    "negocios": "negocios.html",
    "deportes": "deportes.html",
    "cultura": "cultura.html",
  };

  const sectionHref = map[catLower] || "index.html";
  const sectionLabel = cat || "Portada";

  el.innerHTML = `
    <a href="index.html">Inicio</a>
    <span class="crumb-sep">›</span>
    <a href="${escapeHtml(sectionHref)}">${escapeHtml(sectionLabel)}</a>
    <span class="crumb-sep">›</span>
    <span aria-current="page">${escapeHtml(String(news?.titulo || "Noticia"))}</span>
  `;
}

function setTopKicker(news) {
  const kicker = document.getElementById("articleKicker");
  if (!kicker) return;

  const cat = String(news?.categoria || "Noticia").trim();
  const zone = String(news?.zona || "Ecuador").trim();

  kicker.textContent = `${cat} • ${zone}`;
}

function setLastUpdateTopbar(news) {
  const el = document.getElementById("lastUpdate");
  if (!el) return;

  const iso = bestDateISO(news);
  el.textContent = iso ? formatDate(iso) : "hoy";
}

function setJsonLd(news, posterUrl) {
  try {
    const ld = document.getElementById("ldArticle");
    if (!ld) return;

    const url = new URL(location.href).toString();
    const publishedISO = String(news?.fechaISO || "").trim();
    const updatedISO = String(news?.actualizadoISO || "").trim();

    const data = {
      "@context": "https://schema.org",
      "@type": "NewsArticle",
      "mainEntityOfPage": url,
      "headline": String(news?.titulo || "Noticia").trim(),
      "description": String(news?.resumen || "").trim() || String(news?.contenido || "").trim().slice(0, 160),
      "image": [posterUrl],
      "datePublished": publishedISO || undefined,
      "dateModified": updatedISO || publishedISO || undefined,
      "author": news?.autor ? [{ "@type": "Person", "name": String(news.autor).trim() }] : undefined,
      "publisher": {
        "@type": "Organization",
        "name": "Cholofino Noticias",
        "logo": {
          "@type": "ImageObject",
          "url": "assets/img/choloFinoLogo.png"
        }
      }
    };

    // limpia undefined
    ld.textContent = JSON.stringify(data, (_k, v) => (v === undefined ? undefined : v));
  } catch {}
}

function setupShareActions(news) {
  const shareBtn = document.getElementById("shareBtn");
  const copyBtn = document.getElementById("copyBtn");
  const printBtn = document.getElementById("printBtn");

  const title = String(news?.titulo || "Cholofino").trim();
  const text = String(news?.resumen || "").trim();
  const url = new URL(location.href).toString();

  if (printBtn) {
    printBtn.addEventListener("click", () => window.print());
  }

  if (copyBtn) {
    copyBtn.addEventListener("click", async () => {
      const original = copyBtn.textContent;
      try {
        await navigator.clipboard.writeText(url);
        copyBtn.textContent = "Copiado";
      } catch {
        // fallback
        const tmp = document.createElement("textarea");
        tmp.value = url;
        document.body.appendChild(tmp);
        tmp.select();
        document.execCommand("copy");
        tmp.remove();
        copyBtn.textContent = "Copiado";
      } finally {
        setTimeout(() => (copyBtn.textContent = original), 1200);
      }
    });
  }

  if (shareBtn) {
    const canShare = !!navigator.share;
    if (!canShare) {
      // Si no hay Web Share API, el botón sigue sirviendo como “copiar”
      shareBtn.addEventListener("click", async () => {
        if (copyBtn) copyBtn.click();
      });
      return;
    }

    shareBtn.addEventListener("click", async () => {
      try {
        await navigator.share({ title, text, url });
      } catch {
        // si cancela, no pasa nada
      }
    });
  }
}

function renderNotFound() {
  const titleEl = pick("#newsTitle", "#articleTitle");
  const metaEl = pick("#newsMeta", "#articleMeta");
  const textEl = pick("#newsText", "#articleText", "#newsContent");
  const leadEl = pick("#newsLead");

  if (titleEl) titleEl.textContent = "Noticia no encontrada";
  if (leadEl) leadEl.textContent = "";
  if (metaEl) metaEl.textContent = "";
  if (textEl) {
    textEl.textContent =
      "No se pudo encontrar la noticia. Vuelve a la portada y prueba otra vez.";
  }
}

function renderMediaCaption(news) {
  const cap = document.getElementById("newsMediaCaption");
  if (!cap) return;

  const v = String(news?.video || "").trim();
  if (!v) {
    cap.textContent = "";
    return;
  }

  const label = detectVideoLabel(v);
  cap.textContent = `Contenido multimedia: ${label}`;
}

function setReadingTime(news) {
  const el = document.getElementById("readingTime");
  if (!el) return;

  const combined = `${news?.resumen || ""}\n\n${news?.contenido || ""}`.trim();
  el.textContent = combined ? estimateReadingTime(combined) : "";
}

async function renderRelatedAndPager(currentNews) {
  const relEl = document.getElementById("newsRelated");
  const prevA = document.getElementById("prevArticle");
  const nextA = document.getElementById("nextArticle");
  const prevT = document.getElementById("prevTitle");
  const nextT = document.getElementById("nextTitle");

  if (!relEl && !prevA && !nextA) return;

  let feed = [];
  try {
    feed = await loadNews();
  } catch {
    // si falla, no rompemos la página
    return;
  }

  const id = String(currentNews?.id || "").trim();
  const cat = String(currentNews?.categoria || "").trim();
  const zone = String(currentNews?.zona || "").trim();

  // 1) Primero intenta mismas categoría, 2) luego misma zona, 3) sino lo más reciente
  let pool = feed.filter((n) => String(n?.id || "") !== id);

  const sameCat = cat ? pool.filter((n) => String(n?.categoria || "").trim() === cat) : [];
  const sameZone = zone ? pool.filter((n) => String(n?.zona || "").trim() === zone) : [];

  const basis = sameCat.length >= 3 ? sameCat : (sameZone.length >= 3 ? sameZone : pool);

  // Relacionadas
  if (relEl) {
    const take = basis.slice(0, 6);
    if (take.length === 0) {
      relEl.innerHTML = `<div style="color:var(--muted);font-weight:750;">No hay más noticias para mostrar.</div>`;
    } else {
      relEl.innerHTML = take.map((n) => {
        const href = `noticia.html?id=${encodeURIComponent(String(n.id))}`;
        const meta = [n.zona, n.categoria, n.fechaISO ? formatDate(n.fechaISO) : ""].filter(Boolean).join(" • ");
        return `
          <a class="related-item" href="${escapeHtml(href)}">
            <div class="related-title">${escapeHtml(String(n.titulo || ""))}</div>
            <div class="related-meta">${escapeHtml(meta)}</div>
          </a>
        `;
      }).join("");
    }
  }

  // Pager (basado en basis + la noticia actual si está en feed)
  const seq = [currentNews, ...basis].filter(Boolean);

  // orden por fecha desc (usa __ts si existe, sino fechaISO)
  seq.sort((a, b) => {
    const at = a?.__ts || Date.parse(a?.fechaISO || "") || 0;
    const bt = b?.__ts || Date.parse(b?.fechaISO || "") || 0;
    return bt - at;
  });

  const idx = seq.findIndex((n) => String(n?.id || "") === id);

  const prev = idx >= 0 ? seq[idx + 1] : null; // más vieja
  const next = idx > 0 ? seq[idx - 1] : null;  // más nueva

  function setPagerLink(a, tEl, item, labelWhenEmpty) {
    if (!a) return;

    if (!item) {
      a.setAttribute("aria-disabled", "true");
      a.setAttribute("href", "#");
      if (tEl) tEl.textContent = labelWhenEmpty;
      return;
    }

    a.removeAttribute("aria-disabled");
    a.setAttribute("href", `noticia.html?id=${encodeURIComponent(String(item.id))}`);
    if (tEl) tEl.textContent = String(item.titulo || "Noticia");
  }

  setPagerLink(prevA, prevT, prev, "No disponible");
  setPagerLink(nextA, nextT, next, "No disponible");
}

// ---------- main ----------
(async function main() {
  setActiveNav();

  // ✅ no duplicar init (articlePage.js ya lo haría si lo cargas en otro lado)
  if (!window.__CF_BOOTSTRAPPED__) {
    initTheme();
    initReadMode();
    initScrollTop();
    window.__CF_BOOTSTRAPPED__ = true;
  }

  const titleEl = pick("#newsTitle", "#articleTitle");
  const metaEl = pick("#newsMeta", "#articleMeta");
  const textEl = pick("#newsText", "#articleText", "#newsContent");
  const leadEl = pick("#newsLead");
  const mediaHost = pick("#newsMediaHost", "#articleMediaHost", '[data-role="media-host"]');
  const bcEl = document.getElementById("breadcrumbs");

  try {
    const id = getQueryId();
    const news = await loadById(id);

    if (!news) return renderNotFound();

    // Title
    document.title = `${news.titulo || "Noticia"} — Cholofino`;
    if (titleEl) titleEl.textContent = news.titulo || "";

    // Lead
    if (leadEl) leadEl.textContent = String(news.resumen || "").trim();

    // Meta + topbar + kicker
    renderMeta(metaEl, news);
    setTopKicker(news);
    setLastUpdateTopbar(news);

    // Breadcrumbs
    renderBreadcrumbs(bcEl, news);

    // Body (párrafos reales)
    if (textEl) {
      const html = contentToHtml(news.contenido || "");
      if (html) textEl.innerHTML = html;
      else textEl.textContent = "";
    }

    // Trust
    const trustBox = ensureTrustBox();
    if (trustBox) renderTrustBlock(trustBox, news);

    // Social meta + JSON-LD
    const poster = pickPoster(news);
    setSocialMeta(news, poster);
    setJsonLd(news, poster);

    // Media
    renderMedia(mediaHost, news);
    renderMediaCaption(news);

    // Acciones
    setReadingTime(news);
    setupShareActions(news);

    // Dataset para otras features (si lo usas)
    try {
      document.body.dataset.category = String(news.categoria || "Portada").trim() || "Portada";
    } catch {}

    // Relacionadas + pager
    await renderRelatedAndPager(news);

  } catch (e) {
    console.error("[noticia.js] error:", e);
    renderNotFound();
  }
})();
