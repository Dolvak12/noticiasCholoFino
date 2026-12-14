import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { haversineDistanceKm, matchesTopicKeyword, WILDCARD_BANK_TOPICS } from './cuencaPhotoBank.js';

export interface CuencaBrollEntry {
  id: string;
  file: string;
  r2Url: string;
  durationSec: number;
  lat?: number;
  lon?: number;
  neighborhood: string;
  topics: string[];
  creditLabel: string;
  timeOfDay?: 'day' | 'night';
  quality?: 'good' | 'reject';
  hasCloseFaces?: boolean;
  description?: string;
}

const BROLL_GENERIC_TOPICS: ReadonlySet<string> = new Set([
  'calle',
  'noche',
  'ciudad',
  'actualidad',
  'cuenca',
  'azuay',
  'ecuador',
  'noticias',
]);

const CUENCA_ZONE_OR_TEXT_RE =
  /\b(cuenca|azuay|etapa|emov|centrosur|tranvia|tomebamba|yanuncay|machangara|parque calderon|catedral|alcaldia de cuenca|concejo cantonal|prefectura del azuay|deportivo cuenca|sayausi|molleturo|sustag|gualaceo|paute|giron|turi|cajas|banos|ricaurte|ordonez lasso|remigio crespo|feria libre|gapal)\b/i;

function normalizeText(text: string): string {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function stableHash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function loadCuencaBrollManifest(repoRoot: string): CuencaBrollEntry[] {
  const manifestPath = resolve(repoRoot, 'data/cuenca-broll-manifest.json');
  if (!existsSync(manifestPath)) return [];
  try {
    const parsed = JSON.parse(readFileSync(manifestPath, 'utf-8'));
    return Array.isArray(parsed) ? (parsed as CuencaBrollEntry[]) : [];
  } catch {
    return [];
  }
}

export interface SelectedCuencaBrollClip {
  id: string;
  path: string;
  duration: number;
  startSec?: number;
  dedupKey: string;
  tags: string;
}

/**
 * Picks the next unused time slice for long (>=9s) Cuenca B-roll recordings (up to 4 slices)
 * while preserving single-key exclusion for shorter clips or globally blocked entries.
 */
export function resolveAvailableCuencaBrollSlice(
  entry: Pick<CuencaBrollEntry, 'id' | 'durationSec' | 'r2Url'>,
  excludeKeys?: ReadonlySet<string>,
  sliceDurationSec = 4.0
): { dedupKey: string; startSec: number; sliceIndex: number; totalSlices: number } | null {
  const baseKey = `cuenca-broll:${entry.id}`;
  if (!entry.r2Url || excludeKeys?.has(entry.r2Url) || excludeKeys?.has(baseKey)) {
    return null;
  }
  const dur = Number(entry.durationSec) || 0;
  if (dur < 9) {
    return { dedupKey: baseKey, startSec: 0, sliceIndex: 0, totalSlices: 1 };
  }
  const totalSlices = Math.min(4, Math.max(1, Math.floor((dur - 0.5) / sliceDurationSec)));
  for (let sliceIndex = 0; sliceIndex < totalSlices; sliceIndex += 1) {
    const key = `${baseKey}#s${sliceIndex}`;
    if (!excludeKeys?.has(key)) {
      const startSec = Number((0.4 + sliceIndex * sliceDurationSec).toFixed(2));
      return { dedupKey: key, startSec, sliceIndex, totalSlices };
    }
  }
  return null;
}

/**
 * Selects real vertical Cuenca B-roll clips recorded by Cholofino (hosted on Cloudflare R2)
 * before falling back to foreign stock video providers, respecting the shared 45-day cooldown ledger.
 */
export async function selectCuencaLocalBrollClips(input: {
  title: string;
  summary?: string;
  zone?: string;
  slug: string;
  repoRoot: string;
  excludeKeys?: ReadonlySet<string>;
  maxClips?: number;
  articleLat?: number;
  articleLon?: number;
  strictRelevance?: boolean;
  minDurationSec?: number;
  preferDaytime?: boolean;
  excludeCloseFaces?: boolean;
  allowNightFallback?: boolean;
}): Promise<SelectedCuencaBrollClip[]> {
  const isCuencaZone = input.zone === 'Cuenca' || input.zone === 'Azuay';
  const haystack = normalizeText(`${input.title} ${input.summary || ''}`);
  if (!isCuencaZone && !CUENCA_ZONE_OR_TEXT_RE.test(haystack)) {
    return [];
  }

  const entries = loadCuencaBrollManifest(input.repoRoot);
  if (entries.length === 0) return [];

  const hasCoords =
    typeof input.articleLat === 'number' &&
    Number.isFinite(input.articleLat) &&
    typeof input.articleLon === 'number' &&
    Number.isFinite(input.articleLon);
  const maxClips = Math.max(1, input.maxClips ?? 2);
  const minDurationSec = Math.max(0, input.minDurationSec ?? 0);
  const h = stableHash(input.slug || input.title);

  const buildRanked = (ignoreNightFilter: boolean) =>
    entries
      .map((entry, idx) => {
        if (entry.quality === 'reject') return null;
        if (input.excludeCloseFaces && entry.hasCloseFaces) return null;
        if ((entry.durationSec || 0) < minDurationSec) return null;
        if (!ignoreNightFilter && input.strictRelevance && input.preferDaytime && entry.timeOfDay === 'night') {
          return null;
        }

        const slice = resolveAvailableCuencaBrollSlice(entry, input.excludeKeys);
        if (!slice) {
          return null;
        }
        const dedupKey = slice.dedupKey;

        let specificTopicHits = 0;
        let fallbackTopicHits = 0;
        for (const kw of entry.topics || []) {
          const kwNorm = normalizeText(kw);
          if (!kwNorm || WILDCARD_BANK_TOPICS.has(kwNorm)) continue;
          if (!matchesTopicKeyword(haystack, kwNorm)) continue;
          fallbackTopicHits += 1;
          if (!BROLL_GENERIC_TOPICS.has(kwNorm)) {
            specificTopicHits += 1;
          }
        }

        let gpsBonus = 0;
        if (
          hasCoords &&
          typeof entry.lat === 'number' &&
          Number.isFinite(entry.lat) &&
          typeof entry.lon === 'number' &&
          Number.isFinite(entry.lon)
        ) {
          if (haversineDistanceKm(input.articleLat!, input.articleLon!, entry.lat, entry.lon) <= 1.2) {
            gpsBonus = 1.5;
          }
        }

        if (input.strictRelevance && specificTopicHits === 0 && gpsBonus === 0) {
          return null;
        }

        const topicHits = input.strictRelevance ? specificTopicHits : fallbackTopicHits;
        const tieOffset = ((idx + h) % Math.max(1, entries.length)) * 0.01;
        return {
          entry,
          dedupKey,
          startSec: slice.startSec,
          score: topicHits * 2 + gpsBonus + tieOffset,
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x))
      .sort((a, b) => b.score - a.score);

  let ranked = buildRanked(false);
  if (ranked.length === 0 && input.allowNightFallback) {
    ranked = buildRanked(true);
  }

  const cacheDir = resolve(input.repoRoot, 'apps/pipeline/out/cache/cuenca-broll');
  if (!existsSync(cacheDir)) mkdirSync(cacheDir, { recursive: true });

  const out: SelectedCuencaBrollClip[] = [];
  for (const item of ranked) {
    if (out.length >= maxClips) break;
    const localPath = resolve(cacheDir, `${item.entry.id}.mp4`);
    if (!existsSync(localPath)) {
      try {
        const res = await fetch(item.entry.r2Url, { signal: AbortSignal.timeout(20_000) });
        if (!res.ok) continue;
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.byteLength < 10_000) continue;
        writeFileSync(localPath, buf);
      } catch {
        continue;
      }
    }

    out.push({
      id: item.entry.id,
      path: localPath,
      duration: Math.max(3, item.entry.durationSec || 6),
      startSec: item.startSec,
      dedupKey: item.dedupKey,
      tags: `cuenca_propio, ${item.entry.neighborhood}, ${item.entry.topics.slice(0, 3).join(', ')}`,
    });
  }

  return out;
}
