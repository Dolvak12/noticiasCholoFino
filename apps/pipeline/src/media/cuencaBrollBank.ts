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
  sector?: string;
  parroquia?: string;
  topics: string[];
  creditLabel: string;
  timeOfDay?: 'day' | 'night';
  quality?: 'good' | 'reject';
  approvalStatus?: 'approved' | 'pending' | 'rejected';
  hasCloseFaces?: boolean;
  description?: string;
  tool?: string;
  account?: string;
  model?: string;
  resolution?: string;
  orientation?: 'portrait' | 'landscape' | 'square';
  sha256?: string;
  syntheticIllustrative?: boolean;
}

export interface CuencaBrollSearchFilters {
  query?: string;
  sector?: string;
  timeOfDay?: 'day' | 'night';
  includeRejected?: boolean;
  allowSynthetic?: boolean;
  orientation?: 'portrait' | 'landscape' | 'square';
}

export interface CuencaBrollCoverageSummary {
  total: number;
  approved: number;
  rejected: number;
  pending: number;
  dayCount: number;
  nightCount: number;
  syntheticCount: number;
  missingGpsCount: number;
  missingSha256Count: number;
  sectors: Record<string, number>;
}

/**
 * Searches the Cuenca B-roll catalog using non-breaking filters (sector, day/night, synthetic flag, text).
 */
export function searchCuencaBrollCatalog(
  entries: CuencaBrollEntry[],
  filters: CuencaBrollSearchFilters = {}
): CuencaBrollEntry[] {
  const q = normalizeText(filters.query || '');
  const sectorFilter = normalizeText(filters.sector || '');
  return entries.filter((entry) => {
    const isRejected = entry.quality === 'reject' || entry.approvalStatus === 'rejected';
    if (!filters.includeRejected && isRejected) return false;
    if (filters.allowSynthetic === false && entry.syntheticIllustrative) return false;
    if (filters.timeOfDay && entry.timeOfDay !== filters.timeOfDay) return false;
    if (filters.orientation && entry.orientation !== filters.orientation) return false;
    if (sectorFilter) {
      const haySector = normalizeText(`${entry.sector || ''} ${entry.parroquia || ''} ${entry.neighborhood || ''}`);
      if (!haySector.includes(sectorFilter)) return false;
    }
    if (q) {
      const hay = normalizeText(
        `${entry.id} ${entry.neighborhood} ${entry.sector || ''} ${entry.parroquia || ''} ${entry.description || ''} ${(entry.topics || []).join(' ')}`
      );
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

/**
 * Computes coverage metrics over the B-roll manifest to surface gaps (sectors, day/night, GPS, SHA-256).
 */
export function summarizeCuencaBrollCoverage(
  entries: CuencaBrollEntry[]
): CuencaBrollCoverageSummary {
  const sectors: Record<string, number> = {};
  let approved = 0;
  let rejected = 0;
  let pending = 0;
  let dayCount = 0;
  let nightCount = 0;
  let syntheticCount = 0;
  let missingGpsCount = 0;
  let missingSha256Count = 0;

  for (const e of entries) {
    if (e.quality === 'reject' || e.approvalStatus === 'rejected') {
      rejected += 1;
    } else if (e.approvalStatus === 'pending') {
      pending += 1;
    } else {
      approved += 1;
    }
    if (e.timeOfDay === 'day') dayCount += 1;
    else if (e.timeOfDay === 'night') nightCount += 1;
    if (e.syntheticIllustrative) syntheticCount += 1;
    if (typeof e.lat !== 'number' || typeof e.lon !== 'number') missingGpsCount += 1;
    if (!e.sha256) missingSha256Count += 1;

    const sectorKey = (e.sector || e.neighborhood || 'Sin sector').trim() || 'Sin sector';
    sectors[sectorKey] = (sectors[sectorKey] || 0) + 1;
  }

  return {
    total: entries.length,
    approved,
    rejected,
    pending,
    dayCount,
    nightCount,
    syntheticCount,
    missingGpsCount,
    missingSha256Count,
    sectors,
  };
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
  synthetic?: boolean;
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

const SPECIALIZED_AIRPORT_ENTRY_RE = /\b(aeropuerto|vuelo|vuelos|avion|aviones|pista|aerolinea|terminal aerea)\b/i;
const SPECIALIZED_AIRPORT_NEWS_RE = /\b(aeropuerto|vuelo|vuelos|avion|aviones|aereo|aerea|aerolinea|mariscal la mar)\b/i;
const SPECIALIZED_STADIUM_ENTRY_RE = /\b(estadio|futbol|cancha|deportivo cuenca|serrano aguilar)\b/i;
const SPECIALIZED_STADIUM_NEWS_RE = /\b(estadio|futbol|liga|partido|deportivo|cuenca fc|torneo|campeonato|gol|cancha)\b/i;
const RURAL_OR_RIVER_ENTRY_RE = /\b(paute|gualaceo|chordeleg|sigsig|giron|sayausi|santa barbara|tomebamba|yanuncay|tarqui|machangara)\b/i;
const URBAN_MOBILITY_NEWS_RE = /\b(moto|motocicleta|motocicletas|transito|movilidad|trafico|avenida|calle|ordenanza|emov|vehiculo|vehiculos|bus|buses|tranvia|semaforo|multa|multas|sancion|conducir|conductor|conductores|licencia|casco|ocupantes)\b/i;
const URBAN_CUENCA_ENTRY_RE = /\b(avenida|calle|trafico|transito|movilidad|centro historico|solano|ordonez lasso|monay|autopista|terminal|tranvia|bus|buses|calderon|catedral|barranco)\b/i;

/**
 * Prevents off-topic specialized Cuenca/Azuay B-roll (e.g. airport planes, stadiums, rural rivers)
 * from appearing in unrelated urban mobility/city stories during the relaxed local fallback pass.
 */
export function isRelaxedCuencaBrollCompatible(
  entry: CuencaBrollEntry,
  haystackNormalized: string
): boolean {
  const entryHay = normalizeText(
    `${entry.id} ${entry.neighborhood} ${entry.sector || ''} ${entry.parroquia || ''} ${entry.description || ''} ${(entry.topics || []).join(' ')}`
  );
  if (SPECIALIZED_AIRPORT_ENTRY_RE.test(entryHay) && !SPECIALIZED_AIRPORT_NEWS_RE.test(haystackNormalized)) {
    return false;
  }
  if (SPECIALIZED_STADIUM_ENTRY_RE.test(entryHay) && !SPECIALIZED_STADIUM_NEWS_RE.test(haystackNormalized)) {
    return false;
  }
  const ruralOrRiverMatch = entryHay.match(RURAL_OR_RIVER_ENTRY_RE);
  if (ruralOrRiverMatch) {
    const matchedTerm = ruralOrRiverMatch[1] || '';
    const newsMentionsRuralOrWater =
      (matchedTerm && haystackNormalized.includes(matchedTerm)) ||
      /\b(rio|rios|caudal|lluvia|lluvias|inundacion|deslizamiento|derrumbe|el nino|etapa|agua|embalse|azuay)\b/i.test(
        haystackNormalized
      );
    if (URBAN_MOBILITY_NEWS_RE.test(haystackNormalized) && !newsMentionsRuralOrWater) {
      return false;
    }
  }
  return true;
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
  /** Bloque 3: prohíbe clips sintéticos/IA como evidencia en sucesos de seguridad o incidentes. */
  disallowSyntheticForEvidence?: boolean;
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
        if (entry.quality === 'reject' || entry.approvalStatus === 'rejected') return null;
        if (input.disallowSyntheticForEvidence && entry.syntheticIllustrative) return null;
        if (input.excludeCloseFaces && entry.hasCloseFaces) return null;
        if ((entry.durationSec || 0) < minDurationSec) return null;
        if (!ignoreNightFilter && input.strictRelevance && input.preferDaytime && entry.timeOfDay === 'night') {
          return null;
        }
        if (!input.strictRelevance && !isRelaxedCuencaBrollCompatible(entry, haystack)) {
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
        let urbanMobilityBonus = 0;
        if (!input.strictRelevance && URBAN_MOBILITY_NEWS_RE.test(haystack)) {
          const entryHay = normalizeText(
            `${entry.id} ${entry.neighborhood} ${entry.sector || ''} ${(entry.topics || []).join(' ')}`
          );
          if (URBAN_CUENCA_ENTRY_RE.test(entryHay)) {
            urbanMobilityBonus = 1.5;
          }
        }
        const tieOffset = ((idx + h) % Math.max(1, entries.length)) * 0.01;
        return {
          entry,
          dedupKey,
          startSec: slice.startSec,
          score: topicHits * 2 + gpsBonus + urbanMobilityBonus + tieOffset,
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
      synthetic: Boolean(item.entry.syntheticIllustrative),
      tags: `cuenca_propio, ${item.entry.neighborhood}, ${item.entry.topics.slice(0, 3).join(', ')}`,
    });
  }

  return out;
}
