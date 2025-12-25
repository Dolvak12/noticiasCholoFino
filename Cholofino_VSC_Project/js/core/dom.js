export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export const on = (el, ev, fn, opts) => el && el.addEventListener(ev, fn, opts);

export const delegate = (root, ev, selector, fn) => {
  if (!root) return;
  root.addEventListener(ev, (e) => {
    const target = e.target.closest(selector);
    if (!target || !root.contains(target)) return;
    fn(e, target);
  });
};

export const escapeHtml = (s) =>
  String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");

export const normalize = (s) =>
  String(s ?? "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
// js/core/dom.js - agrega esta función al final
export function extractTikTokVideoId(url) {
  if (!url) return null;
  
  const cleanUrl = String(url).trim();
  const patterns = [
    // Patrón 1: tiktok.com/@username/video/1234567890123456789
    /tiktok\.com\/@[^\/]+\/video\/(\d+)/i,
    // Patrón 2: tiktok.com/username/video/1234567890123456789
    /tiktok\.com\/[^\/]+\/video\/(\d+)/i,
    // Patrón 3: vm.tiktok.com/abc123/
    /vm\.tiktok\.com\/([^\/?]+)/i,
    // Patrón 4: www.tiktok.com/t/video/1234567890123456789
    /tiktok\.com\/t\/video\/(\d+)/i,
    // Patrón 5: m.tiktok.com/v/1234567890123456789.html
    /m\.tiktok\.com\/v\/(\d+)\.html/i
  ];
  
  for (const pattern of patterns) {
    const match = cleanUrl.match(pattern);
    if (match && match[1]) {
      return match[1];
    }
  }
  
  // Buscar en parámetros de consulta
  try {
    const u = new URL(cleanUrl);
    const videoId = u.searchParams.get("video_id") || 
                   u.searchParams.get("referer_video_id") || 
                   u.searchParams.get("id");
    if (videoId && /^\d+$/.test(videoId)) {
      return videoId;
    }
    
    // Buscar ID en el pathname
    const pathParts = u.pathname.split('/');
    for (const part of pathParts) {
      if (/^\d{16,}$/.test(part)) {
        return part;
      }
    }
  } catch (e) {
    console.debug("URL parsing error:", e);
  }
  
  // Último intento: buscar cualquier número largo
  const lastResort = cleanUrl.match(/(\d{16,})/);
  return lastResort ? lastResort[1] : null;
}