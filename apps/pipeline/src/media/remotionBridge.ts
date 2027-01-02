import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';
import { buildDynamicAudioMixFilterGraph, type VideoBrandMemory } from './videoDirector.js';

export type VideoEngineMode = 'legacy' | 'editorial' | 'remotion';
export type VideoEditorialMode = 'standard' | 'investigacion';

export interface InvestigationVideoDocumentQuote {
  sourceLabel: string;
  dateLabel?: string;
  excerpt: string;
  highlightPhrase: string;
  sha256Short?: string;
}

export interface InvestigationVideoBenchmarkBar {
  label: string;
  value: number;
  displayValue?: string;
  highlight?: boolean;
}

export interface InvestigationVideoBenchmarkChart {
  title: string;
  unitLabel: string;
  bars: InvestigationVideoBenchmarkBar[];
  note?: string;
}

export interface InvestigationVideoMilestone {
  date: string;
  label: string;
}

export interface InvestigationVideoInstitutionalResponse {
  entity: string;
  status: 'pending' | 'requested' | 'received' | 'declined';
  summary: string;
  dossierUrl?: string;
}

export interface InvestigationVideoData {
  dossierSlug?: string;
  documentQuote?: InvestigationVideoDocumentQuote;
  benchmarkChart?: InvestigationVideoBenchmarkChart;
  timelineMilestones?: InvestigationVideoMilestone[];
  institutionalResponse?: InvestigationVideoInstitutionalResponse;
}

export interface RemotionLowerThird {
  name: string;
  role: string;
}

export interface RemotionSceneInput {
  imagePath: string;
  videoPath?: string;
  videoStartSec?: number;
  videoDurationSec?: number;
  /** Rótulo honesto para clips que no son del hecho: archivo o recreación. */
  videoTag?: string;
  durationSec: number;
  lowerThird?: RemotionLowerThird;
  bigNumber?: string;
  bigNumberLabel?: string;
}

export interface RemotionCaptionWord {
  word: string;
  start: number;
  end: number;
}

export interface KineticOpeningHook {
  eyebrow: string;
  heroLine: string;
  subLine?: string;
  hasNumericPunch: boolean;
}

export interface MidReelBeatCallout {
  kicker: string;
  headline: string;
}

export interface RemotionNewsReelProps {
  hook: string;
  kineticHook?: KineticOpeningHook;
  midBeatCallout?: MidReelBeatCallout;
  closingQuestion?: string;
  scenes: RemotionSceneInput[];
  captions: RemotionCaptionWord[];
  audioPath: string;
  sourceLabel: string;
  badgeLabel?: string;
  isUrgent?: boolean;
  outroStartSec?: number;
  logoPath?: string;
  /** El dibujo inicial ya trae el titular: no se le monta encima el gancho de apertura. */
  sinGancho?: boolean;
  /** Línea pequeña bajo el cierre, por ejemplo quién presenta. */
  notaCierre?: string;
  /** El audio ya trae voz, música y ruidos mezclados. */
  sonidoListo?: boolean;
  /** Modo editorial: estándar diario o mini-documental estilo Vox para investigaciones. */
  editorialMode?: VideoEditorialMode;
  /** Placas documentales opcionales para editorialMode === 'investigacion'. */
  investigationCards?: InvestigationVideoData;
}

export function resolveVideoEngine(raw?: string): VideoEngineMode {
  // Sin indicación, el motor nuevo: el viejo solo se usa si alguien lo pide por su nombre.
  const norm = (raw ?? process.env.VIDEO_ENGINE ?? '').trim().toLowerCase();
  if (norm === 'remotion' || norm === 'legacy') return norm;
  return 'editorial';
}

export function extractNumericStatForReel(input: {
  title: string;
  hook?: string;
  keyPoints: readonly string[];
  factBox?: ReadonlyArray<{ label: string; value: string }>;
}): { bigNumber: string; bigNumberLabel?: string } | undefined {
  const haystacks = [
    input.title,
    ...(input.factBox || []).map((f) => `${f.value} (${f.label})`),
    ...input.keyPoints,
    input.hook || '',
  ];

  const regex =
    /(?:USD\s*\$?\s*[\d.,]+(?:\s*(?:millones|mil))?|[\d.,]+\s*%|\b\d{1,5}(?:[.,]\d+)?\s+(?:muertes|fallecidos|víctimas|personas|heridos|casos|días|horas|vías|cantones|familias|millones|obras|puntos|beneficiarios|kilómetros|km|años)\b)/i;

  for (const h of haystacks) {
    const m = h.match(regex);
    if (m?.[0]) {
      const value = m[0].replace(/\s+/g, ' ').trim();
      const matchingFact = (input.factBox || []).find((f) =>
        f.value.toLowerCase().includes(value.toLowerCase().split(' ')[0] || '')
      );
      const label = matchingFact?.label
        ? `${matchingFact.label}`
        : undefined;
      return { bigNumber: value, bigNumberLabel: label };
    }
  }

  // "Avenida 24 de Mayo" o "21 de diciembre" llevan números, pero no son una cifra que valga una placa gigante.
  const noEsCifra =
    /\b(?:avenida|av\.|calle|km|kil[oó]metro|parroquia|\d{1,2}\s+de\s+[a-záéíóú]+|\d{1,2}[:h]\d{2})/i;
  for (const f of input.factBox || []) {
    if (/^\D{0,5}\d/.test(f.value) && !noEsCifra.test(f.value)) {
      return {
        bigNumber: f.value.replace(/\s+/g, ' ').trim().slice(0, 48),
        bigNumberLabel: f.label.slice(0, 72),
      };
    }
  }

  return undefined;
}

export function buildProportionalWordTimings(
  text: string,
  startSec: number,
  durationSec: number
): RemotionCaptionWord[] {
  const words = text
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
  if (words.length === 0 || durationSec <= 0) return [];

  const totalWeights = words.reduce((acc, w) => acc + Math.max(2, w.length), 0);
  const out: RemotionCaptionWord[] = [];
  let cursor = startSec;

  for (const word of words) {
    const frac = Math.max(2, word.length) / totalWeights;
    const span = Math.max(0.08, frac * durationSec);
    out.push({
      word,
      start: Number(cursor.toFixed(3)),
      end: Number((cursor + span).toFixed(3)),
    });
    cursor += span;
  }

  return out;
}

export function buildCompactHook(hook: string, title: string): string {
  const candidate = (title || hook || '').replace(/\s+/g, ' ').trim();
  if (candidate.length <= 92) return candidate;
  const sliced = candidate.slice(0, 90);
  const lastSpace = sliced.lastIndexOf(' ');
  return `${(lastSpace > 45 ? sliced.slice(0, lastSpace) : sliced).trim()}…`;
}

function clipAtWordBoundary(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  const sliced = clean.slice(0, Math.max(8, maxLen - 1));
  const lastSpace = sliced.lastIndexOf(' ');
  const base = (lastSpace > Math.floor(maxLen * 0.45) ? sliced.slice(0, lastSpace) : sliced).trim();
  return `${base.replace(/[,:;.\-]+$/, '')}…`;
}

function clipCleanOpeningSubline(text: string, maxLen = 54): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (clean.length <= maxLen) return clean.replace(/…+|\.\.\.$/g, '').trim();

  const firstSentenceEnd = clean.search(/[.!?](?:\s|$)/);
  if (firstSentenceEnd >= 12 && firstSentenceEnd < maxLen) {
    return clean.slice(0, firstSentenceEnd + 1).trim();
  }

  const sliced = clean.slice(0, maxLen).trim();
  const lastSpace = sliced.lastIndexOf(' ');
  let base = (lastSpace > Math.floor(maxLen * 0.45) ? sliced.slice(0, lastSpace) : sliced)
    .trim()
    .replace(/[,:;.\-–—]+$/g, '')
    .trim();

  // Evita dejar números sueltos o palabras colgantes al final del subtítulo de apertura (ej. "... dejó 18")
  const danglingWordRe =
    /\s+(?:dej[oó]|deja[nr]?|dejaron|report[oó]|registr[oó]|caus[oó]|tras|por|para|en|de|del|al|con|sin|sobre|entre|hacia|desde|el|la|los|las|un|una|unos|unas|y|o|e|u|que|su|sus|se|le|les)$/i;
  const danglingNumRe = /\s+\d+(?:[.,]\d+)?$/;
  for (let pass = 0; pass < 4; pass += 1) {
    const trimmed = base.replace(danglingNumRe, '').replace(danglingWordRe, '').trim();
    if (trimmed === base || trimmed.length < 16) break;
    base = trimmed.replace(/[,:;.\-–—]+$/g, '').trim();
  }

  return base;
}

function stripOpeningFillers(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(
      /^(?:urgente|ultima hora|última hora|atención|atencion|en vivo)\s*[:\-–—]?\s*/i,
      ''
    )
    .replace(
      /^(?:en\s+)?(?:cuenca|azuay|quito|guayaquil|ecuador)\s*[:,\-–—]\s*/i,
      ''
    )
    .replace(
      /^(?:autoridades\s+(?:informan|confirman|reportan)\s+que|se\s+registra(?:n)?|reportan|confirman)\s+/i,
      ''
    )
    .trim();
}

/**
 * Extracts a punchy 0–1.5s data-first kinetic opening hook (`eyebrow` + giant `heroLine` + compact `subLine`)
 * prioritizing hard numbers, percentages, or currency figures before falling back to high-tension verbs.
 */
export function buildKineticOpeningHook(input: {
  title: string;
  /** Titular corto escrito para la portada; si existe, manda sobre el recorte automático del título. */
  coverTitle?: string;
  hook?: string;
  badge?: string;
  zone?: string;
  locationLabel?: string;
  keyPoints?: readonly string[];
  factBox?: ReadonlyArray<{ label: string; value: string }>;
  isUrgent?: boolean;
}): KineticOpeningHook {
  const cleanTitle = (input.title || '').replace(/\s+/g, ' ').trim();
  const cleanHook = (input.hook || '').replace(/\s+/g, ' ').trim();
  const cleanBadge = (input.badge || '').replace(/\s+/g, ' ').trim();
  const cleanLoc = (input.locationLabel || input.zone || '').replace(/\s+/g, ' ').trim();

  const eyebrowParts: string[] = [];
  if (input.isUrgent && !/urgente|ultima hora|última hora|alerta|sucesos/i.test(cleanBadge)) {
    eyebrowParts.push('URGENTE');
  }
  if (cleanBadge) {
    eyebrowParts.push(cleanBadge.toUpperCase());
  }
  if (
    cleanLoc &&
    !eyebrowParts.some((p) => p.toLowerCase() === cleanLoc.toLowerCase()) &&
    eyebrowParts.join(' · ').length + cleanLoc.length + 3 <= 32
  ) {
    eyebrowParts.push(cleanLoc.toUpperCase());
  }
  const eyebrow = clipAtWordBoundary(eyebrowParts.join(' · ') || 'CUENCA HOY', 32).replace(/…$/, '');

  const cover = (input.coverTitle || '').replace(/\s+/g, ' ').trim();
  if (cover.length >= 8 && cover.length <= 46) {
    const sub = clipCleanOpeningSubline(cleanHook || stripOpeningFillers(cleanTitle), 54);
    return {
      eyebrow,
      heroLine: cover.toUpperCase(),
      ...(sub && sub.toLowerCase() !== cover.toLowerCase() ? { subLine: sub } : {}),
      hasNumericPunch: /\d/.test(cover),
    };
  }

  const statSources = [
    cleanTitle,
    ...(input.factBox || []).map((f) => `${f.value} ${f.label}`),
    cleanHook,
    ...(input.keyPoints || []),
  ].filter(Boolean);

  const statPatterns: RegExp[] = [
    /(?:[−\-+]\s*)?\d+(?:[.,]\d+)?\s*%(?:\s+(?:de|en|menos|m[aá]s)\s+[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]{3,16})?/i,
    /(?:USD\s*\$?\s*|\$\s*)\d+(?:[.,]\d+)?(?:\s*(?:millones|mil))?(?:\s+(?:de|en|para)\s+[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]{3,14})?/i,
    /\b\d{1,5}(?:[.,]\d+)?\s+(?:muertes|fallecidos|v[ií]ctimas|heridos|detenidos|aprehendidos|sospechosos|siniestros|accidentes|casos|d[ií]as|horas|v[ií]as|cantones|familias|millones|parroquias|veh[ií]culos|retenidos|controles|obras|ovejas|personas|meses)\b/i,
  ];

  let matchedStat = '';
  for (const src of statSources) {
    for (const re of statPatterns) {
      const m = src.match(re);
      if (m?.[0]) {
        const candidate = m[0].replace(/\s+/g, ' ').replace(/\s+%/g, '%').trim();
        if (candidate.length >= 3 && candidate.length <= 32) {
          matchedStat = candidate;
          break;
        }
      }
    }
    if (matchedStat) break;
  }

  const strippedTitle = stripOpeningFillers(cleanTitle) || cleanTitle;
  const strippedHook = stripOpeningFillers(cleanHook) || cleanHook;

  if (matchedStat) {
    let heroLine = matchedStat.toUpperCase();
    // Si la cifra quedó huérfana (ej. "15%"), enriquecer con la etiqueta de factBox.
    if (!heroLine.includes(' ') && heroLine.length <= 6 && Array.isArray(input.factBox)) {
      const bareStat = matchedStat.toLowerCase().replace(/\s+/g, '');
      const matchingFact = input.factBox.find((f) =>
        String(f?.value || '').toLowerCase().replace(/\s+/g, '').includes(bareStat)
      );
      const shortLabel = String(matchingFact?.label || '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 24)
        .trim();
      if (shortLabel) {
        heroLine = `${heroLine} · ${shortLabel.toUpperCase()}`.slice(0, 34);
      }
    }
    let subCandidate = strippedTitle;
    if (subCandidate.toLowerCase().includes(matchedStat.toLowerCase()) && strippedHook) {
      subCandidate = strippedHook;
    }
    if (subCandidate.toLowerCase() === matchedStat.toLowerCase()) {
      subCandidate = cleanTitle;
    }
    const subLine = subCandidate
      ? clipCleanOpeningSubline(subCandidate, 54)
      : undefined;
    return {
      eyebrow,
      heroLine,
      ...(subLine && subLine.toLowerCase() !== heroLine.toLowerCase() ? { subLine } : {}),
      hasNumericPunch: true,
    };
  }

  // Fallback verbal de alto impacto: parte el titular en golpe inicial (3-5 palabras) + bajada inmediata
  const colonIdx = strippedTitle.indexOf(':');
  let heroRaw = '';
  let subRaw = '';
  if (colonIdx >= 6 && colonIdx <= 30) {
    heroRaw = strippedTitle.slice(0, colonIdx).trim();
    subRaw = strippedTitle.slice(colonIdx + 1).trim();
  } else {
    const words = strippedTitle.split(' ').filter(Boolean);
    const heroWords: string[] = [];
    for (const w of words) {
      const next = [...heroWords, w].join(' ');
      if (heroWords.length >= 3 && (heroWords.length >= 5 || next.length > 30)) {
        break;
      }
      heroWords.push(w);
    }
    // "CHOQUE CONTRA POSTE EN" deja la frase colgando: la preposición baja a la segunda línea.
    while (heroWords.length > 2 && /^(?:en|de|del|a|al|la|el|los|las|un|una|y|o|e|que|se|su|sus|por|para|con|sin|tras|ante|sobre|entre|desde)$/i.test(heroWords[heroWords.length - 1]!)) {
      heroWords.pop();
    }
    heroRaw = heroWords.join(' ');
    const rest = words.slice(heroWords.length).join(' ').trim();
    subRaw = rest.length >= 10 ? rest : strippedHook !== strippedTitle ? strippedHook : '';
  }

  const heroLine = clipAtWordBoundary(heroRaw || strippedTitle, 32)
    .replace(/…$/, '')
    .toUpperCase();
  const subLine = subRaw ? clipCleanOpeningSubline(subRaw, 54) : undefined;

  return {
    eyebrow,
    heroLine,
    ...(subLine && subLine.toLowerCase() !== heroLine.toLowerCase() ? { subLine } : {}),
    hasNumericPunch: false,
  };
}

/**
 * Extracts a punchy mid-reel callout (around 3s-8s) with a concrete secondary fact or citizen impact
 * distinct from the opening title/hook, to curb early drop-off between 3s and 10s.
 */
export function buildMidReelRetentionBeat(input: {
  title: string;
  hook?: string;
  keyPoints: readonly string[];
  factBox?: ReadonlyArray<{ label: string; value: string }>;
  zone?: string;
  badge?: string;
}): MidReelBeatCallout | undefined {
  const titleNorm = (input.title || '').toLowerCase().trim();
  const hookNorm = (input.hook || '').toLowerCase().trim();
  const cleanKeyPoints = (input.keyPoints || [])
    .map((k) => k.replace(/\s+/g, ' ').trim())
    .filter((k) => k.length >= 14);

  let chosenHeadline = '';
  // Primero los datos que caben enteros: una frase cortada no engancha.
  const enOrden = [cleanKeyPoints[1], cleanKeyPoints[0], ...cleanKeyPoints.slice(2)].filter((k): k is string => Boolean(k));
  for (const candidate of [...enOrden.filter((k) => k.length <= 76), ...enOrden]) {
    if (!candidate) continue;
    const candLow = candidate.toLowerCase();
    if (candLow === titleNorm || candLow === hookNorm) continue;
    chosenHeadline = candidate;
    break;
  }

  if (!chosenHeadline && input.factBox && input.factBox.length > 0) {
    for (const fact of input.factBox) {
      const val = `${fact.label}: ${fact.value}`.replace(/\s+/g, ' ').trim();
      if (val.length >= 14 && val.toLowerCase() !== titleNorm) {
        chosenHeadline = val;
        break;
      }
    }
  }

  if (!chosenHeadline) return undefined;
  const zoneClean = (input.zone || '').replace(/\s+/g, ' ').trim();
  const badgeClean = (input.badge || '').replace(/\s+/g, ' ').trim();
  const kickerRaw = zoneClean
    ? `DATO CLAVE · ${zoneClean.toUpperCase()}`
    : `${(badgeClean || 'CHOLOFINO').toUpperCase()} · EN DETALLE`;

  return {
    kicker: clipAtWordBoundary(kickerRaw, 28).replace(/…$/, ''),
    headline: clipCleanOpeningSubline(chosenHeadline, 76),
  };
}

export function buildNewsReelProps(input: {
  title: string;
  coverTitle?: string;
  hook: string;
  sourceName: string;
  badge: string;
  zone: string;
  locationLabel?: string;
  featuredPerson?: string;
  keyPoints: readonly string[];
  factBox?: ReadonlyArray<{ label: string; value: string }>;
  photoPaths: readonly string[];
  totalDurationSec: number;
  bodyNarration: string;
  outroNarration: string;
  bodyDurationSec: number;
  outroStartSec: number;
  outroDurationSec: number;
  bodyWordTimings?: ReadonlyArray<{ word: string; start: number; end: number }>;
  mixedAudioPath: string;
  brollClips?: ReadonlyArray<{ path: string; startSec?: number; durationSec?: number; tag?: string }>;
  logoPath?: string;
  closingQuestion?: string;
  /** Mapa del lugar exacto: en sucesos con dibujos ocupa la escena 4 y ningún clip lo tapa. */
  placeMapPath?: string;
  editorialMode?: VideoEditorialMode;
  investigationCards?: InvestigationVideoData;
}): RemotionNewsReelProps {
  const uniquePhotos = Array.from(
    new Set(input.photoPaths.filter((p) => Boolean(p)))
  );
  if (uniquePhotos.length === 0) {
    throw new Error('Remotion requiere al menos una imagen válida para NewsReel.');
  }

  const validBroll = (input.brollClips || []).filter((c) => Boolean(c?.path));
  const totalDur = Math.max(4, Number(input.totalDurationSec.toFixed(2)));
  // Front-loaded retention pacing: tighter early cuts inside 0–10s without breaking 6-photo or 20s parity
  const canUnlockSeven =
    totalDur >= 24 && (uniquePhotos.length >= 7 || (validBroll.length >= 2 && uniquePhotos.length >= 2));
  const maxScenes = canUnlockSeven ? 7 : 6;
  const targetByDur = canUnlockSeven ? 7 : totalDur >= 18 ? 6 : totalDur >= 13 ? 5 : totalDur >= 9 ? 4 : 3;
  let sceneCount =
    uniquePhotos.length >= maxScenes
      ? Math.min(maxScenes, Math.max(targetByDur, Math.min(maxScenes, uniquePhotos.length)))
      : uniquePhotos.length >= 2
        ? Math.min(maxScenes, targetByDur)
        : Math.min(3, targetByDur);
  if (validBroll.length > 0 && totalDur >= 13) {
    sceneCount = Math.max(sceneCount, Math.min(maxScenes, Math.max(targetByDur, 2 + validBroll.length)));
  }
  const hookDur = Number(Math.min(2.2, Math.max(2.0, totalDur * 0.095)).toFixed(2));
  const remaining = Math.max(1.4, totalDur - hookDur);
  const bodyCount = Math.max(1, sceneCount - 1);
  const weightsByBodyCount: Record<number, readonly number[]> = {
    1: [1.0],
    2: [0.42, 0.58],
    3: [0.24, 0.34, 0.42],
    4: [0.18, 0.22, 0.28, 0.32],
    5: [0.12, 0.14, 0.21, 0.25, 0.28],
    6: [0.11, 0.13, 0.16, 0.18, 0.20, 0.22],
  };
  const bodyWeights =
    weightsByBodyCount[bodyCount] ||
    Array.from({ length: bodyCount }, () => Number((1 / bodyCount).toFixed(4)));

  const durations: number[] = [hookDur];
  let allocated = hookDur;
  for (let i = 0; i < bodyCount; i++) {
    const isLast = i === bodyCount - 1;
    const rawDur = isLast
      ? Number(Math.max(1.2, totalDur - allocated).toFixed(2))
      : Number(Math.max(1.4, remaining * (bodyWeights[i] ?? 1 / bodyCount)).toFixed(2));
    durations.push(rawDur);
    allocated += rawDur;
  }

  const stat = extractNumericStatForReel({
    title: input.title,
    hook: input.hook,
    keyPoints: input.keyPoints,
    factBox: input.factBox,
  });

  const sourceLabel = `Cholofino Noticias · ${input.zone}`.slice(0, 96);

  const sameBadgeZone = input.badge.trim().toLowerCase() === input.zone.trim().toLowerCase();
  const lowerThird: RemotionLowerThird | undefined = input.featuredPerson
    ? {
        name: input.featuredPerson.slice(0, 76),
        role: (input.locationLabel || input.badge || input.zone).slice(0, 110),
      }
    : input.locationLabel || input.badge
      ? {
          name: (input.locationLabel || input.zone).slice(0, 76),
          role: (sameBadgeZone ? input.badge : `${input.badge} · ${input.zone}`).slice(0, 110),
        }
      : undefined;

  // La placa de datos sale una sola vez y después del segundo 5: entre 3 y 10 s es donde más gente se va y hace falta imagen.
  const placaRe = /incident_diagram_|editorial_facts_card/i;
  const tarjeta = uniquePhotos.findIndex((p) => /editorial_facts_card/i.test(p));
  const repetibles = uniquePhotos.map((_, i) => i).filter((i) => !placaRe.test(uniquePhotos[i]!));
  const orden = uniquePhotos.map((_, i) => i).filter((i) => i !== tarjeta);
  const posTarjeta = tarjeta >= 0 && orden.length > 0 ? Math.min(3, durations.length - 2) : -1;
  // Tres dibujos seguidos son nueve segundos sin imagen real: con clips suficientes van el primero y el último, intercalados.
  const dibujos = uniquePhotos.map((_, i) => i).filter((i) => /incident_diagram_/i.test(uniquePhotos[i]!));
  const intercalar = validBroll.length >= 3 && repetibles.length > 0 && dibujos.length >= 2 && durations.length >= 6;
  const escenaMapa = intercalar && input.placeMapPath ? 3 : -1;
  const dibujoEn: Record<number, number> = intercalar ? { 2: dibujos[0]!, 4: dibujos[dibujos.length - 1]! } : {};
  const scenePhotoIndices: number[] = [];
  let prevPhotoIdx = -1;
  for (let idx = 0; idx < durations.length; idx++) {
    if (intercalar) {
      scenePhotoIndices.push(dibujoEn[idx] ?? repetibles[idx % repetibles.length]!);
      continue;
    }
    if (posTarjeta >= 1 && repetibles.length > 0) {
      const turno = idx - (idx > posTarjeta ? 1 : 0);
      let elegida = idx === posTarjeta ? tarjeta : turno < orden.length ? orden[turno]! : repetibles[turno % repetibles.length]!;
      if (elegida === prevPhotoIdx && repetibles.length > 1) {
        elegida = repetibles[(repetibles.indexOf(elegida) + 1) % repetibles.length]!;
      }
      scenePhotoIndices.push(elegida);
      prevPhotoIdx = elegida;
      continue;
    }
    let photoIdx =
      idx < uniquePhotos.length
        ? idx
        : uniquePhotos.length > 2
          ? ((idx - 1) % (uniquePhotos.length - 1)) + 1
          : idx % uniquePhotos.length;
    if (uniquePhotos.length > 1 && photoIdx === prevPhotoIdx) {
      photoIdx =
        uniquePhotos.length > 2
          ? (photoIdx % (uniquePhotos.length - 1)) + 1
          : (photoIdx + 1) % uniquePhotos.length;
    }
    scenePhotoIndices.push(photoIdx);
    prevPhotoIdx = photoIdx;
  }

  const protectedGraphicRe = /incident_diagram_|editorial_facts_card|remotion_scene_map/i;
  const lowerThirdIdx = lowerThird && durations.length >= 4 ? Math.min(2, durations.length - 2) : -1;
  const candidateBrollIndices: number[] = [];
  // El primer cuadro decide si se quedan: con clip propio se abre en movimiento, salvo que la nota sea sobre una persona.
  for (const idx of input.featuredPerson ? [1, 2, 3, 4] : [0, 1, 2, 3, 4]) {
    if (idx < durations.length - 1) {
      if (input.featuredPerson && idx === lowerThirdIdx) continue;
      if (idx === escenaMapa) continue;
      if (protectedGraphicRe.test(uniquePhotos[scenePhotoIndices[idx]!] || '')) continue;
      candidateBrollIndices.push(idx);
    }
  }
  const assignedBrollByScene = new Map<
    number,
    { path: string; startSec?: number; durationSec?: number; tag?: string }
  >();
  for (let i = 0; i < Math.min(4, validBroll.length, candidateBrollIndices.length); i++) {
    assignedBrollByScene.set(candidateBrollIndices[i]!, validBroll[i]!);
  }

  // Anti-bucle: si un clip B-roll es más corto que la escena asignada, acorta la escena al tramo útil real
  // del clip y redistribuye ese tiempo entre escenas de imagen fija/mapa/infografía sin alterar totalDur.
  let reclaimedSec = 0;
  const clampedBrollIndices = new Set<number>();
  for (const [idx, broll] of assignedBrollByScene.entries()) {
    if (typeof broll.durationSec === 'number' && Number.isFinite(broll.durationSec)) {
      const startSec = Math.max(0, broll.startSec ?? 0);
      const maxUseful = Math.max(2.6, Number((broll.durationSec - startSec - 0.15).toFixed(2)));
      const currentDur = durations[idx] ?? 0;
      if (currentDur > maxUseful) {
        reclaimedSec += Number((currentDur - maxUseful).toFixed(2));
        durations[idx] = maxUseful;
        clampedBrollIndices.add(idx);
      }
    }
  }
  if (reclaimedSec > 0.05) {
    const nonBrollIndices: number[] = [];
    for (let i = 1; i < durations.length; i++) {
      if (!assignedBrollByScene.has(i) && !clampedBrollIndices.has(i)) {
        nonBrollIndices.push(i);
      }
    }
    const recipients = nonBrollIndices.length > 0 ? nonBrollIndices : [0];
    const extraEach = Number((reclaimedSec / recipients.length).toFixed(2));
    let distributed = 0;
    for (let k = 0; k < recipients.length; k++) {
      const rIdx = recipients[k]!;
      const share = k === recipients.length - 1 ? Number((reclaimedSec - distributed).toFixed(2)) : extraEach;
      durations[rIdx] = Number(((durations[rIdx] ?? 0) + share).toFixed(2));
      distributed += share;
    }
  }

  // La placa de datos no pasa de 3 s: el resto de su tiempo va a escenas con imagen.
  const placaIdx = durations.findIndex((_, i) => /editorial_facts_card/i.test(uniquePhotos[scenePhotoIndices[i]!] || ''));
  if (placaIdx >= 0 && durations[placaIdx]! > 3) {
    const receptoras = durations
      .map((_, i) => i)
      .filter((i) => i > 0 && i !== placaIdx && !clampedBrollIndices.has(i) && !placaRe.test(uniquePhotos[scenePhotoIndices[i]!] || ''));
    if (receptoras.length > 0) {
      const sobra = durations[placaIdx]! - 3;
      durations[placaIdx] = 3;
      let repartido = 0;
      receptoras.forEach((i, k) => {
        const parte = k === receptoras.length - 1 ? sobra - repartido : Number((sobra / receptoras.length).toFixed(2));
        durations[i] = Number((durations[i]! + parte).toFixed(2));
        repartido += parte;
      });
    }
  }

  const statSceneIdx = durations.findIndex((_, idx) => {
    const photo = uniquePhotos[scenePhotoIndices[idx]!] || '';
    return idx >= 1 && idx < durations.length - 1 && !/incident_diagram_|editorial_facts_card/i.test(photo);
  });
  const scenes: RemotionSceneInput[] = durations.map((dur, idx) => {
    const assignedBroll = assignedBrollByScene.get(idx);
    const imgPath = idx === escenaMapa ? input.placeMapPath! : uniquePhotos[scenePhotoIndices[idx]!]!;
    return {
      imagePath: imgPath,
      ...(assignedBroll
        ? {
            videoPath: assignedBroll.path,
            ...(assignedBroll.tag ? { videoTag: assignedBroll.tag } : {}),
            ...(typeof assignedBroll.startSec === 'number'
              ? { videoStartSec: assignedBroll.startSec }
              : {}),
            ...(typeof assignedBroll.durationSec === 'number'
              ? { videoDurationSec: assignedBroll.durationSec }
              : {}),
          }
        : {}),
      durationSec: dur,
      ...(idx === statSceneIdx && stat && !/incident_diagram_|editorial_facts_card/i.test(imgPath)
        ? {
            bigNumber: stat.bigNumber,
            ...(stat.bigNumberLabel ? { bigNumberLabel: stat.bigNumberLabel } : {}),
          }
        : {}),
      ...(lowerThirdIdx >= 0 && idx === lowerThirdIdx && lowerThird ? { lowerThird } : {}),
    };
  });

  const rawBodyWords =
    input.bodyWordTimings && input.bodyWordTimings.length > 0
      ? input.bodyWordTimings.map((w) => ({
          word: w.word,
          start: Number(w.start.toFixed(3)),
          end: Number(Math.max(w.start + 0.08, w.end).toFixed(3)),
        }))
      : buildProportionalWordTimings(input.bodyNarration, 0.05, Math.max(1, input.bodyDurationSec - 0.1));

  const bodyWords = rawBodyWords.map((w, idx) =>
    idx === rawBodyWords.length - 1 && !/[.!?;:]$/.test(w.word.trim())
      ? { ...w, word: `${w.word.trim()}.` }
      : w
  );

  const outroWords = buildProportionalWordTimings(
    input.outroNarration,
    input.outroStartSec,
    Math.max(0.8, input.outroDurationSec - 0.1)
  );

  const cleanBadge = (input.badge || '').replace(/\s+/g, ' ').trim().slice(0, 26);
  const isUrgent =
    /(urgente|ultima hora|alerta|justicia|seguridad|sucesos|emergencia|abuso|violacion|homicid|asesinat|\brobos?\b|asalto|sentenc|lincham|sicariat)/i.test(
      `${input.badge} ${input.title}`
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
    );

  const kineticHook = buildKineticOpeningHook({
    title: input.title,
    coverTitle: input.coverTitle,
    hook: input.hook,
    badge: input.badge,
    zone: input.zone,
    locationLabel: input.locationLabel,
    keyPoints: input.keyPoints,
    factBox: input.factBox,
    isUrgent,
  });

  const midBeatCallout = buildMidReelRetentionBeat({
    title: input.title,
    hook: input.hook,
    keyPoints: input.keyPoints,
    factBox: input.factBox,
    zone: input.zone,
    badge: input.badge,
  });
  const cleanClosingQuestion = (input.closingQuestion || '').replace(/\s+/g, ' ').trim();

  return {
    hook: buildCompactHook(input.hook, input.title),
    kineticHook,
    ...(midBeatCallout ? { midBeatCallout } : {}),
    ...(cleanClosingQuestion ? { closingQuestion: clipAtWordBoundary(cleanClosingQuestion, 110) } : {}),
    scenes,
    captions: [...bodyWords, ...outroWords],
    audioPath: input.mixedAudioPath,
    sourceLabel,
    ...(cleanBadge ? { badgeLabel: cleanBadge } : {}),
    isUrgent,
    outroStartSec: Number(Math.max(0, input.outroStartSec).toFixed(2)),
    ...(input.logoPath ? { logoPath: input.logoPath } : {}),
    ...(input.editorialMode ? { editorialMode: input.editorialMode } : {}),
    ...(input.investigationCards ? { investigationCards: input.investigationCards } : {}),
  };
}

export async function prepareSceneImageForRemotion(input: {
  sourcePath: string;
  outPath: string;
  cropTopMapHeader: boolean;
}): Promise<string> {
  const sourceBuf = readFileSync(input.sourcePath);
  const img = sharp(sourceBuf);
  const meta = await img.metadata();
  const w = meta.width || 1080;
  const h = meta.height || 1920;

  const isMapAsset =
    input.cropTopMapHeader || /(?:-map-9x16\.jpg|-map\.webp)$/i.test(input.sourcePath);

  if (isMapAsset && w > h) {
    let basePipeline = sharp(sourceBuf);
    if (input.cropTopMapHeader && h > 400) {
      const topCrop = Math.round(h * 0.22);
      const bottomCrop = Math.round(h * 0.06);
      basePipeline = basePipeline.extract({
        left: 0,
        top: topCrop,
        width: w,
        height: Math.max(200, h - topCrop - bottomCrop),
      });
    }
    const cleanMapBuf = await basePipeline.png().toBuffer();

    const backdropBuf = await sharp(cleanMapBuf)
      .resize(1080, 1920, { fit: 'cover', position: 'centre', kernel: 'lanczos3' })
      .blur(26)
      .modulate({ brightness: 0.3, saturation: 0.85 })
      .png()
      .toBuffer();

    const { data: cardRawBuf, info: cardInfo } = await sharp(cleanMapBuf)
      .resize(1004, 620, { fit: 'inside', withoutEnlargement: true, kernel: 'lanczos3' })
      .ensureAlpha()
      .png()
      .toBuffer({ resolveWithObject: true });

    const cardW = cardInfo.width;
    const cardH = cardInfo.height;
    const left = Math.round((1080 - cardW) / 2);
    const top = Math.round(640 - cardH / 2);
    const maskSvg = Buffer.from(
      `<svg width="${cardW}" height="${cardH}" xmlns="http://www.w3.org/2000/svg"><rect x="0" y="0" width="${cardW}" height="${cardH}" rx="22" ry="22" fill="#FFFFFF"/></svg>`
    );
    const roundedCardBuf = await sharp(cardRawBuf)
      .composite([{ input: maskSvg, blend: 'dest-in' }])
      .png()
      .toBuffer();

    const shadowSvg = Buffer.from(
      `<svg width="1080" height="1920" xmlns="http://www.w3.org/2000/svg">` +
        `<rect x="${Math.max(0, left - 4)}" y="${Math.max(0, top + 6)}" width="${cardW + 8}" height="${cardH + 8}" rx="26" ry="26" fill="rgba(0,0,0,0.48)"/>` +
        `</svg>`
    );
    const borderSvg = Buffer.from(
      `<svg width="${cardW}" height="${cardH}" xmlns="http://www.w3.org/2000/svg">` +
        `<rect x="1.5" y="1.5" width="${cardW - 3}" height="${cardH - 3}" rx="22" ry="22" fill="none" stroke="rgba(255,255,255,0.28)" stroke-width="2.5"/>` +
        `</svg>`
    );

    await sharp(backdropBuf)
      .composite([
        { input: shadowSvg, left: 0, top: 0 },
        { input: roundedCardBuf, left, top },
        { input: borderSvg, left, top },
      ])
      .jpeg({ quality: 92, chromaSubsampling: '4:4:4' })
      .toFile(input.outPath);

    return input.outPath;
  }

  let pipeline = sharp(sourceBuf);
  if (input.cropTopMapHeader && h > 400 && w >= h) {
    const topCrop = Math.round(h * 0.22);
    const bottomCrop = Math.round(h * 0.06);
    pipeline = pipeline.extract({
      left: 0,
      top: topCrop,
      width: w,
      height: Math.max(200, h - topCrop - bottomCrop),
    });
  }

  await pipeline
    .resize(1080, 1920, { fit: 'cover', position: isMapAsset ? 'centre' : 'attention', kernel: 'lanczos3' })
    .jpeg({ quality: 92 })
    .toFile(input.outPath);

  return input.outPath;
}

export function mixVoiceAndBedToMp3(input: {
  voicePath: string;
  musicBedPath: string;
  totalDurationSec: number;
  outAudioPath: string;
  audioConfig: VideoBrandMemory['audio'];
}): void {
  const totalSecStr = input.totalDurationSec.toFixed(2);
  const fadeOutStart = Math.max(0.5, input.totalDurationSec - 1.2).toFixed(2);
  const hasRealBed = existsSync(input.musicBedPath);

  const args: string[] = ['-y', '-i', input.voicePath];
  if (hasRealBed) {
    args.push('-stream_loop', '-1', '-t', totalSecStr, '-i', input.musicBedPath);
  }

  if (hasRealBed) {
    const filterGraph = buildDynamicAudioMixFilterGraph({
      fps: 30,
      totalSecStr,
      fadeOutStart,
      baseVideoLabel: '0:v',
      voiceInputIndex: 0,
      bedInputIndex: 1,
      progressInputIndex: 2,
      hasRealBed: true,
      hasSfxStream: false,
      sfxInputIndex: 2,
      audio: input.audioConfig,
    });
    const audioOnlyFilters = filterGraph.filter(
      (f) => !f.includes('[basev') && !f.includes('[vout]') && !f.includes('overlay=')
    );
    args.push(
      '-filter_complex',
      audioOnlyFilters.join(';'),
      '-map',
      '[aout]',
      '-c:a',
      'libmp3lame',
      '-b:a',
      '160k',
      input.outAudioPath
    );
  } else {
    args.push(
      '-af',
      'loudnorm=I=-14:TP=-1.5:LRA=11',
      '-c:a',
      'libmp3lame',
      '-b:a',
      '160k',
      input.outAudioPath
    );
  }

  execFileSync('ffmpeg', args, { stdio: 'pipe' });
}

export async function renderNewsReelViaRemotion(input: {
  repoRoot: string;
  props: RemotionNewsReelProps;
  outMp4Path: string;
  concurrency?: number;
}): Promise<{ outputPath: string; durationInFrames: number; renderMs: number }> {
  mkdirSync(resolve(input.outMp4Path, '..'), { recursive: true });
  const renderEntry = resolve(input.repoRoot, 'apps/video-remotion/src/render.ts');
  if (!existsSync(renderEntry)) {
    throw new Error(
      `El workspace @cholofino/video-remotion fue retirado en favor de VIDEO_ENGINE=editorial (${renderEntry})`
    );
  }
  const mod = (await import(pathToFileURL(renderEntry).href)) as {
    renderNewsReelWithRemotion: (opts: {
      props: RemotionNewsReelProps;
      outputPath: string;
      concurrency?: number;
    }) => Promise<{ outputPath: string; durationInFrames: number; renderMs: number }>;
  };

  return mod.renderNewsReelWithRemotion({
    props: input.props,
    outputPath: input.outMp4Path,
    concurrency: input.concurrency,
  });
}
