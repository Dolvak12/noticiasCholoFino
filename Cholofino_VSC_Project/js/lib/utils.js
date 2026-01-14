// js/lib/utils.js
// Utilidades comunes (URL, rutas, navegación) — sin dependencias.

export function getFileNameFromPath(pathname = "") {
  const file = String(pathname || "")
    .split("?")[0]
    .split("#")[0]
    .split("/")
    .pop();
  return (file || "index.html").toLowerCase();
}

export function isHomePage() {
  const file = getFileNameFromPath(location.pathname);
  return file === "index.html" || file === "";
}

export function getQueryParam(...names) {
  try {
    const u = new URL(location.href);
    for (const n of names) {
      const v = u.searchParams.get(n);
      if (v) return v;
    }
  } catch {}
  return "";
}

export function getQueryId() {
  return getQueryParam("n", "id");
}

export function buildArticleUrl(
  id,
  { articlePage = "noticia.html", urlParam = "n" } = {}
) {
  const key = String(id || "").trim();
  try {
    const u = new URL(articlePage, location.href);
    if (key) {
      u.searchParams.set(urlParam, key);
      u.searchParams.delete("id");
    }
    return u.toString();
  } catch {
    return location.href;
  }
}

export function setUrlId(id, { urlParam = "n" } = {}) {
  try {
    const u = new URL(location.href);
    const key = String(id || "").trim();
    if (key) {
      u.searchParams.set(urlParam, key);
      u.searchParams.delete("id");
    }
    history.replaceState({}, "", u.toString());
  } catch {}
}

export function clearUrlId({ urlParam = "n" } = {}) {
  try {
    const u = new URL(location.href);
    u.searchParams.delete(urlParam);
    u.searchParams.delete("id");
    history.replaceState({}, "", u.toString());
  } catch {}
}

export function setActiveNav() {
  const links = document.querySelectorAll(".navbar a[href]");
  const here = location.pathname.split("/").pop() || "index.html";

  links.forEach((a) => {
    const href = (a.getAttribute("href") || "").split("/").pop();
    if (!href) return;
    a.classList.toggle("active", href === here);
  });
}

export function safeOpenExternal(url) {
  const s = String(url || "").trim();
  if (!s) return;
  try {
    window.open(s, "_blank", "noopener,noreferrer");
  } catch {
    location.href = s;
  }
}

export function clamp(n, min, max) {
  const x = Number(n);
  if (!Number.isFinite(x)) return min;
  return Math.min(Math.max(x, min), max);
}

export function debounce(fn, wait = 200) {
  let t = null;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), wait);
  };
}

// ================================
// Share helpers (C: consistente)
// ================================

// ✅ Recomendado como marca editorial
export const CHOLOFINE_SOURCE = "Fuente: Cholofino Noticias";

export function buildCanonicalArticleUrl(
  id,
  { articlePage = "noticia.html", urlParam = "n" } = {}
) {
  const key = String(id || "").trim();
  try {
    const u = new URL(articlePage, location.href);
    if (key) u.searchParams.set(urlParam, key);
    // ✅ Canonical: SOLO "n" (no duplicar id)
    u.searchParams.delete("id");
    return u.toString();
  } catch {
    return location.href;
  }
}

export function getCanonicalIdFromLocation({ urlParam = "n" } = {}) {
  // usa getQueryId() si quieres, pero aquí lo hacemos explícito
  try {
    const u = new URL(location.href);
    return (u.searchParams.get(urlParam) || u.searchParams.get("id") || "").trim();
  } catch {
    return "";
  }
}

// Limpia espacios y saltos excesivos para que WhatsApp/Telegram pegue bonito
function normalizeShareLineBreaks(s = "") {
  return String(s || "")
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// Recorta sin cortar palabras (si es posible)
function truncateSmart(text = "", max = 220) {
  const s = String(text || "").trim();
  if (!s) return "";
  if (!Number.isFinite(max) || max <= 0) return s;

  if (s.length <= max) return s;

  const cut = s.slice(0, max).trim();
  // intenta cortar por última separación “natural”
  const lastBreak = Math.max(
    cut.lastIndexOf(" "),
    cut.lastIndexOf("."),
    cut.lastIndexOf(","),
    cut.lastIndexOf(";"),
    cut.lastIndexOf(":")
  );

  const base =
    lastBreak > Math.floor(max * 0.65) ? cut.slice(0, lastBreak).trim() : cut;
  return `${base}…`;
}

// ✅ Opción 2A: Copiar para pegar con info
// Formato final:
//
// Título
//
// Resumen recortado…
//
// Fuente: Cholofino Noticias
// URL
//
export function buildShareText({
  title = "",
  summary = "",
  url = "",
  sourceLabel = CHOLOFINE_SOURCE,
  maxSummaryChars = 220,
} = {}) {
  const t = String(title || "").trim();
  const u = String(url || "").trim();

  // resumen puede venir de news.resumen o fallback (contenido)
  const rawSummary = normalizeShareLineBreaks(summary);
  const s = truncateSmart(rawSummary, maxSummaryChars);

  const parts = [];
  if (t) parts.push(t);

  // línea en blanco entre título y resumen (estilo editorial)
  if (s) parts.push("", s);

  if (sourceLabel) parts.push("", String(sourceLabel).trim());
  if (u) parts.push(u);

  return parts.filter((x) => x !== null && x !== undefined).join("\n");
}

export async function copyTextToClipboard(text) {
  const value = String(text || "");
  if (!value) return false;

  // Clipboard API
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {}

  // Fallback execCommand
  try {
    const tmp = document.createElement("textarea");
    tmp.value = value;
    tmp.setAttribute("readonly", "");
    tmp.style.position = "fixed";
    tmp.style.top = "-9999px";
    document.body.appendChild(tmp);
    tmp.select();
    const ok = document.execCommand("copy");
    tmp.remove();
    return !!ok;
  } catch {
    return false;
  }
}

export async function shareOrCopy(
  { title, url, text },
  { onShared, onCopied, onError } = {}
) {
  const t = String(title || "").trim();
  const u = String(url || "").trim();
  const finalText = String(text || "").trim();

  // ✅ Web Share si existe
    if (navigator.share) {
    try {
      await navigator.share({ title: t, text: finalText, url: u });
      onShared?.();
      return { ok: true, via: "share" };
    } catch (e) {
      if (e?.name === "AbortError") {
        // usuario canceló: no es error
        return { ok: true, via: "share-cancel" };
      }
    }
  }


  // ✅ fallback: copiar el LINK canónico (no el texto)
  const copied = await copyTextToClipboard(u || finalText);
  if (copied) {
    onCopied?.();
    return { ok: true, via: "copy" };
  }

  onError?.();
  return { ok: false, via: "none" };
}
