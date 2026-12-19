import dotenv from 'dotenv';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import YAML from 'yaml';
import { ArticleFrontmatterSchema, CATEGORY_LABELS, type ArticleFrontmatter } from '@cholofino/shared';
import type { DynamicBeatSpec, DynamicVideoBeatPlan } from './media/videoDirector.js';
import {
  cleanSatoriText,
  composeDynamicBeatsMp4,
  cropTopMapHeaderIfNeeded,
  ensureMusicBedForTone,
  extractImpactTitleLines,
  generateSegmentedCaptionsAss,
  loadFonts,
  loadWordTimingsJson,
  pickVideoTemplate,
  probeAudioDuration,
  renderKineticTitleCardPng,
  renderPhotoCleanOverlayPng,
  renderProgressBarPng,
  renderSafeZoneCoverOverlayPng,
  renderSatoriPng,
  synthesizeSpeechClip,
  type CaptionSegment,
} from './media/videoGenerator.js';
import { publishVideoToFacebookPage } from './publish/fbPublisher.js';
import { selectCuencaLocalBrollClips } from './media/cuencaBrollBank.js';
import { isSafeIncidentMapOnlyStory } from './media/visualResolver.js';
import { fetchWithRetry } from './utils/retryPolicy.js';

export function isTextPlateArticle(art: Pick<ArticleFrontmatter, 'imageCredit'>): boolean {
  return /placa editorial|placa de alerta/i.test(art.imageCredit || '');
}

export function isGenericDigestFillerTitle(
  art: Pick<ArticleFrontmatter, 'title' | 'summary'>
): boolean {
  const norm = `${art.title || ''} ${art.summary || ''}`
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (/^cuenca:\s*resumen\s+de\s+la\s+jornada\s+informativa/.test(norm)) {
    return true;
  }
  return (
    /(resumen\s+de\s+la\s+jornada\s+informativa|emision\s+informativa\s+de\s+la\s+fecha)/.test(
      norm
    ) &&
    /(acontecimientos\s+mas\s+relevantes|resumen\s+de\s+noticias\s+locales|actualidad\s+del\s+austro)/.test(
      norm
    )
  );
}

export function selectTopDigestArticles(articles: ArticleFrontmatter[]): ArticleFrontmatter[] {
  const sorted = [...articles].sort(
    (a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime()
  );
  const nonFiller = sorted.filter((a) => !isGenericDigestFillerTitle(a));
  const pool = nonFiller.length >= 3 ? nonFiller : sorted;
  const withoutPlates = pool.filter((a) => !isTextPlateArticle(a));
  if (withoutPlates.length >= 3) {
    return withoutPlates.slice(0, 3);
  }
  const picked = [...withoutPlates];
  for (const candidate of pool) {
    if (picked.length >= 3) break;
    if (!picked.includes(candidate)) picked.push(candidate);
  }
  return picked.slice(0, 3);
}

export function pickDistinctCuencaBankPhoto(
  webPublicDir: string,
  seed: string,
  usedPaths: ReadonlySet<string>
): string | null {
  const bankDir = resolve(webPublicDir, 'images/cuenca-bank');
  if (!existsSync(bankDir)) return null;
  const files = readdirSync(bankDir)
    .filter((f) => /\.(jpe?g|png|webp)$/i.test(f))
    .sort();
  if (files.length === 0) return null;
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  const start = hash % files.length;
  for (let offset = 0; offset < files.length; offset++) {
    const candidate = resolve(bankDir, files[(start + offset) % files.length]!);
    if (!usedPaths.has(candidate)) return candidate;
  }
  return resolve(bankDir, files[start]!);
}

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../..');
dotenv.config({ path: resolve(REPO_ROOT, '.env') });
dotenv.config();

const NEWS_DIR = resolve(REPO_ROOT, 'apps/web/src/content/news');
const WEB_PUBLIC_DIR = resolve(REPO_ROOT, 'apps/web/public');
const DIGEST_STATE_PATH = resolve(REPO_ROOT, 'data/digest-state.json');

interface DigestState {
  lastDate?: string;
  videoUrl?: string;
  updatedAt?: string;
}

const DIGEST_INTRO_PHRASES = [
  'Cuenca en treinta segundos.',
  'Tres claves hoy en Cuenca.',
  'Lo clave hoy en Cuenca.',
  'Cuenca hoy en treinta segundos.',
] as const;

const DANGLING_CONNECTORS = new Set([
  'de',
  'del',
  'en',
  'y',
  'e',
  'o',
  'para',
  'por',
  'con',
  'que',
  'a',
  'el',
  'la',
  'los',
  'las',
  'un',
  'una',
  'ante',
  'tras',
  'sobre',
]);

function truncateHeadline(text: string, maxChars: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxChars) return clean;
  const sliced = clean.slice(0, Math.max(12, maxChars - 1)).replace(/\s+\S*$/, '').trim();
  return sliced || clean.slice(0, maxChars).trim();
}

export function compactDigestLine(article: Pick<ArticleFrontmatter, 'title' | 'summary'>, maxWords = 15): string {
  const source = String(article.title || article.summary || '')
    .replace(/\s+/g, ' ')
    .replace(/^[⚡🚨🚔🚧🌧️💧⚡🏛️💰⚽🎭🌙🔹•\-–—]+\s*/gu, '')
    .trim();
  if (!source) return 'Actualización relevante en Cuenca.';
  const words = source.split(/\s+/).filter(Boolean);
  const clipped = words.length > maxWords ? words.slice(0, maxWords) : [...words];
  while (clipped.length > 5 && DANGLING_CONNECTORS.has(clipped[clipped.length - 1]!.toLowerCase().replace(/[.,:;!?]+$/g, ''))) {
    clipped.pop();
  }
  const sentence = clipped.join(' ').replace(/[.,:;!?]+$/g, '').trim();
  return `${sentence}.`;
}

export function buildExpressDigestScript(
  top3: ReadonlyArray<Pick<ArticleFrontmatter, 'title' | 'summary'>>,
  dateStr: string
): string[] {
  const a1 = top3[0] ?? { title: 'Actualidad en Cuenca', summary: '' };
  const a2 = top3[1] ?? { title: 'Cobertura en Azuay', summary: '' };
  const a3 = top3[2] ?? { title: 'Agenda ciudadana en Cuenca', summary: '' };
  return [
    `${pickDigestIntroPhrase(dateStr)} Uno: ${compactDigestLine(a1)}`,
    `Dos: ${compactDigestLine(a2)}`,
    `Tres: ${compactDigestLine(a3)}`,
    '¿Cuál te afecta más hoy? Comenta y lee todo en cholofino.com.',
  ];
}

export function buildExpressDigestHeadline(
  top3: ReadonlyArray<Pick<ArticleFrontmatter, 'title'>>
): string {
  const lead = truncateHeadline(top3[0]?.title || 'Lo clave de Cuenca hoy', 68);
  return `⚡ ${lead} · Cuenca en 30s`;
}

export function buildExpressDigestDescription(
  top3: ReadonlyArray<Pick<ArticleFrontmatter, 'title'>>
): string {
  const t1 = top3[0]?.title || 'Actualidad en Cuenca';
  const t2 = top3[1]?.title || 'Movilidad y servicios en Cuenca';
  const t3 = top3[2]?.title || 'Panorama del Austro';
  return [
    `⚡ ${t1}`,
    '',
    `1️⃣ ${t1}`,
    `2️⃣ ${t2}`,
    `3️⃣ ${t3}`,
    '',
    '👇 ¿Cuál de estas noticias te afecta más hoy en Cuenca? Reporta o mira el mapa vecinal en cholofino.com/denuncias',
  ].join('\n');
}

/**
 * Selects a varied spoken opening phrase deterministically for the daily digest by date string.
 */
export function pickDigestIntroPhrase(dateStr: string): string {
  let hash = 0;
  for (let i = 0; i < dateStr.length; i++) {
    hash = (hash * 31 + dateStr.charCodeAt(i)) >>> 0;
  }
  return DIGEST_INTRO_PHRASES[hash % DIGEST_INTRO_PHRASES.length]!;
}

export function toDigestDateStr(d = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Guayaquil',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

function loadDigestState(repoRoot = REPO_ROOT): DigestState {
  const statePath = resolve(repoRoot, 'data/digest-state.json');
  if (!existsSync(statePath)) return {};
  try {
    return JSON.parse(readFileSync(statePath, 'utf-8')) as DigestState;
  } catch {
    return {};
  }
}

function saveDigestState(state: DigestState, repoRoot = REPO_ROOT): void {
  const statePath = resolve(repoRoot, 'data/digest-state.json');
  const dir = dirname(statePath);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  writeFileSync(statePath, JSON.stringify(state, null, 2) + '\n', 'utf-8');
}

async function hasDigestPublishedOnFacebookToday(todayEc: string): Promise<boolean> {
  const pageId = process.env.FB_PAGE_ID?.trim();
  const pageToken = process.env.FB_PAGE_TOKEN?.trim();
  const graphVersion = process.env.FB_GRAPH_VERSION?.trim() || 'v22.0';
  if (!pageId || !pageToken) return false;

  const isDigestText = (text?: string): boolean => {
    const raw = String(text || '');
    return (
      /Las 3 noticias clave de Cuenca/i.test(raw) ||
      /Cuenca en 60 segundos/i.test(raw) ||
      /Cuenca en 30\s*s\b/i.test(raw) ||
      /Cuenca en 30 segundos/i.test(raw) ||
      /Resumen diario de Cholofino/i.test(raw) ||
      /#CuencaEn(?:60|30)s\b/i.test(raw)
    );
  };

  try {
    const [postsRes, reelsRes] = await Promise.all([
      fetchWithRetry(
        `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(pageId)}/published_posts?fields=created_time,message&limit=10&access_token=${encodeURIComponent(pageToken)}`,
        { method: 'GET' },
        { operation: 'digest_check_posts', service: 'facebook', maxAttempts: 3, timeoutMs: 8000 }
      ).catch(() => null),
      fetchWithRetry(
        `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(pageId)}/video_reels?fields=created_time,description&limit=6&access_token=${encodeURIComponent(pageToken)}`,
        { method: 'GET' },
        { operation: 'digest_check_reels', service: 'facebook', maxAttempts: 3, timeoutMs: 8000 }
      ).catch(() => null),
    ]);

    if (postsRes?.ok) {
      const json = (await postsRes.json()) as {
        data?: Array<{ created_time?: string; message?: string }>;
      };
      if (
        (json.data || []).some(
          (p) => p.created_time && toDigestDateStr(new Date(p.created_time)) === todayEc && isDigestText(p.message)
        )
      ) {
        return true;
      }
    }

    if (reelsRes?.ok) {
      const json = (await reelsRes.json()) as {
        data?: Array<{ created_time?: string; description?: string }>;
      };
      if (
        (json.data || []).some(
          (r) =>
            r.created_time && toDigestDateStr(new Date(r.created_time)) === todayEc && isDigestText(r.description)
        )
      ) {
        return true;
      }
    }
  } catch {
    // Continuar si el chequeo previo a Meta falla temporalmente
  }

  return false;
}

function firstSentence(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  const match = clean.match(/^(.{25,185}?[.!?])(?:\s|$)/);
  return match?.[1] || clean.slice(0, 175);
}

/**
 * Resuelve imágenes locales o descargadas en Cloudflare R2 CDN (https://) para las noticias del resumen.
 */
async function resolveDigestPhotoPath(
  rawUrlOrPath: string,
  workDir: string,
  idx: number,
  fallbackPhoto: string
): Promise<string> {
  const candidate = String(rawUrlOrPath || '').trim();
  if (!candidate) return fallbackPhoto;
  if (candidate.startsWith('https://') || candidate.startsWith('http://')) {
    try {
      const res = await fetch(candidate, { signal: AbortSignal.timeout(10000) });
      if (res.ok) {
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > 4000) {
          const localRemote = resolve(workDir, `remote_${idx}.img`);
          writeFileSync(localRemote, buf);
          return localRemote;
        }
      }
    } catch {
      // Fallback limpio a ruta local o portada por defecto
    }
  }
  const rel = candidate.replace(/^\//, '');
  const local = resolve(WEB_PUBLIC_DIR, rel);
  return existsSync(local) ? local : fallbackPhoto;
}

/**
 * Lee sponsors.json y resuelve un patrocinador activo para el cierre de "Cuenca en 60 segundos"
 * (prioriza patrocinadores locales pagos y hace fallback al patrocinador house activo).
 */
export function resolveActiveDigestSponsor(
  repoRoot: string
): { name: string; headline: string } | null {
  try {
    const sponsorsPath = resolve(repoRoot, 'apps/web/src/content/sponsors.json');
    if (!existsSync(sponsorsPath)) return null;
    const raw = JSON.parse(readFileSync(sponsorsPath, 'utf-8')) as {
      enabled?: boolean;
      sponsors?: Array<{
        id?: string;
        name?: string;
        tier?: string;
        active?: boolean;
        headline?: string;
      }>;
    };
    if (!raw.enabled || !Array.isArray(raw.sponsors)) return null;
    const active = raw.sponsors.filter((s) => Boolean(s && s.active && s.name));
    const paidLocal = active.find((s) => s.tier === 'local' && s.id !== 'local-pauta-cuenca');
    const chosen = paidLocal || active.find((s) => s.tier === 'house');
    if (!chosen?.name) return null;
    return {
      name: String(chosen.name).trim(),
      headline: String(chosen.headline || '').trim(),
    };
  } catch {
    return null;
  }
}

async function main() {
  const skipFb = process.argv.includes('--skip-fb');
  const force = process.argv.includes('--force');
  const todayStr = toDigestDateStr();

  if (!force) {
    const state = loadDigestState(REPO_ROOT);
    if (state.lastDate === todayStr) {
      console.log(`[Cuenca en 60 segundos] Ya se registró resumen diario para ${todayStr} en ${DIGEST_STATE_PATH}. Omitiendo.`);
      return;
    }
    if (!skipFb && (await hasDigestPublishedOnFacebookToday(todayStr))) {
      console.log(`[Cuenca en 60 segundos] Ya existe un resumen diario publicado hoy en Facebook (${todayStr}). Guardando estado.`);
      saveDigestState({ lastDate: todayStr, updatedAt: new Date().toISOString() }, REPO_ROOT);
      return;
    }
  }

  const files = readdirSync(NEWS_DIR).filter((f) => f.endsWith('.md'));
  const articles: ArticleFrontmatter[] = [];

  for (const f of files) {
    const raw = readFileSync(resolve(NEWS_DIR, f), 'utf-8');
    const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    if (!match?.[1]) continue;
    articles.push(ArticleFrontmatterSchema.parse(YAML.parse(match[1])));
  }

  const top3 = selectTopDigestArticles(articles);
  if (top3.length < 3) {
    throw new Error('Se requieren al menos 3 notas publicadas para compilar Cuenca en 60 segundos.');
  }

  const slug = `cuenca-en-60-segundos-${todayStr}`;
  const videosDir = resolve(REPO_ROOT, 'apps/pipeline/out/videos');
  const workDir = resolve(REPO_ROOT, 'apps/pipeline/out/tmp-video', slug);
  if (!existsSync(videosDir)) mkdirSync(videosDir, { recursive: true });
  if (existsSync(workDir)) rmSync(workDir, { recursive: true, force: true });
  mkdirSync(workDir, { recursive: true });

  console.log(`Compilando "Cuenca en 30 segundos" Express con ${top3.length} notas recientes...`);

  const texts = buildExpressDigestScript(top3, todayStr);

  const voice = process.env.TTS_VOICE?.trim() || 'es-EC-LuisNeural';
  const clipFiles: string[] = [];
  const clipDurs: number[] = [];
  const clipTimings: Array<ReturnType<typeof loadWordTimingsJson>> = [];
  let usedVoiceLabel = voice;

  for (let i = 0; i < texts.length; i++) {
    const outClip = resolve(workDir, `seg${i + 1}.mp3`);
    const outTimings = resolve(workDir, `seg${i + 1}-timings.json`);
    usedVoiceLabel = await synthesizeSpeechClip(
      texts[i],
      voice,
      workDir,
      `seg${i + 1}`,
      outClip,
      outTimings
    );
    clipFiles.push(outClip);
    clipDurs.push(probeAudioDuration(outClip));
    clipTimings.push(loadWordTimingsJson(outTimings));
  }

  // Concatenar los 4 audios con 0.20s de pausa entre bloques
  const combinedVoice = resolve(workDir, 'voice.mp3');
  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-i',
      clipFiles[0],
      '-f',
      'lavfi',
      '-t',
      '0.20',
      '-i',
      'anullsrc=r=24000:cl=mono',
      '-i',
      clipFiles[1],
      '-f',
      'lavfi',
      '-t',
      '0.20',
      '-i',
      'anullsrc=r=24000:cl=mono',
      '-i',
      clipFiles[2],
      '-f',
      'lavfi',
      '-t',
      '0.20',
      '-i',
      'anullsrc=r=24000:cl=mono',
      '-i',
      clipFiles[3],
      '-filter_complex',
      '[0:a]aresample=24000[a0];[2:a]aresample=24000[a2];[4:a]aresample=24000[a4];[6:a]aresample=24000[a6];[a0][1:a][a2][3:a][a4][5:a][a6]concat=n=7:v=0:a=1[aout]',
      '-map',
      '[aout]',
      '-ar',
      '24000',
      '-ac',
      '1',
      '-c:a',
      'libmp3lame',
      '-b:a',
      '128k',
      combinedVoice,
    ],
    { stdio: 'pipe' }
  );

  const gap = 0.2;
  const trDur = 0.14;
  const tStarts = [
    0,
    clipDurs[0] + gap,
    clipDurs[0] + gap + clipDurs[1] + gap,
    clipDurs[0] + gap + clipDurs[1] + gap + clipDurs[2] + gap,
  ];

  const captionSegments: CaptionSegment[] = texts.map((t, idx) => ({
    text: t,
    start: tStarts[idx] + (idx === 0 ? 0.08 : 0),
    end: tStarts[idx] + clipDurs[idx],
    wordTimings: clipTimings[idx],
  }));

  const assFile = resolve(workDir, 'subtitles.ass');
  generateSegmentedCaptionsAss(captionSegments, assFile, 2, 'viral-clean', true);

  // Construir escaleta dinámica de 7 beats: 01 placa -> Foto 1 -> 02 placa -> Foto 2 -> 03 placa -> Foto 3 -> Outro
  const beats: DynamicBeatSpec[] = [];
  const sfxOffsetsSec: number[] = [];
  let cursor = 0;

  for (let i = 0; i < 3; i++) {
    const windowDur = Number((clipDurs[i] + gap).toFixed(2));
    const cardNominal = Number(Math.max(1.8, Math.min(2.6, windowDur * 0.34)).toFixed(2));
    const photoNominal = Number(Math.max(2.2, windowDur - cardNominal).toFixed(2));
    const cardOffset = Number((cursor + cardNominal).toFixed(2));
    const photoOffset = Number((cardOffset + photoNominal).toFixed(2));

    beats.push({
      id: `digest-card-${i + 1}`,
      kind: 'kinetic-title',
      durationSec: Number((cardNominal + trDur).toFixed(2)),
      motion: 'static-punch',
      transitionAfter: 'fadeblack',
      transitionDurSec: trDur,
      offsetSec: cardOffset,
      sourcePhotoSlot: 1,
    });
    sfxOffsetsSec.push(Math.max(0.05, Number((cardOffset - 0.04).toFixed(2))));

    const motions: Array<'zoom-in' | 'pan-left' | 'zoom-out'> = ['zoom-in', 'pan-left', 'zoom-out'];
    beats.push({
      id: `digest-photo-${i + 1}`,
      kind: 'photo-clean',
      durationSec: Number((photoNominal + trDur).toFixed(2)),
      motion: motions[i % motions.length],
      transitionAfter: i < 2 ? 'slideleft' : 'fadeblack',
      transitionDurSec: trDur,
      offsetSec: photoOffset,
      sourcePhotoSlot: 1,
    });
    sfxOffsetsSec.push(Math.max(0.05, Number((photoOffset - 0.04).toFixed(2))));
    cursor = photoOffset;
  }

  const outroDur = Number(Math.max(3.2, clipDurs[3] + 0.7).toFixed(2));
  beats.push({
    id: 'digest-outro',
    kind: 'photo-outro',
    durationSec: outroDur,
    motion: 'static-punch',
    transitionAfter: 'fade',
    transitionDurSec: 0,
    offsetSec: cursor,
    sourcePhotoSlot: 1,
  });

  const totalDuration = Number((cursor + outroDur).toFixed(2));
  const beatPlan: DynamicVideoBeatPlan = {
    style: 'kinetic-viral',
    beats,
    totalDuration,
    wordsPerChunk: 2,
    scene1FocusY: 'ih/2-(ih/zoom/2)',
    sfxOffsetsSec,
    audio: {
      enableSidechainDucking: true,
      bedBaseVolume: 0.18,
      duckThreshold: 0.03,
      duckRatio: 6,
      enableTransitionSfx: true,
      sfxVolume: 0.16,
    },
  };

  const fonts = loadFonts();
  const tpl = pickVideoTemplate('Actualidad', slug);
  const logoPath = resolve(WEB_PUBLIC_DIR, 'images/cholofino-logo-512.png');
  let logoSmallUri = '';
  let logoLargeUri = '';
  if (existsSync(logoPath)) {
    const sBuf = await sharp(logoPath).resize(48, 48).png().toBuffer();
    const lBuf = await sharp(logoPath).resize(220, 220).png().toBuffer();
    logoSmallUri = `data:image/png;base64,${sBuf.toString('base64')}`;
    logoLargeUri = `data:image/png;base64,${lBuf.toString('base64')}`;
  }

  const fallbackPhoto = resolve(WEB_PUBLIC_DIR, 'images/fallbacks/actualidad.webp');
  const usedBankPaths = new Set<string>();
  const resolvedPhotos: string[] = [];
  for (let i = 0; i < 3; i++) {
    const art = top3[i];
    if (isTextPlateArticle(art)) {
      const bankPick = pickDistinctCuencaBankPhoto(WEB_PUBLIC_DIR, art.slug, usedBankPaths);
      if (bankPick) {
        usedBankPaths.add(bankPick);
        resolvedPhotos.push(bankPick);
        continue;
      }
      resolvedPhotos.push(fallbackPhoto);
      continue;
    }
    const resolved = await resolveDigestPhotoPath(
      art.coverImage || art.mapImage || '',
      workDir,
      i,
      pickDistinctCuencaBankPhoto(WEB_PUBLIC_DIR, art.slug, usedBankPaths) || fallbackPhoto
    );
    usedBankPaths.add(resolved);
    resolvedPhotos.push(resolved);
  }

  const darkCanvasPath = resolve(workDir, 'dark_canvas.jpg');
  await sharp({
    create: { width: 1080, height: 1920, channels: 3, background: { r: 12, g: 10, b: 9 } },
  })
    .jpeg({ quality: 88 })
    .toFile(darkCanvasPath);

  const beatBgFiles: string[] = [];
  const beatOverlayFiles: string[] = [];
  const usedBrollIds = new Set<string>();

  for (let i = 0; i < 3; i++) {
    const art = top3[i];
    const cardBg = `digest_card_bg_${i}.jpg`;
    const cardOv = `digest_card_ov_${i}.png`;
    copyFileSync(darkCanvasPath, resolve(workDir, cardBg));
    await renderKineticTitleCardPng({
      outPath: resolve(workDir, cardOv),
      titleLines: extractImpactTitleLines(art.title),
      tagText: `CLAVE 0${i + 1} · ${CATEGORY_LABELS[art.category]}`,
      logoSmallUri,
      tpl,
      style: i % 2 === 0 ? 'kinetic-viral' : 'documentary-punch',
      fonts,
    });
    beatBgFiles.push(cardBg);
    beatOverlayFiles.push(cardOv);

    const photoOv = `digest_photo_ov_${i}.png`;
    let beatMediaFile = '';

    try {
      const brollHits = await selectCuencaLocalBrollClips({
        title: art.title,
        summary: art.summary,
        zone: art.zone,
        slug: art.slug,
        repoRoot: REPO_ROOT,
        excludeKeys: usedBrollIds,
        maxClips: 1,
        minDurationSec: 3,
        preferDaytime: true,
        disallowSyntheticForEvidence:
          /(arma|asalto|robo|homicidi|sicariat|menor|adolescente|accidente|siniestro|incendio|detenid|aprehend)/i.test(
            art.title
          ),
      });
      const hit = brollHits[0];
      if (hit?.path) {
        usedBrollIds.add(`cuenca-broll:${hit.id}`);
        if (hit.dedupKey) usedBrollIds.add(hit.dedupKey);
        const brollLocal = `digest_broll_${i}.mp4`;
        const brollAbs = resolve(workDir, brollLocal);
        if (/^https?:\/\//i.test(hit.path)) {
          const res = await fetchWithRetry(
            hit.path,
            { method: 'GET' },
            { operation: 'digest_broll_download', service: 'pipeline', maxAttempts: 2, timeoutMs: 15000 }
          ).catch(() => null);
          if (res?.ok) {
            const buf = Buffer.from(await res.arrayBuffer());
            if (buf.length > 20 * 1024) {
              writeFileSync(brollAbs, buf);
              beatMediaFile = brollLocal;
            }
          }
        } else if (existsSync(hit.path)) {
          copyFileSync(hit.path, brollAbs);
          beatMediaFile = brollLocal;
        }
      }
    } catch {
      // Fallback limpio a foto local sin placas azules
    }

    if (!beatMediaFile) {
      const photoBg = `digest_photo_bg_${i}.jpg`;
      const isPan = beats[i * 2 + 1].motion === 'pan-left';
      const stripTopMapHeader =
        isSafeIncidentMapOnlyStory(art.title, art.category, art.summary) ||
        /-map\.webp$/i.test(art.coverImage || art.mapImage || '');
      await (await cropTopMapHeaderIfNeeded(resolvedPhotos[i], stripTopMapHeader))
        .resize(isPan ? 1240 : 1080, 1920, { fit: 'cover', position: 'centre' })
        .jpeg({ quality: 88 })
        .toFile(resolve(workDir, photoBg));
      beatMediaFile = photoBg;
    }

    await renderPhotoCleanOverlayPng({
      outPath: resolve(workDir, photoOv),
      logoSmallUri,
      cornerTag: `0${i + 1}/03 · ${art.zone}`,
      lowerTag: `Cholofino.com · ${CATEGORY_LABELS[art.category]}`,
      tpl,
      fonts,
    });
    beatBgFiles.push(beatMediaFile);
    beatOverlayFiles.push(photoOv);
  }

  // Outro
  const outroBg = 'digest_outro_bg.jpg';
  const outroOv = 'digest_outro_ov.png';
  const outroSourcePhoto =
    pickDistinctCuencaBankPhoto(WEB_PUBLIC_DIR, `${slug}-outro`, usedBankPaths) ||
    resolvedPhotos[0];
  await sharp(outroSourcePhoto)
    .resize(1080, 1920, { fit: 'cover', position: 'attention' })
    .blur(16)
    .modulate({ brightness: 0.26, saturation: 0.85 })
    .jpeg({ quality: 86 })
    .toFile(resolve(workDir, outroBg));

  const activeSponsor = resolveActiveDigestSponsor(REPO_ROOT);

  await renderSatoriPng(
    {
      type: 'div',
      props: {
        style: {
          width: '1080px',
          height: '1920px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          alignItems: 'center',
          padding: '150px 56px 370px',
          fontFamily: 'Outfit',
          background:
            'linear-gradient(180deg, rgba(12,10,9,0.72) 0%, rgba(12,10,9,0.54) 50%, rgba(12,10,9,0.92) 100%)',
        },
        children: [
          {
            type: 'div',
            props: {
              style: {
                backgroundColor: 'rgba(249, 115, 22, 0.16)',
                border: '2px solid rgba(251, 191, 36, 0.45)',
                color: '#FBBF24',
                padding: '12px 24px',
                borderRadius: '12px',
                fontSize: '21px',
                fontWeight: 700,
                letterSpacing: '0.08em',
              },
              children: cleanSatoriText('RESUMEN DIARIO · CUENCA Y AZUAY'),
            },
          },
          {
            type: 'div',
            props: {
              style: {
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: '22px',
                textAlign: 'center',
              },
              children: [
                ...(logoLargeUri
                  ? [
                      {
                        type: 'img',
                        props: {
                          src: logoLargeUri,
                          width: 220,
                          height: 220,
                          style: {
                            width: '220px',
                            height: '220px',
                            borderRadius: '48px',
                            border: '5px solid #FBBF24',
                          },
                        },
                      },
                    ]
                  : []),
                {
                  type: 'div',
                  props: {
                    style: {
                      fontFamily: 'Playfair Display',
                      fontSize: '68px',
                      fontWeight: 700,
                      color: '#FFFFFF',
                    },
                    children: 'Cholofino Noticias',
                  },
                },
                {
                  type: 'div',
                  props: {
                    style: {
                      fontSize: '25px',
                      fontWeight: 700,
                      color: '#FBBF24',
                      letterSpacing: '0.14em',
                    },
                    children: 'CUENCA EN 30 SEGUNDOS',
                  },
                },
                ...(activeSponsor
                  ? [
                      {
                        type: 'div',
                        props: {
                          style: {
                            marginTop: '6px',
                            backgroundColor: 'rgba(24, 21, 19, 0.88)',
                            border: '2px solid rgba(251, 191, 36, 0.4)',
                            color: '#E2E8F0',
                            padding: '10px 22px',
                            borderRadius: '999px',
                            fontSize: '19px',
                            fontWeight: 700,
                            letterSpacing: '0.06em',
                          },
                          children: cleanSatoriText(`PRESENTADO POR · ${activeSponsor.name.toUpperCase()}`),
                        },
                      },
                    ]
                  : []),
              ],
            },
          },
          {
            type: 'div',
            props: {
              style: {
                backgroundColor: tpl.primary,
                color: '#FFFFFF',
                padding: '20px 32px',
                borderRadius: '14px',
                fontSize: '24px',
                fontWeight: 700,
              },
              children: 'LEE TODO EN CHOLOFINO.COM',
            },
          },
        ],
      },
    },
    resolve(workDir, outroOv),
    fonts
  );
  beatBgFiles.push(outroBg);
  beatOverlayFiles.push(outroOv);

  const coverFlashName = 'cover_flash.png';
  await renderSafeZoneCoverOverlayPng({
    outPath: resolve(workDir, coverFlashName),
    coverTitle: cleanSatoriText(
      compactDigestLine(top3[0], 8).replace(/\.$/, '').toUpperCase().slice(0, 44)
    ),
    tagText: 'CUENCA EN 30 SEGUNDOS · 3 CLAVES',
    tpl,
    fonts,
  });

  const progressPath = resolve(workDir, 'progress.png');
  await renderProgressBarPng(progressPath, tpl.rgb);
  const musicBedPath = ensureMusicBedForTone(REPO_ROOT, 'city');

  const outMp4Path = resolve(videosDir, `${slug}.mp4`);
  composeDynamicBeatsMp4({
    workDir,
    outMp4Path,
    plan: beatPlan,
    beatBgFiles,
    beatOverlayFiles,
    musicBedPath,
    coverFlashOverlayFile: coverFlashName,
  });

  rmSync(workDir, { recursive: true, force: true });
  console.log(`✅ Cuenca en 60 segundos Viral v2 listo (${totalDuration}s, voz=${usedVoiceLabel}): ${outMp4Path}`);

  if (!skipFb) {
    try {
      const fbRes = await publishVideoToFacebookPage({
        videoPath: outMp4Path,
        title: buildExpressDigestHeadline(top3),
        description: buildExpressDigestDescription(top3),
        articleUrl: `${(process.env.SITE_URL || 'https://cholofino.com').replace(/\/$/, '')}/resumen-diario/`,
        tags: ['CuencaEn30s', 'Cuenca', 'Azuay', 'Ecuador'],
        dryRun: false,
      });
      if (fbRes.published) {
        saveDigestState(
          {
            lastDate: todayStr,
            videoUrl: fbRes.videoUrl || fbRes.hostedAssetUrl,
            updatedAt: new Date().toISOString(),
          },
          REPO_ROOT
        );
        console.log(
          `[Facebook Video] Enviado a Cholofino Noticias: ${fbRes.videoUrl || fbRes.hostedAssetUrl}`
        );
      } else {
        console.log('[Facebook Video] Sin ZAPIER_VIDEO_WEBHOOK_URL ni FB_PAGE_TOKEN; guardado solo en local.');
      }
    } catch (err) {
      console.warn('[Facebook Video] Error al subir Cuenca en 60 segundos:', (err as Error).message);
    }
  }
}

const isDirectEntry =
  Boolean(process.argv[1]) && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isDirectEntry) {
  main().catch((err) => {
    console.error('Error generando Cuenca en 60 segundos:', err);
    process.exit(1);
  });
}
