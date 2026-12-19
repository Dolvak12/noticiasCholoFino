import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export interface CuencaBankPhotoEntry {
  id: string;
  file: string;
  topics: string[];
  creditLabel: string;
  sourceTitle?: string;
  width?: number;
  height?: number;
  lat?: number;
  lon?: number;
  capturedAt?: string;
  timeOfDay?: 'day' | 'dawn' | 'dusk' | 'night';
  visualCue?: string;
}

export interface SelectedCuencaBankPhoto {
  id: string;
  filePath: string;
  creditLabel: string;
  lat?: number;
  lon?: number;
}

export interface CuencaReferencePhoto {
  id: string;
  filePath: string;
  creditLabel: string;
  visualCue: string;
  isNightShot: boolean;
  relightToDaytime: boolean;
  isUserOwnPhoto: boolean;
  role?: 'subject' | 'streetscape';
  gpsMatched?: boolean;
  lat?: number;
  lon?: number;
}

const CUENCA_STORY_RE =
  /\b(cuenca|azuay|etapa|emov|centrosur|tranvia|tomebamba|yanuncay|machangara|parque calderon|catedral|alcaldia de cuenca|concejo cantonal|prefectura del azuay|deportivo cuenca|sayausi|molleturo|sustag|gualaceo|paute|giron|turi|cajas|ba[ñn]os|ricaurte)\b/i;

const NIGHT_STORY_RE =
  /\b(noche|nocturn[oa]s?|madrugada|anoche|oscuro|oscuridad|velada|alumbrado|apagon\w*\s+nocturn)\b/i;

export const HIGH_CONFIDENCE_LANDMARK_TOPICS: ReadonlySet<string> = new Set([
  'catedral',
  'parque calderon',
  'centro historico',
  'tomebamba',
  'rio',
  'barranco',
  'puente',
  'tranvia',
  'emov',
  'movilidad',
  'transporte',
  'bus urbano',
  'bus',
  'etapa',
  'agua',
  'potable',
  'desbordamiento',
  'lluvia',
  'sustag',
  'cajas',
  'mazar',
  'energia',
  'estadio',
  'deportivo cuenca',
  'futbol',
  'torneo',
  'turi',
  'panoramica',
  'alcaldia',
  'municipio',
  'concejo',
  'navidad',
  'nino viajero',
  'faroles',
  'cultura',
  'turismo',
  'ambulancia',
  'cuerpo de bomberos',
  'vehiculo de emergencia',
  'bicicleta publica',
  'aeropuerto',
]);

const DAYTIME_CUENCA_LANDMARK_IDS = [
  'panoramica-turi',
  'puente-roto-barranco',
  'rio-tomebamba',
  'catedral-nueva',
  'tranvia-cuenca',
  'cajas-agua',
] as const;

const LANDMARK_VISUAL_CUES: Record<string, string> = {
  'catedral-nueva':
    'New Cathedral of Cuenca Ecuador with iconic blue-glazed domes, red brick facade, and Andean colonial historic center square',
  'parque-calderon':
    'Parque Calderon plaza in Cuenca Ecuador with the blue Cathedral domes, historic towering Andean Araucaria pines and lush green trees, and red terracotta colonial rooftops under soft Andean clouds',
  'rio-tomebamba':
    'Tomebamba River corridor in Cuenca Ecuador with overhanging historic El Barranco houses, stone embankments, leafy trees, and red clay roof tiles',
  'puente-roto-barranco':
    'El Barranco and Puente Roto historic brick stone bridge along the Tomebamba River in Cuenca Ecuador with terraced Andean houses',
  'tranvia-cuenca':
    'Cuenca Ecuador red-and-silver Tranvia light rail tram gliding cleanly down a heritage Andean avenue paved in stone and asphalt',
  'panoramica-turi':
    'Wide Andean valley panorama of Cuenca Ecuador from Turi showing terracotta clay tile rooftops, church domes, whitewashed facades, and green foothills',
  'cajas-agua':
    'High-altitude Andean paramo lagoon and misty glacial mountain watershed in El Cajas National Park near Cuenca Azuay',
  'estadio-cuenca':
    'Alejandro Serrano Aguilar stadium in Cuenca Ecuador with green football pitch, covered stands, and Andean mountains on the horizon',
  'centro-historico':
    'Calle Larga cobblestone colonial street in Cuenca Centro Historico at evening illuminated by warm heritage streetlamps and wooden balconies',
};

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

const UMBRELLA_BANK_TOPICS: ReadonlySet<string> = new Set([
  'movilidad',
  'transporte',
  'cultura',
  'turismo',
  'comercio',
  'economia',
  'politica',
  'alcaldia',
  'municipio',
  'concejo',
  'energia',
  'emergencia',
  'lluvia',
  'centro',
  'via',
  'avenida',
]);

// Interior glass/windshield shots produce window-reflection artifacts in FLUX.2 spatial conditioning
const NOISY_INTERIOR_REF_TOPICS: ReadonlySet<string> = new Set([
  'ventana',
  'ventanas',
  'interior',
  'pasamanos',
  'asientos',
  'cabina de conduccion',
  'panel de control',
  'cartel',
  'publicidad',
  'farmacia',
]);

const NOISY_STREETSCAPE_TOPICS: ReadonlySet<string> = new Set([
  ...NOISY_INTERIOR_REF_TOPICS,
  'valla publicitaria',
]);

const STREETSCAPE_TOPICS: ReadonlySet<string> = new Set([
  'calle',
  'avenida',
  'acera',
  'infraestructura urbana',
  'arquitectura urbana',
  'centro historico',
  'comercio',
  'plaza',
  'arboles',
  'trafico vehicular',
  'cielo nublado',
  'paisaje urbano',
]);

const SUBJECT_ONLY_TOPICS: ReadonlySet<string> = new Set([
  'bus urbano',
  'bus rojo',
  'tranvia',
  'ambulancia',
  'cuerpo de bomberos',
  'vehiculo de emergencia',
  'bicicleta publica',
]);

function hasNoisyInterior(entry: CuencaBankPhotoEntry): boolean {
  return (entry.topics || []).some((kw) => NOISY_INTERIOR_REF_TOPICS.has(normalizeText(kw)));
}

function isCleanExteriorStreetscape(entry: CuencaBankPhotoEntry): boolean {
  const topicsNorm = (entry.topics || []).map((kw) => normalizeText(kw));
  if (topicsNorm.some((kw) => NOISY_STREETSCAPE_TOPICS.has(kw))) return false;
  return topicsNorm.some((kw) => STREETSCAPE_TOPICS.has(kw));
}

function getPrimarySubjectTopics(entry: CuencaBankPhotoEntry): Set<string> {
  const matched = new Set<string>();
  for (const kw of entry.topics || []) {
    const kwNorm = normalizeText(kw);
    if (SUBJECT_ONLY_TOPICS.has(kwNorm)) matched.add(kwNorm);
  }
  return matched;
}

function isPrimarySubjectOnly(entry: CuencaBankPhotoEntry): boolean {
  return getPrimarySubjectTopics(entry).size > 0;
}

/**
 * Scores how clean and canonical an exterior Cuenca photo is as a FLUX.2 `image 1` subject
 * reference (promoting clear red-and-white buses and unoccluded street angles while penalizing
 * windshield interiors, non-red white buses, rear-only angles, and billboard/signage clutter).
 */
export function computeSubjectReferenceCleanliness(entry: CuencaBankPhotoEntry): number {
  const cue = normalizeText(entry.visualCue || '');
  const topicsNorm = (entry.topics || []).map((t) => normalizeText(t));
  let score = 0;

  if (
    hasNoisyInterior(entry) ||
    /\b(interior|from inside|through a window|dashboard|windshield)\b/.test(cue)
  ) {
    score -= 2.5;
  }
  if (/\bwhite city bus\b|\bwhite bus\b/.test(cue)) {
    score -= 3.5;
  }
  if (/\b(rear view|back of|from behind|license plate)\b/.test(cue)) {
    score -= 2.2;
  }
  if (
    topicsNorm.some((t) => t === 'valla publicitaria' || t === 'publicidad' || t === 'cartel') ||
    /\b(billboard|advertisement|signage|store sign|graffiti)\b/.test(cue)
  ) {
    score -= 1.2;
  }

  if (/\b(red public bus|red and white|bright red public|red transit bus|red city bus)\b/.test(cue)) {
    score += 2.2;
  }
  if (/\b(side view|three-quarter|front|cobblestone|colonial street|driving on an asphalt)\b/.test(cue)) {
    score += 1.2;
  }
  return score;
}

function matchesTopicFlexible(haystack: string, keywordNorm: string): boolean {
  if (!haystack || !keywordNorm) return false;
  if (matchesTopicKeyword(haystack, keywordNorm)) return true;
  const parts = keywordNorm.split(' ').filter(Boolean);
  if (parts.length === 0 || parts.some((p) => p.length < 3)) return false;
  const flexPattern = parts
    .map((p) => {
      const stem = p.length >= 5 ? p.replace(/(?:es|s)$/, '') : p;
      const escaped = stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return `${escaped}(?:es|s)?`;
    })
    .join('\\s+');
  return new RegExp(`(?:^|[^a-z0-9])${flexPattern}(?:$|[^a-z0-9])`).test(haystack);
}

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

function loadCuencaBankManifest(webPublicDir: string): {
  bankDir: string;
  entries: CuencaBankPhotoEntry[];
} | null {
  const bankDir = resolve(webPublicDir, 'images/cuenca-bank');
  const manifestPath = resolve(bankDir, 'manifest.json');
  if (!existsSync(manifestPath)) return null;

  try {
    const parsed = JSON.parse(readFileSync(manifestPath, 'utf-8'));
    if (!Array.isArray(parsed)) return null;
    return { bankDir, entries: parsed as CuencaBankPhotoEntry[] };
  } catch {
    return null;
  }
}

function isCuencaContextStory(title: string, summary: string | undefined, category: string, zone?: string): boolean {
  const isCuencaZone = zone === 'Cuenca' || zone === 'Azuay';
  const haystack = normalizeText(`${title} ${summary || ''} ${category}`);
  return isCuencaZone || CUENCA_STORY_RE.test(haystack);
}

function isNightBankEntry(entry: CuencaBankPhotoEntry): boolean {
  if (entry.timeOfDay === 'day' || entry.timeOfDay === 'dawn') {
    return false;
  }
  if (entry.timeOfDay === 'night') {
    return true;
  }
  const topicsNorm = (entry.topics || []).map((t) => normalizeText(t));
  if (
    topicsNorm.some(
      (t) => t === 'noche' || t === 'iluminacion nocturna' || t === 'alumbrado publico'
    )
  ) {
    return true;
  }
  if (entry.sourceTitle && /\bat night\b/i.test(entry.sourceTitle)) {
    return true;
  }
  if (entry.capturedAt) {
    const hourMatch = /T(\d{2}):/.exec(entry.capturedAt);
    if (hourMatch) {
      const hour = Number(hourMatch[1]);
      if (Number.isFinite(hour) && (hour >= 18 || hour < 6)) return true;
    }
  }
  return false;
}

function isUserOwnBankEntry(entry: CuencaBankPhotoEntry): boolean {
  return normalizeText(entry.creditLabel).includes('archivo propio');
}

function buildVisualCueForEntry(entry: CuencaBankPhotoEntry, relightToDaytime = false): string {
  if (entry.visualCue?.trim() && !relightToDaytime) {
    return entry.visualCue.trim();
  }
  const preset = LANDMARK_VISUAL_CUES[entry.id];
  if (preset) {
    if (relightToDaytime && entry.id === 'centro-historico') {
      return 'Calle Larga colonial street corridor in Cuenca Centro Historico in bright natural Andean midday sunlight under clear daytime sky with warm heritage balconies';
    }
    return preset;
  }

  const isNight = isNightBankEntry(entry);
  const topicsNorm = (entry.topics || []).map((t) => normalizeText(t));
  const detailParts: string[] = [];

  if (topicsNorm.some((t) => /bus urbano|transporte|pasajeros/.test(t))) {
    detailParts.push('Cuenca public transit urban bus corridor');
  } else if (topicsNorm.some((t) => /ambulancia|bomberos|vehiculo de emergencia/.test(t))) {
    detailParts.push('Cuenca municipal emergency unit response street');
  } else if (topicsNorm.some((t) => /catedral|parque calderon|arquitectura colonial/.test(t))) {
    detailParts.push('Cuenca historic center colonial facades and Parque Calderon stone plaza');
  } else if (topicsNorm.some((t) => /aeropuerto/.test(t))) {
    detailParts.push('Cuenca urban terminal avenue and Andean foothills skyline');
  } else if (topicsNorm.some((t) => /bicicleta/.test(t))) {
    detailParts.push('Cuenca civic bike lane and pedestrian sidewalk corridor');
  } else {
    detailParts.push('authentic Cuenca Ecuador urban streetscape with local architecture and sidewalks');
  }

  detailParts.push(
    relightToDaytime
      ? 'bright natural Andean midday sunlight, clear daytime sky, crisp architectural shadows, warm Cuenca terracotta and colonial facades (transformed from nighttime reference into full daylight)'
      : isNight
        ? 'evening warm amber streetlamps on damp pavement in Cuenca'
        : 'crisp natural Andean daylight and terracotta architecture'
  );
  return detailParts.join(', ');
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
  if (!isCuencaContextStory(input.title, input.summary, input.category, input.zone)) {
    return [];
  }
  const loaded = loadCuencaBankManifest(input.webPublicDir);
  if (!loaded) return [];
  const { bankDir, entries } = loaded;
  const haystack = normalizeText(`${input.title} ${input.summary || ''} ${input.category}`);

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

/**
 * Selects a single high-confidence real photograph from the local Cuenca archive suitable as a
 * primary 16:9 article cover. Returns null outside Cuenca/Azuay, when no specific landmark/GPS
 * match exists, or if all matching landscape photos are already in excludeKeys.
 */
export function selectHighConfidenceRealCuencaCover(input: {
  title: string;
  summary?: string;
  category: string;
  zone?: string;
  slug: string;
  webPublicDir: string;
  excludeKeys?: ReadonlySet<string>;
  articleLat?: number;
  articleLon?: number;
}): SelectedCuencaBankPhoto | null {
  if (!isCuencaContextStory(input.title, input.summary, input.category, input.zone)) {
    return null;
  }
  const loaded = loadCuencaBankManifest(input.webPublicDir);
  if (!loaded) return null;

  const { bankDir, entries } = loaded;
  const haystack = normalizeText(`${input.title} ${input.summary || ''} ${input.category}`);
  const isNightStory = NIGHT_STORY_RE.test(haystack);
  const hasArticleCoords =
    typeof input.articleLat === 'number' &&
    Number.isFinite(input.articleLat) &&
    typeof input.articleLon === 'number' &&
    Number.isFinite(input.articleLon);

  const h = stableHash(input.slug || input.title);
  const candidates = entries
    .map((entry, idx) => {
      const dedupKey = `cuenca-bank:${entry.id}`;
      if (input.excludeKeys?.has(dedupKey) || input.excludeKeys?.has(entry.file)) {
        return null;
      }
      // Keep 16:9 web covers framed around landscape/square photos to avoid heavy vertical cropping
      if (entry.width && entry.height && entry.height > entry.width) {
        return null;
      }

      const filePath = resolve(bankDir, entry.file);
      if (!existsSync(filePath)) return null;

      let topicHits = 0;
      for (const kw of entry.topics || []) {
        const kwNorm = normalizeText(kw);
        if (!kwNorm || WILDCARD_BANK_TOPICS.has(kwNorm)) continue;
        if (!HIGH_CONFIDENCE_LANDMARK_TOPICS.has(kwNorm)) continue;
        if (matchesTopicKeyword(haystack, kwNorm)) {
          topicHits += 1;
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
        if (distKm <= 1.2) gpsBonus = 3;
      }

      if (topicHits === 0 && gpsBonus === 0) return null;

      const nightEntry = isNightBankEntry(entry);
      const lightingBonus = isNightStory ? (nightEntry ? 2 : -0.5) : nightEntry ? -2.5 : 2;
      const tieOffset = ((idx + h) % Math.max(1, entries.length)) * 0.01;

      return {
        id: entry.id,
        filePath,
        creditLabel: entry.creditLabel,
        lat: entry.lat,
        lon: entry.lon,
        score: topicHits * 2.5 + gpsBonus + lightingBonus + tieOffset,
      };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x))
    .sort((a, b) => b.score - a.score);

  if (candidates.length === 0) return null;
  const best = candidates[0]!;
  return {
    id: best.id,
    filePath: best.filePath,
    creditLabel: best.creditLabel,
    ...(typeof best.lat === 'number' && typeof best.lon === 'number'
      ? { lat: best.lat, lon: best.lon }
      : {}),
  };
}

function toCuencaReferencePhoto(
  entry: CuencaBankPhotoEntry,
  filePath: string,
  relightToDaytime: boolean,
  role?: 'subject' | 'streetscape',
  gpsMatched = false
): CuencaReferencePhoto {
  return {
    id: entry.id,
    filePath,
    creditLabel: entry.creditLabel,
    visualCue: buildVisualCueForEntry(entry, relightToDaytime),
    isNightShot: isNightBankEntry(entry),
    relightToDaytime,
    isUserOwnPhoto: isUserOwnBankEntry(entry),
    ...(role ? { role } : {}),
    ...(gpsMatched ? { gpsMatched: true } : {}),
    ...(typeof entry.lat === 'number' && typeof entry.lon === 'number'
      ? { lat: entry.lat, lon: entry.lon }
      : {}),
  };
}

/**
 * Picks up to `maxRefs` (1 or 2) real Cuenca/Azuay photos from cuenca-bank to condition FLUX.2
 * multi-reference image generation. Pairs nocturnal user references with bright daytime Cuenca
 * landmarks during daytime stories so FLUX.2 fuses authentic local architecture and sunlight.
 */
export function pickCuencaBankReferencePhotos(input: {
  title: string;
  summary?: string;
  category: string;
  zone?: string;
  slug: string;
  webPublicDir: string;
  excludeKeys?: ReadonlySet<string>;
  articleLat?: number;
  articleLon?: number;
  maxRefs?: number;
}): CuencaReferencePhoto[] {
  if (!isCuencaContextStory(input.title, input.summary, input.category, input.zone)) {
    return [];
  }
  const loaded = loadCuencaBankManifest(input.webPublicDir);
  if (!loaded) return [];

  const maxRefs = Math.max(1, Math.min(2, input.maxRefs ?? 1));
  const { bankDir, entries } = loaded;
  const haystack = normalizeText(`${input.title} ${input.summary || ''} ${input.category}`);
  const isNightStory = NIGHT_STORY_RE.test(haystack);
  const isBusOnlyStory = /\b(?:bus|buses)\b/.test(haystack) && !/\btranvia\b/.test(haystack);
  const isTramOnlyStory = /\btranvia\b/.test(haystack) && !/\b(?:bus|buses)\b/.test(haystack);
  const isRiverOrNatureStory =
    /\b(rio|rios|tomebamba|yanuncay|machangara|tarqui|barranco|cajas|parque lineal|parque el paraiso|bosque|quebrada|crecida)\b/.test(
      haystack
    ) && !/\b(?:bus|buses|tranvia)\b/.test(haystack);
  const hasTransitVehicleTopic = (entry: CuencaBankPhotoEntry): boolean => {
    const topicsNorm = (entry.topics || []).map((t) => normalizeText(t));
    return (
      entry.id.includes('tranvia') ||
      topicsNorm.some((t) => t === 'bus' || t === 'bus urbano' || t === 'bus rojo' || t === 'tranvia')
    );
  };
  const hasArticleCoords =
    typeof input.articleLat === 'number' &&
    Number.isFinite(input.articleLat) &&
    typeof input.articleLon === 'number' &&
    Number.isFinite(input.articleLon);

  const h = stableHash(input.slug || input.title);
  const scoredMatches = entries
    .map((entry, idx) => {
      const filePath = resolve(bankDir, entry.file);
      if (!existsSync(filePath)) return null;

      const entryTopicsNorm = (entry.topics || []).map((t) => normalizeText(t));
      const entryIsTram =
        entry.id.includes('tranvia') ||
        (entryTopicsNorm.includes('tranvia') && !entryTopicsNorm.some((t) => t.includes('bus')));
      const entryIsBus =
        entryTopicsNorm.some((t) => t === 'bus' || t === 'bus urbano' || t === 'bus rojo') &&
        !entryTopicsNorm.includes('tranvia');
      if (isBusOnlyStory && entryIsTram) return null;
      if (isTramOnlyStory && entryIsBus) return null;
      if (isRiverOrNatureStory && hasTransitVehicleTopic(entry)) return null;

      let topicWeightSum = 0;
      let specificTopicHits = 0;
      for (const kw of entry.topics || []) {
        const kwNorm = normalizeText(kw);
        if (!kwNorm || WILDCARD_BANK_TOPICS.has(kwNorm)) continue;
        if (matchesTopicFlexible(haystack, kwNorm)) {
          specificTopicHits += 1;
          topicWeightSum += UMBRELLA_BANK_TOPICS.has(kwNorm)
            ? 1.5
            : kwNorm.includes(' ')
              ? 5.0
              : 3.5;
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
        if (distKm <= 1.5) gpsBonus = 3;
      }

      if (specificTopicHits === 0 && gpsBonus === 0) return null;

      const isNightShot = isNightBankEntry(entry);
      const isUserOwnPhoto = isUserOwnBankEntry(entry);
      const noisyInterior = hasNoisyInterior(entry);
      const lightingAdjustment = isNightStory
        ? isNightShot
          ? 2
          : -1.5
        : !isNightShot
          ? isUserOwnPhoto
            ? noisyInterior
              ? 0.5
              : 3.5
            : 2
          : isUserOwnPhoto
            ? noisyInterior
              ? -5
              : -0.8
            : -4;
      const recentlyUsedPenalty =
        input.excludeKeys?.has(`cuenca-bank:${entry.id}`) || input.excludeKeys?.has(entry.file)
          ? -0.25
          : 0;
      const tieOffset = ((idx + h) % Math.max(1, entries.length)) * 0.01;
      const subjectCleanlinessBonus = computeSubjectReferenceCleanliness(entry);

      return {
        entry,
        filePath,
        isNightShot,
        isUserOwnPhoto,
        hasNoisyInterior: noisyInterior,
        gpsBonus,
        score:
          topicWeightSum +
          gpsBonus +
          lightingAdjustment +
          subjectCleanlinessBonus +
          recentlyUsedPenalty +
          tieOffset,
      };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x))
    .sort((a, b) => b.score - a.score);

  const daytimeLandmarks = DAYTIME_CUENCA_LANDMARK_IDS.map((landmarkId) =>
    entries.find((e) => e.id === landmarkId)
  ).filter((entry): entry is CuencaBankPhotoEntry => {
    if (!entry) return false;
    return existsSync(resolve(bankDir, entry.file));
  });

  const daytimeUserPhotos = entries.filter(
    (e) =>
      !isNightBankEntry(e) &&
      isUserOwnBankEntry(e) &&
      !(e.topics || []).some((kw) => NOISY_INTERIOR_REF_TOPICS.has(normalizeText(kw))) &&
      existsSync(resolve(bankDir, e.file))
  );

  const preferredDayPool = [
    ...daytimeUserPhotos,
    ...daytimeLandmarks.filter((l) => !daytimeUserPhotos.some((u) => u.id === l.id)),
  ];

  const nonNightPool = entries.filter(
    (e) => !isNightBankEntry(e) && existsSync(resolve(bankDir, e.file))
  );

  let primaryRef: CuencaReferencePhoto | null = null;
  let primaryEntry: CuencaBankPhotoEntry | null = null;
  if (
    scoredMatches.length > 0 &&
    (isNightStory || !scoredMatches[0]!.isNightShot || scoredMatches[0]!.isUserOwnPhoto)
  ) {
    const pick = scoredMatches[0]!;
    const relightToDaytime = !isNightStory && pick.isNightShot;
    primaryEntry = pick.entry;
    primaryRef = toCuencaReferencePhoto(
      pick.entry,
      pick.filePath,
      relightToDaytime,
      isPrimarySubjectOnly(pick.entry) ? 'subject' : 'streetscape',
      pick.gpsBonus > 0
    );
  } else {
    const pool = preferredDayPool.length > 0 ? preferredDayPool : nonNightPool;
    const fallbackList = pool.length > 0 ? pool : scoredMatches.map((m) => m.entry);
    if (fallbackList.length === 0) return [];

    const unusedFirst = fallbackList.filter(
      (e) => !input.excludeKeys?.has(`cuenca-bank:${e.id}`) && !input.excludeKeys?.has(e.file)
    );
    const candidatePool = unusedFirst.length > 0 ? unusedFirst : fallbackList;
    const chosen = candidatePool[h % candidatePool.length]!;
    primaryEntry = chosen;
    primaryRef = toCuencaReferencePhoto(
      chosen,
      resolve(bankDir, chosen.file),
      false,
      'streetscape'
    );
  }

  const results: CuencaReferencePhoto[] = [primaryRef];
  if (maxRefs < 2) return results;

  const isDistinctEntry = (entry: CuencaBankPhotoEntry, filePath: string): boolean =>
    entry.id !== primaryRef!.id && filePath !== primaryRef!.filePath;

  const pickLandmarkRef = (): CuencaReferencePhoto | null => {
    const landmarkBase = (preferredDayPool.length > 0 ? preferredDayPool : nonNightPool).filter(
      (e) => isDistinctEntry(e, resolve(bankDir, e.file)) && (!isRiverOrNatureStory || !hasTransitVehicleTopic(e))
    );
    if (landmarkBase.length === 0) return null;
    const unusedLandmark = landmarkBase.filter(
      (e) => !input.excludeKeys?.has(`cuenca-bank:${e.id}`) && !input.excludeKeys?.has(e.file)
    );
    const pool = unusedLandmark.length > 0 ? unusedLandmark : landmarkBase;
    const chosen = pool[(h + 1) % pool.length]!;
    return toCuencaReferencePhoto(chosen, resolve(bankDir, chosen.file), false, 'streetscape');
  };

  const pickStreetscapeRef = (): CuencaReferencePhoto | null => {
    const primarySubjects = primaryEntry ? getPrimarySubjectTopics(primaryEntry) : new Set<string>();
    const sharesPrimarySubject = (entry: CuencaBankPhotoEntry): boolean => {
      if (primarySubjects.size === 0) return false;
      for (const t of getPrimarySubjectTopics(entry)) {
        if (primarySubjects.has(t)) return true;
      }
      return false;
    };

    const userCleanDayStreetscapes = entries.filter((e) => {
      const fp = resolve(bankDir, e.file);
      return (
        existsSync(fp) &&
        isDistinctEntry(e, fp) &&
        !isNightBankEntry(e) &&
        isUserOwnBankEntry(e) &&
        isCleanExteriorStreetscape(e) &&
        (!isRiverOrNatureStory || !hasTransitVehicleTopic(e))
      );
    });
    const crossSubjectDayStreetscapes = userCleanDayStreetscapes.filter(
      (e) => !sharesPrimarySubject(e)
    );

    const anyCleanStreetscapes = entries.filter((e) => {
      const fp = resolve(bankDir, e.file);
      return (
        existsSync(fp) &&
        isDistinctEntry(e, fp) &&
        (isNightStory ? isNightBankEntry(e) : !isNightBankEntry(e)) &&
        isCleanExteriorStreetscape(e) &&
        (!isRiverOrNatureStory || !hasTransitVehicleTopic(e))
      );
    });

    const pool =
      !isNightStory && crossSubjectDayStreetscapes.length > 0
        ? crossSubjectDayStreetscapes
        : !isNightStory && userCleanDayStreetscapes.length > 0
          ? userCleanDayStreetscapes
          : anyCleanStreetscapes;

    if (pool.length === 0) return pickLandmarkRef();
    const unused = pool.filter(
      (e) => !input.excludeKeys?.has(`cuenca-bank:${e.id}`) && !input.excludeKeys?.has(e.file)
    );
    const candidatePool = unused.length > 0 ? unused : pool;
    const chosen = candidatePool[(h + 1) % candidatePool.length]!;
    return toCuencaReferencePhoto(chosen, resolve(bankDir, chosen.file), false, 'streetscape');
  };

  let secondaryRef: CuencaReferencePhoto | null = null;
  if (!isNightStory && primaryRef.relightToDaytime) {
    // Pair night-relight reference with an authentic daytime Cuenca streetscape for natural overcast light
    secondaryRef = pickStreetscapeRef();
  } else if (primaryRef.role === 'subject') {
    // Forced Dual-Ref: pair subject photo (image 1) with an open everyday Cuenca streetscape (image 2)
    secondaryRef = pickStreetscapeRef();
  }

  if (!secondaryRef) {
    const preferredMatch = scoredMatches.find((m) => {
      if (!isDistinctEntry(m.entry, m.filePath)) return false;
      if (isNightStory) return m.isNightShot;
      return !m.isNightShot && isCleanExteriorStreetscape(m.entry);
    });
    const fallbackMatch =
      preferredMatch ||
      scoredMatches.find(
        (m) => isDistinctEntry(m.entry, m.filePath) && (isNightStory || !m.hasNoisyInterior)
      );
    if (fallbackMatch) {
      secondaryRef = toCuencaReferencePhoto(
        fallbackMatch.entry,
        fallbackMatch.filePath,
        !isNightStory && fallbackMatch.isNightShot,
        'streetscape'
      );
    }
  }

  if (!secondaryRef) {
    secondaryRef = pickStreetscapeRef();
  }

  if (secondaryRef) {
    results.push(secondaryRef);
  }
  return results;
}

/**
 * Picks a real Cuenca/Azuay photo from cuenca-bank to condition FLUX.2 image generation and inject
 * verified local architectural cues. Returns null for stories outside Cuenca/Azuay.
 */
export function pickCuencaBankReferencePhoto(input: {
  title: string;
  summary?: string;
  category: string;
  zone?: string;
  slug: string;
  webPublicDir: string;
  excludeKeys?: ReadonlySet<string>;
  articleLat?: number;
  articleLon?: number;
}): CuencaReferencePhoto | null {
  return pickCuencaBankReferencePhotos({ ...input, maxRefs: 1 })[0] ?? null;
}
