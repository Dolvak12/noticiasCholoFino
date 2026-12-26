import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { HORAS_DEL_PASE, tienePase } from '../editorial/hechosDuros.js';
import type { RawNewsItem } from '../ingest/rssIngestor.js';

export interface QueuedEditorialItem {
  item: RawNewsItem;
  queuedAt: string;
  localScore: number;
}

/** Qué pasó con cada hecho duro que vio el motor, para saber por qué uno no salió. */
export interface PasoHechoDuro {
  hora: string;
  titulo: string;
  fuente: string;
  resultado: string;
}

interface EditorialQueueFile {
  updatedAt: string;
  hechosDuros?: PasoHechoDuro[];
  items: QueuedEditorialItem[];
}

function getEditorialQueuePath(repoRoot: string): string {
  return resolve(repoRoot, 'data/editorial-queue.json');
}

function normalizeQueueLink(link: string): string {
  return String(link || '').trim().replace(/\/+$/, '').toLowerCase();
}

function isPrevDayPreEveningEc(refMs: number, nowMs: number): boolean {
  const fmtDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Guayaquil' });
  const itemDate = fmtDate.format(new Date(refMs));
  const todayDate = fmtDate.format(new Date(nowMs));
  if (itemDate >= todayDate) return false;
  const [iy, im, id] = itemDate.split('-').map((n) => Number.parseInt(n, 10));
  const [ty, tm, td] = todayDate.split('-').map((n) => Number.parseInt(n, 10));
  const diffDays = Math.round(
    (Date.UTC(ty, tm - 1, td) - Date.UTC(iy, im - 1, id)) / (24 * 60 * 60 * 1000)
  );
  if (diffDays >= 2) return true;
  const rawHour = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Guayaquil',
    hour: '2-digit',
    hour12: false,
  }).format(new Date(refMs));
  const hourEc = Number.parseInt(rawHour, 10) % 24;
  return Number.isFinite(hourEc) && hourEc < 19;
}

const conPase = (e: QueuedEditorialItem): boolean =>
  tienePase({ title: e.item.title, summary: e.item.rawSummary, link: e.item.link });

function isQueueItemFresh(
  entry: QueuedEditorialItem,
  maxAgeMs: number,
  nowMs: number,
  enforceDailyTurnover = false
): boolean {
  const pubMs = Date.parse(entry.item?.publishedAt || '');
  const queuedMs = Date.parse(entry.queuedAt || '');
  const refMs = Number.isFinite(pubMs) ? pubMs : queuedMs;
  if (!Number.isFinite(refMs)) return false;
  if (conPase(entry)) return nowMs - refMs <= HORAS_DEL_PASE * 3600_000;
  if (enforceDailyTurnover && isPrevDayPreEveningEc(refMs, nowMs)) return false;
  return nowMs - refMs <= maxAgeMs;
}

/**
 * Loads non-expired vetted news items waiting in the daytime constancy backlog
 * so scheduled worker slots still publish fresh same-day local stories.
 */
export function loadEditorialQueue(
  repoRoot: string,
  maxAgeHours = 14,
  nowMs = Date.now()
): RawNewsItem[] {
  const queuePath = getEditorialQueuePath(repoRoot);
  if (!existsSync(queuePath)) return [];

  try {
    const parsed = JSON.parse(readFileSync(queuePath, 'utf-8')) as Partial<EditorialQueueFile>;
    if (!parsed || !Array.isArray(parsed.items)) return [];

    const maxAgeMs = Math.max(1, maxAgeHours) * 60 * 60 * 1000;
    const enforceDailyTurnover = maxAgeHours <= 24;
    const valid = parsed.items
      .filter(
        (entry): entry is QueuedEditorialItem =>
          Boolean(entry && entry.item && entry.item.link && entry.item.title) &&
          isQueueItemFresh(entry, maxAgeMs, nowMs, enforceDailyTurnover)
      )
      .sort((a, b) => {
        if (b.localScore !== a.localScore) return b.localScore - a.localScore;
        return Date.parse(b.item.publishedAt || '') - Date.parse(a.item.publishedAt || '');
      });

    return valid.map((entry) => entry.item);
  } catch {
    return [];
  }
}

/**
 * Persists unique, non-expired backlog candidates sorted by local Azuay/Cuenca relevance
 * so unused clusters from peak feed bursts stay fresh without dragging stale yesterday news.
 */
export function saveEditorialQueue(
  repoRoot: string,
  candidates: QueuedEditorialItem[],
  maxItems = 12,
  nowMs = Date.now(),
  maxAgeHours = 14,
  hechosDuros: PasoHechoDuro[] = []
): void {
  const queuePath = getEditorialQueuePath(repoRoot);
  const dir = dirname(queuePath);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });

  const maxAgeMs = Math.max(1, maxAgeHours) * 60 * 60 * 1000;
  const enforceDailyTurnover = maxAgeHours <= 24;
  const seenLinks = new Set<string>();
  const deduped: QueuedEditorialItem[] = [];

  const sorted = [...candidates]
    .filter(
      (entry) =>
        Boolean(entry?.item?.link && entry.item.title) &&
        isQueueItemFresh(entry, maxAgeMs, nowMs, enforceDailyTurnover)
    )
    .sort((a, b) => {
      const pase = Number(conPase(b)) - Number(conPase(a));
      if (pase !== 0) return pase;
      if (b.localScore !== a.localScore) return b.localScore - a.localScore;
      return Date.parse(b.item.publishedAt || '') - Date.parse(a.item.publishedAt || '');
    });

  for (const entry of sorted) {
    const key = normalizeQueueLink(entry.item.link);
    if (!key || seenLinks.has(key)) continue;
    seenLinks.add(key);
    deduped.push(entry);
    if (deduped.length >= maxItems) break;
  }

  let previos: PasoHechoDuro[] = [];
  try {
    previos = (JSON.parse(readFileSync(queuePath, 'utf-8')) as Partial<EditorialQueueFile>).hechosDuros ?? [];
  } catch {
    // Primera vez o archivo ilegible.
  }
  const titulos = new Set(hechosDuros.map((h) => h.titulo));
  const payload: EditorialQueueFile = {
    updatedAt: new Date(nowMs).toISOString(),
    hechosDuros: [...previos.filter((h) => !titulos.has(h.titulo)), ...hechosDuros].slice(-40),
    items: deduped,
  };
  writeFileSync(queuePath, JSON.stringify(payload, null, 2) + '\n', 'utf-8');
}

/**
 * Merges live RSS items with queued backlog candidates while keeping fresher feed copies on collisions.
 */
export function mergeFreshAndQueuedItems(
  fresh: RawNewsItem[],
  queued: RawNewsItem[]
): RawNewsItem[] {
  const seenLinks = new Set<string>();
  const merged: RawNewsItem[] = [];

  for (const item of [...fresh, ...queued]) {
    const key = normalizeQueueLink(item.link);
    if (!key || seenLinks.has(key)) continue;
    seenLinks.add(key);
    merged.push(item);
  }

  return merged;
}

/**
 * Computes the expected cumulative number of published articles by a given Ecuador hour (06:00-22:00 ECT, reaching target by 22:00)
 * so the worker loop can tighten its daytime cadence cleanly after quiet morning gaps.
 */
export function computeExpectedPublishedByHour(hourEc: number, maxDaily = 8): number {
  const cappedDaily = Math.max(1, maxDaily);
  const elapsedHours = Math.max(0, Math.min(16, hourEc - 6));
  return Math.min(cappedDaily, Math.max(0, Math.floor((elapsedHours / 16) * cappedDaily)));
}
