// js/data/newsService.js

let _cacheFeed = null;
let _cacheArchiveIndex = null;
const _cacheArchiveMonths = new Map();

const FEED_URL = "data/news.json";
const ARCHIVE_INDEX_URL = "data/archive/index.json";
const ARCHIVE_DIR = "data/archive";

// ===== ADD-ON: hardening JSON =====
function safeArray(x) {
  return Array.isArray(x) ? x : [];
}

function safeObj(x) {
  return x && typeof x === "object" && !Array.isArray(x) ? x : {};
}

function tryParseDate(iso) {
  const s = String(iso || "").trim();
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : 0;
}

function slugify(s) {
  return String(s || "")
    .toLowerCase()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "")
    .slice(0, 80);
}

function bestDateISO(n) {
  return String(n?.actualizadoISO || n?.fechaISO || "").trim();
}

function normalizeItem(n, idx) {
  // si viene cualquier cosa rara, lo convertimos a objeto
  n = safeObj(n);

  const titulo = String(n?.titulo || "").trim();
  const fecha = bestDateISO(n);

  const idRaw = String(n?.id || "").trim();

  // ts seguro (sin NaN)
  const ts = tryParseDate(fecha) || 0;

  // id generado estable
  const id = idRaw || `${slugify(titulo || "noticia")}-${ts || idx}`;

  return {
    ...n,
    id,
    __ts: ts,
    titulo,
    resumen: String(n?.resumen || "").trim(),
    contenido: String(n?.contenido || "").trim(),
    categoria: String(n?.categoria || "").trim(),
    zona: String(n?.zona || "").trim(),
    autor: String(n?.autor || "").trim(),
    fechaISO: String(n?.fechaISO || "").trim(),
    actualizadoISO: String(n?.actualizadoISO || "").trim(),
    poster: n?.poster,
    thumbnail: n?.thumbnail,
    imagen: n?.imagen,
    video: n?.video,
    tiktokId: n?.tiktokId,
    // tags y flags seguros (si existen)
    tags: Array.isArray(n?.tags) ? n.tags : [],
    esPatrocinado: !!n?.esPatrocinado,
    ctaTexto: String(n?.ctaTexto || "").trim(),
    ctaLink: String(n?.ctaLink || "").trim(),
  };
}


function sortByDateDesc(items) {
  items.sort((a, b) => (b?.__ts || 0) - (a?.__ts || 0));
  return items;
}


function extractArchiveMap(json) {
  // Soporta:
  // 1) { "id": "YYYY-MM", ... }
  // 2) { map: { ... } }
  if (!json) return {};
  if (typeof json === "object" && !Array.isArray(json)) {
    if (json.map && typeof json.map === "object") return json.map;
    return json;
  }
  return {};
}

export async function loadNews({ force = false } = {}) {
  if (_cacheFeed && !force) return _cacheFeed;

  try {
    const r = await fetch(FEED_URL, { cache: "no-cache" });
    if (!r.ok) throw new Error(`No se pudo cargar ${FEED_URL} (status ${r.status})`);

    let json = null;
    try {
      json = await r.json();
    } catch {
      // JSON inválido -> no crashear
      _cacheFeed = [];
      return _cacheFeed;
    }

    const root = safeObj(json);
    const arr = Array.isArray(json) ? json : safeArray(root.items);

    // normaliza item por item (si uno viene roto, no rompe el resto)
    const items = [];
    for (let i = 0; i < arr.length; i++) {
      try {
        items.push(normalizeItem(arr[i], i));
      } catch {
        // ignora item corrupto
      }
    }

    _cacheFeed = sortByDateDesc(items);
    return _cacheFeed;
  } catch {
    _cacheFeed = [];
    return _cacheFeed;
  }
}


export function getById(items, id) {
  const key = String(id || "").trim();
  if (!key) return null;
  return items.find((n) => String(n.id) === key) || null;
}

export async function loadArchiveIndex({ force = false } = {}) {
  if (_cacheArchiveIndex && !force) return _cacheArchiveIndex;

  try {
    const r = await fetch(ARCHIVE_INDEX_URL, { cache: "no-cache" });
    if (!r.ok) {
      _cacheArchiveIndex = {};
      return _cacheArchiveIndex;
    }
    const json = await r.json();
    _cacheArchiveIndex = extractArchiveMap(json);
    return _cacheArchiveIndex;
  } catch {
    _cacheArchiveIndex = {};
    return _cacheArchiveIndex;
  }
}

export async function loadArchiveMonth(ym, { force = false } = {}) {
  let key = String(ym || "").trim();
  if (!key) return [];

  // ✅ tolera error humano: si viene "2025-12.json", lo corrige
  key = key.replace(/\.json$/i, "");

  if (!force && _cacheArchiveMonths.has(key)) return _cacheArchiveMonths.get(key);

  const url = `${ARCHIVE_DIR}/${encodeURIComponent(key)}.json`;

  try {
    const r = await fetch(url, { cache: "no-cache" });
    if (!r.ok) {
      _cacheArchiveMonths.set(key, []);
      return [];
    }

    // ✅ Hardening: si el JSON está roto, NO crashea
    let json = null;
    try {
      json = await r.json();

      // ☸️ MAHORAGA SUPPORT: Des-ritualización automática
      // Si el archivo es un string cifrado "mg:...", lo desciframos al vuelo.
      if (typeof json === 'string' && json.startsWith('mg:') && window._MH) {
        console.log(`☸️ Mahoraga: Descifrando archivo ${key}...`);
        json = window._MH.unritual(json);
      }

    } catch (e) {
      console.warn("Error parsing or decrypting archive:", e);
      _cacheArchiveMonths.set(key, []);
      return [];
    }

    // ✅ Hardening: estructura tolerante (array directo o {items:[]})
    const root = safeObj(json);
    const arr = Array.isArray(json) ? json : safeArray(root.items);

    // ✅ Hardening: si un item viene corrupto, no rompe el resto
    const items = [];
    for (let i = 0; i < arr.length; i++) {
      try {
        items.push(normalizeItem(arr[i], i));
      } catch {
        // ignora item inválido
      }
    }

    const out = sortByDateDesc(items);
    _cacheArchiveMonths.set(key, out);
    return out;
  } catch {
    _cacheArchiveMonths.set(key, []);
    return [];
  }
}

function hasFullBody(n) {
  const body = String(n?.contenido || "").trim();
  // Umbral simple: si no llega a esto, asumimos que es “feed liviano”
  // Ajustable. 200-300 chars suele ser buen corte.
  return body.length >= 280;
}

export async function loadById(id, { force = false } = {}) {
  const key = String(id || "").trim();
  if (!key) return null;

  // 1) Feed
  const feed = await loadNews({ force });
  const inFeed = getById(feed, key);

  // Si el feed trae contenido completo, úsalo (no rompe tu flujo actual)
  if (inFeed && hasFullBody(inFeed)) return inFeed;

  // 2) Archivo por índice (id -> YYYY-MM)
  const idx = await loadArchiveIndex({ force });
  const ym = idx[key];

  // Si no hay índice para este id, devuelve lo que tengas del feed (si existe)
  if (!ym) return inFeed || null;

  const monthItems = await loadArchiveMonth(ym, { force });
  const inArchive = getById(monthItems, key);

  // Si el archivo no lo tiene por alguna razón, devuelve feed
  if (!inArchive) return inFeed || null;

  // 3) Merge seguro:
  // - Archivo gana para "contenido" (texto largo)
  // - Feed puede ganar para thumbnail/poster si en archivo no está
  return {
    ...(inFeed || {}),
    ...inArchive,
    contenido: String(inArchive?.contenido || inFeed?.contenido || "").trim(),
  };
}
