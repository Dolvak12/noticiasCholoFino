import { quitarDiaEquivocado } from '@cholofino/shared';
import { devolverTildes } from '../editorial/tildes.js';
import { esCasoReservado, esNotaDolorosa } from '../editorial/sensibles.js';
import { elegirFotoDelLugar } from './fotoDelLugar.js';
import type { FotoEnPapel } from './papelArrugado.js';
import { ajustarSonoridad, mezclarSonido, unirVoces } from './sonido.js';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import satori from 'satori';
import { Resvg } from '@resvg/resvg-js';
import sharp, { type Sharp } from 'sharp';
import {
  computeBrollStartOffset,
  loadUsedBrollKeys,
  pickBrollPage,
  recordUsedBrollClips,
} from './brollLedger.js';
import { generateCleanEditorialBackdrop } from './editorialFallbackCover.js';
import { renderDatosTinta } from './escenaTinta.js';
import { armarYRevisar, planearReelDibujado, tramosDelGuion } from './reelDibujado.js';
import { elegirFotosDeContexto } from './fotosDeContexto.js';
import { revisarReel } from './revisionReel.js';
import { fetchPexelsVideoClip, fetchPixabayVideoClip, fetchWikimediaVideoClip } from './pixabayClient.js';
import { selectCuencaLocalBrollClips } from './cuencaBrollBank.js';
import {
  classifyIncidentDiagramArchetype,
  readRecentScenographyStyles,
  recordScenographyStyle,
  renderIncidentDiagramClip,
  renderIncidentDiagramScene,
  selectIncidentDioramaArtStyle,
  selectIncidentScenographyStyle,
  type IncidentScenographyStyle,
} from './incidentDiagramGenerator.js';
import { auditRenderedVideoContactSheet, hasCloudflareVisionConfig } from './visionQa.js';
import {
  buildSmartVisualQueries,
  extractSpecificEcuadorLocation,
} from './visualResolver.js';
import { renderNewsReelEditorialLite } from './editorialLiteRenderer.js';
import {
  generateIncidentEditorialIllustration,
  hasConfiguredAiImageProvider,
  renderEditorialFactsInfogramScene,
} from './aiEditorialImageGenerator.js';
import { generateCuencaOsmMap } from './osmMapGenerator.js';
import {
  buildNewsReelProps,
  buildProportionalWordTimings,
  mixVoiceAndBedToMp3,
  prepareSceneImageForRemotion,
  renderNewsReelViaRemotion,
  resolveVideoEngine,
  type InvestigationVideoData,
  type VideoEditorialMode,
} from './remotionBridge.js';
import {
  buildAudioMixFilterGraph,
  buildDynamicAudioMixFilterGraph,
  buildDynamicBeatPlan,
  buildTransitionSfxInputArgs,
  buildVideoDirectorPlan,
  type DynamicVideoBeatPlan,
  type MontageStyle,
  type VideoDirectorPlan,
} from './videoDirector.js';

const require = createRequire(import.meta.url);
const __dirname = dirname(fileURLToPath(import.meta.url));
const PIPELINE_ROOT = resolve(__dirname, '../..');
const EDGE_TTS_SCRIPT_PATH = resolve(PIPELINE_ROOT, 'scripts/tts_edge.py');
const PIPER_SCRIPT_PATH = resolve(PIPELINE_ROOT, 'scripts/tts_piper.py');
const REZE_RVC_SCRIPT_PATH = resolve(PIPELINE_ROOT, 'scripts/tts_reze_rvc.py');
const BUILD_BED_SCRIPT_PATH = resolve(PIPELINE_ROOT, 'scripts/build_news_bed.py');
const ASSETS_DIR = resolve(PIPELINE_ROOT, 'assets');
const CACHED_OUTRO_PATH = resolve(ASSETS_DIR, 'outro-cholofino.mp3');
export const NEWS_BED_PATH = resolve(ASSETS_DIR, 'news-bed.mp3');
export const PYTHON_BIN = process.platform === 'win32' ? 'python' : 'python3';

export type MusicTone = 'city' | 'breaking' | 'sports' | 'culture';

/**
 * Returns true when a Reel should include an independent data-facts card
 * (safe-incident reports, sparse visual stories, explicit factBox, or concrete civic/economic numbers).
 */
export function shouldRenderDataFactsScene(input: {
  safeIncidentMode?: boolean;
  nonMapSourceCount: number;
  title: string;
  keyPoints: readonly string[];
  factBox?: string | ReadonlyArray<{ label: string; value: string }>;
}): boolean {
  const validKeyPoints = input.keyPoints.filter((k) => k.trim().length >= 10);
  if (validKeyPoints.length < 2) return false;
  if (input.safeIncidentMode || input.nonMapSourceCount < 2) return true;
  if (Array.isArray(input.factBox)) {
    if (input.factBox.some((item) => Boolean(item?.label?.trim() || item?.value?.trim()))) return true;
  } else if (typeof input.factBox === 'string' && input.factBox.trim().length >= 12) {
    return true;
  }
  const combined = `${input.title} ${validKeyPoints.join(' ')}`;
  return /\b(?:usd|\$|millones?|mil\b|\d+\s*(?:%|por ciento|muertes?|detenid[oa]s?|aprehendid[oa]s?|herid[oa]s?|horas?|d[ií]as?|parroquias?|v[ií]as?|kil[oó]metros?|km\b|hect[aá]reas?|familias?|barrios?))/i.test(
    combined
  );
}

export function pickMusicTone(
  categoryLabel: string,
  title: string,
  safeIncidentMode?: boolean
): MusicTone {
  const hay = `${categoryLabel} ${title}`
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  if (
    safeIncidentMode ||
    /\b(alerta|emergencia|cierre vial|deslizamiento|socavon|inundacion|choque|asalto|incendio|urgente|siniestro)\b/.test(
      hay
    )
  ) {
    return 'breaking';
  }
  if (/\b(deportes|futbol|ligapro|copa|deportivo cuenca|idv|barcelona|estadio|seleccion)\b/.test(hay)) {
    return 'sports';
  }
  if (/\b(cultura|festival|bienal|turismo|gastronomia|museo|concierto|patrimonio|navidad)\b/.test(hay)) {
    return 'culture';
  }
  return 'city';
}

export function ensureMusicBedForTone(repoRoot: string, tone: MusicTone): string {
  if (tone === 'city') return NEWS_BED_PATH;
  const outDir = resolve(repoRoot, 'apps/pipeline/out/audio-beds');
  const outMp3 = resolve(outDir, `news-bed-${tone}.mp3`);
  if (existsSync(outMp3) && statSync(outMp3).size > 10_000) {
    return outMp3;
  }
  if (!existsSync(BUILD_BED_SCRIPT_PATH)) return NEWS_BED_PATH;
  try {
    mkdirSync(outDir, { recursive: true });
    execFileSync(PYTHON_BIN, [BUILD_BED_SCRIPT_PATH, '--tone', tone, '--out', outMp3], {
      stdio: 'pipe',
      timeout: 20000,
    });
    if (existsSync(outMp3) && statSync(outMp3).size > 10_000) {
      return outMp3;
    }
  } catch {
    // Fallback limpio a news-bed.mp3 base
  }
  return NEWS_BED_PATH;
}

export const CHOLOFINO_OUTRO_TEXT =
  'Para más noticias, visita nuestra página web cholofino.com.';

export { esNotaDolorosa };

/** Invitación útil: qué hacer si te pasa lo mismo. Va en su propia pantalla, aparte del cierre, que sigue siendo cholofino.com. */
export const INVITACION_DENUNCIAS = '¿Pasa algo así en tu barrio? Repórtalo en cholofino.com/denuncias.';

export const CIERRE_CORTO = 'Más noticias en cholofino.com.';

/** Nadie sigue a quien no se lo pide: hasta el 28 de diciembre de 2026, 50 reels sumaron unas 17.000 vistas y 7 seguidores. */
export const CIERRE_SEGUIR = 'Síguenos. Más en cholofino.com.';

/** Con una muerte de por medio no se pide nada. */
export function cierreDelVideo(texto: string): { clave: string; voz: string } {
  return esNotaDolorosa(texto) ? { clave: 'cierre-corto', voz: CIERRE_CORTO } : { clave: 'cierre-seguir', voz: CIERRE_SEGUIR };
}

/** Denuncias sale en todos los videos, por decisión del dueño (24 de diciembre de 2026). Cambia el tono, no la mención. */
export function invitacionDenuncias(texto: string, zona: string): { clave: string; voz: string; etiqueta: string } {
  if (invitaADenunciar(texto, zona)) return { clave: 'denuncias', voz: INVITACION_DENUNCIAS, etiqueta: '¿PASA ALGO ASÍ EN TU BARRIO? REPÓRTALO EN' };
  // Con una muerte de por medio no se le pregunta nada a la gente.
  if (esNotaDolorosa(texto)) return { clave: 'denuncias-sobria', voz: 'Denuncias ciudadanas en cholofino.com/denuncias.', etiqueta: 'DENUNCIAS CIUDADANAS EN' };
  return { clave: 'denuncias-general', voz: '¿Algo que denunciar? cholofino.com/denuncias.', etiqueta: '¿ALGO QUE DENUNCIAR?' };
}

export const CHOLOFINO_OUTRO_VARIANTS = [
  'Más en nuestra página web cholofino.com.',
  'Sigue en nuestra página web cholofino.com.',
] as const;

export interface RotatedVideoVoice {
  voiceId: string;
  geminiVoice: 'Orus' | 'Aoede' | 'Puck' | 'Kore';
  edgeVoice: 'es-EC-LuisNeural' | 'es-EC-AndreaNeural';
}

export const VIDEO_VOICE_POOL: readonly RotatedVideoVoice[] = [
  { voiceId: 'orus', geminiVoice: 'Orus', edgeVoice: 'es-EC-LuisNeural' },
  { voiceId: 'aoede', geminiVoice: 'Aoede', edgeVoice: 'es-EC-AndreaNeural' },
  { voiceId: 'puck', geminiVoice: 'Puck', edgeVoice: 'es-EC-LuisNeural' },
  { voiceId: 'kore', geminiVoice: 'Kore', edgeVoice: 'es-EC-AndreaNeural' },
] as const;

/**
 * Rotates narrators deterministically across videos using all configured voices without merging them,
 * while respecting explicit per-video overrides when requested.
 */
export function pickRotatedVideoVoice(
  slug: string,
  explicitVoice?: string
): RotatedVideoVoice {
  const raw = (explicitVoice || '').trim();
  if (raw && !/^(auto|rotate)$/i.test(raw)) {
    const byGeminiOrId = VIDEO_VOICE_POOL.find(
      (v) =>
        v.geminiVoice.toLowerCase() === raw.toLowerCase() ||
        v.voiceId === raw.toLowerCase()
    );
    if (byGeminiOrId) return byGeminiOrId;
    if (raw === 'es-EC-AndreaNeural') return VIDEO_VOICE_POOL[1];
    if (raw === 'es-EC-LuisNeural') return VIDEO_VOICE_POOL[0];
  }
  let h = 0;
  for (let i = 0; i < slug.length; i++) {
    h = (h * 33 + slug.charCodeAt(i)) >>> 0;
  }
  return VIDEO_VOICE_POOL[h % VIDEO_VOICE_POOL.length];
}

export type VideoTemplateId =
  | 'breaking-flash'
  | 'civic-data'
  | 'editorial-gold'
  | 'national-desk';

export interface VideoTemplateSpec {
  id: VideoTemplateId;
  primary: string;
  accent: string;
  badgeBg: string;
  badgeText: string;
  cardBg: string;
  borderAccent: string;
  topTag: string;
  scene2Title: string;
  scene3Label: string;
  transitions: [string, string, string];
  rgb: { r: number; g: number; b: number };
}

const VIDEO_TEMPLATES: Record<VideoTemplateId, VideoTemplateSpec> = {
  'breaking-flash': {
    id: 'breaking-flash',
    primary: '#DC2626',
    accent: '#FBBF24',
    badgeBg: '#DC2626',
    badgeText: '#FFFFFF',
    cardBg: 'rgba(18, 16, 15, 0.84)',
    borderAccent: '#DC2626',
    topTag: 'ATENCION',
    scene2Title: 'Lo que debes saber hoy',
    scene3Label: 'PANORAMA LOCAL',
    transitions: ['slideleft', 'wipeleft', 'smoothleft'],
    rgb: { r: 220, g: 38, b: 38 },
  },
  'civic-data': {
    id: 'civic-data',
    primary: '#D97706',
    accent: '#FDE68A',
    badgeBg: '#B45309',
    badgeText: '#FFFFFF',
    cardBg: 'rgba(20, 18, 15, 0.84)',
    borderAccent: '#D97706',
    topTag: 'SERVICIO CIUDADANO',
    scene2Title: 'Datos clave para planificar',
    scene3Label: 'IMPACTO EN TU SECTOR',
    transitions: ['smoothleft', 'fade', 'wiperight'],
    rgb: { r: 217, g: 119, b: 6 },
  },
  'editorial-gold': {
    id: 'editorial-gold',
    primary: '#D97706',
    accent: '#FDE68A',
    badgeBg: '#B45309',
    badgeText: '#FFFFFF',
    cardBg: 'rgba(20, 17, 14, 0.84)',
    borderAccent: '#F59E0B',
    topTag: 'CRONICA Y CIUDAD',
    scene2Title: 'Claves de la jornada',
    scene3Label: 'EN CONTEXTO',
    transitions: ['slideright', 'fadeblack', 'smoothup'],
    rgb: { r: 217, g: 119, b: 6 },
  },
  'national-desk': {
    id: 'national-desk',
    primary: '#B91C1C',
    accent: '#FBBF24',
    badgeBg: '#991B1B',
    badgeText: '#FFFFFF',
    cardBg: 'rgba(18, 16, 15, 0.84)',
    borderAccent: '#DC2626',
    topTag: 'REPORTE OFICIAL',
    scene2Title: 'Puntos confirmados',
    scene3Label: 'LO QUE CAMBIA HOY',
    transitions: ['wipeup', 'smoothright', 'fade'],
    rgb: { r: 185, g: 28, b: 28 },
  },
};

export function pickVideoTemplate(categoryLabel: string, slug: string): VideoTemplateSpec {
  let hash = 0;
  for (let i = 0; i < slug.length; i++) {
    hash = (hash * 31 + slug.charCodeAt(i)) >>> 0;
  }
  const cat = (categoryLabel || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  const order: VideoTemplateId[] =
    cat.includes('negocios') || cat.includes('deportes')
      ? ['civic-data', 'editorial-gold', 'breaking-flash', 'national-desk']
      : cat.includes('politica')
        ? ['national-desk', 'breaking-flash', 'editorial-gold', 'civic-data']
        : cat.includes('cultura')
          ? ['editorial-gold', 'civic-data', 'national-desk', 'breaking-flash']
          : ['breaking-flash', 'civic-data', 'national-desk', 'editorial-gold'];

  const id = order[hash % order.length] || 'breaking-flash';
  return VIDEO_TEMPLATES[id];
}

export function pickClosingQuestion(title: string, categoryLabel: string, zone: string): string {
  const hay = `${title} ${categoryLabel}`
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  // El suceso manda sobre el lugar: un incendio en una feria navideña no se cierra con "¿Vas a ir?".
  if (/\b(incendio\w*|fuego|llamas|explosion\w*)\b/.test(hay)) {
    return `¿Vives cerca de la zona?`;
  }
  if (/\b(derrumbe\w*|deslizamiento\w*|socavon\w*|vias|carreteras)\b/.test(hay)) {
    return `¿Viajas por esa vía?`;
  }
  if (/\b(robos?|robaron|robad[oa]s?|asalt\w*|detenid\w*|aprehendid\w*|extorsion\w*|estafa\w*)\b/.test(hay)) {
    return `¿Te sientes seguro en tu sector?`;
  }
  if (/\b(feria|festival|concierto|exposicion|pase del nino|festividad|feriado|navidad|navidena|navideno)\b/.test(hay)) {
    return `¿Vas a ir?`;
  }
  if (/\b(choque|accidente|siniestro|heridos|volcamiento)\b/.test(hay)) {
    return `¿Pasas por esa vía?`;
  }
  if (/\b(bus|buses|taxi|taxis|moto|motos|parada|paradas)\b/.test(hay)) {
    return `¿Te ha pasado esto en ${/^(avenida|calle|plaza|plazoleta|autopista|v[ií]a)\b/i.test(zone) ? `la ${zone}` : zone}?`;
  }
  if (/\b(via|molleturo|giron|cajas|transito|tranvia|emov|carretera|puente)\b/.test(hay)) {
    return `¿Cómo está la vía hoy en ${zone}?`;
  }
  if (/\b(agua|etapa|luz|centrosur|paute|apagon|energia)\b/.test(hay)) {
    return `¿Hay problemas con el servicio en tu barrio?`;
  }
  if (/\b(futbol|deportivo|copa|liga|estadio|gol)\b/.test(hay)) {
    return `¿Cuál es tu pronóstico?`;
  }
  if (/\b(seguridad|policia|ecu 911|operativo|delito)\b/.test(hay)) {
    return `¿Dónde hace falta más control en ${zone}?`;
  }
  return `¿Y tú qué opinas?`;
}

/**
 * Noticias en las que quien mira puede tener algo igual que reportar. El mapa de Denuncias solo cubre el cantón Cuenca
 * y nunca se invita en una nota dolorosa.
 */
export function invitaADenunciar(texto: string, zona: string): boolean {
  const t = texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  return (
    /^cuenca$/i.test(zona.trim()) &&
    !esNotaDolorosa(texto) &&
    /\b(robos?|roba\w*|asalt\w*|grafit\w*|vandal\w*|baches?|luminarias?|alumbrado|basura|escombros|fugas? de agua|cortes? de (agua|luz)|apagon\w*|via cerrada|vias? en mal estado|semaforo\w*|choque\w*|inunda\w*|deslizamiento\w*|inseguridad)\b/i.test(t)
  );
}

/** "Cuenca, Azuay" pone el pin en el centro de la ciudad y no dice dónde pasó: así el mapa no se muestra como lugar. */
export function esLugarPreciso(lugar?: string): boolean {
  const l = (lugar || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  return l.split(/[,·]/).some((p) => p.trim().length > 2 && !/^(canton |provincia (de|del) |ciudad de )?(cuenca|azuay|ecuador|canar|azogues)$/.test(p.trim()));
}

/** Pantalla oscura y casi sin detalle (degradados, haces de luz, radares). Una foto nocturna real tiene mucho más contraste. */
export async function esFondoOscuroVacio(ruta: string): Promise<boolean> {
  try {
    // stats() mide el archivo de entrada, no el resultado de la cadena: primero se reduce y se pasa a gris.
    const gris = await sharp(readFileSync(ruta)).resize(108, 192, { fit: 'cover' }).greyscale().png().toBuffer();
    const { channels } = await sharp(gris).stats();
    return channels[0]!.mean < 46 && channels[0]!.stdev < 19;
  } catch {
    return false;
  }
}

export interface VideoGenerateInput {
  repoRoot: string;
  webPublicDir: string;
  slug: string;
  title: string;
  hook: string;
  coverTitle?: string;
  closingQuestion?: string;
  narration: string;
  visualQueries?: string[];
  keyPoints: string[];
  factBox?: Array<{ label: string; value: string }>;
  categoryLabel: string;
  zone: string;
  badge: string;
  sourceName: string;
  primaryPhotoPath: string;
  secondaryPhotoPath: string;
  tertiaryPhotoPath?: string;
  extraPhotoPaths?: string[];
  mapLat?: number;
  mapLon?: number;
  mapImagePath?: string;
  mapAttribution?: string;
  featuredPerson?: string;
  locationLabel?: string;
  entityLabel?: string;
  allowThematicBroll?: boolean;
  safeIncidentMode?: boolean;
  primaryIsTextPlate?: boolean;
  enableBrollVideo?: boolean;
  enableVideoVisualQa?: boolean;
  voice?: string;
  /** Foto que sale de una bola de papel. Sin indicarla, se elige sola la del lugar o el mapa. */
  fotoReal?: FotoEnPapel;
  /** Imágenes que la institución publicó con su boletín. */
  fotosOficiales?: readonly string[];
  /** Modo editorial: estándar diario o mini-documental estilo Vox para investigaciones. */
  editorialMode?: VideoEditorialMode;
  /** Placas documentales opcionales para editorialMode === 'investigacion'. */
  investigationCards?: InvestigationVideoData;
}

export interface VideoGenerateResult {
  videoAbsolutePath: string;
  durationSeconds: number;
  voice: string;
  qaStatus?: 'passed' | 'repaired' | 'skipped' | 'failed';
  qaNote?: string;
  brollRealRatio?: number;
  brollRealClips?: number;
  brollTotalScenes?: number;
}

/**
 * Calcula la fracción real de escenas cubiertas con B-roll de video [0..1].
 */
export function computeBrollRealRatio(realClipsCount: number, totalScenes: number): number {
  const safeTotal = Math.max(1, Number.isFinite(totalScenes) ? totalScenes : 1);
  const safeReal = Math.max(0, Number.isFinite(realClipsCount) ? realClipsCount : 0);
  return Number(Math.min(1, safeReal / safeTotal).toFixed(2));
}

export interface LoadedFonts {
  serifBold: Buffer;
  sansRegular: Buffer;
  sansBold: Buffer;
  sansBlack: Buffer;
}

export interface WordTiming {
  word: string;
  start: number;
  end: number;
}

export interface CaptionSegment {
  text: string;
  start: number;
  end: number;
  wordTimings?: WordTiming[];
}

export function loadWordTimingsJson(timingsPath?: string): WordTiming[] | undefined {
  if (!timingsPath || !existsSync(timingsPath)) return undefined;
  try {
    const parsed = JSON.parse(readFileSync(timingsPath, 'utf-8'));
    if (!Array.isArray(parsed) || parsed.length === 0) return undefined;
    const valid = parsed.filter(
      (item): item is WordTiming =>
        Boolean(item) &&
        typeof item.word === 'string' &&
        item.word.trim().length > 0 &&
        typeof item.start === 'number' &&
        typeof item.end === 'number' &&
        Number.isFinite(item.start) &&
        Number.isFinite(item.end) &&
        item.end > item.start
    );
    return valid.length > 0 ? valid : undefined;
  } catch {
    return undefined;
  }
}

let groqWhisperAuthInvalid = false;

/**
 * Extracts exact word-level caption timestamps from an existing synthesized MP3
 * using Groq Whisper (`whisper-large-v3-turbo`) when the active TTS engine did not emit timings.
 */
export async function alignAudioWithGroqWhisper(
  audioMp3Path: string,
  expectedText: string,
  options?: { apiKey?: string; model?: string }
): Promise<WordTiming[] | undefined> {
  if (groqWhisperAuthInvalid && !options?.apiKey) return undefined;
  const apiKey = (options?.apiKey || process.env.GROQ_API_KEY || '').trim();
  if (!apiKey || !audioMp3Path || !existsSync(audioMp3Path)) return undefined;

  const model = (
    options?.model ||
    process.env.GROQ_WHISPER_MODEL ||
    'whisper-large-v3-turbo'
  ).trim();
  const promptHint = String(expectedText || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 220);

  try {
    const audioBuf = readFileSync(audioMp3Path);
    if (audioBuf.byteLength < 1024) return undefined;

    const form = new FormData();
    form.append('file', new Blob([audioBuf], { type: 'audio/mpeg' }), 'body.mp3');
    form.append('model', model);
    form.append('language', 'es');
    form.append('response_format', 'verbose_json');
    form.append('timestamp_granularities[]', 'word');
    form.append('temperature', '0');
    if (promptHint) form.append('prompt', promptHint);

    const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(15000),
      body: form,
    });
    if (!res.ok) {
      if ((res.status === 401 || res.status === 403) && !options?.apiKey) {
        groqWhisperAuthInvalid = true;
      }
      console.warn(`[Video Captions] Groq Whisper HTTP ${res.status}; usando segmentación por pausas.`);
      return undefined;
    }

    const json = (await res.json()) as {
      words?: Array<{ word?: string; start?: number; end?: number }>;
    };
    const rawWords = Array.isArray(json.words) ? json.words : [];
    const expectedCount = promptHint ? promptHint.split(/\s+/).filter(Boolean).length : 0;

    let lastEnd = 0;
    const timings: WordTiming[] = [];
    for (const item of rawWords) {
      const word = String(item?.word || '').trim();
      const rawStart = Number(item?.start);
      const rawEnd = Number(item?.end);
      if (!word || !Number.isFinite(rawStart) || !Number.isFinite(rawEnd) || rawStart < 0) {
        continue;
      }
      const start = Math.max(lastEnd, rawStart);
      const end = Math.max(start + 0.05, rawEnd);
      lastEnd = end;
      timings.push({ word, start, end });
    }

    const minAccepted = expectedCount > 0 ? Math.max(3, Math.floor(expectedCount * 0.5)) : 3;
    if (timings.length < minAccepted) {
      return undefined;
    }
    return timings;
  } catch (err) {
    console.warn(
      `[Video Captions] Groq Whisper no disponible (${(err as Error).message || String(err)}); usando segmentación por pausas.`
    );
    return undefined;
  }
}

let cachedFonts: LoadedFonts | null = null;

export function loadFonts(): LoadedFonts {
  if (cachedFonts) return cachedFonts;
  const playfairPkg = dirname(require.resolve('@fontsource/playfair-display/package.json'));
  const outfitPkg = dirname(require.resolve('@fontsource/outfit/package.json'));
  cachedFonts = {
    serifBold: readFileSync(resolve(playfairPkg, 'files/playfair-display-latin-700-normal.woff')),
    sansRegular: readFileSync(resolve(outfitPkg, 'files/outfit-latin-400-normal.woff')),
    sansBold: readFileSync(resolve(outfitPkg, 'files/outfit-latin-700-normal.woff')),
    sansBlack: readFileSync(resolve(outfitPkg, 'files/outfit-latin-900-normal.woff')),
  };
  return cachedFonts;
}

export function cleanSatoriText(str: string): string {
  return String(str || '')
    .replace(/[→➔➜]/g, '>>')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F]/gu, '')
    .trim();
}

export function cleanNarrationForTts(str: string): string {
  return String(str || '')
    .replace(/\[[^\]]+\]/g, '')
    .replace(/^(?:lee\s+en\s+espa[ñn]ol[^:]*:\s*)/i, '')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F]/gu, '')
    .replace(/[→➔➜•|]/g, ', ')
    .replace(/\s+/g, ' ')
    .trim();
}

const TRAILING_OUTRO_SENTENCE_RE =
  /\b(?:cholofino|p[aá]gina\s+web|sitio\s+web|nuestra\s+web|visita\s+(?:nuestra\s+)?web|si\s+quieres\s+(?:ver|leer)\s+m[aá]s|para\s+(?:ver|leer)\s+m[aá]s|m[aá]s\s+detalles\s+(?:de\s+esta|en)|esto\s+fue\s+cholofino|sigue\s+informado\s+con|mantente\s+al\s+d[ií]a\s+con)\b/i;

export function splitBodyAndOutro(
  rawNarration: string,
  outroOverride?: string
): { bodyNarration: string; outroNarration: string } {
  const cleaned = cleanNarrationForTts(rawNarration);
  const sentences = cleaned
    .split(/(?<=[.!?…])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  while (sentences.length > 1) {
    const tail = sentences[sentences.length - 1]!;
    if (!TRAILING_OUTRO_SENTENCE_RE.test(tail)) break;
    const candidate = sentences.slice(0, -1).join(' ').trim();
    if (candidate.length < 25) break;
    sentences.pop();
  }

  const stripped = sentences.join(' ').replace(/\s+/g, ' ').trim();
  return {
    bodyNarration: stripped.length >= 25 ? stripped : cleaned,
    outroNarration: outroOverride || CHOLOFINO_OUTRO_TEXT,
  };
}

export async function renderSatoriPng(
  node: Parameters<typeof satori>[0],
  outPath: string,
  fonts: LoadedFonts,
  width = 1080,
  height = 1920
): Promise<void> {
  const svg = await satori(node, {
    width,
    height,
    fonts: [
      { name: 'Playfair Display', data: fonts.serifBold, weight: 700, style: 'normal' },
      { name: 'Outfit', data: fonts.sansRegular, weight: 400, style: 'normal' },
      { name: 'Outfit', data: fonts.sansBold, weight: 700, style: 'normal' },
      { name: 'Outfit', data: fonts.sansBlack, weight: 900, style: 'normal' },
    ],
  });
  const pngBuf = new Resvg(svg, { fitTo: { mode: 'width', value: width } }).render().asPng();
  await sharp(pngBuf).png({ compressionLevel: 9 }).toFile(outPath);
}

export async function renderTickerStripPng(
  tickerText: string,
  outPath: string,
  fonts: LoadedFonts
): Promise<void> {
  const clean = cleanSatoriText(tickerText).toUpperCase();
  const width = Math.max(2200, clean.length * 18 + 260);
  await renderSatoriPng(
    {
      type: 'div',
      props: {
        style: {
          width: `${width}px`,
          height: '58px',
          display: 'flex',
          alignItems: 'center',
          padding: '0 36px',
          fontFamily: 'Outfit',
          fontSize: '23px',
          fontWeight: 700,
          letterSpacing: '0.08em',
          color: '#F8FAFC',
          backgroundColor: 'transparent',
        },
        children: [
          {
            type: 'div',
            props: {
              style: {
                display: 'flex',
                alignItems: 'center',
                gap: '20px',
                whiteSpace: 'nowrap',
              },
              children: [
                {
                  type: 'div',
                  props: {
                    style: {
                      backgroundColor: '#DC2626',
                      color: '#FFFFFF',
                      padding: '5px 13px',
                      borderRadius: '6px',
                      fontSize: '18px',
                    },
                    children: 'EN VIVO · CUENCA',
                  },
                },
                {
                  type: 'div',
                  props: {
                    style: { color: '#FBBF24' },
                    children: clean,
                  },
                },
              ],
            },
          },
        ],
      },
    },
    outPath,
    fonts,
    width,
    58
  );
}

export async function renderProgressBarPng(
  outPath: string,
  rgb: { r: number; g: number; b: number } = { r: 220, g: 38, b: 38 }
): Promise<void> {
  await sharp({
    create: {
      width: 1080,
      height: 8,
      channels: 4,
      background: { r: rgb.r, g: rgb.g, b: rgb.b, alpha: 1 },
    },
  })
    .png()
    .toFile(outPath);
}

export interface SilenceSpan {
  start: number;
  end: number;
  mid: number;
}

/**
 * Parses ffmpeg `silencedetect` stderr output into numeric quiet intervals.
 */
export function parseSilenceDetectLog(stderr: string): SilenceSpan[] {
  const spans: SilenceSpan[] = [];
  const lines = String(stderr || '').split(/\r?\n/);
  let openStart: number | null = null;

  for (const line of lines) {
    const startMatch = line.match(/silence_start:\s*([\d.]+)/);
    if (startMatch) {
      openStart = Number.parseFloat(startMatch[1]);
      continue;
    }
    const endMatch = line.match(/silence_end:\s*([\d.]+)/);
    if (endMatch && openStart !== null) {
      const end = Number.parseFloat(endMatch[1]);
      if (Number.isFinite(openStart) && Number.isFinite(end) && end > openStart) {
        spans.push({ start: openStart, end, mid: (openStart + end) / 2 });
      }
      openStart = null;
    }
  }
  return spans;
}

/**
 * Anchors multi-sentence captions to acoustic pauses detected in synthesized voice tracks
 * when per-word timestamps are unavailable (e.g., Gemini TTS or offline Piper TTS).
 */
export function buildPauseAlignedSegments(
  text: string,
  totalDuration: number,
  silences: SilenceSpan[]
): CaptionSegment[] {
  const safeEnd = Math.max(1.0, totalDuration - 0.05);
  const baseStart = 0.08;
  const cleanText = String(text || '').replace(/\s+/g, ' ').trim();
  const sentences = cleanText
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const interior = silences
    .filter((s) => s.mid >= 0.5 && s.mid <= totalDuration - 0.5)
    .sort((a, b) => a.mid - b.mid);

  if (sentences.length < 2 || interior.length === 0) {
    return [{ text: cleanText, start: baseStart, end: safeEnd }];
  }

  const needed = sentences.length - 1;
  const chosenSplits = [...interior]
    .sort((a, b) => b.end - b.start - (a.end - a.start))
    .slice(0, needed)
    .sort((a, b) => a.mid - b.mid);

  const bucketCount = chosenSplits.length + 1;
  const mergedTexts: string[] = [];
  const perBucket = Math.ceil(sentences.length / bucketCount);
  for (let i = 0; i < bucketCount; i++) {
    const slice =
      i === bucketCount - 1
        ? sentences.slice(i * perBucket)
        : sentences.slice(i * perBucket, (i + 1) * perBucket);
    if (slice.length > 0) mergedTexts.push(slice.join(' '));
  }

  if (mergedTexts.length !== bucketCount) {
    return [{ text: cleanText, start: baseStart, end: safeEnd }];
  }

  const segments: CaptionSegment[] = [];
  for (let i = 0; i < bucketCount; i++) {
    const start =
      i === 0 ? baseStart : Math.max(baseStart + 0.15, chosenSplits[i - 1].end - 0.04);
    const end =
      i === bucketCount - 1 ? safeEnd : Math.min(safeEnd - 0.1, chosenSplits[i].start + 0.04);
    if (end > start + 0.12) {
      segments.push({ text: mergedTexts[i], start, end });
    }
  }

  return segments.length > 0 ? segments : [{ text: cleanText, start: baseStart, end: safeEnd }];
}

export function generateSegmentedCaptionsAss(
  segments: CaptionSegment[],
  outAssPath: string,
  wordsPerChunk = 2,
  captionStyle: 'viral-clean' | 'karaoke' = 'viral-clean',
  highlightActiveWord = true
): void {
  const chunkStep =
    captionStyle === 'viral-clean'
      ? Math.max(1, Math.min(2, wordsPerChunk))
      : Math.max(2, Math.min(4, wordsPerChunk));
  const styleLine =
    captionStyle === 'viral-clean'
      ? 'Style: Default,Arial,62,&H00FFFFFF,&H00FFFFFF,&H00080D1A,&H88000000,-1,0,0,0,100,100,1.2,0,1,5,3,2,78,78,245,1'
      : 'Style: Default,Arial,54,&H0024BFFB,&H00FFFFFF,&H00120A06,&H00000000,-1,0,0,0,100,100,0.5,0,1,5,3,2,72,72,235,1';

  const header = `[Script Info]
Title: Cholofino Broadcast Captions
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
${styleLine}

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

  function toAssTime(sec: number): string {
    const clamped = Math.max(0, sec);
    const h = Math.floor(clamped / 3600);
    const m = Math.floor((clamped % 3600) / 60);
    const s = Math.floor(clamped % 60);
    const cs = Math.floor((clamped - Math.floor(clamped)) * 100);
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
  }

  function sanitizeAssWord(w: string): string {
    return w.replace(/\{|\}/g, '').toUpperCase();
  }

  const SPANISH_DANGLING_TAIL_RE =
    /^(?:de|del|la|el|los|las|un|una|unos|unas|en|a|al|y|e|o|u|que|por|para|con|sin|su|sus|se|lo|le|les|desde|hacia|entre|tras)$/i;

  function emitViralCleanChunk(
    words: string[],
    wordRanges: Array<{ start: number; end: number }>
  ) {
    const start = wordRanges[0].start;
    const end = wordRanges[wordRanges.length - 1].end;
    if (highlightActiveWord && words.length >= 2) {
      for (let activeIdx = 0; activeIdx < words.length; activeIdx++) {
        const subStart = activeIdx === 0 ? start : wordRanges[activeIdx].start;
        const subEnd =
          activeIdx === words.length - 1
            ? end
            : Math.max(subStart + 0.08, wordRanges[activeIdx + 1].start);
        if (subEnd <= subStart) continue;
        const rendered = words
          .map((w, idx) =>
            idx === activeIdx ? `{\\c&H0015CCFA&}${w}{\\c&H00FFFFFF&}` : `{\\c&H00FFFFFF&}${w}`
          )
          .join(' ');
        lines.push(`Dialogue: 0,${toAssTime(subStart)},${toAssTime(subEnd)},Default,,0,0,0,,${rendered}`);
      }
      return;
    }

    lines.push(`Dialogue: 0,${toAssTime(start)},${toAssTime(end)},Default,,0,0,0,,${words.join(' ')}`);
  }

  const lines: string[] = [];

  for (const seg of segments) {
    if (seg.end <= seg.start) continue;

    if (seg.wordTimings && seg.wordTimings.length > 0 && captionStyle === 'viral-clean') {
      const timed = seg.wordTimings
        .map((wt) => ({
          word: sanitizeAssWord(wt.word),
          start: Math.max(seg.start, Math.min(seg.end - 0.04, seg.start + wt.start)),
          end: Math.max(seg.start + 0.05, Math.min(seg.end, seg.start + wt.end)),
        }))
        .filter((wt) => wt.word.length > 0);

      if (timed.length > 0) {
        let idx = 0;
        while (idx < timed.length) {
          const take: typeof timed = [timed[idx]];
          const endsSentence = /[.!?…]$/.test(timed[idx].word);
          if (!endsSentence && chunkStep > 1 && idx + 1 < timed.length) {
            for (let k = idx + 1; k < Math.min(timed.length, idx + chunkStep); k++) {
              take.push(timed[k]);
              if (/[.!?…]$/.test(timed[k].word)) break;
            }
          }
          const lastTok = take[take.length - 1];
          const tailPlain = lastTok.word.replace(/[^\p{L}\p{N}]/gu, '');
          if (!/[.!?…,;:]$/.test(lastTok.word) && SPANISH_DANGLING_TAIL_RE.test(tailPlain)) {
            const nextIdx = idx + take.length;
            const nextTok = timed[nextIdx];
            if (nextTok && take.length < 4) {
              take.push(nextTok);
            } else if (take.length >= 2) {
              take.pop();
            }
          }
          emitViralCleanChunk(
            take.map((c) => c.word),
            take.map((c) => ({ start: c.start, end: c.end }))
          );
          idx += take.length;
        }
        continue;
      }
    }

    const rawWords = seg.text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
    if (rawWords.length === 0) continue;

    const weights = rawWords.map((w) => {
      let wt = Math.max(2, w.length);
      if (/\d/.test(w)) wt += 3;
      if (/[.!?]$/.test(w)) wt += 6;
      else if (/[,;:]$/.test(w)) wt += 3;
      return wt;
    });
    const totalWeight = weights.reduce((a, b) => a + b, 0);
    const usableDuration = Math.max(0.8, seg.end - seg.start);
    let cursor = seg.start;

    let i = 0;
    while (i < rawWords.length) {
      const chunkRawWords = rawWords.slice(i, i + chunkStep);
      const chunkRawWeights = weights.slice(i, i + chunkStep);
      let chunkLen = chunkRawWords.length;
      const tailPlain = chunkRawWords[chunkLen - 1]?.replace(/[^\p{L}\p{N}]/gu, '') || '';
      if (
        chunkLen > 0 &&
        !/[.!?…,;:]$/.test(chunkRawWords[chunkLen - 1]) &&
        SPANISH_DANGLING_TAIL_RE.test(tailPlain)
      ) {
        if (i + chunkLen < rawWords.length && chunkLen < 4) {
          chunkLen += 1;
        } else if (chunkLen >= 2) {
          chunkLen -= 1;
        }
      }
      const chunkWords = rawWords.slice(i, i + chunkLen);
      const chunkWeights = weights.slice(i, i + chunkLen);
      i += chunkLen;
      const chunkWeight = chunkWeights.reduce((a, b) => a + b, 0);
      const chunkDur = (chunkWeight / totalWeight) * usableDuration;
      const start = cursor;
      const end = Math.min(seg.end, cursor + chunkDur);
      cursor = end;

      if (captionStyle === 'viral-clean') {
        const cleanWords = chunkWords.map(sanitizeAssWord);
        let wCursor = start;
        const wordRanges = chunkWords.map((_, wIdx) => {
          const wDur = (chunkWeights[wIdx] / Math.max(1, chunkWeight)) * Math.max(0.12, end - start);
          const ws = wCursor;
          const we = wIdx === chunkWords.length - 1 ? end : Math.min(end, wCursor + wDur);
          wCursor = we;
          return { start: ws, end: we };
        });
        emitViralCleanChunk(cleanWords, wordRanges);
        continue;
      }

      const lineCs = Math.max(35, Math.round((end - start) * 100));
      let usedCs = 0;
      const karaokeParts = chunkWords.map((word, wIdx) => {
        const cleanW = sanitizeAssWord(word);
        const isLast = wIdx === chunkWords.length - 1;
        const wCs = isLast
          ? Math.max(10, lineCs - usedCs)
          : Math.max(10, Math.round((chunkWeights[wIdx] / chunkWeight) * lineCs));
        usedCs += wCs;
        return `{\\kf${wCs}}${cleanW}`;
      });

      lines.push(
        `Dialogue: 0,${toAssTime(start)},${toAssTime(end)},Default,,0,0,0,,${karaokeParts.join(' ')}`
      );
    }
  }

  writeFileSync(outAssPath, header + lines.join('\n') + '\n', 'utf-8');
}

export function toTtsSpokenText(cleanText: string): string {
  return cleanText
    .replace(/\bcholofino\.com\/denuncias\b/gi, 'Cholo Fino punto com, barra denuncias')
    .replace(/página\s+web\s+(?:cholofino|cholo\s+fino)\.com/gi, 'página web: Cholo Fino, punto com')
    .replace(/\b(?:cholofino|cholo\s+fino)\.com\b/gi, 'Cholo Fino, punto com')
    .replace(/\bcholofino\b/gi, 'Cholo Fino')
    .replace(/\bECU[-\s]?911\b/gi, 'ECU nueve once')
    .replace(/\bEMOV\b/g, 'Emov')
    .replace(/\bETAPA\b/g, 'Etapa')
    .replace(/\bEMAC\b/g, 'Emac')
    .replace(/\bIESS\b/g, 'Ies')
    .replace(/\bkm\s*\/\s*h\b/gi, 'kilómetros por hora')
    .replace(/\bm(?:³|3)(?![A-Za-z0-9_])/gi, 'metros cúbicos')
    .replace(/\bUSD\s*\$?\s*(\d[\d.,]*)/gi, '$1 dólares')
    .replace(/USD\s*\$?\s*/gi, 'dólares ')
    .replace(/\bAv\.\s*/g, 'Avenida ')
    .replace(/\bNro\.\s*/gi, 'número ');
}

export interface RezeRvcConfig {
  pythonBin: string;
  modelPath: string;
  indexPath?: string;
  rvcDir?: string;
  jarvisDir: string;
  remoteEndpoint?: string;
  remoteApiKey?: string;
  f0Method?: 'auto' | 'dio' | 'harvest' | 'rmvpe';
  semitones: number;
  indexRate: number;
  protect: number;
  rmsMixRate?: number;
}

export function resolveRezeRvcConfig(): RezeRvcConfig | null {
  const semitonesNum = Number.parseFloat(process.env.REZE_RVC_SEMITONES || '2.0');
  const indexRateNum = Number.parseFloat(process.env.REZE_RVC_INDEX_RATE || '0.20');
  const protectNum = Number.parseFloat(process.env.REZE_RVC_PROTECT || '0.25');
  const rmsMixNum = Number.parseFloat(process.env.REZE_RVC_RMS_MIX_RATE || '0.25');
  const rawF0 = (process.env.REZE_RVC_F0_METHOD || '').trim().toLowerCase();

  const remoteEndpoint = process.env.REZE_RVC_ENDPOINT?.trim() || '';
  if (/^https?:\/\//i.test(remoteEndpoint)) {
    const remoteApiKey = process.env.REZE_RVC_API_KEY?.trim() || '';
    const f0Method: RezeRvcConfig['f0Method'] =
      rawF0 === 'rmvpe' || rawF0 === 'dio' || rawF0 === 'harvest' || rawF0 === 'auto'
        ? rawF0
        : 'dio';
    return {
      pythonBin: '',
      modelPath: '',
      jarvisDir: '',
      remoteEndpoint,
      ...(remoteApiKey ? { remoteApiKey } : {}),
      f0Method,
      semitones: Number.isFinite(semitonesNum) ? semitonesNum : 2.0,
      indexRate: Number.isFinite(indexRateNum) ? indexRateNum : 0.20,
      protect: Number.isFinite(protectNum) ? protectNum : 0.25,
      rmsMixRate: Number.isFinite(rmsMixNum) ? rmsMixNum : 0.25,
    };
  }

  if (!existsSync(REZE_RVC_SCRIPT_PATH)) return null;

  const pickExisting = (candidates: Array<string | undefined>): string => {
    for (const c of candidates) {
      const clean = c?.trim();
      if (clean && existsSync(clean)) return clean;
    }
    return '';
  };

  const pythonBin = pickExisting([
    process.env.REZE_RVC_PYTHON,
    '/opt/cholofino/reze-venv/bin/python',
    'C:\\Users\\USER\\jarvis-ia\\.venv\\Scripts\\python.exe',
  ]);
  const modelPath = pickExisting([
    process.env.REZE_RVC_MODEL,
    '/opt/cholofino/reze-rvc/reze_afinado_700.pth',
    'C:\\Users\\USER\\jarvis-ia\\models\\reze\\afinado\\reze_afinado_700.pth',
  ]);
  const indexPath = pickExisting([
    process.env.REZE_RVC_INDEX,
    'C:\\Users\\USER\\jarvis-ia\\models\\reze\\RezeES_diego.index',
    '/opt/cholofino/reze-rvc/RezeES_diego.index',
    'C:\\Users\\USER\\jarvis-ia\\models\\reze\\RezeMix_diego.index',
    'C:\\Users\\USER\\jarvis-ia\\models\\reze\\RezeCSM40k.index',
  ]);
  const jarvisDir = pickExisting([
    process.env.REZE_RVC_JARVIS_DIR,
    '/opt/cholofino/reze-rvc',
    'C:\\Users\\USER\\jarvis-ia',
  ]);
  const rvcDir = pickExisting([
    process.env.REZE_RVC_CORE_DIR,
    'C:\\Users\\USER\\rvc-core',
  ]);

  if (!pythonBin || !modelPath || !jarvisDir) {
    return null;
  }

  const rmvpeExists = Boolean(rvcDir && existsSync(resolve(rvcDir, 'assets/rmvpe/rmvpe.pt')));
  const f0Method: RezeRvcConfig['f0Method'] =
    rawF0 === 'rmvpe' || rawF0 === 'dio' || rawF0 === 'harvest' || rawF0 === 'auto'
      ? rawF0
      : rmvpeExists
        ? 'rmvpe'
        : 'dio';

  if (f0Method === 'rmvpe' && !rmvpeExists) {
    return null;
  }

  return {
    pythonBin,
    modelPath,
    ...(indexPath ? { indexPath } : {}),
    ...(rvcDir ? { rvcDir } : {}),
    jarvisDir,
    f0Method,
    semitones: Number.isFinite(semitonesNum) ? semitonesNum : 2.0,
    indexRate: Number.isFinite(indexRateNum) ? indexRateNum : 0.20,
    protect: Number.isFinite(protectNum) ? protectNum : 0.25,
    rmsMixRate: Number.isFinite(rmsMixNum) ? rmsMixNum : 0.25,
  };
}

export function isLightEditorialStoryForReze(input: {
  title: string;
  categoryLabel: string;
  badge?: string;
  safeIncidentMode?: boolean;
}): boolean {
  if (input.safeIncidentMode) return false;
  const hay = `${input.categoryLabel} ${input.badge || ''} ${input.title}`
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  const heavyOrHardNewsRe =
    /\b(asalto|robo|robos|homicid|asesinat|sicariat|muert|fallecid|cadaver|violaci|abuso|secuestr|extorsion|balacera|herido|heridos|choque|accidente|siniestro|tragedia|luto|policia|ecu\s*911|fiscalia|juez|carcel|sentencia|detenido|delincuenc|inseguridad|desaparecid|incendio|deslizamiento|socavon|emergencia|alerta|corte|paro|protesta|corrupcion|peculado|contraloria|eleccion|tce|asamblea|alcalde|prefect|gobierno)\b/;
  if (heavyOrHardNewsRe.test(hay)) return false;

  const lightFeatureRe =
    /\b(cultura|festival|gastronomia|feria|turismo|patrimonio|arte|musica|concierto|teatro|museo|tradicion|navidad|pesebre|artesania|barranco|evento|curiosidad|tecnologia|innovacion|ciencia|cine|entretenimiento|libro|desfile)\b/;
  return lightFeatureRe.test(hay);
}

export function shouldUseRezeVoiceForVideo(input: {
  slug: string;
  title: string;
  categoryLabel: string;
  badge?: string;
  safeIncidentMode?: boolean;
  explicitVoice?: string;
  rvcConfig?: RezeRvcConfig | null;
}): boolean {
  if (!input.rvcConfig) return false;
  if (input.safeIncidentMode) return false;
  const rawVoice = (input.explicitVoice || '').trim().toLowerCase();
  if (rawVoice === 'no-reze') return false;
  if (rawVoice === 'reze') return true;
  if (!isLightEditorialStoryForReze(input)) return false;

  let h = 0;
  for (let i = 0; i < input.slug.length; i++) {
    h = (h * 33 + input.slug.charCodeAt(i)) >>> 0;
  }
  const rawModulo = Number.parseInt(process.env.REZE_RVC_MODULO || '2', 10);
  const modulo = Number.isFinite(rawModulo) && rawModulo >= 1 ? rawModulo : 2;
  return h % modulo === 0;
}

export function enhanceBroadcastVoiceMp3(
  inMp3Path: string,
  outMp3Path: string,
  preset: 'broadcast' | 'reze' = 'broadcast',
  opts?: { trimSilences?: boolean; tempo?: number; quitarRuido?: boolean; recortar?: 'bordes' | 'final' }
): void {
  const baseFilters: string[] = [];
  // Quita el silencio sobrante. Con marcas de tiempo por palabra solo se toca el final, para no correrlas.
  if (opts?.recortar) {
    const borde = 'silenceremove=start_periods=1:start_silence=0.05:start_threshold=-46dB';
    baseFilters.push(...(opts.recortar === 'bordes' ? [borde] : []), 'areverse', borde, 'areverse');
  }
  if (opts?.trimSilences) {
    baseFilters.push('silenceremove=stop_periods=-1:stop_duration=0.30:stop_threshold=-42dB');
  }
  if (typeof opts?.tempo === 'number' && Number.isFinite(opts.tempo) && Math.abs(opts.tempo - 1) > 0.01) {
    const safeTempo = Math.min(1.2, Math.max(0.9, opts.tempo));
    baseFilters.push(`atempo=${safeTempo.toFixed(2)}`);
  }
  if (preset === 'reze') {
    baseFilters.push(
      'afftdn=nr=7:nf=-30:tn=1',
      'highpass=f=85',
      'equalizer=f=240:t=q:w=1.1:g=1.6',
      'equalizer=f=3800:t=q:w=1.4:g=-2.5',
      'equalizer=f=6400:t=q:w=2.0:g=-3.8',
      'lowpass=f=10000',
      'acompressor=threshold=-21dB:ratio=2.2:attack=10:release=150:makeup=1.8'
    );
  } else {
    baseFilters.push(
      ...(opts?.quitarRuido ? ['afftdn=nr=10:nf=-42:tn=1'] : []),
      'highpass=f=75',
      'equalizer=f=250:t=q:w=1.1:g=-1.5',
      'equalizer=f=3200:t=q:w=1.1:g=2.8',
      'deesser=i=0.3:m=0.4:f=0.5',
      'highshelf=f=8000:g=3',
      // Compresión suave: empareja la voz sin quitarle los énfasis.
      'acompressor=threshold=-22dB:ratio=2:attack=12:release=180:knee=6'
    );
  }
  const tratada = `${outMp3Path}.tratada.wav`;
  try {
    execFileSync('ffmpeg', ['-y', '-i', inMp3Path, '-af', baseFilters.join(','), '-ar', '48000', '-ac', '1', '-c:a', 'pcm_s16le', tratada], {
      stdio: 'pipe',
    });
    ajustarSonoridad(tratada, outMp3Path, -16, formatoDeVoz(outMp3Path));
  } finally {
    rmSync(tratada, { force: true });
  }
}

/** Los pasos intermedios del video van sin comprimir; los audios de las notas salen en MP3. */
function formatoDeVoz(ruta: string): string[] {
  return ['-ar', '48000', '-ac', '1', ...(ruta.endsWith('.wav') ? ['-c:a', 'pcm_s16le'] : ['-c:a', 'libmp3lame', '-b:a', '128k'])];
}

export async function convertSpeechWithRezeRvc(input: {
  inputAudioPath: string;
  outMp3Path: string;
  config: RezeRvcConfig;
}): Promise<boolean> {
  if (input.config.remoteEndpoint) {
    try {
      const form = new FormData();
      const audioBytes = readFileSync(input.inputAudioPath);
      form.append('audio', new Blob([audioBytes], { type: 'audio/mpeg' }), 'input.mp3');
      form.append('semitones', input.config.semitones.toFixed(1));
      form.append('index_rate', input.config.indexRate.toFixed(2));
      form.append('protect', input.config.protect.toFixed(2));
      form.append('f0_method', input.config.f0Method || 'dio');
      form.append('rms_mix_rate', (input.config.rmsMixRate ?? 0.25).toFixed(2));

      const headers: Record<string, string> = {};
      if (input.config.remoteApiKey) {
        headers.Authorization = `Bearer ${input.config.remoteApiKey}`;
      }

      const res = await fetch(input.config.remoteEndpoint, {
        method: 'POST',
        headers,
        body: form,
        signal: AbortSignal.timeout(45000),
      });
      if (!res.ok) {
        console.warn(`[Reze RVC] Fallback remoto HTTP ${res.status} a voz broadcast`);
        return false;
      }
      const outBuf = Buffer.from(await res.arrayBuffer());
      if (outBuf.length <= 1000) {
        console.warn('[Reze RVC] Fallback remoto a voz broadcast: respuesta vacía');
        return false;
      }
      writeFileSync(input.outMp3Path, outBuf);
      return existsSync(input.outMp3Path) && statSync(input.outMp3Path).size > 1000;
    } catch (err) {
      console.warn('[Reze RVC] Fallback remoto a voz broadcast:', (err as Error).message);
      return false;
    }
  }

  try {
    const args = [
      REZE_RVC_SCRIPT_PATH,
      '--input-audio',
      input.inputAudioPath,
      '--out-mp3',
      input.outMp3Path,
      '--model',
      input.config.modelPath,
      '--jarvis-dir',
      input.config.jarvisDir,
      '--f0-method',
      input.config.f0Method || 'auto',
      '--semitones',
      input.config.semitones.toFixed(1),
      '--index-rate',
      input.config.indexRate.toFixed(2),
      '--protect',
      input.config.protect.toFixed(2),
      '--rms-mix-rate',
      (input.config.rmsMixRate ?? 0.25).toFixed(2),
    ];
    if (input.config.rvcDir) {
      args.push('--rvc-dir', input.config.rvcDir);
    }
    if (input.config.indexPath) {
      args.push('--index', input.config.indexPath);
    }
    execFileSync(input.config.pythonBin, args, { stdio: 'pipe', timeout: 180000 });
    return existsSync(input.outMp3Path) && statSync(input.outMp3Path).size > 1000;
  } catch (err) {
    console.warn('[Reze RVC] Fallback a voz broadcast:', (err as Error).message);
    return false;
  }
}

/** Cómo debe sonar el locutor. Va como indicación, nunca dentro del texto que se lee. */
const ESTILO_DEL_LOCUTOR =
  'Ecuadorian Spanish news presenter from Cuenca: warm, clear and close, like telling a neighbor what happened. Natural pace, slightly brisk, real emphasis on numbers and places, short pauses between sentences. No shouting and no advertising tone.';

async function synthesizeWithGeminiTts(
  pureText: string,
  voiceName: string,
  workDir: string,
  tag: string,
  outMp3Path: string,
  geminiVoiceOverride?: string
): Promise<boolean> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  const cleanText = toTtsSpokenText(cleanNarrationForTts(pureText));
  if (!apiKey || !cleanText) return false;

  // El modelo de 2025 queda de respaldo: Google anunció que lo retira. El nuevo lee el texto tal cual y el tono va aparte.
  const ttsModels = ['gemini-3.8-flash-tts', 'gemini-2.5-flash-preview-tts'];
  const geminiVoice =
    geminiVoiceOverride || (voiceName === 'es-EC-AndreaNeural' ? 'Aoede' : 'Orus');

  for (const model of ttsModels) {
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(
          apiKey
        )}`;
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(45000),
          body: JSON.stringify({
            contents: [
              {
                role: 'user',
                parts: [{ text: cleanText, ...(model.startsWith('gemini-3') ? { speechMetadata: { style: ESTILO_DEL_LOCUTOR } } : {}) }],
              },
            ],
            generationConfig: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: { prebuiltVoiceConfig: { voiceName: geminiVoice } },
              },
            },
          }),
        });

        if (!res.ok) {
          if ((res.status === 429 || res.status >= 500) && attempt < 3) {
            await new Promise((r) => setTimeout(r, attempt === 1 ? 1500 : 3500));
            continue;
          }
          break;
        }
        const json = (await res.json()) as {
          candidates?: Array<{
            content?: { parts?: Array<{ inlineData?: { mimeType?: string; data?: string } }> };
          }>;
        };
        const inline = json.candidates?.[0]?.content?.parts?.[0]?.inlineData;
        if (!inline?.data) break;

        const audioBuf = Buffer.from(inline.data, 'base64');
        const mime = (inline.mimeType || '').toLowerCase();

        if (mime.includes('wav') || audioBuf.subarray(0, 4).toString('latin1') === 'RIFF') {
          const rawWav = resolve(workDir, `raw-gemini-${tag}.wav`);
          writeFileSync(rawWav, audioBuf);
          execFileSync(
            'ffmpeg',
            ['-y', '-i', rawWav, ...formatoDeVoz(outMp3Path), outMp3Path],
            { stdio: 'pipe' }
          );
          return true;
        }

        if (mime.includes('l16') || mime.includes('pcm')) {
          const rateMatch = mime.match(/rate=(\d+)/);
          const rate = rateMatch?.[1] || '24000';
          const rawPcm = resolve(workDir, `raw-gemini-${tag}.pcm`);
          writeFileSync(rawPcm, audioBuf);
          execFileSync(
            'ffmpeg',
            [
              '-y',
              '-f',
              's16le',
              '-ar',
              rate,
              '-ac',
              '1',
              '-i',
              rawPcm,
              ...formatoDeVoz(outMp3Path),
              outMp3Path,
            ],
            { stdio: 'pipe' }
          );
          return true;
        }
      } catch {
        if (attempt < 3) {
          await new Promise((r) => setTimeout(r, attempt === 1 ? 1500 : 3500));
          continue;
        }
      }
    }
  }
  return false;
}

function synthesizeWithWindowsSapi(
  scriptPath: string,
  workDir: string,
  tag: string,
  outMp3Path: string
): void {
  if (process.platform !== 'win32') {
    throw new Error('Windows SAPI5 no está disponible en Linux');
  }
  const rawWav = resolve(workDir, `sapi-${tag}.wav`);
  const psCommand = `
    Add-Type -AssemblyName System.Speech;
    $syn = New-Object System.Speech.Synthesis.SpeechSynthesizer;
    $es = $syn.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Culture.Name -like 'es-*' } | Select-Object -First 1;
    if ($es) { $syn.SelectVoice($es.VoiceInfo.Name) };
    $syn.Rate = 1;
    $syn.SetOutputToWaveFile('${rawWav.replace(/'/g, "''")}');
    $txt = Get-Content -Raw -Encoding UTF8 '${scriptPath.replace(/'/g, "''")}';
    $syn.Speak($txt);
    $syn.Dispose();
  `;
  execFileSync('powershell', ['-NoProfile', '-Command', psCommand], { stdio: 'pipe' });
  execFileSync(
    'ffmpeg',
    ['-y', '-i', rawWav, ...formatoDeVoz(outMp3Path), outMp3Path],
    { stdio: 'pipe' }
  );
}

export async function synthesizeSpeechClip(
  text: string,
  voice: string,
  workDir: string,
  tag: string,
  outMp3Path: string,
  outTimingsPath?: string,
  opts?: {
    geminiVoice?: string;
    preferredEngine?: 'gemini' | 'piper' | 'edge';
    skipEnhance?: boolean;
    enhancePreset?: 'broadcast' | 'reze';
    trimSilences?: boolean;
    tempo?: number;
    edgeRate?: string;
    timeoutMs?: number;
  }
): Promise<string> {
  const scriptPath = resolve(workDir, `${tag}.txt`);
  const cleanText = cleanNarrationForTts(text);
  const spokenText = toTtsSpokenText(cleanText);
  writeFileSync(scriptPath, spokenText, 'utf-8');
  const synthTarget = resolve(workDir, `synth-${tag}.wav`);
  const finalizeClip = (label: string, extraEnhance?: { trimSilences?: boolean; tempo?: number }): string => {
    if (opts?.skipEnhance) {
      execFileSync('ffmpeg', ['-y', '-i', synthTarget, ...formatoDeVoz(outMp3Path), outMp3Path], { stdio: 'pipe' });
      return label;
    }
    try {
      enhanceBroadcastVoiceMp3(synthTarget, outMp3Path, opts?.enhancePreset ?? 'broadcast', {
        trimSilences: extraEnhance?.trimSilences ?? opts?.trimSilences,
        tempo: extraEnhance?.tempo ?? opts?.tempo,
        quitarRuido: label.startsWith('piper') || label.startsWith('windows'),
        recortar: label.startsWith('edge') ? 'final' : 'bordes',
      });
    } catch {
      execFileSync('ffmpeg', ['-y', '-i', synthTarget, ...formatoDeVoz(outMp3Path), outMp3Path], { stdio: 'pipe' });
    }
    return label;
  };

  const preferEdgeFirst =
    !opts?.preferredEngine &&
    process.env.VIDEO_PREFER_EDGE_TIMINGS?.trim().toLowerCase() === 'true' &&
    existsSync(EDGE_TTS_SCRIPT_PATH);

  const tryEdgeSynthesis = (): string | null => {
    if (!existsSync(EDGE_TTS_SCRIPT_PATH)) return null;
    try {
      const edgeRaw = resolve(workDir, `edge-${tag}.mp3`);
      const edgeArgs = [
        EDGE_TTS_SCRIPT_PATH,
        '--text-file',
        scriptPath,
        '--voice',
        voice,
        '--rate',
        opts?.edgeRate || '+10%',
        '--out-mp3',
        edgeRaw,
      ];
      if (outTimingsPath) {
        edgeArgs.push('--out-timings', outTimingsPath);
      }
      execFileSync(PYTHON_BIN, edgeArgs, {
        stdio: 'pipe',
        env: process.env,
        timeout: opts?.timeoutMs ?? 60000,
      });
      if (existsSync(edgeRaw)) {
        execFileSync(
          'ffmpeg',
          ['-y', '-i', edgeRaw, ...formatoDeVoz(synthTarget), synthTarget],
          { stdio: 'pipe' }
        );
        if (existsSync(synthTarget)) {
          return finalizeClip(`edge-tts-${voice.startsWith('es-EC-') ? voice : 'es-EC-LuisNeural'}`);
        }
      }
    } catch {
      // Continuar al siguiente motor TTS
    }
    return null;
  };

  if (preferEdgeFirst) {
    const edgeLabel = tryEdgeSynthesis();
    if (edgeLabel) return edgeLabel;
  }

  // 1. Gemini TTS (omitido si el cuerpo ya usó otro motor offline para no cambiar de locutor)
  if (!opts?.preferredEngine || opts.preferredEngine === 'gemini') {
    const okGemini = await synthesizeWithGeminiTts(
      spokenText,
      voice,
      workDir,
      tag,
      synthTarget,
      opts?.geminiVoice
    );
    if (okGemini && existsSync(synthTarget)) {
      return finalizeClip(`gemini-tts-${(opts?.geminiVoice || 'Orus').toLowerCase()}`, {
        trimSilences: opts?.trimSilences ?? true,
        tempo: opts?.tempo ?? 1.05,
      });
    }
  }

  // 2. Edge TTS con voz ECUATORIANA es-EC (Luis/Andrea) antes que Piper es_MX: un noticiero de Cuenca no debe sonar mexicano.
  //    Se omite solo si el cuerpo ya usó Piper (preferredEngine='piper') o si ya falló arriba en preferEdgeFirst.
  if (!preferEdgeFirst && opts?.preferredEngine !== 'piper') {
    const edgeLabel = tryEdgeSynthesis();
    if (edgeLabel) return edgeLabel;
  }

  // 3. Piper TTS offline (respaldo final sin red; apenas acelerado para que no suene atropellado)
  if (opts?.preferredEngine !== 'edge') {
    try {
      const piperWav = resolve(workDir, `piper-${tag}.wav`);
      const dijo = execFileSync(
        PYTHON_BIN,
        [PIPER_SCRIPT_PATH, '--text-file', scriptPath, '--length-scale', '0.94', '--out-wav', piperWav],
        { stdio: 'pipe', env: process.env }
      ).toString();
      if (existsSync(piperWav)) {
        execFileSync(
          'ffmpeg',
          [
            '-y',
            '-i',
            piperWav,
            ...formatoDeVoz(synthTarget),
            synthTarget,
          ],
          { stdio: 'pipe' }
        );
        if (existsSync(synthTarget)) return finalizeClip(`piper-tts-offline-${dijo.match(/voz=\S*?-([a-z]+)-/)?.[1] ?? 'es'}`);
      }
    } catch {
      // Fallback a SAPI5 local
    }
  }

  synthesizeWithWindowsSapi(scriptPath, workDir, tag, synthTarget);
  if (!existsSync(synthTarget)) {
    throw new Error(`No se pudo sintetizar pista de voz (${tag})`);
  }
  return finalizeClip('windows-sapi-es');
}

export function probeAudioDuration(audioPath: string): number {
  const raw = execFileSync(
    'ffprobe',
    [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'default=noprint_wrappers=1:nokey=1',
      audioPath,
    ],
    { encoding: 'utf-8' }
  ).trim();
  const parsed = Number.parseFloat(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`No se pudo medir duración del audio: "${raw}"`);
  }
  return parsed;
}

export function watermarkHeader(
  logoDataUri: string,
  tagText: string,
  stepLabel?: string,
  badgeBg = '#DC2626'
) {
  return {
    type: 'div',
    props: {
      style: {
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        width: '100%',
      },
      children: [
        {
          type: 'div',
          props: {
            style: {
              display: 'flex',
              alignItems: 'center',
              gap: '14px',
              backgroundColor: 'rgba(8, 13, 26, 0.84)',
              padding: '10px 18px',
              borderRadius: '14px',
              border: '1.5px solid rgba(251, 191, 36, 0.42)',
            },
            children: [
              ...(logoDataUri
                ? [
                    {
                      type: 'img',
                      props: {
                        src: logoDataUri,
                        width: 48,
                        height: 48,
                        style: { width: '48px', height: '48px', borderRadius: '10px' },
                      },
                    },
                  ]
                : []),
              {
                type: 'div',
                props: {
                  style: { display: 'flex', flexDirection: 'column' },
                  children: [
                    {
                      type: 'div',
                      props: {
                        style: {
                          fontFamily: 'Playfair Display',
                          fontSize: '27px',
                          fontWeight: 700,
                          color: '#FFFFFF',
                          letterSpacing: '0.04em',
                        },
                        children: 'CHOLOFINO',
                      },
                    },
                    {
                      type: 'div',
                      props: {
                        style: {
                          fontSize: '13px',
                          fontWeight: 700,
                          color: '#FBBF24',
                          letterSpacing: '0.14em',
                          textTransform: 'uppercase',
                        },
                        children: 'NOTICIAS CUENCA',
                      },
                    },
                  ],
                },
              },
            ],
          },
        },
        {
          type: 'div',
          props: {
            style: { display: 'flex', alignItems: 'center', gap: '8px' },
            children: [
              ...(stepLabel
                ? [
                    {
                      type: 'div',
                      props: {
                        style: {
                          backgroundColor: 'rgba(8, 13, 26, 0.82)',
                          color: '#FBBF24',
                          border: '1.5px solid rgba(251, 191, 36, 0.45)',
                          padding: '10px 14px',
                          borderRadius: '10px',
                          fontSize: '19px',
                          fontWeight: 700,
                        },
                        children: stepLabel,
                      },
                    },
                  ]
                : []),
              {
                type: 'div',
                props: {
                  style: {
                    backgroundColor: badgeBg,
                    color: '#FFFFFF',
                    padding: '10px 16px',
                    borderRadius: '10px',
                    fontSize: '19px',
                    fontWeight: 700,
                    letterSpacing: '0.08em',
                    textTransform: 'uppercase',
                  },
                  children: cleanSatoriText(tagText),
                },
              },
            ],
          },
        },
      ],
    },
  };
}

export interface ComposeBroadcastVideoParams {
  workDir: string;
  outMp4Path: string;
  d1: number;
  d2: number;
  d3: number;
  d4: number;
  xf: number;
  o1: number;
  o2: number;
  o3: number;
  totalDuration: number;
  /** Si true, bg2 usa zoompan sobre foto completa (digest); si false, pan suave horizontal sobre foto difuminada */
  zoomScene2?: boolean;
  transitions?: [string, string, string];
  directorPlan?: VideoDirectorPlan;
}

/**
 * Ensambla 4 escenas broadcast 1080x1920 (25 fps, veryfast) con:
 * - Movimiento continuo en las 4 escenas
 * - Transiciones dinámicas slideleft / wipeleft / smoothleft
 * - Onda de voz en vivo (showwaves), barra de progreso superior, cintillo inferior y karaoke viral
 * - Música real libre de derechos (assets/news-bed.mp3) mezclada con loudnorm -16 LUFS
 */
export function composeBroadcastMp4(p: ComposeBroadcastVideoParams): void {
  const fps = 25;
  const f1 = Math.max(25, Math.round(p.d1 * fps));
  const f2 = Math.max(25, Math.round(p.d2 * fps));
  const f3 = Math.max(25, Math.round(p.d3 * fps));
  const totalSecStr = p.totalDuration.toFixed(2);
  const fadeOutStart = Math.max(0.5, p.totalDuration - 1.4).toFixed(2);
  const hasRealBed = existsSync(NEWS_BED_PATH);

  const scene1FocusY = p.directorPlan?.scene1FocusY || 'ih/2-(ih/zoom/2)';
  const scene1MaxZoom = (p.directorPlan?.scene1MaxZoom || 1.12).toFixed(2);
  const panExpr = p.directorPlan?.panReverseScene2
    ? `(iw-1080)*(1-t/${p.d2.toFixed(2)})`
    : `(iw-1080)*t/${p.d2.toFixed(2)}`;

  const scene2Motion = p.zoomScene2
    ? `[2:v]zoompan=z='min(zoom+0.0008,1.11)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${f2}:s=1080x1920:fps=${fps},format=rgba[bg2]`
    : `[2:v]crop=1080:1920:x='${panExpr}':y=0,fps=${fps},format=rgba[bg2]`;

  const hasSfxStream = Boolean(p.directorPlan?.audio.enableTransitionSfx);
  const sfxInputs =
    hasSfxStream && p.directorPlan
      ? buildTransitionSfxInputArgs({
          totalSecStr,
          transitionsSec: [p.o1, p.o2, p.o3],
          sfxVolume: p.directorPlan.audio.sfxVolume,
        })
      : [];

  const audioAndOverlayTail = p.directorPlan
    ? buildAudioMixFilterGraph({
        fps,
        totalSecStr,
        fadeOutStart,
        hasRealBed,
        hasSfxStream,
        sfxInputIndex: 12,
        audio: p.directorPlan.audio,
      })
    : [
        `[8:a]apad=pad_dur=1.20,atrim=0:${totalSecStr},aresample=24000,asplit[sp1][sp2]`,
        `[sp2]showwaves=s=240x44:mode=cline:colors=0xFBBF24@0.94:rate=${fps},format=rgba[wave]`,
        `[basev][wave]overlay=x=48:y=1794:shortest=1[wavev]`,
        `[wavev][10:v]overlay=x='1080-mod(t*145,1080+w)':y=1862:shortest=1[tickv]`,
        `[tickv][11:v]overlay=x='-1080+1080*(t/${totalSecStr})':y=0:shortest=1,ass=subtitles.ass,format=yuv420p[vout]`,
        hasRealBed
          ? `[9:a]aresample=24000,volume=0.14,afade=t=in:st=0:d=0.8,afade=t=out:st=${fadeOutStart}:d=1.4[bed]`
          : `[9:a]lowpass=f=240,volume=0.015,afade=t=in:st=0:d=0.8,afade=t=out:st=${fadeOutStart}:d=1.4[bed]`,
        `[sp1][bed]amix=inputs=2:duration=first:dropout_transition=2:normalize=0,loudnorm=I=-16:TP=-1.5:LRA=9[aout]`,
      ];

  const [tr1, tr2, tr3] = p.transitions || ['slideleft', 'wipeleft', 'smoothleft'];
  const filterComplex = [
    `[0:v]zoompan=z='min(zoom+0.0008,${scene1MaxZoom})':x='iw/2-(iw/zoom/2)':y='${scene1FocusY}':d=${f1}:s=1080x1920:fps=${fps},format=rgba[bg1]`,
    `[bg1][1:v]overlay=0:0,fps=${fps},format=yuv420p,settb=AVTB,setpts=PTS-STARTPTS[v1]`,
    scene2Motion,
    `[bg2][3:v]overlay=0:0,fps=${fps},format=yuv420p,settb=AVTB,setpts=PTS-STARTPTS[v2]`,
    `[4:v]zoompan=z='max(1.0,1.12-0.0008*on)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${f3}:s=1080x1920:fps=${fps},format=rgba[bg3]`,
    `[bg3][5:v]overlay=0:0,fps=${fps},format=yuv420p,settb=AVTB,setpts=PTS-STARTPTS[v3]`,
    `[6:v]crop=1080:1920:x='(iw-1080)*(1-t/${p.d4.toFixed(2)})':y=0,fps=${fps},format=rgba[bg4]`,
    `[bg4][7:v]overlay=0:0,fps=${fps},format=yuv420p,settb=AVTB,setpts=PTS-STARTPTS[v4]`,
    `[v1][v2]xfade=transition=${tr1}:duration=${p.xf.toFixed(2)}:offset=${p.o1.toFixed(2)}[x12]`,
    `[x12][v3]xfade=transition=${tr2}:duration=${p.xf.toFixed(2)}:offset=${p.o2.toFixed(2)}[x123]`,
    `[x123][v4]xfade=transition=${tr3}:duration=${p.xf.toFixed(2)}:offset=${p.o3.toFixed(2)},drawbox=x=40:y=1788:w=256:h=56:color=0x11100F@0.72:t=fill,drawbox=x=0:y=1862:w=1080:h=58:color=0x11100F@0.92:t=fill[basev]`,
    ...audioAndOverlayTail,
  ].join(';');

  const bedInputs = hasRealBed
    ? ['-stream_loop', '-1', '-t', totalSecStr, '-i', NEWS_BED_PATH]
    : [
        '-f',
        'lavfi',
        '-t',
        totalSecStr,
        '-i',
        'aevalsrc=0.14*sin(2*PI*110*t)+0.09*sin(2*PI*164.81*t):s=24000:c=mono',
      ];

  const scene2Inputs = p.zoomScene2
    ? ['-i', 'bg2.jpg', '-loop', '1', '-framerate', String(fps), '-t', p.d2.toFixed(2), '-i', 'overlay2.png']
    : [
        '-loop',
        '1',
        '-framerate',
        String(fps),
        '-t',
        p.d2.toFixed(2),
        '-i',
        'bg2_blur.jpg',
        '-loop',
        '1',
        '-framerate',
        String(fps),
        '-t',
        p.d2.toFixed(2),
        '-i',
        'overlay2.png',
      ];

  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-i',
      'bg1.jpg',
      '-loop',
      '1',
      '-framerate',
      String(fps),
      '-t',
      p.d1.toFixed(2),
      '-i',
      'overlay1.png',
      ...scene2Inputs,
      '-i',
      'bg3.jpg',
      '-loop',
      '1',
      '-framerate',
      String(fps),
      '-t',
      p.d3.toFixed(2),
      '-i',
      'overlay3.png',
      '-loop',
      '1',
      '-framerate',
      String(fps),
      '-t',
      p.d4.toFixed(2),
      '-i',
      'bg4_blur.jpg',
      '-loop',
      '1',
      '-framerate',
      String(fps),
      '-t',
      p.d4.toFixed(2),
      '-i',
      'overlay4.png',
      '-i',
      'voice.mp3',
      ...bedInputs,
      '-loop',
      '1',
      '-framerate',
      String(fps),
      '-t',
      totalSecStr,
      '-i',
      'ticker.png',
      '-loop',
      '1',
      '-framerate',
      String(fps),
      '-t',
      totalSecStr,
      '-i',
      'progress.png',
      ...sfxInputs,
      '-filter_complex',
      filterComplex,
      '-map',
      '[vout]',
      '-map',
      '[aout]',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '23',
      '-threads',
      '1',
      '-rc-lookahead',
      '0',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-movflags',
      '+faststart',
      p.outMp4Path,
    ],
    {
      cwd: p.workDir,
      stdio: 'inherit',
    }
  );
}

/**
 * Distills a headline into 3-5 short uppercase display lines for kinetic impact cards,
 * keeping numbers/amounts intact so figures land huge on their own line.
 */
export function extractImpactTitleLines(title: string): string[] {
  const clean = cleanSatoriText(title)
    .replace(/["""'']/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
  if (!clean) return ['NOTICIA', 'DE ÚLTIMA', 'HORA'];

  const words = clean.split(' ').filter(Boolean);
  for (const maxChars of [14, 17, 21, 26]) {
    const lines: string[] = [];
    let current = '';
    let overflow = false;
    for (const w of words) {
      const candidate = current ? `${current} ${w}` : w;
      if (candidate.length <= maxChars || !current) {
        current = candidate;
      } else {
        if (lines.length >= 4) {
          overflow = true;
          break;
        }
        lines.push(current);
        current = w;
      }
    }
    if (current) lines.push(current);
    if (!overflow && lines.length <= 5) {
      return lines;
    }
  }

  return [clean.slice(0, 24), clean.slice(24, 48), clean.slice(48, 72)].filter(Boolean);
}

/**
 * Picks a concise high-contrast figure/stat/location highlight for mid-video flash cards.
 */
export function extractHighlightData(input: {
  title: string;
  hook?: string;
  keyPoints: string[];
  factBox?: Array<{ label: string; value: string }>;
  zone: string;
}): {
  eyebrow: string;
  bigValue: string;
  subLine: string;
  contextEyebrow: string;
  contextHeadline: string;
} {
  const numMatch = `${input.title} ${input.keyPoints.join(' ')}`.match(
    /(?:USD\s*\$?\s*[\d.,]+(?:\s*(?:millones|mil))?|[\d.,]+\s*%|[\d]+\s+(?:vías|cantones|familias|horas|días|millones|obras|puntos|beneficiarios))/i
  );

  const fact0 = input.factBox?.[0];
  const fact1 = input.factBox?.[1];
  const bigCandidate =
    (numMatch?.[0] || fact0?.value || input.zone).replace(/\s+/g, ' ').trim();

  const eyebrow = (fact0?.label || `EN ${input.zone}`).toUpperCase().slice(0, 32);
  const bigValue =
    bigCandidate.length > 26 ? `${bigCandidate.slice(0, 24).trim()}…` : bigCandidate.toUpperCase();

  const rawKp0 = cleanSatoriText(input.keyPoints[0] || input.title);
  const subLine = rawKp0.length > 68 ? `${rawKp0.slice(0, 65).trim()}…` : rawKp0;

  const rawKp1 = cleanSatoriText(input.keyPoints[1] || fact1?.value || input.hook || input.zone);
  const contextHeadline =
    rawKp1.length > 64 ? `${rawKp1.slice(0, 61).trim()}…` : rawKp1;
  const contextEyebrow = (fact1?.label || 'IMPACTO LOCAL').toUpperCase().slice(0, 28);

  return { eyebrow, bigValue, subLine, contextEyebrow, contextHeadline };
}

function cornerBrandOverlay(logoDataUri: string, tagLabel?: string) {
  const cleanCorner = tagLabel ? cleanSatoriText(tagLabel).slice(0, 34) : '';
  return {
    type: 'div',
    props: {
      style: {
        display: 'flex',
        justifyContent: cleanCorner ? 'space-between' : 'flex-end',
        alignItems: 'center',
        width: '984px',
      },
      children: [
        ...(cleanCorner
          ? [
              {
                type: 'div',
                props: {
                  style: {
                    backgroundColor: 'rgba(6, 10, 20, 0.84)',
                    border: '1.5px solid rgba(255, 255, 255, 0.20)',
                    color: '#F1F5F9',
                    padding: '8px 14px',
                    borderRadius: '8px',
                    fontSize: cleanCorner.length > 24 ? '16px' : '18px',
                    fontWeight: 700,
                    letterSpacing: '0.07em',
                    textTransform: 'uppercase',
                  },
                  children: cleanCorner,
                },
              },
            ]
          : []),
        {
          type: 'div',
          props: {
            style: {
              display: 'flex',
              alignItems: 'center',
              gap: '9px',
              backgroundColor: 'rgba(6, 10, 20, 0.80)',
              padding: '8px 16px',
              borderRadius: '10px',
              border: '1.5px solid rgba(251, 191, 36, 0.42)',
              flexShrink: 0,
            },
            children: [
              ...(logoDataUri
                ? [
                    {
                      type: 'img',
                      props: {
                        src: logoDataUri,
                        width: 32,
                        height: 32,
                        style: { width: '32px', height: '32px', borderRadius: '7px' },
                      },
                    },
                  ]
                : []),
              {
                type: 'div',
                props: {
                  style: {
                    fontFamily: 'Outfit',
                    fontSize: '19px',
                    fontWeight: 900,
                    color: '#FFFFFF',
                    letterSpacing: '0.06em',
                  },
                  children: 'CHOLOFINO',
                },
              },
            ],
          },
        },
      ],
    },
  };
}

/**
 * Resolves a concise, accurate city/canton display badge (e.g. "CAÑAR", "MOLLETURO", "CUENCA")
 * so Reels show the actual locality of the story instead of a generic province fallback.
 */
export function resolveVideoLocationBadge(
  zone: string,
  locationLabel?: string,
  title?: string
): string {
  const rawLoc = cleanSatoriText(locationLabel || '');
  const firstSeg = rawLoc.split(',')[0]?.trim() || '';
  const firstNorm = firstSeg
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  const institutionalOrLong =
    !firstSeg ||
    firstSeg.length > 22 ||
    /^(alcaldia|municipio|prefectura|cuerpo de|fiscalia|hospital|ministerio|via )\b/.test(
      firstNorm
    );

  let chosen = '';
  if (!institutionalOrLong && !/^(ecuador|azuay)$/i.test(firstNorm)) {
    chosen = firstSeg;
  } else {
    const specific =
      (rawLoc && extractSpecificEcuadorLocation(rawLoc)) ||
      (title && extractSpecificEcuadorLocation(title)) ||
      '';
    const specFirst = specific.split(',')[0]?.trim() || '';
    if (specFirst) {
      chosen = specFirst;
    } else if (/^(alcaldia|municipio)\s+de\s+/i.test(firstNorm)) {
      chosen = cleanSatoriText(zone || 'Cuenca');
    } else {
      chosen = firstSeg || cleanSatoriText(zone || 'Cuenca');
    }
  }

  if (/^(ecuador|azuay)$/i.test(chosen) && title) {
    const specific = extractSpecificEcuadorLocation(title);
    if (specific) {
      chosen = specific.split(',')[0]?.trim() || chosen;
    }
  }

  return (chosen || cleanSatoriText(zone) || 'CUENCA').toUpperCase().slice(0, 22);
}

/**
 * Formats corner/cover category+location pills so long parish/neighborhood names never clip mid-word.
 */
export function formatVideoCornerTag(
  badge: string,
  location: string,
  maxChars = 34
): string {
  const cleanBadge = cleanSatoriText(badge || '').toUpperCase();
  const cleanLoc = cleanSatoriText(location || '').toUpperCase();
  if (!cleanLoc) return cleanBadge.slice(0, maxChars);
  const combined = cleanBadge ? `${cleanBadge} · ${cleanLoc}` : cleanLoc;
  if (combined.length <= maxChars) return combined;
  if (cleanLoc.length <= maxChars) return cleanLoc;
  const trimmed = cleanLoc.slice(0, maxChars).replace(/\s+\S*$/, '').trim();
  return trimmed || cleanLoc.slice(0, maxChars);
}

/**
 * Condenses a headline or coverTitle into 2-3 balanced kinetic lines without stranding prefixes like SAN/DEL.
 */
export function buildConciseKineticTitleLines(
  coverTitle?: string,
  fullTitle?: string
): string[] {
  const rawCover = cleanSatoriText(coverTitle || '').replace(/["""'']/g, '').trim();
  const rawTitle = cleanSatoriText(fullTitle || '')
    .replace(/^(?:CUENCA|AZUAY|ECUADOR|ÚLTIMA HORA)\s*:\s*/i, '')
    .replace(/["""'']/g, '')
    .trim();
  const source =
    rawCover.length >= 8 && rawCover.length <= 54 ? rawCover : rawTitle || rawCover;
  let condensed =
    source.length > 52 ? source.slice(0, 52).replace(/\s+\S*$/, '').trim() : source;
  condensed = condensed.replace(/\s+(?:DE|DEL|EN|Y|A|CON|POR|PARA|UN|UNA|EL|LA|SE|QUE)$/i, '').trim();
  const words = (condensed || source).toUpperCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return ['NOTICIA', 'LOCAL'];

  const NO_STRAND_END = new Set([
    'SAN',
    'DE',
    'DEL',
    'LA',
    'EL',
    'LOS',
    'LAS',
    'EN',
    'Y',
    'A',
    'CON',
    'POR',
    'PARA',
    'UN',
    'UNA',
  ]);
  for (const maxChars of [15, 19, 23]) {
    const lines: string[] = [];
    let cur = '';
    for (let idx = 0; idx < words.length; idx++) {
      const w = words[idx];
      const cand = cur ? `${cur} ${w}` : w;
      const nextWord = words[idx + 1];
      const avoidStrand = NO_STRAND_END.has(w) && Boolean(nextWord) && lines.length < 2;
      if ((cand.length <= maxChars && !avoidStrand) || !cur) {
        cur = cand;
      } else {
        lines.push(cur);
        cur = w;
      }
    }
    if (cur) lines.push(cur);
    if (lines.length <= 3) return lines;
  }

  const chunk = Math.ceil(words.length / 3);
  return [
    words.slice(0, chunk).join(' '),
    words.slice(chunk, chunk * 2).join(' '),
    words.slice(chunk * 2).join(' '),
  ].filter(Boolean);
}

/**
 * Extracts a clean entity badge from explicit input, factBox metadata, or institutional headline nouns
 * without mid-word ellipsis when factBox lists multiple agencies.
 */
export function extractVideoEntityBadge(
  factBox?: Array<{ label: string; value: string }>,
  title?: string,
  explicit?: string
): string | undefined {
  const direct = cleanSatoriText(explicit || '');
  if (direct.length >= 3) return direct.toUpperCase().slice(0, 34);

  const fromBox = (factBox || []).find((f) =>
    /entidad|instituci[oó]n|organismo|autoridad|empresa|equipo|ministerio/i.test(f.label)
  );
  if (fromBox?.value) {
    const parts = fromBox.value
      .split(/[;,/]+/)
      .map((p) => cleanSatoriText(p).toUpperCase())
      .filter((p) => p.length >= 2 && !/^\d+$/.test(p));
    if (parts.length > 0) {
      let acc =
        parts[0].length > 34
          ? parts[0].slice(0, 34).replace(/\s+\S*$/, '').trim() || parts[0].slice(0, 34)
          : parts[0];
      for (const next of parts.slice(1, 2)) {
        const cand = `${acc} · ${next}`;
        if (cand.length <= 34) acc = cand;
      }
      return acc;
    }
  }

  const t = cleanSatoriText(title || '');
  const match = t.match(
    /\b(Cuerpo de Bomberos de [A-ZÁÉÍÓÚÑ][a-záéíóúñ]+|Prefectura del Azuay|Alcald[ií]a de Cuenca|Municipio de Cuenca|Contralor[ií]a General|Fiscal[ií]a General|ETAPA(?:\s+EP)?|EMOV(?:\s+EP)?|Centrosur|Deportivo Cuenca|ECU\s*911|IESS|SRI)\b/i
  );
  if (match?.[1]) {
    return match[1].toUpperCase().slice(0, 34);
  }
  return undefined;
}

export async function renderKineticTitleCardPng(input: {
  outPath: string;
  titleLines: string[];
  tagText: string;
  logoSmallUri: string;
  cornerTag?: string;
  entityTag?: string;
  translucentBackdrop?: boolean;
  tpl: VideoTemplateSpec;
  style: MontageStyle;
  fonts: LoadedFonts;
}): Promise<void> {
  const angled = input.style === 'kinetic-viral';
  await renderSatoriPng(
    {
      type: 'div',
      props: {
        style: {
          width: '1080px',
          height: '1920px',
          display: 'flex',
          flexDirection: 'column',
          fontFamily: 'Outfit',
          background: input.translucentBackdrop
            ? 'linear-gradient(180deg, rgba(12,10,9,0.88) 0%, rgba(12,10,9,0.68) 48%, rgba(12,10,9,0.88) 100%)'
            : '#0C0A09',
        },
        children: [
          {
            type: 'div',
            props: {
              style: {
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                width: '984px',
                height: '1520px',
                marginTop: '64px',
                marginLeft: '48px',
              },
              children: [
                cornerBrandOverlay(input.logoSmallUri, input.cornerTag || input.tagText),
                {
                  type: 'div',
                  props: {
                    style: {
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: angled ? 'center' : 'flex-start',
                      gap: '14px',
                      transform: angled ? 'rotate(-3.5deg)' : undefined,
                    },
                    children: [
                      ...input.titleLines.map((line, i) => {
                        const isAccent = i === 0 || /\d/.test(line);
                        return {
                          type: 'div',
                          props: {
                            style: {
                              display: 'flex',
                              fontFamily: 'Outfit',
                              fontSize: line.length > 16 ? '70px' : line.length > 12 ? '82px' : '94px',
                              fontWeight: 900,
                              lineHeight: 0.96,
                              letterSpacing: '-0.025em',
                              color: isAccent ? '#FFFFFF' : '#F8FAFC',
                              backgroundColor: angled && isAccent ? input.tpl.primary : 'transparent',
                              padding: angled && isAccent ? '8px 22px' : '2px 0',
                              borderRadius: angled && isAccent ? '12px' : '0px',
                              textAlign: angled ? 'center' : 'left',
                              textShadow: angled
                                ? '0 6px 0 rgba(18, 16, 15, 0.9)'
                                : '0 6px 24px rgba(0, 0, 0, 0.85)',
                            },
                            children: line,
                          },
                        };
                      }),
                      ...(input.entityTag
                        ? [
                            {
                              type: 'div',
                              props: {
                                style: {
                                  display: 'flex',
                                  backgroundColor: 'rgba(18, 16, 15, 0.88)',
                                  border: `2px solid ${input.tpl.accent}`,
                                  color: input.tpl.accent,
                                  padding: '8px 18px',
                                  borderRadius: '10px',
                                  fontSize: '21px',
                                  fontWeight: 700,
                                  letterSpacing: '0.08em',
                                  marginTop: '10px',
                                },
                                children: cleanSatoriText(input.entityTag),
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
                      width: '160px',
                      height: '8px',
                      borderRadius: '4px',
                      backgroundColor: input.tpl.accent,
                      alignSelf: angled ? 'center' : 'flex-start',
                    },
                  },
                },
              ],
            },
          },
        ],
      },
    },
    input.outPath,
    input.fonts
  );
}

export async function renderKineticStatCardPng(input: {
  outPath: string;
  eyebrow: string;
  bigValue: string;
  subLine: string;
  logoSmallUri: string;
  cornerTag?: string;
  translucentBackdrop?: boolean;
  tpl: VideoTemplateSpec;
  fonts: LoadedFonts;
}): Promise<void> {
  const cleanBig = cleanSatoriText(input.bigValue);
  const statFontSize =
    cleanBig.length > 18 ? '64px' : cleanBig.length > 13 ? '78px' : cleanBig.length > 9 ? '94px' : '118px';
  await renderSatoriPng(
    {
      type: 'div',
      props: {
        style: {
          width: '1080px',
          height: '1920px',
          display: 'flex',
          flexDirection: 'column',
          fontFamily: 'Outfit',
          background: input.translucentBackdrop
            ? 'linear-gradient(180deg, rgba(12,10,9,0.88) 0%, rgba(12,10,9,0.68) 48%, rgba(12,10,9,0.88) 100%)'
            : '#0C0A09',
        },
        children: [
          {
            type: 'div',
            props: {
              style: {
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                width: '984px',
                height: '1320px',
                marginTop: '64px',
                marginLeft: '48px',
              },
              children: [
                cornerBrandOverlay(input.logoSmallUri, input.cornerTag),
                {
                  type: 'div',
                  props: {
                    style: {
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      textAlign: 'center',
                      gap: '24px',
                    },
                    children: [
                      {
                        type: 'div',
                        props: {
                          style: {
                            backgroundColor: input.tpl.primary,
                            color: '#FFFFFF',
                            padding: '10px 24px',
                            borderRadius: '10px',
                            fontSize: '24px',
                            fontWeight: 700,
                            letterSpacing: '0.12em',
                            textTransform: 'uppercase',
                          },
                          children: cleanSatoriText(input.eyebrow),
                        },
                      },
                      {
                        type: 'div',
                        props: {
                          style: {
                            fontFamily: 'Outfit',
                            fontSize: statFontSize,
                            fontWeight: 900,
                            lineHeight: 1.0,
                            letterSpacing: '-0.02em',
                            color: '#FFFFFF',
                            maxWidth: '920px',
                            textAlign: 'center',
                          },
                          children: cleanBig,
                        },
                      },
                      {
                        type: 'div',
                        props: {
                          style: {
                            fontSize: '32px',
                            fontWeight: 400,
                            lineHeight: 1.32,
                            color: '#CBD5E1',
                            maxWidth: '880px',
                            textAlign: 'center',
                          },
                          children: cleanSatoriText(input.subLine),
                        },
                      },
                    ],
                  },
                },
                { type: 'div', props: { style: { display: 'flex' } } },
              ],
            },
          },
        ],
      },
    },
    input.outPath,
    input.fonts
  );
}

export async function cropTopMapHeaderIfNeeded(
  srcPath: string,
  stripTopMapHeader: boolean
): Promise<Sharp> {
  if (!stripTopMapHeader) return sharp(srcPath);
  const meta = await sharp(srcPath).metadata();
  if (meta.width && meta.height && meta.width > meta.height) {
    const topCut = Math.round(meta.height * 0.13);
    if (topCut > 0 && meta.height - topCut >= 32) {
      return sharp(srcPath).extract({
        left: 0,
        top: topCut,
        width: meta.width,
        height: meta.height - topCut,
      });
    }
  }
  return sharp(srcPath);
}

export async function renderPhotoCleanOverlayPng(input: {
  outPath: string;
  logoSmallUri: string;
  cornerTag?: string;
  lowerTag?: string;
  headlineLines?: string[];
  centerDataCard?: { eyebrow: string; headline: string };
  tpl: VideoTemplateSpec;
  fonts: LoadedFonts;
}): Promise<void> {
  const hasHeadline = Boolean(input.headlineLines && input.headlineLines.length > 0);
  await renderSatoriPng(
    {
      type: 'div',
      props: {
        style: {
          width: '1080px',
          height: '1920px',
          display: 'flex',
          flexDirection: 'column',
          fontFamily: 'Outfit',
          background: hasHeadline
            ? 'linear-gradient(180deg, rgba(4,6,10,0.92) 0%, rgba(4,6,10,0.72) 24%, rgba(4,6,10,0.0) 40%, rgba(4,6,10,0.0) 70%, rgba(4,6,10,0.74) 100%)'
            : 'linear-gradient(180deg, rgba(4,6,10,1) 0%, rgba(4,6,10,0.98) 8.2%, rgba(4,6,10,0.0) 18%, rgba(4,6,10,0.0) 70%, rgba(4,6,10,0.68) 100%)',
        },
        children: [
          {
            type: 'div',
            props: {
              style: {
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                width: '984px',
                height: '1320px',
                marginTop: '64px',
                marginLeft: '48px',
              },
              children: [
                {
                  type: 'div',
                  props: {
                    style: {
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '22px',
                    },
                    children: [
                      cornerBrandOverlay(input.logoSmallUri, input.cornerTag),
                      ...(hasHeadline && input.headlineLines
                        ? [
                            {
                              type: 'div',
                              props: {
                                style: {
                                  display: 'flex',
                                  flexDirection: 'column',
                                  alignItems: 'flex-start',
                                  gap: '8px',
                                  marginTop: '12px',
                                  maxWidth: '940px',
                                },
                                children: input.headlineLines.slice(0, 3).map((line, lineIdx) => ({
                                  type: 'div',
                                  props: {
                                    style: {
                                      display: 'flex',
                                      fontFamily: 'Outfit',
                                      fontSize: line.length > 20 ? '42px' : line.length > 14 ? '48px' : '54px',
                                      fontWeight: 900,
                                      lineHeight: 1.05,
                                      letterSpacing: '-0.02em',
                                      color: lineIdx === 0 ? '#FFFFFF' : '#FACC15',
                                      backgroundColor:
                                        lineIdx === 0 ? input.tpl.primary : 'rgba(8, 13, 26, 0.88)',
                                      padding: '8px 18px',
                                      borderRadius: '10px',
                                      boxShadow: '0 8px 24px rgba(0, 0, 0, 0.5)',
                                    },
                                    children: cleanSatoriText(line),
                                  },
                                })),
                              },
                            },
                          ]
                        : []),
                    ],
                  },
                },
                input.centerDataCard
                  ? {
                      type: 'div',
                      props: {
                        style: {
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '16px',
                          backgroundColor: 'rgba(8, 13, 26, 0.78)',
                          border: '1.5px solid rgba(255, 255, 255, 0.16)',
                          borderLeft: `8px solid ${input.tpl.accent}`,
                          borderRadius: '18px',
                          padding: '32px 36px',
                          maxWidth: '900px',
                          alignSelf: 'center',
                          boxShadow: '0 16px 40px rgba(0, 0, 0, 0.55)',
                        },
                        children: [
                          {
                            type: 'div',
                            props: {
                              style: {
                                fontSize: '20px',
                                fontWeight: 700,
                                color: input.tpl.accent,
                                letterSpacing: '0.12em',
                                textTransform: 'uppercase',
                              },
                              children: cleanSatoriText(input.centerDataCard.eyebrow).slice(0, 38),
                            },
                          },
                          {
                            type: 'div',
                            props: {
                              style: {
                                fontFamily: 'Playfair Display',
                                fontSize: '42px',
                                fontWeight: 700,
                                lineHeight: 1.24,
                                color: '#FFFFFF',
                              },
                              children: cleanSatoriText(input.centerDataCard.headline).slice(0, 118),
                            },
                          },
                        ],
                      },
                    }
                  : { type: 'div', props: { style: { display: 'flex' } } },
                input.lowerTag
                  ? {
                      type: 'div',
                      props: {
                        style: {
                          display: 'flex',
                          alignItems: 'center',
                          alignSelf: 'flex-start',
                          gap: '12px',
                          backgroundColor: 'rgba(6, 10, 20, 0.86)',
                          border: '1.5px solid rgba(255, 255, 255, 0.16)',
                          borderLeft: `6px solid ${input.tpl.accent}`,
                          borderRadius: '10px',
                          padding: '10px 18px',
                        },
                        children: [
                          {
                            type: 'div',
                            props: {
                              style: {
                                fontSize: '21px',
                                fontWeight: 700,
                                color: '#F8FAFC',
                                letterSpacing: '0.03em',
                              },
                              children: cleanSatoriText(input.lowerTag).slice(0, 48),
                            },
                          },
                        ],
                      },
                    }
                  : { type: 'div', props: { style: { display: 'flex' } } },
              ],
            },
          },
        ],
      },
    },
    input.outPath,
    input.fonts
  );
}

/**
 * Portada de alto contraste para el Frame 0 (0.00-0.35s) dentro de la zona segura de Reels (y: 420-1080px).
 */
export async function renderSafeZoneCoverOverlayPng(input: {
  outPath: string;
  coverTitle: string;
  tagText: string;
  entityTag?: string;
  coverBackdropDataUri?: string;
  tpl: VideoTemplateSpec;
  fonts: LoadedFonts;
}): Promise<void> {
  const cleanTitle = cleanSatoriText(input.coverTitle).toUpperCase().slice(0, 56);
  const words = cleanTitle.split(/\s+/).filter(Boolean);
  const lineA = words.slice(0, Math.ceil(words.length / 2)).join(' ') || cleanTitle;
  const lineB = words.slice(Math.ceil(words.length / 2)).join(' ');
  const sizeForCoverLine = (line: string) =>
    line.length > 22 ? '48px' : line.length > 17 ? '58px' : line.length > 13 ? '68px' : '78px';

  const cardStack = {
    type: 'div',
    props: {
      style: {
        position: 'relative',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: '18px',
        textAlign: 'center',
        maxWidth: '940px',
      },
      children: [
        {
          type: 'div',
          props: {
            style: {
              backgroundColor: input.tpl.primary,
              color: '#FFFFFF',
              padding: '10px 24px',
              borderRadius: '10px',
              fontSize: cleanSatoriText(input.tagText).length > 30 ? '20px' : '23px',
              fontWeight: 700,
              letterSpacing: '0.10em',
              textTransform: 'uppercase',
            },
            children: cleanSatoriText(input.tagText).slice(0, 42),
          },
        },
        {
          type: 'div',
          props: {
            style: {
              fontFamily: 'Outfit',
              fontSize: sizeForCoverLine(lineA),
              fontWeight: 900,
              lineHeight: 1.0,
              letterSpacing: '-0.02em',
              maxWidth: '940px',
              color: '#FFFFFF',
              backgroundColor: 'rgba(8, 13, 26, 0.88)',
              padding: '12px 24px',
              borderRadius: '14px',
              borderBottom: `6px solid ${input.tpl.accent}`,
              textShadow: '0 6px 20px rgba(0, 0, 0, 0.9)',
            },
            children: lineA,
          },
        },
        ...(lineB
          ? [
              {
                type: 'div',
                props: {
                  style: {
                    fontFamily: 'Outfit',
                    fontSize: sizeForCoverLine(lineB),
                    fontWeight: 900,
                    lineHeight: 1.0,
                    letterSpacing: '-0.02em',
                    maxWidth: '940px',
                    color: '#FACC15',
                    backgroundColor: 'rgba(8, 13, 26, 0.9)',
                    padding: '12px 24px',
                    borderRadius: '14px',
                    textShadow: '0 6px 20px rgba(0, 0, 0, 0.9)',
                  },
                  children: lineB,
                },
              },
            ]
          : []),
        ...(input.entityTag
          ? [
              {
                type: 'div',
                props: {
                  style: {
                    backgroundColor: 'rgba(8, 13, 26, 0.88)',
                    border: `2px solid ${input.tpl.accent}`,
                    color: '#FDE68A',
                    padding: '10px 22px',
                    borderRadius: '10px',
                    fontSize: '20px',
                    fontWeight: 700,
                    letterSpacing: '0.08em',
                  },
                  children: cleanSatoriText(input.entityTag).slice(0, 34),
                },
              },
            ]
          : []),
      ],
    },
  };

  await renderSatoriPng(
    {
      type: 'div',
      props: {
        style: {
          position: 'relative',
          width: '1080px',
          height: '1920px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          alignItems: 'center',
          padding: '280px 70px 480px',
          fontFamily: 'Outfit',
          background:
            'radial-gradient(circle at 50% 44%, rgba(18,28,50,1) 0%, rgba(5,8,17,1) 76%)',
        },
        children: [
          ...(input.coverBackdropDataUri
            ? [
                {
                  type: 'img',
                  props: {
                    src: input.coverBackdropDataUri,
                    width: 1080,
                    height: 1920,
                    style: {
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      width: '1080px',
                      height: '1920px',
                    },
                  },
                },
                {
                  type: 'div',
                  props: {
                    style: {
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      width: '1080px',
                      height: '1920px',
                      background:
                        'linear-gradient(180deg, rgba(4,6,10,0.72) 0%, rgba(4,6,10,0.58) 46%, rgba(4,6,10,0.90) 100%)',
                    },
                  },
                },
              ]
            : []),
          cardStack,
        ],
      },
    },
    input.outPath,
    input.fonts
  );
}

/**
 * Ensambla una escaleta multi-beat ágil (6-8 planos de 2.0-4.4s) al estilo Noticias Verticales:
 * alterna fotografía/B-Roll MP4 en movimiento con placas tipográficas negras, portada Frame 0 y cortes a -14 LUFS.
 */
export function composeDynamicBeatsMp4(input: {
  workDir: string;
  outMp4Path: string;
  plan: DynamicVideoBeatPlan;
  beatBgFiles: string[];
  beatOverlayFiles: string[];
  musicBedPath?: string;
  coverFlashOverlayFile?: string;
}): void {
  const fps = 25;
  const beats = input.plan.beats;
  const totalSecStr = input.plan.totalDuration.toFixed(2);
  const fadeOutStart = Math.max(0.5, input.plan.totalDuration - 1.2).toFixed(2);
  const resolvedBedPath =
    input.musicBedPath && existsSync(input.musicBedPath) ? input.musicBedPath : NEWS_BED_PATH;
  const hasRealBed = existsSync(resolvedBedPath);

  const ffmpegInputs: string[] = ['-y'];
  const filterChains: string[] = [];

  for (let i = 0; i < beats.length; i++) {
    const b = beats[i];
    const dStr = b.durationSec.toFixed(2);
    const frames = Math.max(20, Math.round(b.durationSec * fps));
    const bgIdx = i * 2;
    const ovIdx = i * 2 + 1;
    const bgFile = input.beatBgFiles[i];
    const ovFile = input.beatOverlayFiles[i];
    const isVideoClip = /\.(mp4|mov|webm|mkv)$/i.test(bgFile);

    if (isVideoClip) {
      ffmpegInputs.push('-stream_loop', '-1', '-t', dStr, '-i', bgFile);
      filterChains.push(
        `[${bgIdx}:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1,fps=${fps},format=rgba[bg${i}]`
      );
    } else if (b.motion === 'zoom-in') {
      ffmpegInputs.push('-i', bgFile);
      filterChains.push(
        `[${bgIdx}:v]zoompan=z='min(zoom+0.0012,1.14)':x='iw/2-(iw/zoom/2)':y='${input.plan.scene1FocusY}':d=${frames}:s=1080x1920:fps=${fps},format=rgba[bg${i}]`
      );
    } else if (b.motion === 'zoom-out') {
      ffmpegInputs.push('-i', bgFile);
      filterChains.push(
        `[${bgIdx}:v]zoompan=z='max(1.0,1.13-0.0012*on)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=1080x1920:fps=${fps},format=rgba[bg${i}]`
      );
    } else if (b.motion === 'pan-left') {
      ffmpegInputs.push('-loop', '1', '-framerate', String(fps), '-t', dStr, '-i', bgFile);
      filterChains.push(
        `[${bgIdx}:v]crop=1080:1920:x='(iw-1080)*(1-t/${dStr})':y=0,fps=${fps},format=rgba[bg${i}]`
      );
    } else if (b.motion === 'pan-right') {
      ffmpegInputs.push('-loop', '1', '-framerate', String(fps), '-t', dStr, '-i', bgFile);
      filterChains.push(
        `[${bgIdx}:v]crop=1080:1920:x='(iw-1080)*t/${dStr}':y=0,fps=${fps},format=rgba[bg${i}]`
      );
    } else {
      ffmpegInputs.push('-loop', '1', '-framerate', String(fps), '-t', dStr, '-i', bgFile);
      filterChains.push(
        `[${bgIdx}:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1,fps=${fps},format=rgba[bg${i}]`
      );
    }

    ffmpegInputs.push('-loop', '1', '-framerate', String(fps), '-t', dStr, '-i', ovFile);
    filterChains.push(
      `[bg${i}][${ovIdx}:v]overlay=0:0,fps=${fps},format=yuv420p,settb=AVTB,setpts=PTS-STARTPTS[v${i}]`
    );
  }

  let prevLabel = 'v0';
  for (let i = 0; i < beats.length - 1; i++) {
    const outLabel = i === beats.length - 2 ? 'basev' : `x${i + 1}`;
    const cur = beats[i];
    filterChains.push(
      `[${prevLabel}][v${i + 1}]xfade=transition=${cur.transitionAfter}:duration=${cur.transitionDurSec.toFixed(
        2
      )}:offset=${cur.offsetSec.toFixed(2)}[${outLabel}]`
    );
    prevLabel = outLabel;
  }

  const voiceInputIndex = beats.length * 2;
  const bedInputIndex = voiceInputIndex + 1;
  const progressInputIndex = voiceInputIndex + 2;
  const sfxInputIndex = voiceInputIndex + 3;
  const hasSfxStream = Boolean(input.plan.audio.enableTransitionSfx);
  const coverFlashFile = input.coverFlashOverlayFile;
  const hasCoverFlash = Boolean(
    coverFlashFile && existsSync(resolve(input.workDir, coverFlashFile))
  );
  const coverFlashInputIndex = hasSfxStream ? sfxInputIndex + 1 : progressInputIndex + 1;

  ffmpegInputs.push('-i', 'voice.mp3');
  if (hasRealBed) {
    ffmpegInputs.push('-stream_loop', '-1', '-t', totalSecStr, '-i', resolvedBedPath);
  } else {
    ffmpegInputs.push(
      '-f',
      'lavfi',
      '-t',
      totalSecStr,
      '-i',
      'aevalsrc=0.14*sin(2*PI*110*t)+0.09*sin(2*PI*164.81*t):s=24000:c=mono'
    );
  }
  ffmpegInputs.push('-loop', '1', '-framerate', String(fps), '-t', totalSecStr, '-i', 'progress.png');
  if (hasSfxStream) {
    ffmpegInputs.push(
      ...buildTransitionSfxInputArgs({
        totalSecStr,
        transitionsSec: input.plan.sfxOffsetsSec,
        sfxVolume: input.plan.audio.sfxVolume,
      })
    );
  }
  let baseVideoForMix = prevLabel;
  if (hasCoverFlash && coverFlashFile) {
    ffmpegInputs.push('-loop', '1', '-framerate', String(fps), '-t', '0.50', '-i', coverFlashFile);
    filterChains.push(
      `[${prevLabel}][${coverFlashInputIndex}:v]overlay=0:0:eof_action=pass:enable='lt(t,0.35)'[basev_cov]`
    );
    baseVideoForMix = 'basev_cov';
  }

  filterChains.push(
    ...buildDynamicAudioMixFilterGraph({
      fps,
      totalSecStr,
      fadeOutStart,
      baseVideoLabel: baseVideoForMix,
      voiceInputIndex,
      bedInputIndex,
      progressInputIndex,
      hasRealBed,
      hasSfxStream,
      sfxInputIndex,
      audio: input.plan.audio,
    })
  );

  execFileSync(
    'ffmpeg',
    [
      ...ffmpegInputs,
      '-filter_complex',
      filterChains.join(';'),
      '-map',
      '[vout]',
      '-map',
      '[aout]',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '23',
      '-threads',
      '1',
      '-rc-lookahead',
      '0',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-movflags',
      '+faststart',
      input.outMp4Path,
    ],
    { cwd: input.workDir, stdio: 'pipe' }
  );
}

/**
 * Renderiza un Reel/Video Broadcast Pro 1080x1920 (9:16):
 * - Escaleta multi-beat ágil (6-8 planos cortos) rotando arquetipos visuales
 * - Alterna fotografías a pantalla limpia, placas tipográficas negras de alto impacto y mapa sectorial
 * - Subtítulos limpios de 1-2 palabras en blanco puro + mezcla broadcast a -14 LUFS
 */
export function buildSafeContextualBrollQueries(input: {
  title: string;
  categoryLabel: string;
  zone: string;
  safeIncidentMode?: boolean;
  isCivicOrPolitical?: boolean;
  hasFeaturedPerson?: boolean;
  visualQueries?: string[];
}): string[] {
  const norm = `${input.title} ${input.categoryLabel}`
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  if (input.safeIncidentMode) {
    if (
      /(sentenc|prision|conden|tribunal|juez|fiscalia|abuso|violacion|proceso|audiencia|justicia)/i.test(
        norm
      )
    ) {
      return [
        'courthouse gavel justice',
        'law books legal scales',
        'courthouse architecture columns',
        'city street night lights',
        'urban road night aerial',
      ];
    }
    if (
      /(\brobos?\b|asalto|homicid|asesinat|sicariat|balacer|dinased|policia|operativo|allanamiento|detenid|aprehend)/i.test(
        norm
      )
    ) {
      return [
        'police flashing lights night',
        'city street night traffic',
        'emergency lights dark street',
        'urban night aerial road',
      ];
    }
    if (/(choque|siniestro|accidente|via|carretera|transito|atropell|deslizamiento|derrumbe)/i.test(norm)) {
      return [
        'night highway traffic lights',
        'wet asphalt road traffic',
        'mountain highway traffic',
        'city highway aerial traffic',
      ];
    }
    return [
      'city street night lights',
      'urban night aerial road',
      'emergency lights dark street',
    ];
  }

  if (input.isCivicOrPolitical || input.hasFeaturedPerson) {
    return [
      'city architecture aerial',
      'historic city plaza street',
      'courthouse building exterior',
      'urban traffic street',
    ];
  }

  return Array.from(new Set((input.visualQueries || []).filter(Boolean)));
}

const MAX_EDITORIAL_BROLL_CLIPS = 4;

export async function generateNewsVideo(input: VideoGenerateInput): Promise<VideoGenerateResult> {
  const explicitVoiceLock =
    input.voice ||
    (process.env.TTS_VOICE &&
    !/^(es-EC-LuisNeural|es-EC-AndreaNeural|auto|rotate)$/i.test(process.env.TTS_VOICE.trim())
      ? process.env.TTS_VOICE.trim()
      : undefined);
  const rvcConfig = resolveRezeRvcConfig();
  const useRezeRvc = shouldUseRezeVoiceForVideo({
    slug: input.slug,
    title: input.title,
    categoryLabel: input.categoryLabel,
    badge: input.badge,
    safeIncidentMode: input.safeIncidentMode,
    explicitVoice: explicitVoiceLock,
    rvcConfig,
  });
  const selectedVoice = useRezeRvc
    ? VIDEO_VOICE_POOL[1]
    : pickRotatedVideoVoice(input.slug, explicitVoiceLock);
  const voice = selectedVoice.edgeVoice;
  const videosDir = resolve(input.repoRoot, 'apps/pipeline/out/videos');
  const workDir = resolve(input.repoRoot, 'apps/pipeline/out/tmp-video', input.slug);
  if (!existsSync(videosDir)) mkdirSync(videosDir, { recursive: true });
  if (!existsSync(ASSETS_DIR)) mkdirSync(ASSETS_DIR, { recursive: true });
  if (existsSync(workDir)) rmSync(workDir, { recursive: true, force: true });
  mkdirSync(workDir, { recursive: true });

  const tpl = pickVideoTemplate(input.categoryLabel, input.slug);
  let outroHash = 0;
  for (let i = 0; i < input.slug.length; i++) {
    outroHash = (outroHash * 33 + input.slug.charCodeAt(i)) >>> 0;
  }
  const outroVariantIdx = outroHash % CHOLOFINO_OUTRO_VARIANTS.length;
  // Todas las noticias se cuentan con dibujos. La mezcla con tomas de archivo queda disponible con VIDEO_MEZCLAR_TOMAS=true.
  const videoDibujado = resolveVideoEngine() === 'editorial' && process.env.VIDEO_MEZCLAR_TOMAS !== 'true';
  const invitacion = invitacionDenuncias(`${input.title} ${input.hook}`, input.zone);
  // Después de la invitación, la marca se dice en pocas palabras para no alargar el video.
  const cierre = cierreDelVideo(`${input.title} ${input.hook}`);
  const outroVariantText = videoDibujado ? cierre.voz : CHOLOFINO_OUTRO_VARIANTS[outroVariantIdx] || CHOLOFINO_OUTRO_TEXT;
  const outroCacheDir = resolve(input.repoRoot, 'apps/pipeline/out/audio-beds');
  if (!existsSync(outroCacheDir)) mkdirSync(outroCacheDir, { recursive: true });

  const { bodyNarration, outroNarration } = splitBodyAndOutro(
    devolverTildes(quitarDiaEquivocado(input.narration), [input.title, input.hook, ...input.keyPoints].join('. ')),
    outroVariantText
  );
  const bodyAudioFile = resolve(workDir, 'body.wav');
  const bodyTimingsFile = resolve(workDir, 'body-timings.json');
  const outroWorkFile = resolve(workDir, 'outro.wav');
  const combinedVoiceFile = resolve(workDir, 'voice.wav');
  const assFile = resolve(workDir, 'subtitles.ass');

  // 1. Sintetizar locución con rotación determinista + cadena vocal broadcast o adaptador Reze RVC (TV RCA)
  let usedBaseVoiceLabel = '';
  let rezeApplied = false;
  if (useRezeRvc && rvcConfig) {
    const bodyRawFile = resolve(workDir, 'body-raw-base.mp3');
    usedBaseVoiceLabel = await synthesizeSpeechClip(
      bodyNarration,
      voice,
      workDir,
      'body',
      bodyRawFile,
      bodyTimingsFile,
      { geminiVoice: selectedVoice.geminiVoice, skipEnhance: true }
    );
    const bodyRvcRaw = resolve(workDir, 'body-reze-raw.mp3');
    const keepTimingsPace = usedBaseVoiceLabel.startsWith('edge') && existsSync(bodyTimingsFile);
    if (await convertSpeechWithRezeRvc({ inputAudioPath: bodyRawFile, outMp3Path: bodyRvcRaw, config: rvcConfig })) {
      enhanceBroadcastVoiceMp3(bodyRvcRaw, bodyAudioFile, 'reze', {
        trimSilences: !keepTimingsPace,
        tempo: keepTimingsPace ? 1.0 : 1.05,
      });
      rezeApplied = true;
    } else {
      enhanceBroadcastVoiceMp3(bodyRawFile, bodyAudioFile, 'broadcast', {
        trimSilences: !keepTimingsPace,
        tempo: keepTimingsPace ? 1.0 : 1.05,
      });
    }
  } else {
    usedBaseVoiceLabel = await synthesizeSpeechClip(
      bodyNarration,
      voice,
      workDir,
      'body',
      bodyAudioFile,
      bodyTimingsFile,
      { geminiVoice: selectedVoice.geminiVoice }
    );
  }
  const usedVoiceLabel = rezeApplied ? `reze-rvc+${usedBaseVoiceLabel}` : usedBaseVoiceLabel;
  let bodyWordTimings = loadWordTimingsJson(bodyTimingsFile);
  if ((!bodyWordTimings || bodyWordTimings.length === 0) && process.env.GROQ_API_KEY?.trim()) {
    bodyWordTimings = await alignAudioWithGroqWhisper(bodyAudioFile, bodyNarration);
    if (bodyWordTimings?.length) {
      console.log(`[Video Captions] ${bodyWordTimings.length} palabras sincronizadas vía Groq Whisper.`);
    }
  }

  // 2. Generar o reutilizar cierre con exactamente el mismo motor + timbre que el cuerpo
  // En Piper el nombre guardado lleva la voz: el cierre no puede sonar con otra persona que el cuerpo.
  const vozFija = usedBaseVoiceLabel.startsWith('piper') ? usedBaseVoiceLabel : '';
  const engineKey = usedBaseVoiceLabel.startsWith('piper')
    ? 'piper'
    : usedBaseVoiceLabel.startsWith('edge')
      ? 'edge'
      : 'gemini';
  // El cierre y la invitación dicen siempre lo mismo: se graban una vez por voz y se guardan.
  const grabarFijo = async (texto: string, clave: string): Promise<string> => {
    const guardado = resolve(outroCacheDir, `fijo-v8-${rezeApplied ? 'reze-' : ''}${vozFija || engineKey}-${selectedVoice.voiceId}-${clave}.wav`);
    if (existsSync(guardado)) return guardado;
    if (rezeApplied && rvcConfig) {
      const base = resolve(workDir, `${clave}-raw-base.mp3`);
      await synthesizeSpeechClip(texto, voice, workDir, clave, base, undefined, {
        geminiVoice: selectedVoice.geminiVoice,
        preferredEngine: engineKey,
        skipEnhance: true,
      });
      const convertido = resolve(workDir, `${clave}-reze-raw.mp3`);
      const listo = await convertSpeechWithRezeRvc({ inputAudioPath: base, outMp3Path: convertido, config: rvcConfig });
      enhanceBroadcastVoiceMp3(listo ? convertido : base, guardado, listo ? 'reze' : 'broadcast', { trimSilences: true, tempo: 1.04 });
    } else {
      await synthesizeSpeechClip(texto, voice, workDir, clave, guardado, undefined, {
        geminiVoice: selectedVoice.geminiVoice,
        preferredEngine: engineKey,
      });
    }
    return guardado;
  };
  copyFileSync(await grabarFijo(outroNarration, videoDibujado ? cierre.clave : `cierre${outroVariantIdx}`), outroWorkFile);
  // La invitación solo existe en el video dibujado: es una pantalla más antes de la marca.
  const invitacionFile = videoDibujado ? await grabarFijo(invitacion.voz, invitacion.clave) : '';

  const bodyDuration = probeAudioDuration(bodyAudioFile);
  const outroDuration = probeAudioDuration(outroWorkFile);
  // Tras una pregunta se deja un respiro para contestarla; pegar la siguiente frase la desperdicia.
  const pauseSec = /\?\s*$/.test(bodyNarration) ? 0.7 : 0.22;
  const invitacionDuration = invitacionFile ? Number((probeAudioDuration(invitacionFile) + 0.3).toFixed(3)) : 0;

  unirVoces(
    [
      { ruta: bodyAudioFile, pausa: pauseSec },
      ...(invitacionFile ? [{ ruta: invitacionFile, pausa: 0.3 }] : []),
      { ruta: outroWorkFile, pausa: 0 },
    ],
    combinedVoiceFile
  );

  // 3. Plan multi-beat ágil + subtítulos limpios de 1-2 palabras
  const invitacionStart = bodyDuration + pauseSec;
  const outroStart = invitacionStart + invitacionDuration;
  const highlight = extractHighlightData({
    title: input.title,
    hook: input.hook,
    keyPoints: input.keyPoints,
    factBox: input.factBox,
    zone: input.zone,
  });
  const beatPlan = buildDynamicBeatPlan({
    repoRoot: input.repoRoot,
    slug: input.slug,
    outroStart,
    outroDuration,
    categoryLabel: input.categoryLabel,
    hasFeaturedPerson: Boolean(input.featuredPerson),
    hasStatCard: Boolean(highlight.bigValue),
  });

  let bodySegments: CaptionSegment[];
  if (bodyWordTimings && bodyWordTimings.length > 0) {
    bodySegments = [
      {
        text: bodyNarration,
        start: 0,
        end: Math.max(1.0, bodyDuration - 0.05),
        wordTimings: bodyWordTimings,
      },
    ];
  } else {
    let silences: SilenceSpan[] = [];
    try {
      const sd = spawnSync(
        'ffmpeg',
        ['-i', bodyAudioFile, '-af', 'silencedetect=n=-32dB:d=0.18', '-f', 'null', '-'],
        { encoding: 'utf-8', timeout: 8000 }
      );
      if (sd.stderr) {
        silences = parseSilenceDetectLog(sd.stderr);
      }
    } catch {
      // Fallback limpio a segmentación proporcional única
    }
    bodySegments = buildPauseAlignedSegments(bodyNarration, bodyDuration, silences);
  }

  generateSegmentedCaptionsAss(
    [
      ...bodySegments,
      { text: outroNarration, start: outroStart, end: outroStart + outroDuration },
    ],
    assFile,
    beatPlan.wordsPerChunk,
    'viral-clean',
    true
  );

  const fonts = loadFonts();
  const logoPath = resolve(input.webPublicDir, 'images/cholofino-logo-512.png');
  let logoSmallUri = '';
  let logoLargeUri = '';
  if (existsSync(logoPath)) {
    const sBuf = await sharp(logoPath).resize(48, 48).png().toBuffer();
    const lBuf = await sharp(logoPath).resize(240, 240).png().toBuffer();
    logoSmallUri = `data:image/png;base64,${sBuf.toString('base64')}`;
    logoLargeUri = `data:image/png;base64,${lBuf.toString('base64')}`;
  }

  if (videoDibujado) {
    const textoCompleto = [input.title, input.hook, ...input.keyPoints].join('. ');
    const lugar = esLugarPreciso(input.locationLabel) ? input.locationLabel! : input.zone;
    const outroDurationSec = Number((outroDuration + 0.7).toFixed(3));
    const duracionTotal = Number((outroStart + outroDurationSec).toFixed(2));
    const foto =
      input.fotoReal ??
      (await elegirFotoDelLugar({
        title: input.title,
        locationLabel: input.locationLabel,
        lugarPreciso: esLugarPreciso(input.locationLabel),
        suceso: Boolean(input.safeIncidentMode) || esNotaDolorosa(`${input.title} ${input.hook}`),
        ...(esCasoReservado(textoCompleto) ? {} : { zona: input.zone }),
        ...(input.mapImagePath && !esCasoReservado(textoCompleto)
          ? { mapa: { path: input.mapImagePath, credito: `Mapa: © ${input.mapAttribution || 'Esri, World Imagery · OpenStreetMap'}` } }
          : {}),
        nota: { summary: input.hook, keyPoints: input.keyPoints, factBox: input.factBox, fotosOficiales: input.fotosOficiales },
        reservado: esCasoReservado(textoCompleto),
        repoRoot: input.repoRoot,
        webPublicDir: input.webPublicDir,
        workDir,
      }));
    // Los dibujos y los subtítulos van con el mismo reloj: si no, la pregunta sonaba y su pantalla llegaba un segundo tarde.
    // Cada frase saca su foto: el tranvía cuando se habla del tranvía. En sucesos solo valen la foto oficial y el mapa.
    const relojDeLaVoz = bodyWordTimings?.length ? bodyWordTimings : buildProportionalWordTimings(bodyNarration, 0.05, Math.max(1, bodyDuration - 0.1));
    const enSuceso = Boolean(input.safeIncidentMode) || esNotaDolorosa(textoCompleto) || esCasoReservado(textoCompleto);
    const contexto = enSuceso
      ? []
      : await elegirFotosDeContexto({
          // Tras la pregunta va el titular; las fotos empiezan en la frase siguiente.
          frases: tramosDelGuion(bodyNarration, invitacionStart, relojDeLaVoz)
            .filter((t, i, todos) => i > (/\?$/.test(todos[0]!.frase) && todos.length > 2 ? 1 : 0) && !/\?$/.test(t.frase) && t.hasta - t.desde >= 2.3)
            .map((t) => t.frase),
          title: input.title,
          slug: input.slug,
          webPublicDir: input.webPublicDir,
          workDir,
          repoRoot: input.repoRoot,
        }).catch((err: Error) => {
          console.warn(`[Video Dibujado] Sin fotos de contexto: ${err.message}`);
          return [];
        });
    for (const c of contexto) console.log(`[Video Dibujado] Foto para "${c.frase.slice(0, 50)}": ${c.foto.lugar} (${c.foto.credito})`);
    if (foto) console.log(`[Video Dibujado] En el papel: ${foto.etiqueta || 'foto del lugar'} (${foto.credito})`);
    const planos = planearReelDibujado({
      title: input.title,
      summary: input.hook,
      keyPoints: input.keyPoints,
      lugar,
      guion: bodyNarration,
      duracion: invitacionStart,
      palabras: relojDeLaVoz,
      // Una vista general o la misma foto repetida cede el lugar a la de la frase.
      ...(foto && !(contexto.length > 0 && (foto.general || contexto.some((c) => c.foto.lugar === foto.lugar))) ? { foto } : {}),
      contexto,
    });
    if (invitacionFile) {
      planos.push({ escena: 'reportar', texto: 'cholofino.com/denuncias', etiqueta: invitacion.etiqueta, durationSec: invitacionDuration });
    }
    const audioPath = resolve(workDir, 'audio-dibujado.wav');
    mezclarSonido({
      voz: combinedVoiceFile,
      planos,
      duracion: duracionTotal,
      tono: esNotaDolorosa(`${input.title} ${input.hook}`) ? 'duelo' : pickMusicTone(input.categoryLabel, input.title, input.safeIncidentMode),
      semilla: input.slug,
      workDir,
      sale: audioPath,
    });
    const outMp4Path = resolve(videosDir, `${input.slug}.mp4`);
    const qaStatus = await armarYRevisar({
      planos,
      textoCompleto,
      props: {
        hook: input.title,
        captions: [
          ...relojDeLaVoz,
          ...(invitacionFile ? buildProportionalWordTimings(invitacion.voz, invitacionStart, invitacionDuration - 0.35) : []),
          ...buildProportionalWordTimings(outroNarration, outroStart, Math.max(0.8, outroDuration - 0.1)),
        ],
        audioPath,
        sonidoListo: true,
        badgeLabel: input.badge,
        sourceLabel: `Cholofino Noticias · ${input.zone}`,
        isUrgent: Boolean(input.safeIncidentMode),
        outroStartSec: Number(outroStart.toFixed(2)),
        ...(existsSync(logoPath) ? { logoPath } : {}),
      },
      outroDurationSec,
      workDir,
      outMp4Path,
      fonts,
    });
    console.log(`[Video Dibujado] Revisión automática: ${qaStatus === 'repaired' ? 'corregido y aprobado' : 'aprobado'} (${duracionTotal}s)`);
    rmSync(workDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 80 });
    return {
      videoAbsolutePath: outMp4Path,
      durationSeconds: duracionTotal,
      voice: usedVoiceLabel,
      qaStatus,
      qaNote: 'video dibujado',
      brollRealRatio: 0,
      brollRealClips: 0,
      brollTotalScenes: 4,
    };
  }

  let cleanSlot1: string | undefined;
  let cleanSlot2: string | undefined;
  let cleanSlot3: string | undefined;
  if (input.primaryIsTextPlate) {
    cleanSlot1 = resolve(workDir, 'clean_slot_1.jpg');
    cleanSlot2 = resolve(workDir, 'clean_slot_2.jpg');
    cleanSlot3 = resolve(workDir, 'clean_slot_3.jpg');
    await Promise.all([
      generateCleanEditorialBackdrop({
        outPath: cleanSlot1,
        category: input.categoryLabel,
        width: 1080,
        height: 1920,
        variant: 'studio',
      }),
      generateCleanEditorialBackdrop({
        outPath: cleanSlot2,
        category: input.categoryLabel,
        width: 1080,
        height: 1920,
        variant: 'radar',
      }),
      generateCleanEditorialBackdrop({
        outPath: cleanSlot3,
        category: input.categoryLabel,
        width: 1080,
        height: 1920,
        variant: 'grid',
      }),
    ]);
  }

  const photo1 = cleanSlot1 && existsSync(cleanSlot1) ? cleanSlot1 : input.primaryPhotoPath;
  const photo2 =
    input.secondaryPhotoPath &&
    existsSync(input.secondaryPhotoPath) &&
    !(input.primaryIsTextPlate && input.secondaryPhotoPath === input.primaryPhotoPath)
      ? input.secondaryPhotoPath
      : cleanSlot2 && existsSync(cleanSlot2)
        ? cleanSlot2
        : photo1;
  const photo3 =
    input.tertiaryPhotoPath &&
    existsSync(input.tertiaryPhotoPath) &&
    !(input.primaryIsTextPlate && input.tertiaryPhotoPath === input.primaryPhotoPath)
      ? input.tertiaryPhotoPath
      : cleanSlot3 && existsSync(cleanSlot3)
        ? cleanSlot3
        : photo2;
  const photo4 = photo3 !== photo1 ? photo3 : photo2 !== photo1 ? photo2 : photo1;

  const pickPhotoForBeat = (slot: 1 | 2 | 3 | 4) =>
    slot === 1 ? photo1 : slot === 2 ? photo2 : slot === 3 ? photo3 : photo4;

  const darkCanvasPath = resolve(workDir, 'dark_canvas.jpg');
  await sharp({
    create: {
      width: 1080,
      height: 1920,
      channels: 3,
      background: { r: 12, g: 10, b: 9 },
    },
  })
    .jpeg({ quality: 88 })
    .toFile(darkCanvasPath);

  const displayLocation = resolveVideoLocationBadge(input.zone, input.locationLabel, input.title);
  const cornerHookTag = formatVideoCornerTag(input.badge, displayLocation, 34);
  const coverBadgeTag = formatVideoCornerTag(input.badge, displayLocation, 42);
  const readableLocation = displayLocation
    .toLowerCase()
    .replace(/(^|[\s\-·,/])(\p{L})/gu, (_m, sep: string, ch: string) => `${sep}${ch.toUpperCase()}`)
    .replace(/(?<=\s)(De|Del|La|Las|Los|El|Y)(?=\s)/g, (p) => p.toLowerCase());
  const entityBadge = extractVideoEntityBadge(input.factBox, input.title, input.entityLabel);
  const titleLines = buildConciseKineticTitleLines(input.coverTitle, input.title);
  const coverTitleText = (input.coverTitle || titleLines.join(' ')).trim();
  // Con muertes o violencia sexual no se le pide opinión a la gente.
  const closingQuestionText = esNotaDolorosa(`${input.title} ${input.hook}`)
    ? ''
    : (input.closingQuestion || pickClosingQuestion(input.title, input.categoryLabel, readableLocation)).trim();
  const musicTone = pickMusicTone(input.categoryLabel, input.title, input.safeIncidentMode);
  const musicBedPath = ensureMusicBedForTone(input.repoRoot, musicTone);

  const normBrollHaystack = `${input.title} ${input.categoryLabel} ${input.locationLabel || ''}`
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  const isCivicOrPoliticalStory =
    /(politica|alcald|concejo|asamblea|tce|tribunal|elector|eleccion|renuncia|sucesion|revolucion ciudadana|fiscalia|juez|contralor|zamora|penaloza|lloret|noboa|parque calderon)/i.test(
      normBrollHaystack
    );

  const resolveThematicBrollClips = async (targetSceneDurSec: number) => {
    const out: Array<{ path: string; startSec: number; durationSec?: number; tag?: string }> = [];
    const hasPexels = Boolean(process.env.PEXELS_API_KEY?.trim());
    const hasPixabay = Boolean(process.env.PIXABAY_API_KEY?.trim());
    if (input.enableBrollVideo === false) {
      return out;
    }

    const strictNoFaces = Boolean(input.safeIncidentMode);
    const useContextualSafeQueries =
      strictNoFaces || isCivicOrPoliticalStory || Boolean(input.featuredPerson);

    const timeHaystack = `${input.title} ${input.hook} ${input.narration.slice(0, 260)}`
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    const isExplicitlyNight =
      /\b(noche|madrugada|nocturn|velada|anoche|0[0-5]:\d{2}|2[0-3]:\d{2})\b/i.test(timeHaystack);
    // Con 32 clips diurnos aprobados de Cuenca, preferir día por defecto salvo noticias explícitamente nocturnas.
    const preferDaytime = !isExplicitlyNight;

    const safeContextualQueries = useContextualSafeQueries
      ? buildSafeContextualBrollQueries({
          title: input.title,
          categoryLabel: input.categoryLabel,
          zone: displayLocation,
          safeIncidentMode: strictNoFaces,
          isCivicOrPolitical: isCivicOrPoliticalStory,
          hasFeaturedPerson: Boolean(input.featuredPerson),
          visualQueries: input.visualQueries,
        })
      : [];

    const fallbackSmartQueries = useContextualSafeQueries
      ? []
      : buildSmartVisualQueries({
          title: input.title,
          category: input.categoryLabel,
          zone: displayLocation,
          visualQueries: input.visualQueries,
        }).stockQueries;
    const queryCandidates = Array.from(
      new Set(
        (useContextualSafeQueries
          ? safeContextualQueries
          : (input.visualQueries || []).length > 0
            ? [...(input.visualQueries || []), ...fallbackSmartQueries.slice(0, 3)]
            : fallbackSmartQueries
        ).filter(Boolean)
      )
    );
    const seenBrollKeys = loadUsedBrollKeys(input.repoRoot);
    const recordedClips: Array<{ keys: string[]; slug: string; tags?: string }> = [];

    const isCuencaOrAzuayStory = /\b(cuenca|azuay|tomebamba|yanuncay|tarqui|machangara|ricaurte|sayausi|gualaceo|paute|ba[nñ]os|monay|turi|tranvia|etapa|emov|centrosur)\b/i.test(
      `${displayLocation} ${input.title}`
    );

    // 0. Priorizar banco propio aprobado de Cuenca (38 clips aprobados / 32 diurnos) antes de caer a Pixabay extranjero
    try {
      const collectLocalCuenca = async (strictRelevance: boolean) => {
        const needed = MAX_EDITORIAL_BROLL_CLIPS - out.length;
        if (needed <= 0) return;
        const localCuencaClips = await selectCuencaLocalBrollClips({
          title: input.title,
          summary: `${input.hook} ${input.narration.slice(0, 240)}`,
          zone: displayLocation,
          slug: input.slug,
          repoRoot: input.repoRoot,
          excludeKeys: seenBrollKeys,
          maxClips: needed,
          articleLat: input.mapLat,
          articleLon: input.mapLon,
          strictRelevance,
          minDurationSec: 4.2,
          preferDaytime,
          excludeCloseFaces: strictNoFaces,
          disallowSyntheticForEvidence: strictNoFaces,
        });
        for (const localClip of localCuencaClips) {
          if (out.length >= MAX_EDITORIAL_BROLL_CLIPS) break;
          seenBrollKeys.add(localClip.dedupKey);
          recordedClips.push({ keys: [localClip.dedupKey], slug: input.slug, tags: localClip.tags });
          const startSec =
            typeof localClip.startSec === 'number' && localClip.startSec > 0
              ? localClip.startSec
              : computeBrollStartOffset(
                  localClip.duration,
                  targetSceneDurSec,
                  input.slug,
                  out.length
                );
          const destBrollPath = resolve(workDir, `cuenca_broll_${out.length + 1}.mp4`);
          copyFileSync(localClip.path, destBrollPath);
          out.push({
            path: destBrollPath,
            startSec,
            durationSec: localClip.duration,
            tag: localClip.synthetic ? 'Imagen ilustrativa' : 'Imágenes de archivo',
          });
          console.log(
            `[Video B-Roll] Clip propio Cuenca (${strictRelevance ? 'estricto' : 'general'}, ${localClip.duration}s, inicio ${startSec}s): ${localClip.tags}`
          );
        }
      };

      await collectLocalCuenca(true);
      if (isCuencaOrAzuayStory && out.length < MAX_EDITORIAL_BROLL_CLIPS) {
        await collectLocalCuenca(false);
      }
    } catch (err) {
      console.warn('[Video B-Roll] Omitido banco local Cuenca:', (err as Error).message);
    }

    // Si una noticia de Cuenca/Azuay ya obtuvo B-roll propio local, no mezclar clips extranjeros de Pixabay.
    if (isCuencaOrAzuayStory && out.length >= 1) {
      // El primer clip abre el video: si hay una toma real de la ciudad, va antes que una ilustrativa.
      const real = out.findIndex((c) => c.tag === 'Imágenes de archivo');
      if (real > 0) out.unshift(...out.splice(real, 1));
      // Las grabaciones de celular empiezan acomodando el encuadre: para abrir se salta el primer segundo y medio.
      const primero = out[0]!;
      if (primero.durationSec && primero.durationSec > 6) {
        primero.startSec = Number(Math.max(primero.startSec, primero.durationSec * 0.15).toFixed(2));
      }
      return out;
    }

    for (const q of queryCandidates.slice(0, 7)) {
      if (out.length >= MAX_EDITORIAL_BROLL_CLIPS) break;
      const slotIndex = out.length;
      const fileName = `broll_${slotIndex + 1}.mp4`;
      const brollOpts = {
        query: q,
        articleTitle: input.title,
        outMp4Path: resolve(workDir, fileName),
        excludeUrls: seenBrollKeys,
        page: pickBrollPage(input.slug, slotIndex),
        strictNoFaces,
      };
      let clip = hasPexels ? await fetchPexelsVideoClip(brollOpts) : null;
      if (!clip && hasPixabay) {
        clip = await fetchPixabayVideoClip(brollOpts);
      }
      if (!clip) {
        clip = await fetchWikimediaVideoClip(brollOpts);
      }
      if (clip) {
        const clipKeys = [clip.dedupKey, clip.pageURL, clip.videoUrl].filter((k): k is string =>
          Boolean(k)
        );
        for (const k of clipKeys) seenBrollKeys.add(k);
        recordedClips.push({ keys: clipKeys, slug: input.slug, tags: clip.tags });
        const startSec = computeBrollStartOffset(clip.duration, targetSceneDurSec, input.slug, slotIndex);
        out.push({ path: clip.path, startSec, durationSec: clip.duration, tag: 'Imagen referencial' });
        console.log(
          `[Video B-Roll] Clip ${out.length} verificado (${clip.duration}s, inicio ${startSec}s): ${clip.tags}`
        );
      }
    }

    // Respaldo editorial final: si stock no devolvió clips válidos, usar 1 toma propia limpia de Cuenca sin caras
    if (out.length === 0) {
      try {
        const fallbackLocal = await selectCuencaLocalBrollClips({
          title: input.title,
          summary: `${input.hook} ${input.narration.slice(0, 240)}`,
          zone: displayLocation,
          slug: input.slug,
          repoRoot: input.repoRoot,
          excludeKeys: seenBrollKeys,
          maxClips: 1,
          articleLat: input.mapLat,
          articleLon: input.mapLon,
          strictRelevance: false,
          minDurationSec: 4.2,
          preferDaytime,
          excludeCloseFaces: true,
          allowNightFallback: true,
          disallowSyntheticForEvidence: strictNoFaces,
        });
        for (const localClip of fallbackLocal) {
          seenBrollKeys.add(localClip.dedupKey);
          recordedClips.push({ keys: [localClip.dedupKey], slug: input.slug, tags: localClip.tags });
          const startSec = computeBrollStartOffset(localClip.duration, targetSceneDurSec, input.slug, 0);
          const destBrollPath = resolve(workDir, 'cuenca_broll_fallback_1.mp4');
          copyFileSync(localClip.path, destBrollPath);
          out.push({
            path: destBrollPath,
            startSec,
            durationSec: localClip.duration,
            tag: localClip.synthetic ? 'Imagen ilustrativa' : 'Imágenes de archivo',
          });
          console.log(
            `[Video B-Roll] Clip respaldo Cuenca (${localClip.duration}s, inicio ${startSec}s): ${localClip.tags}`
          );
        }
      } catch (err) {
        console.warn('[Video B-Roll] Omitido respaldo local Cuenca:', (err as Error).message);
      }
    }

    if (recordedClips.length > 0) {
      recordUsedBrollClips(input.repoRoot, recordedClips);
    }
    return out;
  };

  const outMp4Path = resolve(videosDir, `${input.slug}.mp4`);
  const videoEngine = resolveVideoEngine();
  if (videoEngine === 'remotion' || videoEngine === 'editorial') {
    const dedupSources = Array.from(
      new Set(
        [
          input.primaryPhotoPath,
          input.secondaryPhotoPath,
          input.tertiaryPhotoPath,
          ...(input.extraPhotoPaths || []),
          photo1,
          photo2,
          photo3,
        ].filter((p): p is string => Boolean(p && existsSync(p) && !/clean_slot_|dark_canvas/i.test(p)))
      )
    ).slice(0, 6);
    const nonMapSources = dedupSources.filter((p) => !/(?:-map-9x16\.jpg|-map\.webp)$/i.test(p));
    const mapSources = dedupSources.filter((p) => /(?:-map-9x16\.jpg|-map\.webp)$/i.test(p));
    // Priorizar o generar bajo demanda el mapa vertical 9:16 nativo (1240x2200) para evitar reescalar mapas web 16:9
    const candidateVideoMap9x16 = resolve(input.repoRoot, 'apps/pipeline/out/tmp-visuals', `${input.slug}-map-9x16.jpg`);
    const hasMapContext = mapSources.length > 0 || Boolean(input.mapImagePath);
    const mapLocationQuery = (input.locationLabel || displayLocation || '').trim();
    const hasFiniteMapCoords =
      typeof input.mapLat === 'number' &&
      Number.isFinite(input.mapLat) &&
      typeof input.mapLon === 'number' &&
      Number.isFinite(input.mapLon);
    if (!existsSync(candidateVideoMap9x16) && hasMapContext && (mapLocationQuery.length >= 3 || hasFiniteMapCoords)) {
      try {
        await generateCuencaOsmMap({
          locationQuery: mapLocationQuery || input.zone || 'Cuenca',
          slug: input.slug,
          webPublicDir: resolve(input.repoRoot, 'apps/web/public'),
          repoRoot: input.repoRoot,
          style: 'satellite',
          lat: input.mapLat,
          lon: input.mapLon,
          labelOverride: input.locationLabel || displayLocation,
          videoOnly: true,
        });
      } catch (err) {
        console.warn('[Video Mapa] No se pudo generar mapa 9:16 nativo bajo demanda:', (err as Error).message);
      }
    }

    const resolvedDedupSources = existsSync(candidateVideoMap9x16)
      ? Array.from(
          new Set(
            dedupSources.map((src) => (/-map\.webp$/i.test(src) ? candidateVideoMap9x16 : src))
          )
        )
      : dedupSources;
    const resolvedNonMapSources = resolvedDedupSources.filter((p) => !/(?:-map-9x16\.jpg|-map\.webp)$/i.test(p));
    const resolvedMapSources = resolvedDedupSources.filter((p) => /(?:-map-9x16\.jpg|-map\.webp)$/i.test(p));
    // En notas no-suceso con fotos reales, abrir con portada + fotos y dejar el mapa híbrido después para que la escena 2 use B-roll en movimiento como en PR #53.
    const rawRealPhotos = !input.safeIncidentMode && resolvedNonMapSources.length >= 2 && resolvedMapSources.length > 0
      ? [resolvedNonMapSources[0]!, ...resolvedNonMapSources.slice(1), ...resolvedMapSources]
      : resolvedDedupSources;
    const chosenSources = rawRealPhotos.length > 0 ? rawRealPhotos : [photo1];
    const scenePhotos: string[] = [];
    for (let idx = 0; idx < chosenSources.length; idx++) {
      const srcPath = chosenSources[idx]!;
      const isMapSource = /(?:-map-9x16\.jpg|-map\.webp)$/i.test(srcPath);
      const dstPath = resolve(
        workDir,
        isMapSource && idx > 0 ? `remotion_scene_map_${idx}.jpg` : `remotion_scene_${idx}.jpg`
      );
      const cropHeader =
        Boolean(input.safeIncidentMode) || isMapSource;
      await prepareSceneImageForRemotion({
        sourcePath: srcPath,
        outPath: dstPath,
        cropTopMapHeader: cropHeader,
      });
      scenePhotos.push(dstPath);
    }

    // Asegurar inclusión del mapa híbrido HD cuando existe y aún no está en las escenas del video
    const explicitMapSrc =
      existsSync(candidateVideoMap9x16)
        ? candidateVideoMap9x16
        : input.mapImagePath && existsSync(input.mapImagePath)
          ? input.mapImagePath
          : undefined;
    const alreadyHasMapInChosen = chosenSources.some((p) => /(?:-map-9x16\.jpg|-map\.webp)$/i.test(p));
    if (explicitMapSrc && !alreadyHasMapInChosen && scenePhotos.length < 6) {
      try {
        const mapSceneDst = resolve(workDir, 'remotion_scene_map.jpg');
        await prepareSceneImageForRemotion({
          sourcePath: explicitMapSrc,
          outPath: mapSceneDst,
          cropTopMapHeader: true,
        });
        scenePhotos.splice(Math.min(2, scenePhotos.length), 0, mapSceneDst);
      } catch (err) {
        console.warn('[Video Mapa] Omitida escena de mapa sectorial:', (err as Error).message);
      }
    }

    // Escena independiente de escenografía rotativa entre stickman-v3 (3 pasos), ai-diorama y tactical-dossier
    // para evitar monotonía visual, respetando siempre el mapa HD limpio sin superposiciones encima.
    const editorialBackdropPhoto = scenePhotos[0] || nonMapSources[0] || chosenSources[0] || photo1;
    const diagramArchetype = classifyIncidentDiagramArchetype(
      input.title,
      `${input.hook} ${input.narration.slice(0, 260)}`
    );
    const cleanKeyPointCount = input.keyPoints.filter((k) => k.trim().length >= 10).length;
    let factsCardAlreadyAdded = false;

    if (diagramArchetype && scenePhotos.length < 6) {
      const recentStyles = readRecentScenographyStyles();
      // Escenas en tinta siempre: varían según los datos de cada nota, no gastan créditos y no dependen del azar.
      // La rotación anterior (diorama y dossier) queda disponible con VIDEO_ROTAR_ESCENAS=true.
      const chosenStyle: IncidentScenographyStyle =
        process.env.VIDEO_ROTAR_ESCENAS === 'true'
          ? selectIncidentScenographyStyle({
              slug: input.slug,
              archetype: diagramArchetype,
              hasAiImageProvider: hasConfiguredAiImageProvider(),
              keyPointCount: cleanKeyPointCount,
              recentStyles,
            })
          : 'stickman-v3';
      console.log(
        `[Video Escenografía] Estilo seleccionado: ${chosenStyle} (archetype=${diagramArchetype}, slug=${input.slug})`
      );
      let scenographyApplied: IncidentScenographyStyle | null = null;

      if (chosenStyle === 'ai-diorama') {
        const dioramaPath = resolve(workDir, 'incident_diagram_diorama.jpg');
        const dioramaOk = await generateIncidentEditorialIllustration({
          outPath: dioramaPath,
          slug: input.slug,
          archetype: diagramArchetype,
          title: input.title,
          locationLabel: input.locationLabel || displayLocation,
          dioramaStyle: selectIncidentDioramaArtStyle(input.slug, diagramArchetype),
          summaryLine: input.keyPoints[0],
          logoPath: existsSync(logoPath) ? logoPath : undefined,
          fonts,
        }).catch(() => false);
        if (dioramaOk) {
          scenePhotos.splice(Math.min(1, scenePhotos.length), 0, dioramaPath);
          scenographyApplied = 'ai-diorama';
        }
      } else if (chosenStyle === 'tactical-dossier' && cleanKeyPointCount >= 2) {
        const dossierPath = resolve(workDir, 'editorial_facts_card.jpg');
        const dossierOk = await renderEditorialFactsInfogramScene({
          outPath: dossierPath,
          badge: input.badge,
          title: input.title,
          locationLabel: input.locationLabel || displayLocation,
          keyPoints: input.keyPoints,
          isUrgent: Boolean(input.safeIncidentMode),
          variant: 'tactical-dossier',
          backgroundPhotoPath: editorialBackdropPhoto,
          logoPath: existsSync(logoPath) ? logoPath : undefined,
          fonts,
        }).catch(() => false);
        if (dossierOk) {
          scenePhotos.splice(Math.min(1, scenePhotos.length), 0, dossierPath);
          factsCardAlreadyAdded = true;
          scenographyApplied = 'tactical-dossier';

          if (scenePhotos.length < 4) {
            const companionDiorama = resolve(workDir, 'incident_diagram_diorama.jpg');
            const companionOk = await generateIncidentEditorialIllustration({
              outPath: companionDiorama,
              slug: input.slug,
              archetype: diagramArchetype,
              title: input.title,
              locationLabel: input.locationLabel || displayLocation,
              dioramaStyle: selectIncidentDioramaArtStyle(input.slug, diagramArchetype),
              summaryLine: input.keyPoints[0],
              logoPath: existsSync(logoPath) ? logoPath : undefined,
              fonts,
            }).catch(() => false);
            if (companionOk) {
              scenePhotos.splice(Math.min(2, scenePhotos.length), 0, companionDiorama);
            } else {
              try {
                const summaryPath = resolve(workDir, 'incident_diagram_scene.jpg');
                await renderIncidentDiagramScene({
                  archetype: diagramArchetype,
                  title: input.title,
                  locationLabel: input.locationLabel || displayLocation,
                  keyPoints: input.keyPoints,
                  zone: input.zone,
                  backgroundPhotoPath: editorialBackdropPhoto,
                  activeStep: 1,
                  outPath: summaryPath,
                  fonts,
                });
                scenePhotos.splice(Math.min(2, scenePhotos.length), 0, summaryPath);
              } catch {
                // Dossier principal ya añadido; no bloquear si el refuerzo secundario falla
              }
            }
          }
        }
      }

      if (!scenographyApplied) {
        try {
          if (scenePhotos.length < 4) {
            const step1Path = resolve(workDir, 'incident_diagram_step1.jpg');
            const step2Path = resolve(workDir, 'incident_diagram_step2.jpg');
            const step3Path = resolve(workDir, 'incident_diagram_step3.jpg');
            await renderIncidentDiagramScene({
              archetype: diagramArchetype,
              title: input.title,
              locationLabel: input.locationLabel || displayLocation,
              keyPoints: input.keyPoints,
              zone: input.zone,
              backgroundPhotoPath: editorialBackdropPhoto,
              activeStep: 1,
              outPath: step1Path,
              fonts,
            });
            await renderIncidentDiagramScene({
              archetype: diagramArchetype,
              title: input.title,
              locationLabel: input.locationLabel || displayLocation,
              keyPoints: input.keyPoints,
              zone: input.zone,
              backgroundPhotoPath: editorialBackdropPhoto,
              activeStep: 2,
              outPath: step2Path,
              fonts,
            });
            await renderIncidentDiagramScene({
              archetype: diagramArchetype,
              title: input.title,
              locationLabel: input.locationLabel || displayLocation,
              keyPoints: input.keyPoints,
              zone: input.zone,
              backgroundPhotoPath: editorialBackdropPhoto,
              activeStep: 3,
              outPath: step3Path,
              fonts,
            });
            scenePhotos.splice(Math.min(1, scenePhotos.length), 0, step1Path, step2Path, step3Path);
          } else if (scenePhotos.length === 4) {
            const step2Path = resolve(workDir, 'incident_diagram_step2.jpg');
            const step3Path = resolve(workDir, 'incident_diagram_step3.jpg');
            await renderIncidentDiagramScene({
              archetype: diagramArchetype,
              title: input.title,
              locationLabel: input.locationLabel || displayLocation,
              keyPoints: input.keyPoints,
              zone: input.zone,
              backgroundPhotoPath: editorialBackdropPhoto,
              activeStep: 2,
              outPath: step2Path,
              fonts,
            });
            await renderIncidentDiagramScene({
              archetype: diagramArchetype,
              title: input.title,
              locationLabel: input.locationLabel || displayLocation,
              keyPoints: input.keyPoints,
              zone: input.zone,
              backgroundPhotoPath: editorialBackdropPhoto,
              activeStep: 3,
              outPath: step3Path,
              fonts,
            });
            scenePhotos.splice(Math.min(1, scenePhotos.length), 0, step2Path, step3Path);
          } else {
            const diagramPath = resolve(workDir, 'incident_diagram_scene.jpg');
            await renderIncidentDiagramScene({
              archetype: diagramArchetype,
              title: input.title,
              locationLabel: input.locationLabel || displayLocation,
              keyPoints: input.keyPoints,
              zone: input.zone,
              backgroundPhotoPath: editorialBackdropPhoto,
              activeStep: 1,
              outPath: diagramPath,
              fonts,
            });
            scenePhotos.splice(Math.min(1, scenePhotos.length), 0, diagramPath);
          }
          scenographyApplied = 'stickman-v3';
        } catch (err) {
          console.warn('[Video Diagrama] Error en storyboard stickman; intentando respaldo IA:', (err as Error).message);
          const fallbackPath = resolve(workDir, 'incident_diagram_scene.jpg');
          const aiFallbackOk = await generateIncidentEditorialIllustration({
            outPath: fallbackPath,
            slug: input.slug,
            archetype: diagramArchetype,
            title: input.title,
            locationLabel: input.locationLabel || displayLocation,
            dioramaStyle: selectIncidentDioramaArtStyle(input.slug, diagramArchetype),
            summaryLine: input.keyPoints[0],
            logoPath: existsSync(logoPath) ? logoPath : undefined,
            fonts,
          }).catch(() => false);
          if (aiFallbackOk) {
            scenePhotos.splice(Math.min(1, scenePhotos.length), 0, fallbackPath);
            scenographyApplied = 'ai-diorama';
          }
        }
      }

      if (scenographyApplied) {
        recordScenographyStyle(scenographyApplied);
      }
    }

    // Escena infográfica editorial independiente: sucesos, pocas fotos reales o notas con cifras concretas
    const needFactsInfogram = shouldRenderDataFactsScene({
      safeIncidentMode: input.safeIncidentMode,
      nonMapSourceCount: nonMapSources.length,
      title: input.title,
      keyPoints: input.keyPoints,
      factBox: input.factBox,
    });
    if (!factsCardAlreadyAdded && needFactsInfogram && scenePhotos.length < 6 && cleanKeyPointCount >= 2) {
      try {
        const factsCardPath = resolve(workDir, 'editorial_facts_card.jpg');
        const factsOk = await renderDatosTinta({
          outPath: factsCardPath,
          etiqueta: `CLAVES · ${(input.locationLabel || displayLocation).toUpperCase()}`,
          datos: input.keyPoints,
          fonts,
        });
        if (factsOk) {
          scenePhotos.splice(Math.min(scenePhotos.length, 3), 0, factsCardPath);
        }
      } catch (err) {
        console.warn('[Video Infograma] Omitida tarjeta de datos clave:', (err as Error).message);
      }
    }

    const totalEditorialDuration = Math.max(8, Number((outroStart + outroDuration + 0.5).toFixed(2)));
    const brollClips = await resolveThematicBrollClips(Math.max(4.5, totalEditorialDuration / 5));
    const mixedAudioPath = resolve(workDir, 'remotion-audio.mp3');
    mixVoiceAndBedToMp3({
      voicePath: combinedVoiceFile,
      musicBedPath,
      totalDurationSec: totalEditorialDuration,
      outAudioPath: mixedAudioPath,
      audioConfig: beatPlan.audio,
    });

    const placeMapPath =
      diagramArchetype && explicitMapSrc && esLugarPreciso(input.locationLabel)
        ? await prepareSceneImageForRemotion({
            sourcePath: explicitMapSrc,
            outPath: resolve(workDir, 'remotion_scene_map_lugar.jpg'),
            cropTopMapHeader: true,
          }).catch(() => undefined)
        : undefined;

    // Control final sin intervención humana: una pantalla oscura y vacía nunca llega al video.
    for (const foto of scenePhotos) {
      if (await esFondoOscuroVacio(foto)) {
        console.warn(`[Video Control] Fondo oscuro sin contenido reemplazado por paisaje en tinta: ${basename(foto)}`);
        await generateCleanEditorialBackdrop({ outPath: foto, category: input.categoryLabel, width: 1080, height: 1920, variant: 'studio' });
      }
    }

    const detectedEditorialMode: VideoEditorialMode =
      input.editorialMode === 'investigacion' ||
      /\b(?:investigaci[oó]n|expediente)\b/i.test(input.badge || '') ||
      /\b(?:dossier-aprobado-cholofino|unidad de investigaci[oó]n)\b/i.test(input.sourceName || '')
        ? 'investigacion'
        : 'standard';

    const reelProps = buildNewsReelProps({
      title: input.title,
      coverTitle: input.coverTitle,
      hook: input.hook,
      sourceName: input.sourceName,
      badge: input.badge,
      zone: input.zone,
      locationLabel: input.locationLabel || displayLocation,
      featuredPerson: input.featuredPerson,
      keyPoints: input.keyPoints,
      factBox: input.factBox,
      photoPaths: scenePhotos,
      brollClips,
      totalDurationSec: totalEditorialDuration,
      bodyNarration,
      outroNarration,
      bodyDurationSec: bodyDuration,
      outroStartSec: outroStart,
      outroDurationSec: outroDuration,
      bodyWordTimings: bodyWordTimings || undefined,
      mixedAudioPath,
      closingQuestion: closingQuestionText,
      ...(existsSync(logoPath) ? { logoPath } : {}),
      ...(placeMapPath ? { placeMapPath } : {}),
      ...(detectedEditorialMode === 'investigacion' ? { editorialMode: 'investigacion' } : {}),
      ...(input.investigationCards ? { investigationCards: input.investigationCards } : {}),
    });

    // Los dibujos se animan cuando ya se sabe cuánto dura cada escena; si algo falla queda la versión fija.
    if (diagramArchetype) {
      for (const scene of reelProps.scenes) {
        const paso = scene.videoPath ? null : scene.imagePath.match(/incident_diagram_(?:step([123])|scene)\.jpg$/);
        if (!paso) continue;
        const clipPath = scene.imagePath.replace(/\.jpg$/, '.mp4');
        try {
          scene.videoDurationSec = await renderIncidentDiagramClip({
            archetype: diagramArchetype,
            title: input.title,
            locationLabel: input.locationLabel || displayLocation,
            keyPoints: input.keyPoints,
            activeStep: Number(paso[1] || 1) as 1 | 2 | 3,
            durationSec: scene.durationSec + 0.8,
            outPath: clipPath,
            fonts,
          });
          scene.videoPath = clipPath;
          scene.videoStartSec = 0;
        } catch (err) {
          console.warn('[Video Dibujo] Se usa la escena fija:', (err as Error).message);
        }
      }
    }

    const renderizar = () =>
      videoEngine === 'remotion'
        ? renderNewsReelViaRemotion({
            repoRoot: input.repoRoot,
            props: reelProps,
            outMp4Path,
          })
        : renderNewsReelEditorialLite({
            props: reelProps,
            workDir,
            outMp4Path,
            fonts,
          });
    const renderRes = await renderizar();

    // El motor revisa su propio video y lo corrige sin esperar a nadie. Si ni así queda bien, no se publica:
    // quien llama sigue con la nota y sus fotos.
    let qaStatus: VideoGenerateResult['qaStatus'] = 'passed';
    let fallas = revisarReel(outMp4Path, outroStart);
    if (fallas.length > 0) {
      const paisaje = resolve(workDir, 'control_paisaje.jpg');
      await generateCleanEditorialBackdrop({ outPath: paisaje, category: input.categoryLabel, width: 1080, height: 1920, variant: 'studio' });
      let inicio = 0;
      for (const scene of reelProps.scenes) {
        const fin = inicio + scene.durationSec;
        const desde = inicio;
        if (fallas.some((f) => f.segundo >= desde - 0.5 && f.segundo < fin)) {
          scene.imagePath = paisaje;
          delete scene.videoPath;
          delete scene.videoTag;
        }
        inicio = fin;
      }
      console.warn(`[Video Control] Se corrige y se vuelve a armar: ${fallas.map((f) => `${f.tipo} en ${f.segundo}s`).join(', ')}`);
      await renderizar();
      fallas = revisarReel(outMp4Path, outroStart);
      if (fallas.length > 0) {
        rmSync(outMp4Path, { force: true });
        throw new Error(`El video no pasó la revisión automática (${fallas.map((f) => f.tipo).join(', ')})`);
      }
      qaStatus = 'repaired';
    }
    console.log(`[Video Control] Revisión automática: ${qaStatus === 'repaired' ? 'corregido y aprobado' : 'aprobado'}`);
    const engineLabel = videoEngine === 'remotion' ? 'Remotion' : 'Editorial-Lite';
    console.log(
      `[${engineLabel}] Render listo en ${(renderRes.renderMs / 1000).toFixed(1)}s: ${outMp4Path}`
    );

    try {
      rmSync(workDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 80 });
    } catch {
      // Mejor esfuerzo limpiando archivos temporales
    }

    const editorialTotalScenes = Math.max(4, scenePhotos.length + brollClips.length);
    return {
      videoAbsolutePath: outMp4Path,
      durationSeconds: totalEditorialDuration,
      voice: usedVoiceLabel,
      qaStatus,
      qaNote: `${videoEngine === 'remotion' ? 'remotion' : 'editorial-lite'} render ${(renderRes.renderMs / 1000).toFixed(1)}s`,
      brollRealRatio: computeBrollRealRatio(brollClips.length, editorialTotalScenes),
      brollRealClips: brollClips.length,
      brollTotalScenes: editorialTotalScenes,
    };
  }

  const brollFiles = (await resolveThematicBrollClips(4.5)).map((c) => basename(c.path));

  const backdropDataCards: Array<{ eyebrow: string; headline: string }> = [
    ...(input.keyPoints.slice(2).map((kp, idx) => ({
      eyebrow: `CLAVE ${idx + 3} · ${displayLocation}`,
      headline: kp,
    }))),
    ...((input.factBox || []).slice(2).map((f) => ({
      eyebrow: f.label,
      headline: f.value,
    }))),
    ...(input.keyPoints.slice(1, 2).map((kp) => ({
      eyebrow: `${input.badge} · ${displayLocation}`,
      headline: kp,
    }))),
  ];
  let backdropCardCursor = 0;

  const beatBgFiles: string[] = [];
  const beatOverlayFiles: string[] = [];
  let brollCursor = 0;
  let mapBeatShown = false;

  for (let i = 0; i < beatPlan.beats.length; i++) {
    const b = beatPlan.beats[i];
    const isBrollBeat = Boolean(
      brollCursor < brollFiles.length &&
        i >= 2 &&
        (b.kind === 'photo-clean' || b.kind === 'photo-detail')
    );
    const chosenBroll = isBrollBeat ? brollFiles[brollCursor++] : undefined;
    const bgName = chosenBroll || `beat_bg_${i}.jpg`;
    const ovName = `beat_ov_${i}.png`;
    const bgPath = resolve(workDir, bgName);
    const ovPath = resolve(workDir, ovName);

    if (b.kind === 'kinetic-title' || b.kind === 'kinetic-stat' || b.kind === 'kinetic-context') {
      const kineticSrc = pickPhotoForBeat(b.sourcePhotoSlot);
      let hasTranslucentBg = false;
      if (kineticSrc && existsSync(kineticSrc)) {
        try {
          const stripMapHeader =
            Boolean(input.safeIncidentMode) || /(?:-map-9x16\.jpg|-map\.webp)$/i.test(kineticSrc);
          await (await cropTopMapHeaderIfNeeded(kineticSrc, stripMapHeader))
            .resize(1080, 1920, { fit: 'cover', position: 'centre' })
            .blur(18)
            .modulate({ brightness: 0.28, saturation: 0.9 })
            .jpeg({ quality: 84 })
            .toFile(bgPath);
          hasTranslucentBg = true;
        } catch {
          copyFileSync(darkCanvasPath, bgPath);
        }
      } else {
        copyFileSync(darkCanvasPath, bgPath);
      }

      if (b.kind === 'kinetic-title') {
        await renderKineticTitleCardPng({
          outPath: ovPath,
          titleLines,
          tagText: cornerHookTag,
          cornerTag: cornerHookTag,
          entityTag: entityBadge,
          translucentBackdrop: hasTranslucentBg,
          logoSmallUri,
          tpl,
          style: beatPlan.style,
          fonts,
        });
      } else if (b.kind === 'kinetic-stat') {
        await renderKineticStatCardPng({
          outPath: ovPath,
          eyebrow: highlight.eyebrow,
          bigValue: highlight.bigValue,
          subLine: highlight.subLine,
          cornerTag: displayLocation,
          translucentBackdrop: hasTranslucentBg,
          logoSmallUri,
          tpl,
          fonts,
        });
      } else {
        await renderKineticStatCardPng({
          outPath: ovPath,
          eyebrow: highlight.contextEyebrow,
          bigValue: displayLocation,
          subLine: highlight.contextHeadline,
          cornerTag: displayLocation,
          translucentBackdrop: hasTranslucentBg,
          logoSmallUri,
          tpl,
          fonts,
        });
      }
    } else if (b.kind === 'photo-outro') {
      await sharp(photo4)
        .resize(1240, 1920, { fit: 'cover', position: 'attention' })
        .blur(16)
        .modulate({ brightness: 0.28, saturation: 0.85 })
        .jpeg({ quality: 86 })
        .toFile(bgPath);

      await renderSatoriPng(
        {
          type: 'div',
          props: {
            style: {
              width: '1080px',
              height: '1920px',
              display: 'flex',
              flexDirection: 'column',
              fontFamily: 'Outfit',
              background:
                'linear-gradient(180deg, rgba(4,6,10,0.68) 0%, rgba(4,6,10,0.52) 50%, rgba(4,6,10,0.92) 100%)',
            },
            children: [
              {
                type: 'div',
                props: {
                  style: {
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'center',
                    alignItems: 'center',
                    gap: '54px',
                    width: '968px',
                    height: '1500px',
                    marginTop: '72px',
                    marginLeft: '56px',
                  },
                  children: [
                    {
                      type: 'div',
                      props: {
                        style: {
                          width: '140px',
                          height: '8px',
                          borderRadius: '6px',
                          backgroundColor: '#FBBF24',
                        },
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
                                fontSize: '70px',
                                fontWeight: 700,
                                color: '#FFFFFF',
                                letterSpacing: '0.03em',
                              },
                              children: 'Cholofino Noticias',
                            },
                          },
                          {
                            type: 'div',
                            props: {
                              style: {
                                fontSize: '24px',
                                fontWeight: 700,
                                color: '#FBBF24',
                                letterSpacing: '0.16em',
                                textTransform: 'uppercase',
                              },
                              children:
                                displayLocation === 'CUENCA' || displayLocation === 'AZUAY'
                                  ? 'CUENCA · AZUAY · ECUADOR'
                                  : `${displayLocation} · AUSTRO · ECUADOR`,
                            },
                          },
                        ],
                      },
                    },
                    {
                      type: 'div',
                      props: {
                        style: {
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          gap: '18px',
                        },
                        children: [
                          {
                            type: 'div',
                            props: {
                              style: {
                                display: 'flex',
                                justifyContent: 'center',
                                backgroundColor: 'rgba(20, 19, 17, 0.88)',
                                border: `2px solid ${tpl.accent}`,
                                color: '#FDE68A',
                                padding: '16px 26px',
                                borderRadius: '14px',
                                fontSize: '24px',
                                fontWeight: 700,
                                textAlign: 'center',
                                maxWidth: '900px',
                              },
                              children: cleanSatoriText(closingQuestionText),
                            },
                          },
                          {
                            type: 'div',
                            props: {
                              style: {
                                display: 'flex',
                                justifyContent: 'center',
                                backgroundColor: tpl.primary,
                                color: '#FFFFFF',
                                padding: '18px 30px',
                                borderRadius: '14px',
                                fontSize: '22px',
                                fontWeight: 700,
                                letterSpacing: '0.05em',
                                textTransform: 'uppercase',
                              },
                              children: 'MÁS NOTICIAS EN NUESTRA PÁGINA WEB',
                            },
                          },
                        ],
                      },
                    },
                  ],
                },
              },
            ],
          },
        },
        ovPath,
        fonts
      );
    } else {
      let centerDataCard: { eyebrow: string; headline: string } | undefined;
      if (!isBrollBeat) {
        let srcPhoto = pickPhotoForBeat(b.sourcePhotoSlot);
        const srcIsMap = /(?:-map-9x16\.jpg|-map\.webp)$/i.test(srcPhoto);
        if (srcIsMap && mapBeatShown) {
          const nonMapAlt = [photo1, photo2, photo3, photo4].find(
            (cand) => existsSync(cand) && !/(?:-map-9x16\.jpg|-map\.webp)$/i.test(cand)
          );
          if (nonMapAlt) {
            srcPhoto = nonMapAlt;
          } else {
            await generateCleanEditorialBackdrop({
              outPath: bgPath,
              category: input.categoryLabel,
              width: 1080,
              height: 1920,
              variant: 'radar',
            });
            srcPhoto = '';
          }
        } else if (srcIsMap) {
          mapBeatShown = true;
        }

        if (srcPhoto) {
          const isPan = b.motion === 'pan-left' || b.motion === 'pan-right';
          const w = isPan ? 1240 : 1080;
          const h = 1920;
          const stripTopMapHeader =
            Boolean(input.safeIncidentMode) || /(?:-map-9x16\.jpg|-map\.webp)$/i.test(srcPhoto);
          const focusPos = stripTopMapHeader
            ? 'centre'
            : input.featuredPerson && b.sourcePhotoSlot === 1
              ? 'centre'
              : b.kind === 'photo-detail'
                ? 'entropy'
                : 'attention';

          const pipeline = (await cropTopMapHeaderIfNeeded(srcPhoto, stripTopMapHeader)).resize(
            w,
            h,
            { fit: 'cover', position: focusPos }
          );
          await pipeline.jpeg({ quality: 88 }).toFile(bgPath);
        } else if (backdropDataCards.length > 0) {
          centerDataCard = backdropDataCards[backdropCardCursor % backdropDataCards.length];
          backdropCardCursor += 1;
        }
      }

      const lowerEntityOrZone =
        b.kind === 'photo-clean' && i <= 2
          ? entityBadge || `Cholofino.com · ${cleanSatoriText(input.zone)}`
          : entityBadge;

      await renderPhotoCleanOverlayPng({
        outPath: ovPath,
        logoSmallUri,
        cornerTag: i === 0 ? cornerHookTag : displayLocation,
        lowerTag: lowerEntityOrZone,
        headlineLines: b.kind === 'photo-hook' ? titleLines : undefined,
        centerDataCard,
        tpl,
        fonts,
      });
    }

    beatBgFiles.push(bgName);
    beatOverlayFiles.push(ovName);
  }

  let coverBackdropDataUri: string | undefined;
  if (!input.primaryIsTextPlate && existsSync(photo1)) {
    try {
      const stripCovMap =
        Boolean(input.safeIncidentMode) || /(?:-map-9x16\.jpg|-map\.webp)$/i.test(photo1);
      const covBuf = await (await cropTopMapHeaderIfNeeded(photo1, stripCovMap))
        .resize(1080, 1920, { fit: 'cover', position: stripCovMap || input.featuredPerson ? 'centre' : 'attention' })
        .blur(2.0)
        .modulate({ brightness: 0.68, saturation: 1.08 })
        .jpeg({ quality: 78 })
        .toBuffer();
      coverBackdropDataUri = `data:image/jpeg;base64,${covBuf.toString('base64')}`;
    } catch {
      coverBackdropDataUri = undefined;
    }
  }

  const coverFlashName = 'cover_flash.png';
  await renderSafeZoneCoverOverlayPng({
    outPath: resolve(workDir, coverFlashName),
    coverTitle: coverTitleText,
    tagText: coverBadgeTag,
    entityTag: entityBadge,
    coverBackdropDataUri,
    tpl,
    fonts,
  });

  const progressPath = resolve(workDir, 'progress.png');
  await renderProgressBarPng(progressPath, tpl.rgb);

  composeDynamicBeatsMp4({
    workDir,
    outMp4Path,
    plan: beatPlan,
    beatBgFiles,
    beatOverlayFiles,
    musicBedPath,
    coverFlashOverlayFile: coverFlashName,
  });

  let qaStatus: VideoGenerateResult['qaStatus'] = 'skipped';
  let qaNote: string | undefined;

  if (
    input.enableVideoVisualQa !== false &&
    (process.env.GEMINI_API_KEY?.trim() || hasCloudflareVisionConfig())
  ) {
    const qa = await auditRenderedVideoContactSheet({
      mp4Path: outMp4Path,
      beats: beatPlan.beats,
      title: input.title,
      category: input.categoryLabel,
      zone: input.zone,
      safeIncidentMode: input.safeIncidentMode,
      workDir,
    });

    if (qa.skipped) {
      qaStatus = 'skipped';
      qaNote = qa.reason;
    } else if (qa.ok) {
      qaStatus = 'passed';
      console.log(`[VideoQA] Auditoría visual aprobada (${qa.model || 'gemini'}) para ${input.slug}`);
    } else {
      console.warn(
        `[VideoQA] Defecto visual detectado (${qa.defect || 'UNKNOWN'}): ${qa.reason}. Ejecutando auto-reparación autónoma...`
      );

      if (qa.defect === 'BAD_CROP') {
        for (let i = 0; i < beatPlan.beats.length; i++) {
          const b = beatPlan.beats[i];
          if (b.kind !== 'photo-hook' && b.kind !== 'photo-clean' && b.kind !== 'photo-detail') {
            continue;
          }
          const isPan = b.motion === 'pan-left' || b.motion === 'pan-right';
          const w = isPan ? 1240 : 1080;
          const h = 1920;
          const srcPhoto = pickPhotoForBeat(b.sourcePhotoSlot);
          const stripTopMapHeader =
            Boolean(input.safeIncidentMode) || /(?:-map-9x16\.jpg|-map\.webp)$/i.test(srcPhoto);
          const repairedBgName = `beat_bg_repair_${i}.jpg`;
          const repairedBgPath = resolve(workDir, repairedBgName);
          let pipe = (await cropTopMapHeaderIfNeeded(srcPhoto, stripTopMapHeader)).resize(
            w,
            h,
            { fit: 'cover', position: 'centre' }
          );
          if (b.noirOpening) {
            pipe = pipe.grayscale().modulate({ brightness: 0.92 }).linear(1.18, -14);
          }
          await pipe.jpeg({ quality: 88 }).toFile(repairedBgPath);
          beatBgFiles[i] = repairedBgName;
        }
      } else {
        const rep1 = resolve(workDir, 'repair_studio.jpg');
        const rep2 = resolve(workDir, 'repair_radar.jpg');
        const rep3 = resolve(workDir, 'repair_grid.jpg');
        await Promise.all([
          generateCleanEditorialBackdrop({
            outPath: rep1,
            category: input.categoryLabel,
            width: 1240,
            height: 1920,
            variant: 'studio',
          }),
          generateCleanEditorialBackdrop({
            outPath: rep2,
            category: input.categoryLabel,
            width: 1240,
            height: 1920,
            variant: 'radar',
          }),
          generateCleanEditorialBackdrop({
            outPath: rep3,
            category: input.categoryLabel,
            width: 1240,
            height: 1920,
            variant: 'grid',
          }),
        ]);
        const cleanPool = [rep1, rep2, rep3];
        let repairCardCursor = 0;
        const fallbackCardPool =
          backdropDataCards.length > 0
            ? backdropDataCards
            : [{ eyebrow: `${input.badge} · ${displayLocation}`, headline: input.title }];
        for (let i = 0; i < beatPlan.beats.length; i++) {
          const b = beatPlan.beats[i];
          if (
            b.kind !== 'photo-hook' &&
            b.kind !== 'photo-clean' &&
            b.kind !== 'photo-detail' &&
            b.kind !== 'photo-outro'
          ) {
            continue;
          }
          const origSrc = pickPhotoForBeat(b.sourcePhotoSlot);
          const isCleanLocalMapBeat =
            !(/\.(mp4|mov|mkv|webm)$/i.test(beatBgFiles[i])) &&
            (/(?:-map-9x16\.jpg|-map\.webp)$/i.test(origSrc) ||
              (Boolean(input.safeIncidentMode) && /-sec\.webp$/i.test(origSrc)));
          if (isCleanLocalMapBeat && b.kind !== 'photo-outro') {
            continue;
          }

          const chosenClean = cleanPool[(b.sourcePhotoSlot - 1) % cleanPool.length] || rep1;
          const repairedBgName = `beat_bg_repair_${i}.jpg`;
          const repairedBgPath = resolve(workDir, repairedBgName);
          if (b.kind === 'photo-outro') {
            await sharp(chosenClean)
              .resize(1240, 1920, { fit: 'cover', position: 'centre' })
              .blur(16)
              .modulate({ brightness: 0.28, saturation: 0.85 })
              .jpeg({ quality: 86 })
              .toFile(repairedBgPath);
          } else {
            const isPan = b.motion === 'pan-left' || b.motion === 'pan-right';
            const w = isPan ? 1240 : 1080;
            let pipe = sharp(chosenClean).resize(w, 1920, { fit: 'cover', position: 'centre' });
            if (b.noirOpening) {
              pipe = pipe.grayscale().modulate({ brightness: 0.92 }).linear(1.18, -14);
            }
            await pipe.jpeg({ quality: 88 }).toFile(repairedBgPath);

            const repairedCard = fallbackCardPool[repairCardCursor % fallbackCardPool.length];
            repairCardCursor += 1;
            const ovPath = resolve(workDir, beatOverlayFiles[i]);
            await renderPhotoCleanOverlayPng({
              outPath: ovPath,
              logoSmallUri,
              cornerTag: i === 0 ? `${input.badge} · ${displayLocation}` : displayLocation,
              lowerTag:
                entityBadge || `Cholofino.com · ${cleanSatoriText(input.zone)}`,
              centerDataCard: repairedCard,
              tpl,
              fonts,
            });
          }
          beatBgFiles[i] = repairedBgName;
        }

        await renderSafeZoneCoverOverlayPng({
          outPath: resolve(workDir, coverFlashName),
          coverTitle: coverTitleText,
          tagText: `${input.badge} · ${displayLocation}`,
          entityTag: entityBadge,
          tpl,
          fonts,
        });
      }

      composeDynamicBeatsMp4({
        workDir,
        outMp4Path,
        plan: beatPlan,
        beatBgFiles,
        beatOverlayFiles,
        musicBedPath,
        coverFlashOverlayFile: coverFlashName,
      });

      const recheck = await auditRenderedVideoContactSheet({
        mp4Path: outMp4Path,
        beats: beatPlan.beats,
        title: input.title,
        category: input.categoryLabel,
        zone: input.zone,
        safeIncidentMode: input.safeIncidentMode,
        workDir,
      });
      qaStatus = recheck.ok ? 'repaired' : 'failed';
      qaNote = recheck.ok ? qa.reason : recheck.reason;
      console.log(`[VideoQA] Resultado tras auto-reparación (${qaStatus}): ${qaNote || 'OK'}`);
    }
  }

  try {
    rmSync(workDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 80 });
  } catch {
    // Mejor esfuerzo limpiando archivos temporales de video en Windows/CI
  }

  return {
    videoAbsolutePath: outMp4Path,
    durationSeconds: beatPlan.totalDuration,
    voice: usedVoiceLabel,
    qaStatus,
    ...(qaNote ? { qaNote } : {}),
    brollRealRatio: computeBrollRealRatio(brollFiles.length, 4),
    brollRealClips: brollFiles.length,
    brollTotalScenes: 4,
  };
}

function truncateAtSentenceBoundary(text: string, maxChars: number): string {
  const clean = cleanNarrationForTts(text);
  if (clean.length <= maxChars) return clean;
  const slice = clean.slice(0, maxChars);
  const lastStop = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('! '), slice.lastIndexOf('? '));
  if (lastStop > maxChars * 0.55) {
    return slice.slice(0, lastStop + 1).trim();
  }
  return `${slice.replace(/\s+\S*$/, '').trim()}.`;
}

export async function generateArticleAudioMp3(input: {
  repoRoot: string;
  webPublicDir: string;
  slug: string;
  title: string;
  summary: string;
  bodyText: string;
  categoryLabel?: string;
  badge?: string;
  safeIncidentMode?: boolean;
  voice?: string;
}): Promise<{ audioRelativePath: string; audioAbsolutePath: string; voiceUsed: string }> {
  const audioDir = resolve(input.webPublicDir, 'audio/news');
  if (!existsSync(audioDir)) mkdirSync(audioDir, { recursive: true });

  const workDir = resolve(input.repoRoot, 'apps/pipeline/out/tmp-audio', input.slug);
  if (existsSync(workDir)) rmSync(workDir, { recursive: true, force: true });
  mkdirSync(workDir, { recursive: true });

  const baseBody = truncateAtSentenceBoundary(
    `${input.title}. ${input.summary}. ${input.bodyText}`,
    4800
  );
  const script = `${baseBody} Más detalles en cholofino.com.`.replace(/\.\s*\./g, '.');
  const voice = input.voice?.trim() || process.env.TTS_VOICE?.trim() || 'es-EC-LuisNeural';
  const outMp3Path = resolve(audioDir, `${input.slug}.mp3`);

  const rvcConfig = resolveRezeRvcConfig();
  const useRezeForArticle = shouldUseRezeVoiceForVideo({
    slug: input.slug,
    title: input.title,
    categoryLabel: input.categoryLabel || 'Actualidad',
    badge: input.badge,
    safeIncidentMode: input.safeIncidentMode,
    explicitVoice: input.voice,
    rvcConfig,
  });

  try {
    if (useRezeForArticle && rvcConfig) {
      const baseArticleFile = resolve(workDir, 'article-raw-base.mp3');
      const baseVoice = await synthesizeSpeechClip(
        script,
        VIDEO_VOICE_POOL[1].edgeVoice,
        workDir,
        'article',
        baseArticleFile,
        undefined,
        {
          preferredEngine: 'edge',
          skipEnhance: true,
          edgeRate: '+6%',
          timeoutMs: 110000,
        }
      );
      const rezeRaw = resolve(workDir, 'article-reze-raw.mp3');
      if (await convertSpeechWithRezeRvc({ inputAudioPath: baseArticleFile, outMp3Path: rezeRaw, config: rvcConfig })) {
        enhanceBroadcastVoiceMp3(rezeRaw, outMp3Path, 'reze', { trimSilences: true });
        return {
          audioRelativePath: `/audio/news/${input.slug}.mp3`,
          audioAbsolutePath: outMp3Path,
          voiceUsed: `reze-rvc+${baseVoice}`,
        };
      }
      enhanceBroadcastVoiceMp3(baseArticleFile, outMp3Path, 'broadcast', { trimSilences: true });
      return {
        audioRelativePath: `/audio/news/${input.slug}.mp3`,
        audioAbsolutePath: outMp3Path,
        voiceUsed: baseVoice,
      };
    }

    const voiceUsed = await synthesizeSpeechClip(script, voice, workDir, 'article', outMp3Path, undefined, {
      preferredEngine: 'edge',
      trimSilences: true,
      edgeRate: '+6%',
      timeoutMs: 110000,
    });
    return {
      audioRelativePath: `/audio/news/${input.slug}.mp3`,
      audioAbsolutePath: outMp3Path,
      voiceUsed,
    };
  } finally {
    try {
    rmSync(workDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 80 });
  } catch {
    // Mejor esfuerzo limpiando archivos temporales de video en Windows/CI
  }
  }
}
