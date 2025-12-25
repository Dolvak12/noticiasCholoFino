// js/data/newsService.js

let _cacheFeed = null;
let _cacheArchiveIndex = null;
const _cacheArchiveMonths = new Map();

const FEED_URL = "data/news.json";
const ARCHIVE_INDEX_URL = "data/archive/index.json";
const ARCHIVE_DIR = "data/archive";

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
  const titulo = String(n?.titulo || "").trim();
  const fecha = bestDateISO(n);

  const idRaw = String(n?.id || "").trim();
  const id = idRaw || `${slugify(titulo || "noticia")}-${fecha ? Date.parse(fecha) : idx}`;

  return {
    ...n,
    id,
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
  };
}

function sortByDateDesc(items) {
  items.sort((a, b) => {
    const da = Date.parse(bestDateISO(a) || "") || 0;
    const db = Date.parse(bestDateISO(b) || "") || 0;
    return db - da;
  });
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

  const r = await fetch(FEED_URL, { cache: "no-store" });
  if (!r.ok) throw new Error(`No se pudo cargar ${FEED_URL} (status ${r.status})`);

  const json = await r.json();
  const arr = Array.isArray(json) ? json : (Array.isArray(json?.items) ? json.items : []);
  const items = sortByDateDesc(arr.map(normalizeItem));

  _cacheFeed = items;
  return items;
}

export function getById(items, id) {
  const key = String(id || "").trim();
  if (!key) return null;
  return items.find((n) => String(n.id) === key) || null;
}

export async function loadArchiveIndex({ force = false } = {}) {
  if (_cacheArchiveIndex && !force) return _cacheArchiveIndex;

  try {
    const r = await fetch(ARCHIVE_INDEX_URL, { cache: "no-store" });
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
  const key = String(ym || "").trim();
  if (!key) return [];

  if (!force && _cacheArchiveMonths.has(key)) return _cacheArchiveMonths.get(key);

  const url = `${ARCHIVE_DIR}/${encodeURIComponent(key)}.json`;

  try {
    const r = await fetch(url, { cache: "no-store" });
    if (!r.ok) {
      _cacheArchiveMonths.set(key, []);
      return [];
    }
    const json = await r.json();
    const arr = Array.isArray(json) ? json : (Array.isArray(json?.items) ? json.items : []);
    const items = sortByDateDesc(arr.map(normalizeItem));
    _cacheArchiveMonths.set(key, items);
    return items;
  } catch {
    _cacheArchiveMonths.set(key, []);
    return [];
  }
}

export async function loadById(id, { force = false } = {}) {
  const key = String(id || "").trim();
  if (!key) return null;

  // 1) Feed
  const feed = await loadNews({ force });
  const inFeed = getById(feed, key);
  if (inFeed) return inFeed;

  // 2) Archivo por índice (id -> YYYY-MM)
  const idx = await loadArchiveIndex({ force });
  const ym = idx[key];
  if (!ym) return null;

  const monthItems = await loadArchiveMonth(ym, { force });
  return getById(monthItems, key);
}
