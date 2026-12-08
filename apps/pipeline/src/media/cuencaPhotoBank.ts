import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export interface CuencaBankPhotoEntry {
  id: string;
  file: string;
  topics: string[];
  creditLabel: string;
}

export interface SelectedCuencaBankPhoto {
  id: string;
  filePath: string;
  creditLabel: string;
}

const CUENCA_STORY_RE =
  /\b(cuenca|azuay|etapa|emov|centrosur|tranvia|tomebamba|yanuncay|machangara|parque calderon|catedral|alcaldia de cuenca|concejo cantonal|prefectura del azuay|deportivo cuenca|sayausi|molleturo|sustag|gualaceo|paute|giron|turi|cajas|ba[ñn]os|ricaurte)\b/i;

function normalizeText(text: string): string {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function stableHash(str: string): number {
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = (h * 31 + str.charCodeAt(i)) >>> 0;
  }
  return h;
}

/**
 * Selects real, visually verified Creative Commons Cuenca landmark photographs
 * matching the story's domain (water/Sústag, mobility/Tram, Parque Calderón/politics, sports, cityscapes)
 * so Cuenca stories showcase authentic local scenes instead of foreign stock filler.
 */
export function selectCuencaBankPhotos(input: {
  title: string;
  summary?: string;
  category: string;
  zone?: string;
  slug: string;
  webPublicDir: string;
  count?: number;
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

  const h = stableHash(input.slug || input.title);
  const scored = entries
    .map((entry, idx) => {
      const filePath = resolve(bankDir, entry.file);
      if (!existsSync(filePath)) return null;

      let topicHits = 0;
      for (const kw of entry.topics || []) {
        if (haystack.includes(normalizeText(kw))) {
          topicHits += 1;
        }
      }

      // Deterministic tie-breaker rotation by slug so articles do not always pick the same hero frame
      const tieOffset = ((idx + h) % Math.max(1, entries.length)) * 0.01;
      return {
        id: entry.id,
        filePath,
        creditLabel: entry.creditLabel,
        score: topicHits * 2 + tieOffset,
      };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x))
    .sort((a, b) => b.score - a.score);

  const desired = Math.max(1, input.count ?? 3);
  return scored.slice(0, desired).map(({ id, filePath, creditLabel }) => ({
    id,
    filePath,
    creditLabel,
  }));
}
