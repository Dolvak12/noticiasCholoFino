// js/data/newsService.js
import { normalize } from "../core/dom.js";
import { safeTs } from "../core/date.js";

const DATA_URL = "data/news.json";

let _cache = null;

function normalizeItem(n) {
  const item = { ...(n || {}) };

  item.id = String(item.id ?? "").trim();
  item.categoria = String(item.categoria ?? "").trim();
  item.zona = String(item.zona ?? "").trim();
  item.badge = String(item.badge ?? "").trim();

  item.titulo = String(item.titulo ?? "").trim();
  item.resumen = String(item.resumen ?? "").trim();
  item.contenido = String(item.contenido ?? "").trim();

  item.imagen = String(item.imagen ?? "").trim();
  item.video = String(item.video ?? "").trim();
  item.poster = String(item.poster ?? "").trim();

  item.autor = String(item.autor ?? "").trim();
  item.fuente = String(item.fuente ?? "").trim();
  item.fechaISO = String(item.fechaISO ?? "").trim();

  item.tags = Array.isArray(item.tags) ? item.tags.map((t) => String(t ?? "").trim()).filter(Boolean) : [];

  item.esPatrocinado = Boolean(item.esPatrocinado);
  item.ctaTexto = String(item.ctaTexto ?? "").trim();
  item.ctaLink = String(item.ctaLink ?? "").trim();

  return item;
}

function dedupeById(items) {
  const seen = new Set();
  const out = [];
  const duplicates = [];

  for (const it of items) {
    const id = it.id;
    if (!id) continue;
    if (seen.has(id)) {
      duplicates.push(id);
      continue;
    }
    seen.add(id);
    out.push(it);
  }

  if (duplicates.length) {
    console.warn("[newsService] IDs duplicados detectados (se ignoran repetidos):", duplicates);
  }

  return out;
}

export async function loadNews({ force = false } = {}) {
  if (_cache && !force) return _cache;

  const res = await fetch(DATA_URL, { cache: "no-store" });
  if (!res.ok) throw new Error(`No se pudo cargar ${DATA_URL} (HTTP ${res.status})`);

  const raw = await res.json();
  const list = Array.isArray(raw) ? raw : [];

  // Normalizar + deduplicar + ordenar por fecha (desc)
  const normalized = list.map(normalizeItem);
  const unique = dedupeById(normalized);
  unique.sort((a, b) => safeTs(b.fechaISO) - safeTs(a.fechaISO));

  _cache = unique;
  return _cache;
}

export function filterByCategory(items, pageCategory) {
  const cat = String(pageCategory ?? "").trim();
  if (!cat || normalize(cat) === "portada") return items;

  const target = normalize(cat);
  return items.filter((n) => normalize(n.categoria) === target);
}

export function getById(items, id) {
  const key = String(id ?? "").trim();
  if (!key) return null;
  return (items || []).find((n) => String(n.id) === key) || null;
}
