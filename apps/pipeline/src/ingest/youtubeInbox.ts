import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { RawNewsItem } from './rssIngestor.js';

/**
 * Buzón entre el vigía rápido de YouTube (cada 5 min) y el pipeline principal.
 * Vive en apps/pipeline/out/ (volumen Docker, fuera de Git): sobrevive al `git reset --hard`
 * del worker y no agrega otro escritor a `main`.
 */
export interface YoutubeInboxItem {
  item: RawNewsItem;
  videoId: string;
  segmentIndex: number;
  createdAt: string;
  urgent?: boolean;
  keywords?: string[];
}

const MAX_AGE_MS = 14 * 60 * 60 * 1000;

export function getYoutubeOutDir(repoRoot: string): string {
  return resolve(repoRoot, 'apps/pipeline/out');
}

export function getYoutubeInboxDir(repoRoot: string): string {
  return resolve(getYoutubeOutDir(repoRoot), 'yt-inbox');
}

function inboxFileName(videoId: string, segmentIndex: number): string {
  return `${videoId}-${String(segmentIndex).padStart(2, '0')}.json`;
}

export function writeYoutubeInboxItems(repoRoot: string, items: YoutubeInboxItem[]): number {
  const dir = getYoutubeInboxDir(repoRoot);
  mkdirSync(dir, { recursive: true });
  let written = 0;
  let hasUrgent = false;
  for (const entry of items) {
    const file = resolve(dir, inboxFileName(entry.videoId, entry.segmentIndex));
    if (existsSync(file)) continue;
    writeFileSync(file, JSON.stringify(entry, null, 2), 'utf-8');
    written++;
    if (entry.urgent) hasUrgent = true;
  }
  if (written > 0) {
    const nowIso = new Date().toISOString();
    // Despierta al worker principal (worker-loop.sh vigila este archivo durante su descanso).
    writeFileSync(resolve(getYoutubeOutDir(repoRoot), 'wake'), nowIso, 'utf-8');
    if (hasUrgent) {
      writeFileSync(resolve(getYoutubeOutDir(repoRoot), 'wake-urgent'), nowIso, 'utf-8');
    }
  }
  return written;
}

export function loadYoutubeInbox(repoRoot: string, nowMs = Date.now()): RawNewsItem[] {
  const dir = getYoutubeInboxDir(repoRoot);
  if (!existsSync(dir)) return [];
  const out: Array<{ item: RawNewsItem; createdMs: number; idx: number; urgent: boolean }> = [];
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.json'))) {
    const file = resolve(dir, f);
    try {
      const entry = JSON.parse(readFileSync(file, 'utf-8')) as YoutubeInboxItem;
      const createdMs = Date.parse(entry.createdAt);
      if (!entry?.item?.link || !Number.isFinite(createdMs) || nowMs - createdMs > MAX_AGE_MS) {
        unlinkSync(file);
        continue;
      }
      out.push({ item: entry.item, createdMs, idx: entry.segmentIndex, urgent: Boolean(entry.urgent) });
    } catch {
      try {
        unlinkSync(file);
      } catch {
        // ignorar
      }
    }
  }
  // Emergencias/calientes primero; luego lo más reciente y en orden de emisión.
  return out
    .sort((a, b) => Number(b.urgent) - Number(a.urgent) || b.createdMs - a.createdMs || a.idx - b.idx)
    .map((x) => x.item);
}

export function consumeYoutubeInbox(repoRoot: string, links: Set<string>): void {
  const dir = getYoutubeInboxDir(repoRoot);
  if (!existsSync(dir) || links.size === 0) return;
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.json'))) {
    const file = resolve(dir, f);
    try {
      const entry = JSON.parse(readFileSync(file, 'utf-8')) as YoutubeInboxItem;
      if (links.has(entry.item.link)) unlinkSync(file);
    } catch {
      // ignorar
    }
  }
}
