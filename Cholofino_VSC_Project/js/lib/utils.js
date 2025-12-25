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

export function buildArticleUrl(id, { articlePage = "noticia.html", urlParam = "n" } = {}) {
  const key = String(id || "").trim();
  try {
    const u = new URL(articlePage, location.href);
    if (key) {
      u.searchParams.set(urlParam, key);
      u.searchParams.set("id", key);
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
      u.searchParams.set("id", key);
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
