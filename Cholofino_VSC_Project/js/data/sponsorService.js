// js/data/sponsorService.js
const SPONSOR_URL = new URL("../../data/sponsor.json", import.meta.url);

const norm = (v) => (v == null ? "" : String(v).trim());
const lower = (v) => norm(v).toLowerCase();

function safeArray(v) {
  return Array.isArray(v) ? v.filter(Boolean) : [];
}

function tierRank(t) {
  const v = lower(t);
  if (v === "principal") return 4;
  if (v === "premium") return 3;
  if (v === "standard") return 2;
  if (v === "house") return 1;
  return 0;
}

function pickCreative(s) {
  return (
    norm(s?.image) ||
    norm(s?.logo) ||
    norm(s?.thumbnail) ||
    "assets/img/choloFinoLogo.webp"
  ).replace(/\\/g, "/");
}

function normalizeSponsor(s) {
  if (!s) return null;

  const out = { ...s };

  out.id = norm(out.id);
  out.name = norm(out.name) || "Sponsor";
  out.tier = norm(out.tier) || "standard";
  out.active = out.active !== false;

  // Imagen principal (banner / creativo principal)
  out.image = pickCreative(out);

  // ✅ Nuevo: logo SOLO para tarjeta/uso específico (por ejemplo modal)
  out.cardLogo = norm(out.cardLogo).replace(/\\/g, "/");

  out.ctaText = norm(out.ctaText) || "Ver";
  out.ctaLink = norm(out.ctaLink || out.website || "");
  out.video = norm(out.video || "");

  return out;
}

/**
 * ✅ CAMBIO MÍNIMO:
 * - allowHidden = false (por defecto) => comportamiento igual al de antes
 * - allowHidden = true => permite sponsors con hidden:true (solo lo usaremos en popup)
 */
function isEligible(s, allowHidden = false) {
  if (!s) return false;
  if (s.active === false) return false;
  if (!allowHidden && s.hidden === true) return false;
  return true;
}

let _cfgCache = null;
let _cfgCacheAt = 0;

// TTL corto para no “quedarte pegado” si actualizas sponsor.json seguido.
// Puedes subirlo a 10-30 min sin problema.
const CFG_TTL_MS = 5 * 60 * 1000;

export async function fetchConfig({ force = false } = {}) {
  const now = Date.now();

  if (!force && _cfgCache && (now - _cfgCacheAt) < CFG_TTL_MS) {
    return _cfgCache;
  }

  try {
    const r = await fetch(SPONSOR_URL, { cache: "no-cache" }); // ✅ permite 304
    if (!r.ok) throw new Error(`Status ${r.status}`);
    const j = await r.json();
    const cfg = (j && typeof j === "object") ? j : { enabled: false, sponsors: [], slots: {} };
    _cfgCache = cfg;
    _cfgCacheAt = now;
    return cfg;
  } catch (err) {
    console.warn("[SponsorService] Fetch failed, using fallback data.", err);
    // ✅ FALLBACK ROBUSTO (Para que funcione offline/local)
    const fallback = {
      "enabled": true,
      "houseId": "house-tecnano",
      "slots": {
        "popup": {
          "enabled": true,
          "mode": "fixed",
          "sponsorId": "house-cholofino-popup",
          "fallbackId": "house-tecnano",
          "delayMs": 800,
          "cooldownMs": 0
        },
        "popup_secondary": {
          "enabled": true,
          "mode": "fixed",
          "sponsorId": "sponsor-placeholder-2",
          "delayMs": 800,
          "cooldownMs": 0
        }
      },
      "sponsors": [
        {
          "id": "house-tecnano",
          "name": "TecÑaño Solutions",
          "tier": "house",
          "active": true,
          "image": "assets/img/sponsors/tecnano-banner.png",
          "popupImage": "assets/img/sponsors/InformacionTecnano.webp",
          "logo": "assets/img/sponsors/tecnano-icon.png",
          "cardLogo": "assets/img/sponsors/tecnano-icon-modal.png",
          "ctaText": "WhatsApp",
          "ctaLink": "https://wa.me/593999999999",
          "headline": "Asistentes IA 24/7",
          "description": "Automatizamos tu WhatsApp para captar clientes."
        },
        {
          "id": "sponsor-placeholder-2",
          "name": "Tu Marca Aquí",
          "tier": "premium",
          "active": false,
          "hidden": true,
          "image": "assets/img/choloFinoLogo.webp",
          "popupImage": "assets/img/choloFinoLogo.webp",
          "logo": "assets/img/choloFinoLogo.webp",
          "ctaText": "Contáctanos",
          "ctaLink": "contacto.html",
          "headline": "Espacio Disponible",
          "description": "Anúciate con nosotros y llega a miles de personas."
        },
        {
          "id": "house-cholofino-popup",
          "name": "Cholofino",
          "tier": "house",
          "active": true,
          "hidden": true,
          "image": "assets/img/sponsors/cholofino-popup.webp",
          "logo": "assets/img/sponsors/choloFino-icon.webp",
          "ctaText": "Ver Ultima Noticia",
          "ctaLink": "index.html",
          "headline": "Tu sitio de noticias",
          "description": "Gracias por visitar Cholofino."
        }
      ]
    };
    _cfgCache = fallback;
    return fallback;
  }
}


export function buildMap(cfg) {
  const map = new Map();
  safeArray(cfg?.sponsors)
    .map(normalizeSponsor)
    .filter(Boolean)
    .forEach((s) => map.set(s.id, s));
  return map;
}

function resolveFallback(cfg, map, slot) {
  const fbId = norm(slot?.fallbackId) || norm(cfg?.houseId);
  const fb = fbId ? map.get(fbId) : null;
  if (isEligible(fb)) return fb;

  const anyHouse = Array.from(map.values()).find(
    (s) => isEligible(s) && lower(s.tier) === "house"
  );
  return anyHouse || null;
}

function pickForSlot(cfg, map, slotKey) {
  const slot = cfg?.slots?.[slotKey] || null;
  if (!slot || slot.enabled === false) return null;

  const sponsorId = norm(slot.sponsorId);
  const s = sponsorId ? map.get(sponsorId) : null;

  // ✅ CAMBIO MÍNIMO:
  // - Para "popup" permitimos hidden:true
  // - Para otros slots se mantiene el filtro original
  if (isEligible(s, slotKey === "popup")) return s;

  return resolveFallback(cfg, map, slot);
}

/** =========================
 * API pública
 * ========================= */

export async function getSlotConfig(slotKey) {
  try {
    const cfg = await fetchConfig();
    return cfg?.slots?.[slotKey] || null;
  } catch (e) {
    console.warn(`Sponsors: getSlotConfig(${slotKey}) falló:`, e);
    return null;
  }
}

export async function loadSponsor() {
  try {
    const cfg = await fetchConfig();
    if (!cfg?.enabled) return { enabled: false, slots: [] };

    const map = buildMap(cfg);
    const logosCfg = cfg?.slots?.logos || {};
    if (logosCfg.enabled === false) return { enabled: true, slots: [] };

    // ✅ SOLO estos dos deben salir en "Patrocinadores"
    const ONLY_LOGO_IDS = ["house-tecnano", "house-cholofino-popup"];
    const onlySet = new Set(ONLY_LOGO_IDS);

    // ✅ Permitimos hidden SOLO para house-cholofino-popup (sin afectar otros slots)
    let list = Array.from(map.values()).filter((s) =>
      isEligible(s, s?.id === "house-cholofino-popup")
    );

    // ✅ Dejamos únicamente los 2 deseados
    list = list.filter((s) => onlySet.has(s.id));

    // ✅ Orden fijo (TecÑaño primero, luego Cholofino)
    list.sort((a, b) => ONLY_LOGO_IDS.indexOf(a.id) - ONLY_LOGO_IDS.indexOf(b.id));

    // ✅ Por seguridad, máximo 2
    list = list.slice(0, 2);

    return { enabled: true, slots: list };
  } catch (e) {
    console.warn("Sponsors: loadSponsor falló:", e);
    return { enabled: false, slots: [] };
  }
}


export async function getSponsorForSlot(slotKey) {
  try {
    const cfg = await fetchConfig();
    if (!cfg?.enabled) return null;

    const map = buildMap(cfg);
    return pickForSlot(cfg, map, slotKey);
  } catch (e) {
    console.warn(`Sponsors: getSponsorForSlot(${slotKey}) falló:`, e);
    return null;
  }
}

export async function applySponsorSlots() {
  const topHost =
    document.querySelector('[data-ad-slot="top"]') ||
    document.querySelector(".ad--top") ||
    document.getElementById("adTop") ||
    document.getElementById("topAd");

  const sideHost =
    document.querySelector('[data-ad-slot="sidebar"]') ||
    document.querySelector(".ad--sidebar") ||
    document.getElementById("adSidebar") ||
    document.getElementById("sidebarAd");

  const [top, sidebar] = await Promise.all([
    getSponsorForSlot("top"),
    getSponsorForSlot("sidebar"),
  ]);

  paintAd(topHost, top);
  paintAd(sideHost, sidebar);
}

function paintAd(host, sponsor) {
  if (!host || !sponsor) return;

  // ✅ Permite: http(s), mailto, tel, wa.me, y rutas internas (index.html, contacto.html, /algo)
  // ❌ Bloquea: javascript:, data:, vbscript:, y URLs inválidas
  function safeUrl(raw, { allowRelative = true } = {}) {
    const s = String(raw ?? "").trim();
    if (!s || s === "#") return "";

    // bloqueos explícitos
    const low = s.toLowerCase();
    if (low.startsWith("javascript:")) return "";
    if (low.startsWith("data:")) return "";
    if (low.startsWith("vbscript:")) return "";

    // permitir tel/mailto
    if (low.startsWith("mailto:") || low.startsWith("tel:")) return s;

    // permitir wa.me aunque sea https (normal) o si te pasan solo wa.me/...
    if (low.startsWith("https://wa.me/") || low.startsWith("http://wa.me/")) return s;

    // permitir rutas relativas internas
    if (allowRelative && !/^https?:\/\//i.test(s)) {
      // evita cosas como "//evil.com"
      if (s.startsWith("//")) return "";
      return s;
    }

    // validar URL absoluta http(s)
    try {
      const u = new URL(s);
      if (u.protocol === "http:" || u.protocol === "https:") return u.toString();
      return "";
    } catch {
      return "";
    }
  }

  let a = host.querySelector("a");
  if (!a) {
    a = document.createElement("a");
    a.target = "_blank";
    a.rel = "noopener";
    host.appendChild(a);
  }
  a.classList.add("ad__box", "ad__box--contain");

  let img = a.querySelector("img");
  if (!img) {
    img = document.createElement("img");
    a.appendChild(img);
  }

  img.src = sponsor.image || "assets/img/choloFinoLogo.webp";
  img.alt = sponsor.name || "Sponsor";
  img.onerror = () => (img.src = "assets/img/choloFinoLogo.webp");

  // ✅ SANEAR HREF (NO ROMPE: si era válido, sigue igual)
  const rawHref = sponsor.ctaLink || sponsor.website || "";
  const href = safeUrl(rawHref, { allowRelative: true });

  if (href) {
    a.href = href;
    a.style.pointerEvents = "";
  } else {
    // mantiene tu comportamiento de "no clic"
    a.removeAttribute("href");
    a.style.pointerEvents = "none";
  }
}

export function invalidateSponsorCache() {
  _cfgCache = null;
  _cfgCacheAt = 0;
}
