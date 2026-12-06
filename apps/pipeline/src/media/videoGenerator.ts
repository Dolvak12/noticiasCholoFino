import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import satori from 'satori';
import { Resvg } from '@resvg/resvg-js';
import sharp from 'sharp';
import {
  buildAudioMixFilterGraph,
  buildTransitionSfxInputArgs,
  buildVideoDirectorPlan,
  type VideoDirectorPlan,
} from './videoDirector.js';

const require = createRequire(import.meta.url);
const __dirname = dirname(fileURLToPath(import.meta.url));
const PIPELINE_ROOT = resolve(__dirname, '../..');
const EDGE_TTS_SCRIPT_PATH = resolve(PIPELINE_ROOT, 'scripts/tts_edge.py');
const PIPER_SCRIPT_PATH = resolve(PIPELINE_ROOT, 'scripts/tts_piper.py');
const ASSETS_DIR = resolve(PIPELINE_ROOT, 'assets');
const CACHED_OUTRO_PATH = resolve(ASSETS_DIR, 'outro-cholofino.mp3');
export const NEWS_BED_PATH = resolve(ASSETS_DIR, 'news-bed.mp3');
export const PYTHON_BIN = process.platform === 'win32' ? 'python' : 'python3';

export const CHOLOFINO_OUTRO_TEXT =
  'Esto fue Cholofino Noticias Cuenca. Revisa los detalles en el primer comentario.';

export const CHOLOFINO_OUTRO_VARIANTS = [
  'Esto fue Cholofino Noticias Cuenca. Revisa los detalles en el primer comentario.',
  'Sigue las alertas de Cuenca y el Azuay en Cholofino Noticias. Enlace completo en comentarios.',
  'Cholofino Noticias: cobertura verificada de Cuenca y Ecuador. Lee la nota completa abajo.',
  'Mantente al día con Cholofino Noticias Cuenca. Toda la información en el enlace del comentario.',
] as const;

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
    cardBg: 'rgba(11, 17, 32, 0.78)',
    borderAccent: '#DC2626',
    topTag: 'ATENCION',
    scene2Title: 'Lo que debes saber hoy',
    scene3Label: 'PANORAMA LOCAL',
    transitions: ['slideleft', 'wipeleft', 'smoothleft'],
    rgb: { r: 220, g: 38, b: 38 },
  },
  'civic-data': {
    id: 'civic-data',
    primary: '#0EA5E9',
    accent: '#34D399',
    badgeBg: '#0369A1',
    badgeText: '#FFFFFF',
    cardBg: 'rgba(8, 22, 38, 0.80)',
    borderAccent: '#0EA5E9',
    topTag: 'SERVICIO CIUDADANO',
    scene2Title: 'Datos clave para planificar',
    scene3Label: 'IMPACTO EN TU SECTOR',
    transitions: ['smoothleft', 'fade', 'wiperight'],
    rgb: { r: 14, g: 165, b: 233 },
  },
  'editorial-gold': {
    id: 'editorial-gold',
    primary: '#D97706',
    accent: '#FDE68A',
    badgeBg: '#B45309',
    badgeText: '#FFFFFF',
    cardBg: 'rgba(18, 15, 28, 0.80)',
    borderAccent: '#F59E0B',
    topTag: 'CRONICA Y CIUDAD',
    scene2Title: 'Claves de la jornada',
    scene3Label: 'EN CONTEXTO',
    transitions: ['slideright', 'fadeblack', 'smoothup'],
    rgb: { r: 217, g: 119, b: 6 },
  },
  'national-desk': {
    id: 'national-desk',
    primary: '#2563EB',
    accent: '#FBBF24',
    badgeBg: '#1D4ED8',
    badgeText: '#FFFFFF',
    cardBg: 'rgba(9, 17, 36, 0.82)',
    borderAccent: '#3B82F6',
    topTag: 'REPORTE OFICIAL',
    scene2Title: 'Puntos confirmados',
    scene3Label: 'LO QUE CAMBIA HOY',
    transitions: ['wipeup', 'smoothright', 'fade'],
    rgb: { r: 37, g: 99, b: 235 },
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

  if (/\b(via|molleturo|giron|cajas|transito|tranvia|emov|carretera|puente)\b/.test(hay)) {
    return `Como viste el trafico o la via hoy en ${zone}? Te leemos`;
  }
  if (/\b(agua|etapa|luz|centrosur|paute|apagon|energia)\b/.test(hay)) {
    return `Tuviste novedades con el servicio en tu barrio de ${zone}? Comenta`;
  }
  if (/\b(futbol|deportivo|copa|liga|estadio|gol)\b/.test(hay)) {
    return `Cual es tu pronostico y opinion sobre este partido? Comenta abajo`;
  }
  if (/\b(seguridad|policia|ecu 911|operativo|delito)\b/.test(hay)) {
    return `Que zona de ${zone} requiere mayor atencion segun tu experiencia?`;
  }
  return `Como repercute esta noticia en tu sector de ${zone}? Comenta abajo`;
}

export interface VideoGenerateInput {
  repoRoot: string;
  webPublicDir: string;
  slug: string;
  title: string;
  hook: string;
  narration: string;
  keyPoints: string[];
  categoryLabel: string;
  zone: string;
  badge: string;
  sourceName: string;
  primaryPhotoPath: string;
  secondaryPhotoPath: string;
  tertiaryPhotoPath?: string;
  featuredPerson?: string;
  voice?: string;
}

export interface VideoGenerateResult {
  videoAbsolutePath: string;
  durationSeconds: number;
  voice: string;
}

export interface LoadedFonts {
  serifBold: Buffer;
  sansRegular: Buffer;
  sansBold: Buffer;
}

export interface CaptionSegment {
  text: string;
  start: number;
  end: number;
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
  };
  return cachedFonts;
}

export function cleanSatoriText(str: string): string {
  return String(str || '')
    .replace(/[→➔➜]/g, '>>')
    .replace(/[\u{1F300}-\u{1FAFF}]/gu, '')
    .trim();
}

function cleanNarrationForTts(str: string): string {
  return String(str || '')
    .replace(/\[[^\]]+\]/g, '')
    .replace(/^(?:lee\s+en\s+espa[ñn]ol[^:]*:\s*)/i, '')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/[→➔➜•|]/g, ', ')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitBodyAndOutro(
  rawNarration: string,
  outroOverride?: string
): { bodyNarration: string; outroNarration: string } {
  const cleaned = cleanNarrationForTts(rawNarration);
  const stripped = cleaned
    .replace(
      /(?:Esto fue|Sigue las alertas de|Mantente al día con)?\s*Cholofino Noticias[^.]*\.(?:\s*(?:Lee|Revisa|Toda|Enlace)[^.]*\.)?/gi,
      ''
    )
    .replace(/\s+/g, ' ')
    .trim();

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

export function generateSegmentedCaptionsAss(
  segments: CaptionSegment[],
  outAssPath: string,
  wordsPerChunk = 3
): void {
  const chunkStep = Math.max(2, Math.min(4, wordsPerChunk));
  // BorderStyle=1 (contorno + sombra limpia, sin caja opaca pesada), chunks virales configurables
  const header = `[Script Info]
Title: Cholofino Broadcast Captions
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Arial,54,&H0024BFFB,&H00FFFFFF,&H00120A06,&H00000000,-1,0,0,0,100,100,0.5,0,1,5,3,2,72,72,235,1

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

  const lines: string[] = [];

  for (const seg of segments) {
    const rawWords = seg.text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
    if (rawWords.length === 0 || seg.end <= seg.start) continue;

    const weights = rawWords.map((w) => {
      let wt = Math.max(2, w.length);
      if (/[.!?]$/.test(w)) wt += 6;
      else if (/[,;:]$/.test(w)) wt += 3;
      return wt;
    });
    const totalWeight = weights.reduce((a, b) => a + b, 0);
    const usableDuration = Math.max(0.8, seg.end - seg.start);
    let cursor = seg.start;

    for (let i = 0; i < rawWords.length; i += chunkStep) {
      const chunkWords = rawWords.slice(i, i + chunkStep);
      const chunkWeights = weights.slice(i, i + chunkStep);
      const chunkWeight = chunkWeights.reduce((a, b) => a + b, 0);
      const chunkDur = (chunkWeight / totalWeight) * usableDuration;
      const start = cursor;
      const end = Math.min(seg.end, cursor + chunkDur);
      cursor = end;

      const lineCs = Math.max(35, Math.round((end - start) * 100));
      let usedCs = 0;
      const karaokeParts = chunkWords.map((word, wIdx) => {
        const cleanW = word.replace(/\{|\}/g, '').toUpperCase();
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

async function synthesizeWithGeminiTts(
  pureText: string,
  voiceName: string,
  workDir: string,
  tag: string,
  outMp3Path: string
): Promise<boolean> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  const cleanText = cleanNarrationForTts(pureText);
  if (!apiKey || !cleanText) return false;

  const ttsModels = ['gemini-3.8-flash-lite-tts', 'gemini-2.5-flash-preview-tts'];
  const geminiVoice = voiceName === 'es-EC-AndreaNeural' ? 'Aoede' : 'Orus';

  for (const model of ttsModels) {
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(
        apiKey
      )}`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(45000),
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: cleanText }] }],
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: { prebuiltVoiceConfig: { voiceName: geminiVoice } },
            },
          },
        }),
      });

      if (!res.ok) continue;
      const json = (await res.json()) as {
        candidates?: Array<{
          content?: { parts?: Array<{ inlineData?: { mimeType?: string; data?: string } }> };
        }>;
      };
      const inline = json.candidates?.[0]?.content?.parts?.[0]?.inlineData;
      if (!inline?.data) continue;

      const audioBuf = Buffer.from(inline.data, 'base64');
      const mime = (inline.mimeType || '').toLowerCase();

      if (mime.includes('wav')) {
        const rawWav = resolve(workDir, `raw-gemini-${tag}.wav`);
        writeFileSync(rawWav, audioBuf);
        execFileSync(
          'ffmpeg',
          ['-y', '-i', rawWav, '-ar', '24000', '-ac', '1', '-c:a', 'libmp3lame', '-b:a', '128k', outMp3Path],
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
            '-ar',
            '24000',
            '-ac',
            '1',
            '-c:a',
            'libmp3lame',
            '-b:a',
            '128k',
            outMp3Path,
          ],
          { stdio: 'pipe' }
        );
        return true;
      }
    } catch {
      // Probar siguiente modelo TTS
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
    ['-y', '-i', rawWav, '-ar', '24000', '-ac', '1', '-c:a', 'libmp3lame', '-b:a', '128k', outMp3Path],
    { stdio: 'pipe' }
  );
}

export async function synthesizeSpeechClip(
  text: string,
  voice: string,
  workDir: string,
  tag: string,
  outMp3Path: string
): Promise<string> {
  const scriptPath = resolve(workDir, `${tag}.txt`);
  const cleanText = cleanNarrationForTts(text);
  writeFileSync(scriptPath, cleanText, 'utf-8');

  // 1. Gemini TTS (voz de estudio natural sin bloqueos)
  const okGemini = await synthesizeWithGeminiTts(cleanText, voice, workDir, tag, outMp3Path);
  if (okGemini && existsSync(outMp3Path)) {
    return 'gemini-tts-ecuador';
  }

  // 2. Piper TTS neuronal 100% offline (cero límites de cuota o red)
  try {
    const piperWav = resolve(workDir, `piper-${tag}.wav`);
    execFileSync(
      PYTHON_BIN,
      [PIPER_SCRIPT_PATH, '--text-file', scriptPath, '--out-wav', piperWav],
      { stdio: 'pipe', env: process.env }
    );
    if (existsSync(piperWav)) {
      execFileSync(
        'ffmpeg',
        [
          '-y',
          '-i',
          piperWav,
          '-ar',
          '24000',
          '-ac',
          '1',
          '-c:a',
          'libmp3lame',
          '-b:a',
          '128k',
          outMp3Path,
        ],
        { stdio: 'pipe' }
      );
      if (existsSync(outMp3Path)) return 'piper-tts-offline';
    }
  } catch {
    // Fallback a Edge TTS / SAPI5 local
  }

  // 3. Edge TTS (si la red Microsoft no devuelve 403)
  if (existsSync(EDGE_TTS_SCRIPT_PATH)) {
    try {
      const edgeRaw = resolve(workDir, `edge-${tag}.mp3`);
      execFileSync(
        PYTHON_BIN,
        [EDGE_TTS_SCRIPT_PATH, '--text-file', scriptPath, '--voice', voice, '--out-mp3', edgeRaw],
        { stdio: 'pipe', env: process.env, timeout: 15000 }
      );
      if (existsSync(edgeRaw)) {
        execFileSync(
          'ffmpeg',
          ['-y', '-i', edgeRaw, '-ar', '24000', '-ac', '1', '-c:a', 'libmp3lame', '-b:a', '128k', outMp3Path],
          { stdio: 'pipe' }
        );
        if (existsSync(outMp3Path)) return `edge-tts-${voice.startsWith('es-EC-') ? voice : 'es-EC-LuisNeural'}`;
      }
    } catch {
      // Continuar a SAPI5
    }
  }

  synthesizeWithWindowsSapi(scriptPath, workDir, tag, outMp3Path);
  if (!existsSync(outMp3Path)) {
    throw new Error(`No se pudo sintetizar pista de voz (${tag})`);
  }
  return 'windows-sapi-es';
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
    `[x123][v4]xfade=transition=${tr3}:duration=${p.xf.toFixed(2)}:offset=${p.o3.toFixed(2)},drawbox=x=40:y=1788:w=256:h=56:color=0x080D1A@0.72:t=fill,drawbox=x=0:y=1862:w=1080:h=58:color=0x080D1A@0.92:t=fill[basev]`,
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
 * Renderiza un Reel/Video Broadcast Pro 1080x1920 (9:16):
 * - Fotografía limpia protagonista, degradado cinematográfico y movimiento continuo en las 4 escenas
 * - Voz neuronal ecuatoriana (es-EC-LuisNeural), música broadcast real y onda de audio showwaves
 * - Transiciones slideleft/wipeleft/smoothleft, subtítulos virales 3 palabras y cintillo discreto
 */
export async function generateNewsVideo(input: VideoGenerateInput): Promise<VideoGenerateResult> {
  const voice = input.voice || process.env.TTS_VOICE?.trim() || 'es-EC-LuisNeural';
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
  const outroVariantText = CHOLOFINO_OUTRO_VARIANTS[outroVariantIdx] || CHOLOFINO_OUTRO_TEXT;
  const cachedOutroFile = resolve(ASSETS_DIR, `outro-cholofino-${outroVariantIdx}.mp3`);

  const { bodyNarration, outroNarration } = splitBodyAndOutro(input.narration, outroVariantText);
  const bodyAudioFile = resolve(workDir, 'body.mp3');
  const outroWorkFile = resolve(workDir, 'outro.mp3');
  const combinedVoiceFile = resolve(workDir, 'voice.mp3');
  const assFile = resolve(workDir, 'subtitles.ass');

  // 1. Sintetizar locución
  const usedVoiceLabel = await synthesizeSpeechClip(
    bodyNarration,
    voice,
    workDir,
    'body',
    bodyAudioFile
  );

  // 2. Reutilizar o generar cierre de marca rotativo (4 variantes naturales)
  if (!existsSync(cachedOutroFile)) {
    await synthesizeSpeechClip(outroNarration, voice, workDir, 'outro', cachedOutroFile);
  }
  copyFileSync(cachedOutroFile, outroWorkFile);

  const bodyDuration = probeAudioDuration(bodyAudioFile);
  const outroDuration = probeAudioDuration(outroWorkFile);
  const pauseSec = 0.22;

  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-i',
      bodyAudioFile,
      '-f',
      'lavfi',
      '-t',
      pauseSec.toFixed(2),
      '-i',
      'anullsrc=r=24000:cl=mono',
      '-i',
      outroWorkFile,
      '-filter_complex',
      '[0:a]aresample=24000[a0];[2:a]aresample=24000[a2];[a0][1:a][a2]concat=n=3:v=0:a=1[aout]',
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
      combinedVoiceFile,
    ],
    { stdio: 'pipe' }
  );

  // 3. Plan de dirección autónomo (EditorBrain-style) y subtítulos sincronizados
  const outroStart = bodyDuration + pauseSec;
  const directorPlan = buildVideoDirectorPlan({
    repoRoot: input.repoRoot,
    slug: input.slug,
    outroStart,
    outroDuration,
    categoryLabel: input.categoryLabel,
    hasFeaturedPerson: Boolean(input.featuredPerson),
  });

  generateSegmentedCaptionsAss(
    [
      { text: bodyNarration, start: 0.08, end: Math.max(1.0, bodyDuration - 0.05) },
      { text: outroNarration, start: outroStart, end: outroStart + outroDuration },
    ],
    assFile,
    directorPlan.wordsPerChunk
  );

  // 4. Duraciones rápidas de 4 escenas compensando xfade (desde data/video-brand-memory.json)
  const { d1, d2, d3, d4, xf, o1, o2, o3, totalDuration } = directorPlan;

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

  // 3 fotos distintas para las escenas 1, 2 y 3 (nunca repetir la misma foto si hay otra)
  const photo1 = input.primaryPhotoPath;
  const photo2 =
    input.secondaryPhotoPath && existsSync(input.secondaryPhotoPath)
      ? input.secondaryPhotoPath
      : photo1;
  const photo3 =
    input.tertiaryPhotoPath && existsSync(input.tertiaryPhotoPath)
      ? input.tertiaryPhotoPath
      : photo2;

  const bg1Path = resolve(workDir, 'bg1.jpg');
  const bg2Path = resolve(workDir, 'bg2_blur.jpg');
  const bg3Path = resolve(workDir, 'bg3.jpg');
  const bg4Path = resolve(workDir, 'bg4_blur.jpg');

  await sharp(photo1)
    .resize(1240, 2200, {
      fit: 'cover',
      position: input.featuredPerson ? 'north' : 'attention',
    })
    .jpeg({ quality: 88 })
    .toFile(bg1Path);

  await sharp(photo2)
    .resize(1260, 1920, { fit: 'cover', position: 'attention' })
    .blur(7)
    .modulate({ brightness: 0.44, saturation: 0.92 })
    .jpeg({ quality: 86 })
    .toFile(bg2Path);

  await sharp(photo3)
    .resize(1240, 2200, { fit: 'cover', position: 'attention' })
    .jpeg({ quality: 88 })
    .toFile(bg3Path);

  const photo4 = photo3 !== photo1 ? photo3 : photo2 !== photo1 ? photo2 : photo1;

  await sharp(photo4)
    .resize(1240, 1920, { fit: 'cover', position: 'attention' })
    .blur(16)
    .modulate({ brightness: 0.28, saturation: 0.85 })
    .jpeg({ quality: 86 })
    .toFile(bg4Path);

  // Escena 1: Foto protagonista + lower-third cinematográfico Breaking News
  const overlay1Path = resolve(workDir, 'overlay1.png');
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
          padding: '68px 48px 360px',
          fontFamily: 'Outfit',
          background:
            'linear-gradient(180deg, rgba(8,13,26,0.52) 0%, rgba(8,13,26,0.02) 28%, rgba(8,13,26,0.08) 54%, rgba(8,13,26,0.88) 82%, rgba(8,13,26,0.96) 100%)',
        },
        children: [
          watermarkHeader(logoSmallUri, `${input.badge} · ${input.zone}`, '1/3', tpl.badgeBg),
          {
            type: 'div',
            props: {
              style: {
                display: 'flex',
                flexDirection: 'column',
                gap: '16px',
                borderLeft: `10px solid ${tpl.borderAccent}`,
                paddingLeft: '28px',
                ...(tpl.id === 'editorial-gold'
                  ? {
                      backgroundColor: 'rgba(8, 13, 26, 0.45)',
                      padding: '24px 28px',
                      borderRadius: '18px',
                    }
                  : {}),
              },
              children: [
                {
                  type: 'div',
                  props: {
                    style: {
                      display: 'flex',
                      alignItems: 'center',
                      gap: '12px',
                      flexWrap: 'wrap',
                    },
                    children: [
                      {
                        type: 'div',
                        props: {
                          style: {
                            display: 'flex',
                            backgroundColor: tpl.badgeBg,
                            color: tpl.badgeText,
                            padding: '7px 16px',
                            borderRadius: '8px',
                            fontSize: '20px',
                            fontWeight: 700,
                            letterSpacing: '0.09em',
                            textTransform: 'uppercase',
                          },
                          children: cleanSatoriText(`${tpl.topTag} · ${input.zone}`),
                        },
                      },
                      {
                        type: 'div',
                        props: {
                          style: {
                            display: 'flex',
                            backgroundColor: tpl.accent,
                            color: '#080D1A',
                            padding: '7px 16px',
                            borderRadius: '8px',
                            fontSize: '20px',
                            fontWeight: 700,
                            letterSpacing: '0.09em',
                            textTransform: 'uppercase',
                          },
                          children: cleanSatoriText(input.categoryLabel),
                        },
                      },
                    ],
                  },
                },
                {
                  type: 'div',
                  props: {
                    style: {
                      fontFamily: 'Playfair Display',
                      fontSize: input.title.length > 82 ? '52px' : '62px',
                      fontWeight: 700,
                      lineHeight: 1.11,
                      color: '#FFFFFF',
                      textShadow: '0 4px 18px rgba(0,0,0,0.65)',
                    },
                    children: cleanSatoriText(input.title),
                  },
                },
                ...(cleanSatoriText(input.hook) &&
                cleanSatoriText(input.hook).toLowerCase() !== cleanSatoriText(input.title).toLowerCase()
                  ? [
                      {
                        type: 'div',
                        props: {
                          style: {
                            fontSize: '26px',
                            fontWeight: 700,
                            lineHeight: 1.28,
                            color: tpl.accent,
                            textShadow: '0 3px 14px rgba(0,0,0,0.75)',
                          },
                          children: cleanSatoriText(input.hook).slice(0, 110),
                        },
                      },
                    ]
                  : []),
              ],
            },
          },
        ],
      },
    },
    overlay1Path,
    fonts
  );

  // Escena 2: 3 tarjetas glassmorphic limpias dejando respirar el fondo animado
  const overlay2Path = resolve(workDir, 'overlay2.png');
  const keys = input.keyPoints.slice(0, 3);
  await renderSatoriPng(
    {
      type: 'div',
      props: {
        style: {
          width: '1080px',
          height: '1920px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'flex-start',
          gap: '34px',
          padding: '68px 48px 340px',
          fontFamily: 'Outfit',
          background:
            'linear-gradient(180deg, rgba(8,13,26,0.58) 0%, rgba(8,13,26,0.34) 55%, rgba(8,13,26,0.86) 100%)',
        },
        children: [
          watermarkHeader(logoSmallUri, 'EN 3 CLAVES', '2/3', tpl.badgeBg),
          {
            type: 'div',
            props: {
              style: {
                display: 'flex',
                flexDirection: 'column',
                gap: '22px',
                marginTop: '18px',
              },
              children: [
                {
                  type: 'div',
                  props: {
                    style: {
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '8px',
                      borderBottom: `4px solid ${tpl.primary}`,
                      paddingBottom: '14px',
                    },
                    children: [
                      {
                        type: 'div',
                        props: {
                          style: {
                            fontFamily: 'Playfair Display',
                            fontSize: '46px',
                            fontWeight: 700,
                            color: tpl.accent,
                          },
                          children: tpl.scene2Title,
                        },
                      },
                      {
                        type: 'div',
                        props: {
                          style: {
                            fontSize: '24px',
                            fontWeight: 400,
                            color: '#E2E8F0',
                          },
                          children: cleanSatoriText(`${input.zone} · ${input.categoryLabel}`),
                        },
                      },
                    ],
                  },
                },
                ...keys.map((pt, idx) => ({
                  type: 'div',
                  props: {
                    style: {
                      display: 'flex',
                      alignItems: 'center',
                      gap: '22px',
                      backgroundColor: tpl.cardBg,
                      border: '2px solid rgba(255, 255, 255, 0.18)',
                      borderLeft: `8px solid ${tpl.borderAccent}`,
                      borderRadius: '18px',
                      padding: '28px 28px',
                    },
                    children: [
                      {
                        type: 'div',
                        props: {
                          style: {
                            width: '52px',
                            height: '52px',
                            borderRadius: tpl.id === 'civic-data' ? '12px' : '26px',
                            backgroundColor: tpl.primary,
                            color: '#FFFFFF',
                            fontSize: '26px',
                            fontWeight: 700,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            flexShrink: 0,
                          },
                          children: `${idx + 1}`,
                        },
                      },
                      {
                        type: 'div',
                        props: {
                          style: {
                            fontSize: '32px',
                            lineHeight: 1.32,
                            color: '#F8FAFC',
                            fontWeight: 400,
                            flex: 1,
                          },
                          children: cleanSatoriText(pt),
                        },
                      },
                    ],
                  },
                })),
              ],
            },
          },
        ],
      },
    },
    overlay2Path,
    fonts
  );

  // Escena 3: Contexto visual limpio (foto 3 / mapa OSM) + lower-third minimalista sin caja grande de fuente
  const overlay3Path = resolve(workDir, 'overlay3.png');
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
          padding: '68px 48px 360px',
          fontFamily: 'Outfit',
          background:
            'linear-gradient(180deg, rgba(8,13,26,0.48) 0%, rgba(8,13,26,0.02) 32%, rgba(8,13,26,0.12) 56%, rgba(8,13,26,0.88) 84%, rgba(8,13,26,0.96) 100%)',
        },
        children: [
          watermarkHeader(logoSmallUri, input.zone.toUpperCase(), '3/3', tpl.badgeBg),
          {
            type: 'div',
            props: {
              style: {
                display: 'flex',
                flexDirection: 'column',
                gap: '12px',
                borderLeft: `8px solid ${tpl.accent}`,
                paddingLeft: '26px',
              },
              children: [
                {
                  type: 'div',
                  props: {
                    style: {
                      fontSize: '21px',
                      fontWeight: 700,
                      color: tpl.accent,
                      letterSpacing: '0.11em',
                      textTransform: 'uppercase',
                    },
                    children: tpl.scene3Label,
                  },
                },
                {
                  type: 'div',
                  props: {
                    style: {
                      fontFamily: 'Playfair Display',
                      fontSize: '42px',
                      fontWeight: 700,
                      lineHeight: 1.2,
                      color: '#FFFFFF',
                    },
                    children: cleanSatoriText(input.hook),
                  },
                },
              ],
            },
          },
        ],
      },
    },
    overlay3Path,
    fonts
  );

  // Escena 4: Cortinilla de cierre cinematográfica Cholofino
  const overlay4Path = resolve(workDir, 'overlay4.png');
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
            'linear-gradient(180deg, rgba(8,13,26,0.72) 0%, rgba(8,13,26,0.58) 50%, rgba(8,13,26,0.92) 100%)',
        },
        children: [
          {
            type: 'div',
            props: {
              style: {
                width: '180px',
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
                gap: '24px',
                textAlign: 'center',
              },
              children: [
                ...(logoLargeUri
                  ? [
                      {
                        type: 'img',
                        props: {
                          src: logoLargeUri,
                          width: 240,
                          height: 240,
                          style: {
                            width: '240px',
                            height: '240px',
                            borderRadius: '52px',
                            border: '6px solid #FBBF24',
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
                      fontSize: '72px',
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
                      fontSize: '25px',
                      fontWeight: 700,
                      color: '#FBBF24',
                      letterSpacing: '0.16em',
                      textTransform: 'uppercase',
                    },
                    children: 'CUENCA · AZUAY · ECUADOR',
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
                gap: '16px',
              },
              children: [
                {
                  type: 'div',
                  props: {
                    style: {
                      backgroundColor: 'rgba(15, 23, 42, 0.85)',
                      border: `2px solid ${tpl.accent}`,
                      color: '#FDE68A',
                      padding: '16px 26px',
                      borderRadius: '14px',
                      fontSize: '25px',
                      fontWeight: 700,
                      textAlign: 'center',
                      maxWidth: '900px',
                    },
                    children: cleanSatoriText(
                      pickClosingQuestion(input.title, input.categoryLabel, input.zone)
                    ),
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
                      letterSpacing: '0.05em',
                      textTransform: 'uppercase',
                    },
                    children: 'LEE LA NOTA COMPLETA EN EL PRIMER COMENTARIO',
                  },
                },
              ],
            },
          },
        ],
      },
    },
    overlay4Path,
    fonts
  );

  // 5. Cintillo inferior discreto con citas múltiples + barra de progreso + ensamblado Broadcast Pro
  const tickerPath = resolve(workDir, 'ticker.png');
  const progressPath = resolve(workDir, 'progress.png');
  await renderTickerStripPng(
    `CHOLOFINO NOTICIAS CUENCA  ·  ${input.zone.toUpperCase()}  ·  FUENTES: ${input.sourceName}`,
    tickerPath,
    fonts
  );
  await renderProgressBarPng(progressPath, tpl.rgb);

  const outMp4Path = resolve(videosDir, `${input.slug}.mp4`);
  composeBroadcastMp4({
    workDir,
    outMp4Path,
    d1,
    d2,
    d3,
    d4,
    xf,
    o1,
    o2,
    o3,
    totalDuration,
    zoomScene2: false,
    transitions: tpl.transitions,
    directorPlan,
  });

  rmSync(workDir, { recursive: true, force: true });

  return {
    videoAbsolutePath: outMp4Path,
    durationSeconds: Number(totalDuration.toFixed(2)),
    voice: usedVoiceLabel,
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
  voice?: string;
}): Promise<{ audioRelativePath: string; audioAbsolutePath: string; voiceUsed: string }> {
  const audioDir = resolve(input.webPublicDir, 'audio/news');
  if (!existsSync(audioDir)) mkdirSync(audioDir, { recursive: true });

  const workDir = resolve(input.repoRoot, 'apps/pipeline/out/tmp-audio', input.slug);
  if (existsSync(workDir)) rmSync(workDir, { recursive: true, force: true });
  mkdirSync(workDir, { recursive: true });

  const baseBody = truncateAtSentenceBoundary(`${input.title}. ${input.summary}. ${input.bodyText}`, 1100);
  const script = `${baseBody} Esto fue Cholofino Noticias Cuenca.`.replace(/\.\s*\./g, '.');
  const voice = input.voice?.trim() || process.env.TTS_VOICE?.trim() || 'es-EC-LuisNeural';
  const outMp3Path = resolve(audioDir, `${input.slug}.mp3`);

  try {
    const voiceUsed = await synthesizeSpeechClip(script, voice, workDir, 'article', outMp3Path);
    return {
      audioRelativePath: `/audio/news/${input.slug}.mp3`,
      audioAbsolutePath: outMp3Path,
      voiceUsed,
    };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}
