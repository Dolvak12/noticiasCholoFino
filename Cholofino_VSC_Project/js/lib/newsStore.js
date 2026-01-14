// js/lib/newsStore.js
// Store liviano (sin dependencias) para compartir estado entre módulos/páginas.

import { safeTs } from "../core/date.js";

const _state = {
  news: [],
  sponsor: { enabled: false },
  loadedAt: 0,
};

const _subs = new Set();

function _emit() {
  for (const fn of _subs) {
    try {
      fn(getState());
    } catch (e) {
      console.warn("[newsStore] subscriber error:", e);
    }
  }
}

function _clone(obj) {
  try {
    return structuredClone(obj);
  } catch {
    return JSON.parse(JSON.stringify(obj));
  }
}

export function getState() {
  return _clone(_state);
}

export function subscribe(fn) {
  if (typeof fn !== "function") return () => {};
  _subs.add(fn);
  // entrega estado actual al suscribirse
  try {
    fn(getState());
  } catch {}
  return () => _subs.delete(fn);
}

export function setNews(items = []) {
  // ✅ HARDEN: normaliza, filtra nulls, y evita objetos raros
  const arr = Array.isArray(items) ? items : [];
  _state.news = arr.filter(Boolean).map((n) => (typeof n === "object" ? n : null)).filter(Boolean);

  _state.loadedAt = Date.now();
  _emit();
  return _state.news;
}


export function getNews() {
  return _state.news.slice();
}

export function getById(id) {
  const key = String(id ?? "").trim();
  if (!key) return null;

  return (
    _state.news.find((n) => n && String(n.id ?? "").trim() === key) || null
  );
}

export function getLatest({ editorialOnly = false } = {}) {
  const base = Array.isArray(_state.news) ? _state.news : [];
  const list = editorialOnly
    ? base.filter((n) => n && !n.esPatrocinado)
    : base.slice();

  if (!list.length) return null;

  return list
    .slice()
    .sort((a, b) => safeTs(b?.fechaISO) - safeTs(a?.fechaISO))[0];
}



export function setSponsor(sponsor) {
  _state.sponsor = sponsor ? { ...sponsor } : { enabled: false };
  _state.loadedAt = Date.now();
  _emit();
  return _state.sponsor;
}

export function getSponsor() {
  return { ..._state.sponsor };
}

export function resetStore() {
  _state.news = [];
  _state.sponsor = { enabled: false };
  _state.loadedAt = 0;
  _emit();
}
