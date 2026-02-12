// js/noticia.js
import { formatDate } from "./core/date.js";
import { detectMedia } from "./core/media.js";
import { renderEmbedGate } from "./core/embedGate.js";
import { renderTrustBlock } from "./core/trust.js";
import { loadById, loadNews } from "./data/newsService.js";
import { initTheme } from "./features/theme.js";
import { initReadMode } from "./features/readMode.js";
import { initScrollTop } from "./features/scrollTop.js";
import { safeUrl, safeId } from "./core/dom.js";
import { toast } from "./lib/toast.js";
import {
  setActiveNav,
  getQueryId,
  buildCanonicalArticleUrl,
  buildShareText,
  shareOrCopy,
  getCanonicalIdFromLocation,
  copyTextToClipboard,
} from "./lib/utils.js";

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

function clearEl(el) {
  if (!el) return;
  while (el.firstChild) el.removeChild(el.firstChild);
}

function estimateReadingTime(text) {
  const t = String(text || "").trim();
  if (!t) return "";
  const words = t.split(/\s+/).filter(Boolean).length;
  const minutes = Math.max(1, Math.round(words / 200)); // ~200 wpm
  return `${minutes} min de lectura`;
}

/**
 * ✅ Render seguro del cuerpo SIN depender de innerHTML.
 * Mantiene párrafos y saltos dentro de párrafo con <br>, usando nodos.
 */
function renderContentSafe(container, text) {
  if (!container) return;

  clearEl(container);

  const raw = String(text || "").trim();
  if (!raw) return;

  // Divide por párrafos reales (líneas en blanco)
  const blocks = raw
    .split(/\n{2,}/g)
    .map((p) => p.trim())
    .filter(Boolean);

  blocks.forEach((p) => {
    const pEl = document.createElement("p");

    // respeta saltos dentro de un párrafo con <br>
    const lines = p.split(/\n/g);
    lines.forEach((line, idx) => {
      if (idx > 0) pEl.appendChild(document.createElement("br"));
      pEl.appendChild(document.createTextNode(line));
    });

    container.appendChild(pEl);
  });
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

  clearEl(metaEl);
  const pieces = formatMetaPieces(n);

  pieces.forEach((p, idx) => {
    const span = document.createElement("span");
    span.className = "meta-item";
    span.textContent = String(p.value ?? "");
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

function pickSeoPoster(news) {
  // 1. Imagen específica de la noticia
  const raw =
    news?.thumbnail ||
    news?.poster ||
    news?.imagen;

  if (raw) {
    return safeUrl(String(raw).trim().replace(/\\/g, "/"), { allowRelative: true });
  }

  // 2. Fallback SEO: "Carátula Fantasma" (SEO Cover)
  // Esta es la imagen 1200x675 que Google Discover AMA.
  return "assets/img/seo_cover.webp";
}

function pickUiPoster(news) {
  // Solo devuelve imagen si REALMENTE existe en la noticia.
  // Si no, devuelve null (para no ensuciar la UI).
  const raw =
    news?.thumbnail ||
    news?.poster ||
    news?.imagen;

  if (raw) {
    return safeUrl(String(raw).trim().replace(/\\/g, "/"), { allowRelative: true });
  }
  return null;
}

function setSocialMeta(news, posterUrl) {
  try {
    const canonicalUrl = buildCanonicalArticleUrl(String(news?.id || "").trim());

    const canonical = document.querySelector('link[rel="canonical"]');
    if (canonical) canonical.setAttribute("href", canonicalUrl);

    const ogUrl = document.querySelector('meta[property="og:url"]');
    if (ogUrl) ogUrl.setAttribute("content", canonicalUrl);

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
  } catch { }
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

  const videoUrlRaw = String(news?.video || "").trim();
  const uiPoster = pickUiPoster(news); // ✅ SOLO imagen real o logo, NUNCA el Ghost Cover

  clearEl(host);
  host.classList.remove("is-image");

  if (videoUrlRaw) {
    const videoUrl = safeUrl(videoUrlRaw, { allowRelative: true });

    // ✅ HARDEN: si URL es inválida, NO intentes embed; cae a imagen
    if (videoUrl) {
      // ✅ si es archivo, render directo como <video> (SIN innerHTML)
      if (/\.(mp4|webm|ogg)(\?.*)?$/i.test(videoUrl)) {
        const mime = videoUrl.toLowerCase().includes(".webm")
          ? "video/webm"
          : videoUrl.toLowerCase().includes(".ogg")
            ? "video/ogg"
            : "video/mp4";

        const video = document.createElement("video");
        video.controls = true;
        video.preload = "metadata";
        video.style.width = "100%";
        video.style.borderRadius = "18px";
        video.style.background = "#000";

        const source = document.createElement("source");
        source.src = videoUrl;
        source.type = mime;

        video.appendChild(source);
        video.appendChild(document.createTextNode("Tu navegador no soporta video."));
        host.appendChild(video);
        return;
      }

      // embeds (esto vive en embedGate; host está dedicado)
      const media = detectMedia(videoUrlRaw, news?.tiktokId);
      renderEmbedGate(host, media, { title: news?.titulo || "Video", poster: uiPoster || "assets/img/choloFinoLogo.webp" });
      return;
    }
    // si videoUrl es "", continúa al fallback de imagen
  }

  // sin video -> imagen (SOLO SI EXISTE UI POSTER)
  if (uiPoster) {
    host.classList.add("is-image");
    const img = document.createElement("img");
    img.src = uiPoster;
    img.alt = news?.titulo || "Noticia";
    img.loading = "eager";
    img.decoding = "async";
    img.onerror = () => (img.src = "assets/img/choloFinoLogo.webp");
    host.appendChild(img);
  } else {
    // Si no hay video ni imagen real, NO renderizamos nada en el body (limpio)
    // Opcional: Podríamos poner el logo pequeño si quisiéramos, pero el usuario pidió limpio.
    host.style.display = 'none';
  }
}

function renderBreadcrumbs(el, news) {
  if (!el) return;

  const cat = String(news?.categoria || "").trim();
  const catLower = cat.toLowerCase();

  const map = {
    actualidad: "actualidad.html",
    política: "politica.html",
    politica: "politica.html",
    negocios: "negocios.html",
    deportes: "deportes.html",
    cultura: "cultura.html",
  };

  const sectionHref = map[catLower] || "index.html";
  const sectionLabel = cat || "Portada";

  clearEl(el);

  const aHome = document.createElement("a");
  aHome.href = "index.html";
  aHome.textContent = "Inicio";

  const sep1 = document.createElement("span");
  sep1.className = "crumb-sep";
  sep1.textContent = "›";

  const aSection = document.createElement("a");
  aSection.href = sectionHref;
  aSection.textContent = sectionLabel;

  const sep2 = document.createElement("span");
  sep2.className = "crumb-sep";
  sep2.textContent = "›";

  const current = document.createElement("span");
  current.setAttribute("aria-current", "page");
  current.textContent = String(news?.titulo || "Noticia");

  el.appendChild(aHome);
  el.appendChild(sep1);
  el.appendChild(aSection);
  el.appendChild(sep2);
  el.appendChild(current);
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
      mainEntityOfPage: url,
      headline: String(news?.titulo || "Noticia").trim(),
      description:
        String(news?.resumen || "").trim() ||
        String(news?.contenido || "").trim().slice(0, 160),
      image: [posterUrl],
      datePublished: publishedISO || undefined,
      dateModified: updatedISO || publishedISO || undefined,
      author: {
        "@type": "Organization",
        "name": "Cholofino Noticias",
        "url": "https://cholofino.netlify.app"
      },
      publisher: {
        "@type": "Organization",
        name: "Cholofino Noticias",
        logo: {
          "@type": "ImageObject",
          url: "assets/img/choloFinoLogo.webp",
        },
      },
    };

    ld.textContent = JSON.stringify(data, (_k, v) => (v === undefined ? undefined : v));
  } catch { }
}

function setupShareActions(news) {
  const shareBtn = document.getElementById("shareBtn");
  const copyBtn = document.getElementById("copyBtn");
  const printBtn = document.getElementById("printBtn");

  const title = String(news?.titulo || "Cholofino").trim();
  const id = String(news?.id || getCanonicalIdFromLocation() || "").trim();

  // ✅ URL canónica real
  const canonicalUrl = buildCanonicalArticleUrl(id);

  // ✅ fija canonical/meta URL a canónica (no al location.href)
  try {
    const canonical = document.querySelector('link[rel="canonical"]');
    if (canonical) canonical.setAttribute("href", canonicalUrl);

    const ogUrl = document.querySelector('meta[property="og:url"]');
    if (ogUrl) ogUrl.setAttribute("content", canonicalUrl);
  } catch { }

  // ✅ copy final requerido
  const summary =
    String(news?.resumen || "").trim() || String(news?.contenido || "").trim();

  const finalText = buildShareText({
    title,
    summary,
    url: canonicalUrl,
    sourceLabel: "Fuente: Cholofino Noticias",
    maxSummaryChars: 220,
  });

  if (printBtn) {
    printBtn.addEventListener("click", () => window.print());
  }

  if (copyBtn) {
    copyBtn.addEventListener("click", async () => {
      const original = copyBtn.textContent;

      const ok = await copyTextToClipboard(finalText);

      toast?.(ok ? "Copiado (texto + link)" : "No se pudo copiar");

      copyBtn.textContent = ok ? "Copiado" : "Error";
      setTimeout(() => (copyBtn.textContent = original), 1200);
    });
  }

  if (shareBtn) {
    shareBtn.addEventListener("click", async () => {
      const r = await shareOrCopy(
        { title, url: canonicalUrl, text: finalText },
        {
          onShared: () => toast?.("Compartido"),
          onCopied: () => toast?.("Copiado"),
          onError: () => toast?.("No se pudo compartir"),
        }
      );

      // Si no pudo share y copió, igual está bien (cumple fallback)
      if (!r.ok) {
        // feedback adicional opcional
      }
    });
  }
}

function setupStickyShare(news) {
  const bar = document.getElementById("stickyShare");
  if (!bar) return;

  // 1. Scroll Visibility
  const onScroll = () => {
    // Show earlier (100px) so user sees it faster
    if (window.scrollY > 100) {
      bar.classList.add("is-visible");
    } else {
      bar.classList.remove("is-visible");
    }
  };
  window.addEventListener("scroll", onScroll, { passive: true });

  // 2. Global Share Handler (bind to window for HTML onclicks)
  const title = String(news?.titulo || "Cholofino").trim();
  const id = String(news?.id || getCanonicalIdFromLocation() || "").trim();
  const url = buildCanonicalArticleUrl(id);

  window._share = (platform) => {
    // Generar texto inteligente (Título + Resumen + Link)
    const smartText = buildShareText({
      title: title,
      summary: news?.bajada || news?.noticia || "", // Usa bajada o cuerpo
      url: url,
      maxSummaryChars: 180 // Corto para WhatsApp
    });

    const simpleText = `📰 ${title}`; // Fallback corto para Twitter

    let shareUrl = "";

    switch (platform) {
      case 'wa':
        // WhatsApp: Texto completo (Tít + Resumen + Link)
        // Nota: WhatsApp web a veces solo toma el texto, en móvil toma todo.
        shareUrl = `https://api.whatsapp.com/send?text=${encodeURIComponent(smartText)}`;
        break;
      case 'x':
      case 'twitter':
        // Twitter: Título corto + Link (para no pasarse de caracteres)
        shareUrl = `https://twitter.com/intent/tweet?text=${encodeURIComponent(simpleText)}&url=${encodeURIComponent(url)}`;
        break;
      case 'fb':
        shareUrl = `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`;
        break;
      case 'copy':
        // Copiar: Texto inteligente completo
        copyTextToClipboard(smartText).then(ok => {
          if (window.toast) window.toast(ok ? "Enlace con resumen copiado" : "Error al copiar");
          else alert("Copiado");
        });
        return;
    }

    if (shareUrl) {
      window.open(shareUrl, '_blank', 'width=550,height=450,noopener,noreferrer');
    }
  };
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
    return; // no rompemos la página
  }

  const id = String(currentNews?.id || "").trim();
  const cat = String(currentNews?.categoria || "").trim();
  const zone = String(currentNews?.zona || "").trim();

  // 1) mismas categoría, 2) misma zona, 3) sino lo más reciente
  const pool = feed.filter((n) => String(n?.id || "") !== id);

  const sameCat = cat
    ? pool.filter((n) => String(n?.categoria || "").trim() === cat)
    : [];
  const sameZone = zone
    ? pool.filter((n) => String(n?.zona || "").trim() === zone)
    : [];

  const basis =
    sameCat.length >= 3 ? sameCat : sameZone.length >= 3 ? sameZone : pool;

  // ✅ HARDEN opcional: ordena basis por fecha antes de tomar 6 (evita “aleatorio”)
  basis.sort((a, b) => {
    const at = a?.__ts || Date.parse(a?.fechaISO || "") || 0;
    const bt = b?.__ts || Date.parse(b?.fechaISO || "") || 0;
    return bt - at;
  });

  // Relacionadas (SIN innerHTML)
  if (relEl) {
    clearEl(relEl);

    const take = basis.slice(0, 6);

    if (take.length === 0) {
      const div = document.createElement("div");
      div.style.color = "var(--muted)";
      div.style.fontWeight = "750";
      div.textContent = "No hay más noticias para mostrar.";
      relEl.appendChild(div);
    } else {
      take.forEach((n) => {
        const cleanId = safeId(n?.id);
        if (!cleanId) return; // no renderizar esa relacionada

        const href = `noticia.html?n=${encodeURIComponent(cleanId)}`;

        const meta = [
          String(n?.zona || "").trim(),
          String(n?.categoria || "").trim(),
          n?.fechaISO ? formatDate(n.fechaISO) : "",
        ]
          .filter(Boolean)
          .join(" • ");

        const a = document.createElement("a");
        a.className = "related-item";
        a.href = href;

        const t = document.createElement("div");
        t.className = "related-title";
        t.textContent = String(n?.titulo || "");

        const m = document.createElement("div");
        m.className = "related-meta";
        m.textContent = meta;

        a.appendChild(t);
        a.appendChild(m);
        relEl.appendChild(a);
      });
    }
  }

  // Pager
  const seq = [currentNews, ...basis].filter(Boolean);

  // (basis ya está ordenado; esto mantiene consistencia por seguridad)
  seq.sort((a, b) => {
    const at = a?.__ts || Date.parse(a?.fechaISO || "") || 0;
    const bt = b?.__ts || Date.parse(b?.fechaISO || "") || 0;
    return bt - at;
  });

  const idx = seq.findIndex((n) => String(n?.id || "") === id);
  const prev = idx >= 0 ? seq[idx + 1] : null; // más vieja
  const next = idx > 0 ? seq[idx - 1] : null; // más nueva

  function setPagerLink(a, tEl, item, labelWhenEmpty) {
    if (!a) return;

    if (!item) {
      a.setAttribute("aria-disabled", "true");
      a.setAttribute("href", "#");
      if (tEl) tEl.textContent = labelWhenEmpty;
      return;
    }

    const cleanId = safeId(item?.id) || String(item?.id || "");
    a.removeAttribute("aria-disabled");
    a.setAttribute("href", `noticia.html?n=${encodeURIComponent(cleanId)}`);
    if (tEl) tEl.textContent = String(item?.titulo || "Noticia");
  }

  setPagerLink(prevA, prevT, prev, "No disponible");
  setPagerLink(nextA, nextT, next, "No disponible");
}

// ---------- main ----------
(async function main() {
  setActiveNav();

  // ✅ no duplicar init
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

    // ✅ Body (SIN innerHTML)
    if (textEl) {
      renderContentSafe(textEl, news.contenido || "");
    }

    // Trust
    const trustBox = ensureTrustBox();
    if (trustBox) renderTrustBlock(trustBox, news);

    // Social meta + JSON-LD
    const poster = pickSeoPoster(news);
    setSocialMeta(news, poster);
    setJsonLd(news, poster);

    // Media
    renderMedia(mediaHost, news);
    renderMediaCaption(news);

    // Acciones
    setReadingTime(news);
    setupShareActions(news);
    setupStickyShare(news);

    // Dataset
    try {
      document.body.dataset.category =
        String(news.categoria || "Portada").trim() || "Portada";
    } catch { }

    // Relacionadas + pager
    await renderRelatedAndPager(news);
  } catch (e) {
    console.error("[noticia.js] error:", e);
    renderNotFound();
  }
})();
