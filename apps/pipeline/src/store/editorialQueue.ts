import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { RawNewsItem } from '../ingest/rssIngestor.js';

export interface QueuedEditorialItem {
  item: RawNewsItem;
  queuedAt: string;
  localScore: number;
}

interface EditorialQueueFile {
  updatedAt: string;
  items: QueuedEditorialItem[];
}

function getEditorialQueuePath(repoRoot: string): string {
  return resolve(repoRoot, 'data/editorial-queue.json');
}

function normalizeQueueLink(link: string): string {
  return String(link || '').trim().replace(/\/+$/, '').toLowerCase();
}

function isQueueItemFresh(entry: QueuedEditorialItem, maxAgeMs: number, nowMs: number): boolean {
  const pubMs = Date.parse(entry.item?.publishedAt || '');
  const queuedMs = Date.parse(entry.queuedAt || '');
  const refMs = Number.isFinite(pubMs) ? pubMs : queuedMs;
  if (!Number.isFinite(refMs)) return false;
  return nowMs - refMs <= maxAgeMs;
}

/**
 * Loads non-expired vetted news items waiting in the daytime constancy backlog
 * so scheduled worker slots still publish high-quality local stories during quiet RSS hours.
 */
export function loadEditorialQueue(
  repoRoot: string,
  maxAgeHours = 48,
  nowMs = Date.now()
): RawNewsItem[] {
  const queuePath = getEditorialQueuePath(repoRoot);
  if (!existsSync(queuePath)) return [];

  try {
    const parsed = JSON.parse(readFileSync(queuePath, 'utf-8')) as Partial<EditorialQueueFile>;
    if (!parsed || !Array.isArray(parsed.items)) return [];

    const maxAgeMs = Math.max(1, maxAgeHours) * 60 * 60 * 1000;
    const valid = parsed.items
      .filter(
        (entry): entry is QueuedEditorialItem =>
          Boolean(entry && entry.item && entry.item.link && entry.item.title) &&
          isQueueItemFresh(entry, maxAgeMs, nowMs)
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
 * so unused clusters from peak feed bursts smooth out quieter publication windows.
 */
export function saveEditorialQueue(
  repoRoot: string,
  candidates: QueuedEditorialItem[],
  maxItems = 12,
  nowMs = Date.now()
): void {
  const queuePath = getEditorialQueuePath(repoRoot);
  const dir = dirname(queuePath);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });

  const maxAgeMs = 48 * 60 * 60 * 1000;
  const seenLinks = new Set<string>();
  const deduped: QueuedEditorialItem[] = [];

  const sorted = [...candidates]
    .filter(
      (entry) =>
        Boolean(entry?.item?.link && entry.item.title) &&
        isQueueItemFresh(entry, maxAgeMs, nowMs)
    )
    .sort((a, b) => {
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

  const payload: EditorialQueueFile = {
    updatedAt: new Date(nowMs).toISOString(),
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
 * Computes the expected cumulative number of published articles by a given Ecuador hour (04:00-00:00 ECT, reaching target by 23:00)
 * so the worker loop can tighten its daytime cadence cleanly after quiet morning gaps.
 */
export function computeExpectedPublishedByHour(hourEc: number, maxDaily = 11): number {
  const cappedDaily = Math.max(1, maxDaily);
  const elapsedHours = Math.max(0, Math.min(19, hourEc - 4));
  return Math.min(cappedDaily, Math.max(0, Math.floor((elapsedHours / 19) * cappedDaily)));
}
