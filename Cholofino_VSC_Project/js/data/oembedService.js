// js/data/oembedService.js

const CACHE_PREFIX = "cholo:oembed:v1:";
const TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 días

function cacheKey(videoUrl) {
  const u = String(videoUrl || "").trim();
  return CACHE_PREFIX + encodeURIComponent(u).slice(0, 500);
}

function readCache(videoUrl) {
  try {
    const raw = localStorage.getItem(cacheKey(videoUrl));
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data || !data.t || !data.v) return null;
    if (Date.now() - data.t > TTL_MS) return null;
    return data.v;
  } catch {
    return null;
  }
}

function writeCache(videoUrl, value) {
  try {
    localStorage.setItem(cacheKey(videoUrl), JSON.stringify({ t: Date.now(), v: value }));
  } catch {}
}

async function fetchJson(url, timeoutMs = 9000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);

  try {
    const res = await fetch(url, { signal: ctrl.signal, credentials: "omit" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

function isYouTube(u = "") {
  const s = String(u).toLowerCase();
  return s.includes("youtube.com") || s.includes("youtu.be");
}

function isTikTok(u = "") {
  const s = String(u).toLowerCase();
  return s.includes("tiktok.com") || s.includes("vm.tiktok.com");
}

function youtubeId(url = "") {
  const s = String(url || "").trim();
  if (!s) return "";
  try {
    const u = new URL(s);
    if (u.hostname.includes("youtu.be")) {
      const id = u.pathname.split("/").filter(Boolean)[0] || "";
      return id;
    }
    if (u.hostname.includes("youtube.com")) return u.searchParams.get("v") || "";
  } catch {}
  const m = s.match(/(?:v=|\/embed\/|youtu\.be\/)([a-zA-Z0-9_-]{6,})/);
  return m?.[1] || "";
}

function youtubeThumb(url = "") {
  const id = youtubeId(url);
  if (!id) return "";
  // thumbnail estable de YouTube (no es asset tuyo)
  return `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
}

function tiktokOEmbedUrl(videoUrl) {
  return `https://www.tiktok.com/oembed?url=${encodeURIComponent(videoUrl)}`;
}

function youtubeOEmbedUrl(videoUrl) {
  // ejemplo típico de oEmbed para YouTube
  return `https://www.youtube.com/oembed?url=${encodeURIComponent(videoUrl)}&format=json`;
}

/**
 * Devuelve un objeto oEmbed (cuando se pueda).
 * Nota: YouTube lo resolvemos con thumbnail directo, y oEmbed solo si quieres más data.
 */
export async function getOEmbed(videoUrl) {
  const u = String(videoUrl || "").trim();
  if (!u) return null;

  const cached = readCache(u);
  if (cached) return cached;

  // YouTube: con thumbnail directo ya estás; igual intentamos oEmbed por si quieres html/title
  if (isYouTube(u)) {
    try {
      const data = await fetchJson(youtubeOEmbedUrl(u));
      // si no trae thumbnail_url, usamos el calculado
      if (!data.thumbnail_url) data.thumbnail_url = youtubeThumb(u);
      writeCache(u, data);
      return data;
    } catch {
      const fallback = { provider_name: "YouTube", thumbnail_url: youtubeThumb(u) };
      writeCache(u, fallback);
      return fallback;
    }
  }

  // TikTok: aquí sí dependemos del oEmbed para thumbnail_url
  if (isTikTok(u)) {
    try {
      const data = await fetchJson(tiktokOEmbedUrl(u));
      writeCache(u, data);
      return data;
    } catch {
      return null;
    }
  }

  return null;
}

export async function getThumbnail(videoUrl) {
  const u = String(videoUrl || "").trim();
  if (!u) return "";

  // YouTube: rápido sin fetch
  if (isYouTube(u)) return youtubeThumb(u);

  const data = await getOEmbed(u);
  return String(data?.thumbnail_url || "").trim();
}
