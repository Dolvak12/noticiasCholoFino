import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export interface CuencaBankPhotoEntry {
  id: string;
  file: string;
  topics: string[];
  creditLabel: string;
  lat?: number;
  lon?: number;
  capturedAt?: string;
}

export interface SelectedCuencaBankPhoto {
  id: string;
  filePath: string;
  creditLabel: string;
  lat?: number;
  lon?: number;
}

const CUENCA_STORY_RE =
  /\b(cuenca|azuay|etapa|emov|centrosur|tranvia|tomebamba|yanuncay|machangara|parque calderon|catedral|alcaldia de cuenca|concejo cantonal|prefectura del azuay|deportivo cuenca|sayausi|molleturo|sustag|gualaceo|paute|giron|turi|cajas|ba[ñn]os|ricaurte)\b/i;

export const WILDCARD_BANK_TOPICS = new Set([
  'cuenca',
  'azuay',
  'actualidad',
  'ciudad',
  'ecuador',
  'calle',
  'via',
  'noticias',
]);

export function haversineDistanceKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const rKm = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * rKm * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function normalizeText(text: string): string {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function matchesTopicKeyword(haystack: string, keywordNorm: string): boolean {
  if (!haystack || !keywordNorm) return false;
  const escaped = keywordNorm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`).test(haystack);
}

function stableHash(str: string): number {
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = (h * 31 + str.charCodeAt(i)) >>> 0;
  }
  return h;
}

/**
 * Selects real, visually verified Cuenca landmark photographs matching specific domain topics
 * or article GPS coordinates, strictly skipping generic wildcard filler and recently used photos.
 */
export function selectCuencaBankPhotos(input: {
  title: string;
  summary?: string;
  category: string;
  zone?: string;
  slug: string;
  webPublicDir: string;
  count?: number;
  excludeKeys?: ReadonlySet<string>;
  articleLat?: number;
  articleLon?: number;
}): SelectedCuencaBankPhoto[] {
  const bankDir = resolve(input.webPublicDir, 'images/cuenca-bank');
  const manifestPath = resolve(bankDir, 'manifest.json');
  if (!existsSync(manifestPath)) return [];

  const isCuencaZone = input.zone === 'Cuenca' || input.zone === 'Azuay';
  const haystack = normalizeText(`${input.title} ${input.summary || ''} ${input.category}`);
  if (!isCuencaZone && !CUENCA_STORY_RE.test(haystack)) {
    return [];
  }

  let entries: CuencaBankPhotoEntry[] = [];
  try {
    const parsed = JSON.parse(readFileSync(manifestPath, 'utf-8'));
    if (Array.isArray(parsed)) entries = parsed as CuencaBankPhotoEntry[];
  } catch {
    return [];
  }

  const hasArticleCoords =
    typeof input.articleLat === 'number' &&
    Number.isFinite(input.articleLat) &&
    typeof input.articleLon === 'number' &&
    Number.isFinite(input.articleLon);

  const h = stableHash(input.slug || input.title);
  const scored = entries
    .map((entry, idx) => {
      const dedupKey = `cuenca-bank:${entry.id}`;
      if (input.excludeKeys?.has(dedupKey) || input.excludeKeys?.has(entry.file)) {
        return null;
      }

      const filePath = resolve(bankDir, entry.file);
      if (!existsSync(filePath)) return null;

      let specificTopicHits = 0;
      for (const kw of entry.topics || []) {
        const kwNorm = normalizeText(kw);
        if (!kwNorm || WILDCARD_BANK_TOPICS.has(kwNorm)) continue;
        if (matchesTopicKeyword(haystack, kwNorm)) {
          specificTopicHits += 1;
        }
      }

      let gpsBonus = 0;
      if (
        hasArticleCoords &&
        typeof entry.lat === 'number' &&
        Number.isFinite(entry.lat) &&
        typeof entry.lon === 'number' &&
        Number.isFinite(entry.lon)
      ) {
        const distKm = haversineDistanceKm(input.articleLat!, input.articleLon!, entry.lat, entry.lon);
        if (distKm <= 1.2) gpsBonus = 2.5;
      }

      // Require real thematic relevance or verified GPS proximity so unrelated notes get custom AI instead of repeated street photos
      if (specificTopicHits === 0 && gpsBonus === 0) {
        return null;
      }

      const tieOffset = ((idx + h) % Math.max(1, entries.length)) * 0.01;
      return {
        id: entry.id,
        filePath,
        creditLabel: entry.creditLabel,
        lat: entry.lat,
        lon: entry.lon,
        score: specificTopicHits * 2 + gpsBonus + tieOffset,
      };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x))
    .sort((a, b) => b.score - a.score);

  const desired = Math.max(1, input.count ?? 3);
  return scored.slice(0, desired).map(({ id, filePath, creditLabel, lat, lon }) => ({
    id,
    filePath,
    creditLabel,
    ...(typeof lat === 'number' && typeof lon === 'number' ? { lat, lon } : {}),
  }));
}
