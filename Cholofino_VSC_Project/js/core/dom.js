// js/core/dom.js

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

/**
 * Extrae el ID numérico de TikTok si viene en una URL “larga”.
 * Para links cortos (vm.tiktok.com / tiktok.com/t/...) normalmente NO hay ID
 * disponible sin resolver redirects (lo cual no es confiable en estático por CORS).
 */
export function extractTikTokVideoId(url) {
  if (!url) return null;

  const cleanUrl = String(url).trim();

  // 1) Patrones con ID numérico explícito
  const patterns = [
    /tiktok\.com\/@[^\/]+\/video\/(\d{16,})/i,      // tiktok.com/@user/video/123...
    /tiktok\.com\/[^\/]+\/video\/(\d{16,})/i,       // tiktok.com/user/video/123...
    /m\.tiktok\.com\/v\/(\d{16,})\.html/i,          // m.tiktok.com/v/123....html
    /tiktok\.com\/embed\/v2\/(\d{16,})/i            // tiktok.com/embed/v2/123...
  ];

  for (const pattern of patterns) {
    const match = cleanUrl.match(pattern);
    if (match?.[1]) return match[1];
  }

  // 2) Parámetros comunes donde a veces viene el ID
  try {
    const u = new URL(cleanUrl);
    const candidates = [
      u.searchParams.get("video_id"),
      u.searchParams.get("item_id"),
      u.searchParams.get("share_item_id"),
      u.searchParams.get("referer_video_id"),
      u.searchParams.get("id")
    ].filter(Boolean);

    for (const c of candidates) {
      if (/^\d{16,}$/.test(c)) return c;
    }

    // 3) Último intento: cualquier número largo en la URL
    const lastResort = cleanUrl.match(/(\d{16,})/);
    return lastResort ? lastResort[1] : null;
  } catch (_) {
    // Si URL() falla (URL inválida), igual intentamos buscar números largos
    const lastResort = cleanUrl.match(/(\d{16,})/);
    return lastResort ? lastResort[1] : null;
  }
}

/**
 * Monta un embed de TikTok en un host.
 * - Si hay ID numérico: iframe limpio (ideal para tu contenedor vertical).
 * - Si NO hay ID (links cortos / compartidos): fallback con botón "Ver en TikTok".
 *
 * Nota: hostEl.innerHTML se limpia a propósito (ideal para hosts dedicados
 * como #newsMediaHost o #modalTikTokHost).
 */
export function mountTikTok(hostEl, url) {
  if (!hostEl) return;

  hostEl.innerHTML = "";
  const id = extractTikTokVideoId(url);

  if (id) {
    const iframe = document.createElement("iframe");
    iframe.src = `https://www.tiktok.com/embed/v2/${id}`;
    iframe.allow = "encrypted-media; fullscreen";
    iframe.referrerPolicy = "strict-origin-when-cross-origin";
    iframe.loading = "lazy";
    iframe.style.width = "100%";
    iframe.style.height = "100%";
    iframe.style.border = "0";
    hostEl.appendChild(iframe);
    hostEl.classList.remove("is-image");
    return;
  }

  // Fallback: link de salida (no rompe nada y es claro)
  hostEl.classList.add("is-image");
  hostEl.innerHTML = `
    <div style="padding:14px">
      <p style="margin:0 0 10px; color: var(--muted)">
        Este enlace de TikTok es “compartido” (corto) y no trae ID directo para embeber.
      </p>
      <a class="btn btn-primary" href="${escapeHtml(url)}" target="_blank" rel="noopener">
        Ver en TikTok
      </a>
    </div>
  `;
}
