import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';
import { buildDynamicAudioMixFilterGraph, type VideoBrandMemory } from './videoDirector.js';

export type VideoEngineMode = 'legacy' | 'editorial' | 'remotion';

export interface RemotionLowerThird {
  name: string;
  role: string;
}

export interface RemotionSceneInput {
  imagePath: string;
  videoPath?: string;
  videoStartSec?: number;
  videoDurationSec?: number;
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

export interface RemotionNewsReelProps {
  hook: string;
  kineticHook?: KineticOpeningHook;
  scenes: RemotionSceneInput[];
  captions: RemotionCaptionWord[];
  audioPath: string;
  sourceLabel: string;
  badgeLabel?: string;
  isUrgent?: boolean;
  outroStartSec?: number;
  logoPath?: string;
}

export function resolveVideoEngine(raw?: string): VideoEngineMode {
  const norm = (raw ?? process.env.VIDEO_ENGINE ?? 'legacy').trim().toLowerCase();
  if (norm === 'remotion') return 'remotion';
  if (norm === 'editorial' || norm === 'editorial-lite' || norm === 'lite') {
    return 'editorial';
  }
  return 'legacy';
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

  for (const f of input.factBox || []) {
    if (/\d/.test(f.value)) {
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
    const heroLine = matchedStat.toUpperCase();
    let subCandidate = strippedTitle;
    if (subCandidate.toLowerCase().includes(matchedStat.toLowerCase()) && strippedHook) {
      subCandidate = strippedHook;
    }
    if (subCandidate.toLowerCase() === matchedStat.toLowerCase()) {
      subCandidate = cleanTitle;
    }
    const subLine = subCandidate
      ? clipAtWordBoundary(subCandidate, 54)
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
    heroRaw = heroWords.join(' ');
    const rest = words.slice(heroWords.length).join(' ').trim();
    subRaw = rest.length >= 10 ? rest : strippedHook !== strippedTitle ? strippedHook : '';
  }

  const heroLine = clipAtWordBoundary(heroRaw || strippedTitle, 32)
    .replace(/…$/, '')
    .toUpperCase();
  const subLine = subRaw ? clipAtWordBoundary(subRaw, 54) : undefined;

  return {
    eyebrow,
    heroLine,
    ...(subLine && subLine.toLowerCase() !== heroLine.toLowerCase() ? { subLine } : {}),
    hasNumericPunch: false,
  };
}

export function buildNewsReelProps(input: {
  title: string;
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
  brollClips?: ReadonlyArray<{ path: string; startSec?: number; durationSec?: number }>;
  logoPath?: string;
}): RemotionNewsReelProps {
  const uniquePhotos = Array.from(
    new Set(input.photoPaths.filter((p) => Boolean(p)))
  );
  if (uniquePhotos.length === 0) {
    throw new Error('Remotion requiere al menos una imagen válida para NewsReel.');
  }

  const validBroll = (input.brollClips || []).filter((c) => Boolean(c?.path));
  const totalDur = Math.max(4, Number(input.totalDurationSec.toFixed(2)));
  const baseSceneCount = totalDur >= 20 ? 5 : totalDur >= 14 ? 4 : totalDur >= 9 ? 3 : 2;
  const targetByDur = totalDur >= 26 ? 6 : totalDur >= 15 ? 5 : baseSceneCount;
  let sceneCount =
    uniquePhotos.length >= 4
      ? Math.min(6, Math.max(baseSceneCount, Math.min(targetByDur, uniquePhotos.length)))
      : baseSceneCount;
  if (validBroll.length > 0 && totalDur >= 14) {
    sceneCount = Math.max(sceneCount, Math.min(5, Math.max(baseSceneCount, 2 + validBroll.length)));
  }
  const hookDur = Number(Math.min(2.8, Math.max(2.0, totalDur * 0.11)).toFixed(2));
  const remaining = Math.max(1.4, totalDur - hookDur);
  const perBodyScene = Number((remaining / (sceneCount - 1)).toFixed(2));

  const durations: number[] = [hookDur];
  let allocated = hookDur;
  for (let i = 1; i < sceneCount; i++) {
    const isLast = i === sceneCount - 1;
    const d = isLast
      ? Number(Math.max(1.2, totalDur - allocated).toFixed(2))
      : perBodyScene;
    durations.push(d);
    allocated += d;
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

  const protectedGraphicRe = /incident_diagram_scene|editorial_facts_card|remotion_scene_map/i;
  const lowerThirdIdx = lowerThird && durations.length >= 4 ? Math.min(2, durations.length - 2) : -1;
  const candidateBrollIndices: number[] = [];
  for (const idx of [1, 2, 3, 4]) {
    if (idx >= 1 && idx < durations.length - 1) {
      if (input.featuredPerson && idx === lowerThirdIdx) continue;
      if (protectedGraphicRe.test(uniquePhotos[idx % uniquePhotos.length] || '')) continue;
      candidateBrollIndices.push(idx);
    }
  }
  const assignedBrollByScene = new Map<
    number,
    { path: string; startSec?: number; durationSec?: number }
  >();
  for (let i = 0; i < Math.min(3, validBroll.length, candidateBrollIndices.length); i++) {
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

  const statSceneIdx = uniquePhotos.findIndex(
    (p, idx) =>
      idx >= 1 &&
      idx < durations.length - 1 &&
      !/incident_diagram_scene|editorial_facts_card/i.test(p)
  );
  const scenes: RemotionSceneInput[] = durations.map((dur, idx) => {
    const assignedBroll = assignedBrollByScene.get(idx);
    let photoIdx = idx % uniquePhotos.length;
    if (idx > 0 && photoIdx === 0 && uniquePhotos.length > 1) {
      photoIdx = ((idx - 1) % (uniquePhotos.length - 1)) + 1;
    }
    const imgPath = uniquePhotos[photoIdx]!;
    return {
      imagePath: imgPath,
      ...(assignedBroll
        ? {
            videoPath: assignedBroll.path,
            ...(typeof assignedBroll.startSec === 'number'
              ? { videoStartSec: assignedBroll.startSec }
              : {}),
            ...(typeof assignedBroll.durationSec === 'number'
              ? { videoDurationSec: assignedBroll.durationSec }
              : {}),
          }
        : {}),
      durationSec: dur,
      ...(idx === statSceneIdx && stat && !/incident_diagram_scene|editorial_facts_card/i.test(imgPath)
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
    /(urgente|ultima hora|alerta|justicia|seguridad|sucesos|emergencia|abuso|violacion|homicid|asesinat|robo|asalto|sentenc|lincham|sicariat)/i.test(
      `${input.badge} ${input.title}`
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
    );

  const kineticHook = buildKineticOpeningHook({
    title: input.title,
    hook: input.hook,
    badge: input.badge,
    zone: input.zone,
    locationLabel: input.locationLabel,
    keyPoints: input.keyPoints,
    factBox: input.factBox,
    isUrgent,
  });

  return {
    hook: buildCompactHook(input.hook, input.title),
    kineticHook,
    scenes,
    captions: [...bodyWords, ...outroWords],
    audioPath: input.mixedAudioPath,
    sourceLabel,
    ...(cleanBadge ? { badgeLabel: cleanBadge } : {}),
    isUrgent,
    outroStartSec: Number(Math.max(0, input.outroStartSec).toFixed(2)),
    ...(input.logoPath ? { logoPath: input.logoPath } : {}),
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
    throw new Error(`No existe @cholofino/video-remotion en ${renderEntry}`);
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
