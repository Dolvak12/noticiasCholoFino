import dotenv from 'dotenv';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { z } from 'zod';
import { CategorySchema, normalizeForMatch, sanitizeText, stripHydrographicCuenca } from '@cholofino/shared';
import { createLLMProvider } from './ai/provider.js';
import { isCuencaAzuayOrHighImpact } from './ai/guard.js';
import { fetchRecentYoutubeVideos, YOUTUBE_CHANNELS, type YoutubeVideoEntry } from './ingest/youtubeRadar.js';
import type { RawNewsItem } from './ingest/rssIngestor.js';
import { vigilarSucesos } from './ingest/vigiaSucesos.js';
import { getYoutubeOutDir, writeYoutubeInboxItems, type YoutubeInboxItem } from './ingest/youtubeInbox.js';
import {
  CRITICAL_SAFETY_BREAKING_RE,
  isAustroViolenceBreakingStory,
  isStrictVideoOnlyCrimeStory,
} from './ingest/enricher.js';
import {
  CUENCA_RESEARCH_DOMAINS,
  isTavilyConfigured,
  tavilySearchNews,
} from './ingest/tavilyClient.js';
import { canonicalizeUrl, StateStore } from './store/stateStore.js';

/**
 * Vigía rápido de YouTube (Cholofino v7).
 * Corre cada ~5 min en paralelo al worker: detecta videos nuevos de canales locales, los transcribe en cascada
 * (subtítulos -> yt-dlp + Groq Whisper -> Whisper local), parte el noticiero en noticias individuales y las deja
 * en el buzón (out/yt-inbox). NO publica ni toca Git: el pipeline principal investiga, redacta y publica.
 */

const execFileAsync = promisify(execFile);
const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../..');
dotenv.config({ path: resolve(REPO_ROOT, '.env') });
dotenv.config();

const PYTHON_BIN = process.platform === 'win32' ? 'python' : 'python3';
const TRANSCRIBE_SCRIPT = resolve(__dirname, '../scripts/yt_transcribe.py');
const STATE_PATH = resolve(getYoutubeOutDir(REPO_ROOT), 'yt-state.json');

export const DEFAULT_WATCH_CHANNELS =
  'unsion-tv,telerama,lavoz-tomebamba-yt,el-mercurio-yt,wradio-cuenca-yt,radio-vision-cuenca-yt,cronica-cuenca-yt,alcaldia-cuenca,cristian-zamora-yt,emov-cuenca-yt,vocero593';
const MAX_AGE_HOURS = Number.parseInt(process.env.YT_WATCH_MAX_AGE_HOURS || '8', 10);
export const MAX_VIDEOS_PER_TICK = Number.parseInt(
  process.env.YT_WATCH_MAX_VIDEOS_PER_TICK || '4',
  10
);
const MAX_ATTEMPTS = 8;
const RETRY_AFTER_MS = 10 * 60 * 1000;

type VideoStatus = 'pending' | 'done' | 'skipped' | 'failed';
interface VideoState {
  title: string;
  channelId: string;
  status: VideoStatus;
  attempts: number;
  firstSeenAt: string;
  lastTryAt?: string;
  lastError?: string;
  engine?: string;
  segments?: number;
  detectedToInboxSeconds?: number;
}
interface WatchState {
  videos: Record<string, VideoState>;
  lastBlockedAlertAt?: string;
}

interface TranscriptResult {
  ok: boolean;
  engine?: string;
  count: number;
  segments: Array<{ start: number; time: string; text: string }>;
  fullText: string;
  error?: string;
}

const StorySchema = z.object({
  isNews: z.boolean(),
  title: z.string().min(10).max(140),
  summary: z.string().min(40).max(900),
  startSec: z.number().int().min(0),
  endSec: z.number().int().min(0),
  category: z.string().optional(),
  region: z.enum(['cuenca', 'azuay', 'austro', 'nacional', 'otra_ciudad']).optional(),
  urgency: z.enum(['alta', 'media', 'baja']).optional(),
  keywords: z.array(z.string().max(40)).max(6).default([]),
  places: z.array(z.string().max(80)).max(8).default([]),
  people: z
    .array(z.object({ name: z.string().min(3).max(80), role: z.string().max(120).default('') }))
    .max(8)
    .default([]),
});
const SegmentationSchema = z.object({ stories: z.array(StorySchema).max(14) });

export interface YoutubeStoryMeta {
  region?: 'cuenca' | 'azuay' | 'austro' | 'nacional' | 'otra_ciudad';
  urgency?: 'alta' | 'media' | 'baja';
  places?: string[];
  keywords?: string[];
}

const YT_AUSTRO_EXPLICIT_RE =
  /\b(cuenca|azuay|austro|canar|azogues|biblian|gualaceo|paute|giron|sigsig|molleturo|sayausi|ricaurte|etapa|emov|centrosur|tranvia|tomebamba|yanuncay|cajas)\b/i;

/**
 * Filters transcribed YouTube segments by Cuenca/Azuay/Austro relevance + urgency/keywords
 * and promotes critical violent crimes and breaking emergencies to `urgent: true`.
 */
export function filterAndPrioritizeYoutubeStories(
  items: YoutubeInboxItem[],
  storyMeta?: Map<number, YoutubeStoryMeta>
): YoutubeInboxItem[] {
  const filtered: YoutubeInboxItem[] = [];
  for (const entry of items) {
    const meta = storyMeta?.get(entry.segmentIndex);
    const metaPlaces = (meta?.places || []).join(' ');
    const metaKeywords = (meta?.keywords || []).filter(Boolean);
    const rawCombined = `${entry.item.title} ${entry.item.rawSummary} ${metaPlaces} ${metaKeywords.join(' ')}`;
    const normalizedLocalText = stripHydrographicCuenca(normalizeForMatch(rawCombined));
    const hasExplicitAustro = YT_AUSTRO_EXPLICIT_RE.test(normalizedLocalText);

    if (meta?.region === 'otra_ciudad' && !hasExplicitAustro) {
      continue;
    }

    const geoCheck = isCuencaAzuayOrHighImpact(entry.item);
    if (!geoCheck.accepted) {
      continue;
    }

    const summaryPlusMeta = `${entry.item.rawSummary} ${metaPlaces} ${metaKeywords.join(' ')}`;
    const folded = normalizeForMatch(`${entry.item.title} ${summaryPlusMeta}`);
    const isUrgent = Boolean(
      entry.urgent ||
        isStrictVideoOnlyCrimeStory(entry.item.title, summaryPlusMeta) ||
        isAustroViolenceBreakingStory(entry.item.title, summaryPlusMeta, entry.item.defaultZone) ||
        meta?.urgency === 'alta' ||
        CRITICAL_SAFETY_BREAKING_RE.test(folded)
    );

    filtered.push({
      ...entry,
      urgent: isUrgent,
      ...(metaKeywords.length > 0 ? { keywords: metaKeywords.slice(0, 6) } : entry.keywords ? { keywords: entry.keywords } : {}),
    });
  }

  return filtered.sort((a, b) => Number(Boolean(b.urgent)) - Number(Boolean(a.urgent)) || a.segmentIndex - b.segmentIndex);
}

function loadState(): WatchState {
  try {
    if (existsSync(STATE_PATH)) return JSON.parse(readFileSync(STATE_PATH, 'utf-8')) as WatchState;
  } catch {
    // estado corrupto: empezar de cero (el dedup por URL/hecho evita republicar)
  }
  return { videos: {} };
}

function saveState(state: WatchState): void {
  mkdirSync(dirname(STATE_PATH), { recursive: true });
  // Podar videos viejos (>7 días) para que el archivo no crezca sin fin.
  const cutoff = Date.now() - 7 * 24 * 3600_000;
  for (const [id, v] of Object.entries(state.videos)) {
    if (Date.parse(v.firstSeenAt) < cutoff) delete state.videos[id];
  }
  writeFileSync(STATE_PATH, JSON.stringify(state, null, 2), 'utf-8');
}

async function alertTelegram(text: string): Promise<void> {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.TELEGRAM_ADMIN_CHAT_ID?.trim();
  if (!token || !chatId) return;
  try {
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(6000),
      body: JSON.stringify({ chat_id: chatId, text: `[Cholofino · YouTube] ${text}` }),
    });
  } catch {
    // no bloquear
  }
}

async function transcribe(videoId: string): Promise<TranscriptResult> {
  try {
    const { stdout } = await execFileAsync(PYTHON_BIN, [TRANSCRIBE_SCRIPT, '--video-id', videoId], {
      encoding: 'utf-8',
      timeout: 25 * 60 * 1000,
      maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
    });
    const lastLine = stdout.trim().split('\n').pop() || '{}';
    return JSON.parse(lastLine) as TranscriptResult;
  } catch (err) {
    return { ok: false, count: 0, segments: [], fullText: '', error: (err as Error).message.slice(0, 300) };
  }
}

function transcriptSlice(t: TranscriptResult, startSec: number, endSec: number, maxChars = 2600): string {
  const end = endSec > startSec ? endSec : startSec + 240;
  return t.segments
    .filter((s) => s.start >= startSec - 2 && s.start <= end + 2)
    .map((s) => `[${s.time}] ${s.text}`)
    .join('\n')
    .slice(0, maxChars);
}

async function segmentNewscast(
  video: YoutubeVideoEntry,
  transcript: TranscriptResult
): Promise<z.infer<typeof StorySchema>[]> {
  const llm = createLLMProvider();
  const system = `Eres editor de mesa de Cholofino Noticias (Cuenca, Azuay, Austro, Ecuador).
Recibes la transcripción automática con marcas [MM:SS] de un video de un canal de noticias local.
Tu tarea: dividirla en NOTICIAS INDEPENDIENTES (un noticiero suele traer 5 a 12).
Para cada bloque devuelve:
- isNews: false para saludos, publicidad, programación religiosa, promos, horóscopo, entretenimiento sin hecho noticioso, o noticias municipales locales exclusivas de otra ciudad (Guayaquil, Quito, Manta) sin impacto directo en Cuenca/Azuay/Austro ni política nacional.
- title: titular informativo propio (no copies el del canal).
- summary: 2 a 5 frases con SOLO lo que se dice en ese bloque (quién, qué, dónde, cuándo, cifras). Sin opinar ni inventar.
- startSec / endSec: segundos donde empieza y termina el bloque.
- category: actualidad | politica | negocios | deportes | cultura.
- region: cuenca | azuay | austro | nacional | otra_ciudad.
- urgency: alta (robos, asaltos, asesinatos, secuestros, abusos, accidentes graves, cierres viales, cortes de agua/luz, operativos DINASED/EMOV) | media | baja.
- keywords: hasta 6 palabras clave específicas (ej. "barrial blanco", "robo", "molleturo", "etapa").
- places: lugares mencionados. people: personas nombradas con su cargo si se dice.
Corrige errores fonéticos obvios de nombres de Cuenca (barrios, parroquias, instituciones) SOLO si estás seguro.
Responde SOLO JSON: {"stories":[...]}`;
  const user = `CANAL: ${video.channelName}
TÍTULO DEL VIDEO: ${video.title}
DESCRIPCIÓN: ${(video.description || '').slice(0, 800)}
TRANSCRIPCIÓN (${transcript.engine || 'auto'}):
${transcript.fullText.slice(0, 48000)}`;
  const raw = await llm.generateJson([
    { role: 'system', content: system },
    { role: 'user', content: user },
  ]);
  const parsed = SegmentationSchema.parse(JSON.parse(raw));
  return parsed.stories.filter((s) => s.isNews);
}

function toRawItem(
  video: YoutubeVideoEntry,
  story: z.infer<typeof StorySchema>,
  transcript: TranscriptResult
): RawNewsItem {
  const category = CategorySchema.safeParse(story.category).success
    ? (story.category as RawNewsItem['defaultCategory'])
    : video.defaultCategory;
  const peopleLine = story.people.length
    ? `\nPersonas citadas: ${story.people.map((p) => (p.role ? `${p.name} (${p.role})` : p.name)).join('; ')}.`
    : '';
  const placesLine = story.places.length ? `\nLugares: ${story.places.join(', ')}.` : '';
  const said = transcriptSlice(transcript, story.startSec, story.endSec);
  return {
    sourceId: `${video.channelId}-yt`,
    sourceName: video.channelName,
    sourceType: video.sourceType,
    defaultCategory: category,
    defaultZone: video.defaultZone,
    title: sanitizeText(story.title),
    link: `https://www.youtube.com/watch?v=${video.videoId}&t=${story.startSec}s`,
    publishedAt: video.publishedAt,
    rawSummary: sanitizeText(
      `${story.summary}${peopleLine}${placesLine}\n\nLo dicho en el video (transcripción automática; verificar nombres y cifras con otras fuentes antes de afirmar):\n${said}`
    ),
    publisherLabel: video.channelName,
  };
}

/**
 * Returns true for non-news YouTube broadcasts (masses, promos, horoscopes, recipes, giveaways)
 * to save Gemini transcription calls while preserving news live-archive streams (`#envivo` + Noticias).
 */
export function shouldSkipNonNewsYoutubeVideoTitle(title: string): boolean {
  const norm = String(title || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
  if (!norm) return true;
  if (
    /\b(misa\s+del|santa\s+misa|eucaristia|santo\s+rosario|horoscopo|cocinemos|receta\s+de|sorteo\s+en\s+vivo)\b/i.test(
      norm
    )
  ) {
    return true;
  }
  return false;
}

export function isFullNewscastTitle(title: string): boolean {
  const norm = title
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  return /\b(primera|segunda|tercera)\s+emisi[oó]n\b|\bnoticiero\b|\ben\s+la\s+comunidad\b|\bemisi[oó]n\s+(estelar|central|matinal)\b/i.test(
    norm
  );
}

export function isStandaloneNewsVideoTitle(title: string): boolean {
  const norm = title
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
  if (!norm || norm.length < 18) return false;
  if (isFullNewscastTitle(norm)) return false;
  if (/\b(cocinemos|receta|horoscopo|horóscopo|misa|rosario|en\s+vivo|promo|publicidad|sorteo)\b/i.test(norm)) {
    return false;
  }
  return true;
}

/**
 * Returns true when a YouTube video entry has enough title/description context
 * to extract a real news item via Gemini API + Tavily if audio/video transcription fails.
 */
export function canUseYoutubeDescriptionFallback(
  video: Pick<YoutubeVideoEntry, 'title' | 'description'>
): boolean {
  if (shouldSkipNonNewsYoutubeVideoTitle(video.title)) return false;
  const descLen = String(video.description || '').trim().length;
  return descLen >= 80 || isStandaloneNewsVideoTitle(video.title);
}

async function extractNewsFromYoutubeMetadataWithGemini(
  repoRoot: string,
  video: YoutubeVideoEntry,
  store: StateStore
): Promise<number> {
  if (!canUseYoutubeDescriptionFallback(video)) return 0;

  let evidenceLines: string[] = [];
  if (isTavilyConfigured()) {
    try {
      const hits = await tavilySearchNews(repoRoot, {
        query: `${video.title} Cuenca Azuay`,
        includeDomains: CUENCA_RESEARCH_DOMAINS,
        maxResults: 3,
        timeRange: 'day',
        topic: 'news',
      });
      evidenceLines = hits
        .slice(0, 3)
        .map((h) => `- ${h.sourceName}: ${h.title} — ${h.content.slice(0, 260)} (${h.url})`);
    } catch {
      // continuar solo con título y descripción oficial del canal
    }
  }

  const desc = sanitizeText((video.description || '').slice(0, 2000));
  if (desc.length < 80 && evidenceLines.length === 0) return 0;

  try {
    const llm = createLLMProvider();
    const system = `Eres editor de mesa de Cholofino Noticias (Cuenca, Azuay, Ecuador).
No pudimos transcribir el audio del video, pero tenemos el TÍTULO y la DESCRIPCIÓN OFICIAL del canal de YouTube${evidenceLines.length > 0 ? ' más notas del día' : ''}.
Extrae SOLO si corresponde a una noticia real actual de Cuenca/Azuay/Austro o impacto nacional Ecuador (de lo contrario devuelve isNews:false).
Usa startSec:0 y endSec:60. NO inventes cifras ni datos fuera del texto dado.
Responde SOLO JSON: {"stories":[...]}`;
    const user = [
      `CANAL: ${video.channelName}`,
      `TÍTULO DEL VIDEO: ${video.title}`,
      `DESCRIPCIÓN DE YOUTUBE:\n${desc || '(sin descripción larga)'}`,
      evidenceLines.length > 0 ? `COBERTURA VERIFICADA DEL DÍA:\n${evidenceLines.join('\n')}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    const raw = await llm.generateJson([
      { role: 'system', content: system },
      { role: 'user', content: user },
    ]);
    const parsed = SegmentationSchema.parse(JSON.parse(raw));
    const stories = parsed.stories.filter((s) => s.isNews);
    if (stories.length === 0) return 0;

    const syntheticText = [desc, evidenceLines.join('\n')].filter(Boolean).join('\n\n');
    const syntheticTranscript: TranscriptResult = {
      ok: true,
      engine: 'gemini-description-bridge',
      count: 1,
      segments: [{ start: 0, time: '00:00', text: syntheticText.slice(0, 2600) }],
      fullText: syntheticText.slice(0, 2600),
    };
    const filtered = buildFilteredYoutubeItems(video, stories, syntheticTranscript);
    const items = filtered.filter(
      (x) => !store.isDuplicate(x.item.link, x.item.title, new Date(), x.item.publishedAt, x.item.rawSummary).duplicate
    );
    if (items.length === 0) return 0;
    return writeYoutubeInboxItems(repoRoot, items);
  } catch (err) {
    console.warn(`[yt-watch] Puente descripción Gemini omitido (${video.videoId}): ${(err as Error).message.slice(0, 140)}`);
    return 0;
  }
}

async function fallbackBlockedClipViaTavily(
  repoRoot: string,
  video: YoutubeVideoEntry,
  store: StateStore
): Promise<number> {
  if (!isStandaloneNewsVideoTitle(video.title) || !isTavilyConfigured()) return 0;
  const hits = await tavilySearchNews(repoRoot, {
    query: `${video.title} Cuenca Azuay`,
    includeDomains: CUENCA_RESEARCH_DOMAINS,
    maxResults: 3,
    timeRange: 'day',
    topic: 'news',
  });
  if (hits.length === 0 && (video.description || '').trim().length < 100) return 0;

  const evidenceLines = hits
    .slice(0, 2)
    .map((h) => `- ${h.sourceName}: ${h.title} — ${h.content.slice(0, 260)} (${h.url})`);
  const desc = sanitizeText((video.description || '').slice(0, 500));
  const rawSummary = sanitizeText(
    [
      desc,
      evidenceLines.length > 0
        ? `Cobertura adicional verificada (puente ante bloqueo de audio en YouTube):\n${evidenceLines.join('\n')}`
        : '',
    ]
      .filter(Boolean)
      .join('\n\n')
  );
  if (rawSummary.length < 70) return 0;

  const item: RawNewsItem = {
    sourceId: `${video.channelId}-yt`,
    sourceName: video.channelName,
    sourceType: video.sourceType,
    defaultCategory: video.defaultCategory,
    defaultZone: video.defaultZone,
    title: sanitizeText(video.title),
    link: video.link,
    publishedAt: video.publishedAt,
    rawSummary,
    publisherLabel: video.channelName,
  };

  if (store.isDuplicate(item.link, item.title, new Date(), item.publishedAt, item.rawSummary).duplicate) {
    return 0;
  }

  const filtered = filterAndPrioritizeYoutubeStories([
    {
      item,
      videoId: video.videoId,
      segmentIndex: 0,
      createdAt: new Date().toISOString(),
    },
  ]);
  if (filtered.length === 0) return 0;

  return writeYoutubeInboxItems(repoRoot, filtered);
}

function buildFilteredYoutubeItems(
  video: YoutubeVideoEntry,
  stories: z.infer<typeof StorySchema>[],
  transcript: TranscriptResult,
  videoIdOverride?: string
): YoutubeInboxItem[] {
  const storyMeta = new Map<number, YoutubeStoryMeta>();
  const rawItems: YoutubeInboxItem[] = stories.map((story, i) => {
    storyMeta.set(i, {
      region: story.region,
      urgency: story.urgency,
      places: story.places,
      keywords: story.keywords,
    });
    return {
      item: toRawItem(video, story, transcript),
      videoId: videoIdOverride || video.videoId,
      segmentIndex: i,
      createdAt: new Date().toISOString(),
    };
  });
  return filterAndPrioritizeYoutubeStories(rawItems, storyMeta);
}

async function main() {
  const started = Date.now();
  const channels = (process.env.YT_WATCH_CHANNELS || DEFAULT_WATCH_CHANNELS)
    .split(',')
    .map((c) => c.trim())
    .filter(Boolean);
  const manualId =
    process.argv.find((a) => a.startsWith('--video-id='))?.split('=')[1] ||
    process.env.npm_config_video_id?.trim();
  const dryRun =
    process.argv.includes('--dry-run') || process.env.npm_config_dry_run === 'true';
  const state = loadState();
  const store = new StateStore(REPO_ROOT);
  const nowMs = Date.now();

  // Prueba manual: npm run pipeline:yt-watch -- --video-id=XXXXXXXXXXX --dry-run
  if (manualId) {
    if (!/^[a-zA-Z0-9_-]{11}$/.test(manualId)) throw new Error('video-id inválido');
    const ch = YOUTUBE_CHANNELS.find((c) => c.id === (process.env.YT_MANUAL_CHANNEL || 'unsion-tv')) || YOUTUBE_CHANNELS[0];
    const video: YoutubeVideoEntry = {
      videoId: manualId,
      title: `Video ${manualId}`,
      description: '',
      link: `https://www.youtube.com/watch?v=${manualId}`,
      publishedAt: new Date().toISOString(),
      channelId: ch.id,
      channelName: ch.name,
      sourceType: ch.sourceType,
      defaultCategory: ch.defaultCategory,
      defaultZone: ch.defaultZone,
    };
    const t0 = Date.now();
    const transcript = await transcribe(manualId);
    console.log(`[yt-watch manual] transcripción ok=${transcript.ok} motor=${transcript.engine} segmentos=${transcript.count} (${Math.round((Date.now() - t0) / 1000)}s) ${transcript.error || ''}`);
    if (!transcript.ok) return;
    const stories = await segmentNewscast(video, transcript);
    const filtered = buildFilteredYoutubeItems(video, stories, transcript, manualId);
    for (const [i, entry] of filtered.entries()) {
      console.log(
        `  ${i + 1}. [urgente=${Boolean(entry.urgent)}] ${entry.item.title}\n     ${entry.item.rawSummary.slice(0, 160)}`
      );
    }
    if (!dryRun) {
      const written = writeYoutubeInboxItems(REPO_ROOT, filtered);
      console.log(`[yt-watch manual] ${filtered.length}/${stories.length} filtradas Cuenca/Azuay/Austro, ${written} nuevas al buzón.`);
    }
    return;
  }

  if (!dryRun) {
    await vigilarSucesos(REPO_ROOT, store).catch((err) =>
      console.warn(`[Vigía sucesos] Omitido: ${(err as Error).message.slice(0, 140)}`)
    );
  }

  const videos = await fetchRecentYoutubeVideos(channels);

  const candidates = videos.filter((v) => {
    const ageH = (nowMs - Date.parse(v.publishedAt)) / 3600_000;
    if (!Number.isFinite(ageH) || ageH > MAX_AGE_HOURS) return false;
    const st = state.videos[v.videoId];
    if (!st) return true;
    if (st.status !== 'pending') return false;
    if (st.attempts >= MAX_ATTEMPTS) return false;
    return !st.lastTryAt || nowMs - Date.parse(st.lastTryAt) >= RETRY_AFTER_MS;
  });

  let processed = 0;
  for (const video of candidates) {
    if (processed >= MAX_VIDEOS_PER_TICK) break;
    const st: VideoState = state.videos[video.videoId] || {
      title: video.title,
      channelId: video.channelId,
      status: 'pending',
      attempts: 0,
      firstSeenAt: new Date().toISOString(),
    };
    state.videos[video.videoId] = st;

    // Omitir transmisiones religiosas/promos antes de gastar transcripción en Gemini.
    if (shouldSkipNonNewsYoutubeVideoTitle(video.title)) {
      st.status = 'skipped';
      st.lastError = 'no-noticioso';
      continue;
    }

    // Si el video completo ya se publicó por otra vía, no gastar transcripción.
    if (store.isDuplicate(video.link, video.title).kind === 'url') {
      st.status = 'skipped';
      st.lastError = 'ya-publicado';
      continue;
    }

    processed++;
    st.attempts++;
    st.lastTryAt = new Date().toISOString();
    console.log(`[yt-watch] Transcribiendo ${video.channelName}: ${video.title} (${video.videoId})`);
    const transcript = await transcribe(video.videoId);

    if (!transcript.ok) {
      st.lastError = transcript.error || 'sin-transcripcion';
      const geminiDescCount = await extractNewsFromYoutubeMetadataWithGemini(REPO_ROOT, video, store);
      if (geminiDescCount > 0) {
        st.status = 'done';
        st.engine = 'gemini-description-bridge';
        st.segments = geminiDescCount;
        st.detectedToInboxSeconds = Math.round((Date.now() - Date.parse(st.firstSeenAt)) / 1000);
        console.log(`[yt-watch] ${video.videoId}: puente descripción+Gemini guardó ${geminiDescCount} noticia(s) al buzón.`);
        continue;
      }
      if (st.lastError === 'blocked') {
        const bridged = await fallbackBlockedClipViaTavily(REPO_ROOT, video, store);
        if (bridged > 0) {
          st.status = 'done';
          st.engine = 'tavily-clip-bridge';
          st.segments = bridged;
          st.detectedToInboxSeconds = Math.round((Date.now() - Date.parse(st.firstSeenAt)) / 1000);
          console.log(`[yt-watch] ${video.videoId}: puente RSS->Tavily guardó ${bridged} noticia al buzón.`);
          continue;
        }
        const last = Date.parse(state.lastBlockedAlertAt || '');
        if (!Number.isFinite(last) || nowMs - last > 6 * 3600_000) {
          state.lastBlockedAlertAt = new Date().toISOString();
          await alertTelegram(
            'YouTube está bloqueando la descarga de audio desde el VPS. Configura YTDLP_COOKIES o YTDLP_PROXY; mientras tanto solo se usan subtítulos, Gemini y descripción.'
          );
        }
      }
      if (st.attempts >= MAX_ATTEMPTS) st.status = 'failed';
      console.warn(`[yt-watch] Sin transcripción (${st.lastError}); reintento en 10 min.`);
      continue;
    }

    try {
      const stories = await segmentNewscast(video, transcript);
      const filtered = buildFilteredYoutubeItems(video, stories, transcript);
      const items = filtered
        .filter((x) => !store.isDuplicate(x.item.link, x.item.title, new Date(), x.item.publishedAt, x.item.rawSummary).duplicate)
        .filter((x, i, arr) => arr.findIndex((y) => canonicalizeUrl(y.item.link) === canonicalizeUrl(x.item.link)) === i);
      const written = writeYoutubeInboxItems(REPO_ROOT, items);
      const urgentCount = items.filter((x) => x.urgent).length;
      st.status = 'done';
      st.engine = transcript.engine;
      st.segments = written;
      st.detectedToInboxSeconds = Math.round((Date.now() - Date.parse(st.firstSeenAt)) / 1000);
      console.log(
        `[yt-watch] ${video.videoId}: ${stories.length} bloques -> ${filtered.length} pasaron filtro Cuenca/Azuay/Austro (${urgentCount} urgentes), ${written} nuevas al buzón (${transcript.engine}, ${st.detectedToInboxSeconds}s).`
      );
    } catch (err) {
      st.lastError = `segmentacion: ${(err as Error).message.slice(0, 200)}`;
      if (st.attempts >= MAX_ATTEMPTS) st.status = 'failed';
      console.warn(`[yt-watch] Falló la segmentación de ${video.videoId}: ${st.lastError}`);
    }
  }

  saveState(state);
  console.log(
    `[yt-watch] Tick listo en ${Math.round((Date.now() - started) / 1000)}s: ${videos.length} videos vistos, ${candidates.length} candidatos, ${processed} procesados.`
  );
}

const invokedScript = process.argv[1] ? resolve(process.argv[1]).toLowerCase() : '';
const selfScript = fileURLToPath(import.meta.url).toLowerCase();
if (invokedScript === selfScript) {
  main().catch((err) => {
    console.error('[yt-watch] Fallo fatal:', err);
    process.exit(1);
  });
}
