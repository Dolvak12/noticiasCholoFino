import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import satori from 'satori';
import sharp from 'sharp';
import {
  buildKineticOpeningHook,
  type InvestigationVideoBenchmarkChart,
  type InvestigationVideoDocumentQuote,
  type InvestigationVideoInstitutionalResponse,
  type InvestigationVideoMilestone,
  type KineticOpeningHook,
  type RemotionCaptionWord,
  type RemotionNewsReelProps,
} from './remotionBridge.js';
import { armarPorPartes, type CapaParaArmar, type PlanoParaArmar } from './armadoPorPartes.js';
import { renderFondoTinta } from './escenaTinta.js';
import { buildEditorialSoundDesignSfxArgs } from './videoDirector.js';
import type { LoadedFonts } from './videoGenerator.js';
import { esNotaDolorosa } from '../editorial/sensibles.js';

const MAP_SCENE_FILE_RE = /(?:^|[/\\_-])map(?:[/\\._-]|$)|mapa/i;

/**
 * Selects a varied CPU-friendly FFmpeg `xfade` transition suited to the incoming scene type.
 */
export function selectEditorialSceneTransition(input: {
  index: number;
  nextImagePath: string;
  nextHasVideo?: boolean;
  isUrgent?: boolean;
  isLastCut?: boolean;
}): string {
  if (input.isLastCut) return 'smoothleft';
  if (MAP_SCENE_FILE_RE.test(input.nextImagePath)) return 'wipeleft';
  if (/editorial_facts_card|incident_diagram_/i.test(input.nextImagePath)) return 'slideleft';
  if (input.nextHasVideo) return 'smoothright';
  const pool = input.isUrgent
    ? ['slideleft', 'smoothleft', 'wipeleft', 'smoothright']
    : ['smoothleft', 'fade', 'smoothright', 'slideleft'];
  return pool[Math.abs(input.index) % pool.length] || 'smoothleft';
}

const RED_ACCENT = '#DC2626';
const RED_WORD = '#EF4444';

export type ReelOpeningStyle = 'bicolor-card' | 'breaking-banner' | 'editorial-headline';

function hashOpeningSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Rotates between 3 clean editorial Reel opening styles so consecutive Reels
 * never open with the exact same boxed headline chrome.
 */
export function selectReelOpeningStyle(input: {
  hook: string;
  badgeLabel?: string;
  isUrgent?: boolean;
}): ReelOpeningStyle {
  const seed = hashOpeningSeed(`${input.hook}|${input.badgeLabel || ''}`);
  if (input.isUrgent) {
    return seed % 2 === 0 ? 'breaking-banner' : 'bicolor-card';
  }
  const styles: readonly ReelOpeningStyle[] = [
    'bicolor-card',
    'breaking-banner',
    'editorial-headline',
  ];
  return styles[seed % styles.length]!;
}

async function renderKineticHookHeroPng(input: {
  style: ReelOpeningStyle;
  kinetic: KineticOpeningHook;
  isUrgent?: boolean;
  outPath: string;
  fonts: LoadedFonts;
}): Promise<void> {
  const accentColor = input.isUrgent ? RED_ACCENT : '#D97706';
  const hookAccentColor = input.isUrgent ? '#F87171' : '#FBBF24';
  const eyebrow = cleanEditorialText(input.kinetic.eyebrow).toUpperCase().slice(0, 34) || 'CUENCA HOY';
  const heroLine = cleanEditorialText(input.kinetic.heroLine).toUpperCase().slice(0, 46);
  const heroWords = heroLine.split(' ').filter(Boolean);
  // Letra grande directo sobre la imagen: la caja oscura de antes tapaba justo lo que debe atrapar en el primer segundo.
  const heroSize = heroLine.length > 34 ? 74 : heroLine.length > 24 ? 84 : heroLine.length > 14 ? 96 : 116;
  const hasNumber = heroWords.some((w) => /\d|%|\$|USD/i.test(w));

  const renderHeroWord = (word: string, idx: number) => ({
    type: 'span',
    props: {
      style: {
        color: (hasNumber ? /\d|%|\$|USD/i.test(word) : heroWords.length >= 3 && idx === heroWords.length - 1)
          ? hookAccentColor
          : '#FFFFFF',
        textShadow: '0 3px 6px rgba(0, 0, 0, 0.95), 0 8px 34px rgba(0, 0, 0, 0.85)',
      },
      children: word,
    },
  });

  await renderOutfitSvgToPng(
    {
      type: 'div',
      props: {
        style: {
          width: '890px',
          height: '360px',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'flex-start',
          justifyContent: 'flex-end',
          gap: '14px',
          backgroundColor: 'transparent',
          fontFamily: 'Outfit',
        },
        children: [
          {
            type: 'div',
            props: {
              style: {
                backgroundColor: accentColor,
                color: input.isUrgent ? '#FFFFFF' : '#141210',
                fontSize: '23px',
                fontWeight: 900,
                letterSpacing: '0.1em',
                padding: '6px 16px',
                borderRadius: input.style === 'editorial-headline' ? '2px' : '8px',
              },
              children: eyebrow,
            },
          },
          {
            type: 'div',
            props: {
              style: {
                display: 'flex',
                flexWrap: 'wrap',
                flexDirection: 'row',
                columnGap: '18px',
                rowGap: '0px',
                fontSize: `${heroSize}px`,
                fontWeight: 900,
                lineHeight: 1.0,
                letterSpacing: '-0.025em',
              },
              children: heroWords.map(renderHeroWord),
            },
          },
        ],
      },
    },
    input.outPath,
    input.fonts,
    890,
    360
  );
}

async function renderKineticHookSubPng(input: {
  subLine: string;
  isUrgent?: boolean;
  outPath: string;
  fonts: LoadedFonts;
}): Promise<void> {
  const highlightColor = input.isUrgent ? '#F87171' : '#FBBF24';
  const cleanSub = cleanEditorialText(input.subLine).slice(0, 60);
  await renderOutfitSvgToPng(
    {
      type: 'div',
      props: {
        style: {
          width: '890px',
          height: '124px',
          display: 'flex',
          flexDirection: 'row',
          alignItems: 'flex-start',
          backgroundColor: 'transparent',
          fontFamily: 'Outfit',
        },
        children: [
          {
            type: 'div',
            props: {
              style: {
                display: 'flex',
                flexDirection: 'row',
                alignItems: 'stretch',
                maxWidth: '890px',
                backgroundColor: 'transparent',
              },
              children: [
                {
                  type: 'div',
                  props: {
                    style: {
                      width: '7px',
                      backgroundColor: highlightColor,
                      flexShrink: 0,
                    },
                  },
                },
                {
                  type: 'div',
                  props: {
                    style: {
                      fontSize: '40px',
                      fontWeight: 700,
                      lineHeight: 1.16,
                      color: '#FFFFFF',
                      padding: '2px 18px',
                      textShadow: '0 2px 5px rgba(0, 0, 0, 0.95), 0 4px 22px rgba(0, 0, 0, 0.9)',
                    },
                    children: cleanSub,
                  },
                },
              ],
            },
          },
        ],
      },
    },
    input.outPath,
    input.fonts,
    890,
    124
  );
}

async function renderReelOpeningGraphic(input: {
  style: ReelOpeningStyle;
  hook: string;
  badgeLabel?: string;
  isUrgent?: boolean;
  outPath: string;
  fonts: LoadedFonts;
}): Promise<void> {
  const kinetic = buildKineticOpeningHook({
    title: input.hook,
    hook: input.hook,
    badge: input.badgeLabel,
    isUrgent: input.isUrgent,
  });
  await renderKineticHookHeroPng({
    style: input.style,
    kinetic,
    isUrgent: input.isUrgent,
    outPath: input.outPath,
    fonts: input.fonts,
  });
}

/**
 * Generates a standalone 890x380 PNG preview of one of the 3 Reel opening headline styles.
 */
export async function renderReelOpeningPreview(
  input: { hook: string; badgeLabel?: string; isUrgent?: boolean; style?: ReelOpeningStyle },
  outPath: string,
  fonts: LoadedFonts
): Promise<ReelOpeningStyle> {
  const style = input.style || selectReelOpeningStyle(input);
  mkdirSync(dirname(outPath), { recursive: true });
  await renderReelOpeningGraphic({
    style,
    hook: input.hook,
    badgeLabel: input.badgeLabel,
    isUrgent: input.isUrgent,
    outPath,
    fonts,
  });
  return style;
}

export interface ParsedEditorialBigNumber {
  target: number;
  decimals: number;
  prefix: string;
  suffix: string;
  label: string;
}

export interface EditorialCaptionChunk {
  words: RemotionCaptionWord[];
  startSec: number;
  endSec: number;
}

export interface CaptionTimelineSegment {
  startSec: number;
  endSec: number;
  durationSec: number;
  chunkIndex: number;
  activeWordIndex: number;
}

export function cleanEditorialText(str: string): string {
  return String(str || '')
    .replace(/[→➔➜]/g, '>>')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseEditorialBigNumber(
  raw: string,
  explicitLabel?: string
): ParsedEditorialBigNumber | null {
  const clean = cleanEditorialText(raw);
  if (!clean) return null;
  const match = clean.match(/^(.*?)(\d+(?:[.,]\d+)?)(.*)$/);
  if (!match) return null;

  const numText = match[2].replace(',', '.');
  const target = Number.parseFloat(numText);
  if (!Number.isFinite(target)) return null;

  const decimalPart = numText.split('.')[1];
  const decimals = decimalPart ? decimalPart.length : 0;
  const inlineSuffix = match[3].trim();

  return {
    target,
    decimals,
    prefix: match[1].trim(),
    suffix: inlineSuffix,
    label: cleanEditorialText(explicitLabel || inlineSuffix || '').slice(0, 80),
  };
}

export function groupEditorialCaptions(
  captions: readonly RemotionCaptionWord[],
  maxWordsPerChunk = 4,
  maxCharsPerChunk = 28
): EditorialCaptionChunk[] {
  const chunks: EditorialCaptionChunk[] = [];
  let current: RemotionCaptionWord[] = [];
  let charCount = 0;

  for (const rawWord of captions) {
    const word = cleanEditorialText(rawWord.word);
    if (!word) continue;
    const item: RemotionCaptionWord = {
      word,
      start: Math.max(0, rawWord.start),
      end: Math.max(rawWord.start + 0.08, rawWord.end),
    };

    const prevItem = current[current.length - 1];
    const gapSec = prevItem ? item.start - prevItem.end : 0;
    const nextChars = charCount + (current.length > 0 ? 1 : 0) + word.length;
    const prevEndedClause =
      Boolean(prevItem) && /[.!?,;:]$/.test(prevItem!.word);
    const vocalPauseAfterSentence =
      Boolean(prevItem) &&
      (gapSec >= 0.24 ||
        (current.length >= 2 &&
          gapSec >= 0.16 &&
          /^[A-ZÁÉÍÓÚÑ]/.test(word) &&
          /[a-záéíóúñ0-9]$/.test(prevItem!.word)));

    if (
      current.length > 0 &&
      (current.length >= maxWordsPerChunk ||
        nextChars > maxCharsPerChunk ||
        prevEndedClause ||
        vocalPauseAfterSentence)
    ) {
      chunks.push({
        words: current,
        startSec: current[0]!.start,
        endSec: current[current.length - 1]!.end,
      });
      current = [];
      charCount = 0;
    }

    current.push(item);
    charCount += (current.length > 1 ? 1 : 0) + word.length;
  }

  if (current.length > 0) {
    chunks.push({
      words: current,
      startSec: current[0]!.start,
      endSec: current[current.length - 1]!.end,
    });
  }

  return chunks;
}

export function buildCaptionTimeline(
  chunks: readonly EditorialCaptionChunk[],
  totalDurationSec: number
): CaptionTimelineSegment[] {
  const total = Math.max(0.5, Number(totalDurationSec.toFixed(3)));
  const rawSegments: Array<{
    startSec: number;
    endSec: number;
    chunkIndex: number;
    activeWordIndex: number;
  }> = [];

  const pushSegment = (
    startSec: number,
    endSec: number,
    chunkIndex: number,
    activeWordIndex: number
  ) => {
    const s = Math.max(0, Math.min(total, Number(startSec.toFixed(3))));
    const e = Math.max(s, Math.min(total, Number(endSec.toFixed(3))));
    if (e - s < 0.025) return;
    const prev = rawSegments[rawSegments.length - 1];
    if (prev && prev.chunkIndex === chunkIndex && prev.activeWordIndex === activeWordIndex) {
      prev.endSec = e;
      return;
    }
    rawSegments.push({ startSec: s, endSec: e, chunkIndex, activeWordIndex });
  };

  let cursor = 0;
  for (let cIdx = 0; cIdx < chunks.length; cIdx++) {
    const chunk = chunks[cIdx]!;
    const nextChunk = chunks[cIdx + 1];
    const visStart = Math.max(cursor, Math.max(0, chunk.startSec - 0.04));
    const maxAllowedEnd = nextChunk
      ? nextChunk.startSec - chunk.endSec < 0.35
        ? Math.max(visStart + 0.08, nextChunk.startSec - 0.01)
        : Math.min(chunk.endSec + 0.14, nextChunk.startSec - 0.02)
      : total;
    const visEnd = Math.min(total, Math.max(visStart + 0.06, maxAllowedEnd));

    if (visStart > cursor + 0.025) {
      pushSegment(cursor, visStart, -1, -1);
    }

    const words = chunk.words;
    let wordCursor = visStart;
    for (let wIdx = 0; wIdx < words.length; wIdx++) {
      const w = words[wIdx]!;
      const nextW = words[wIdx + 1];
      const wStart = wIdx === 0 ? visStart : Math.max(wordCursor, Math.min(visEnd, w.start - 0.02));
      if (wStart > wordCursor + 0.025) {
        pushSegment(wordCursor, wStart, cIdx, -1);
      }
      const wEnd = nextW
        ? Math.min(visEnd, Math.max(wStart + 0.04, nextW.start - 0.02))
        : visEnd;
      if (wEnd > wStart + 0.025) {
        pushSegment(wStart, wEnd, cIdx, wIdx);
        wordCursor = wEnd;
      }
    }
    if (visEnd > wordCursor + 0.025) {
      pushSegment(wordCursor, visEnd, cIdx, words.length - 1);
    }
    cursor = visEnd;
  }

  if (total - cursor > 0.025 || rawSegments.length === 0) {
    pushSegment(cursor, total, -1, -1);
  }

  // Reconciliar fronteras exactas para cubrir [0, total] sin huecos ni deriva acumulada
  const out: CaptionTimelineSegment[] = [];
  let exactStart = 0;
  for (let i = 0; i < rawSegments.length; i++) {
    const seg = rawSegments[i]!;
    const isLast = i === rawSegments.length - 1;
    const exactEnd = isLast ? total : Math.max(exactStart + 0.03, seg.endSec);
    const durationSec = Number(Math.max(0.03, exactEnd - exactStart).toFixed(3));
    if (durationSec > 0) {
      out.push({
        startSec: Number(exactStart.toFixed(3)),
        endSec: Number((exactStart + durationSec).toFixed(3)),
        durationSec,
        chunkIndex: seg.chunkIndex,
        activeWordIndex: seg.activeWordIndex,
      });
      exactStart = Number((exactStart + durationSec).toFixed(3));
    }
  }

  if (out.length > 0) {
    const sumBeforeLast = out
      .slice(0, -1)
      .reduce((acc, s) => Number((acc + s.durationSec).toFixed(3)), 0);
    const last = out[out.length - 1]!;
    const correctedLastDur = Number(Math.max(0.04, total - sumBeforeLast).toFixed(3));
    last.startSec = sumBeforeLast;
    last.durationSec = correctedLastDur;
    last.endSec = Number((sumBeforeLast + correctedLastDur).toFixed(3));
  }

  return out;
}

async function renderBigNumberCardPng(
  displayValue: string,
  label: string | undefined,
  outPath: string,
  fonts: LoadedFonts
): Promise<void> {
  await renderOutfitSvgToPng(
    {
      type: 'div',
      props: {
        style: {
          width: '870px',
          height: '420px',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'flex-start',
          backgroundColor: 'transparent',
          fontFamily: 'Outfit',
        },
        children: [
          {
            type: 'div',
            props: {
              style: {
                fontSize: '132px',
                fontWeight: 900,
                lineHeight: 0.94,
                color: '#FFFFFF',
                letterSpacing: '-0.03em',
                textShadow: '0 6px 22px rgba(0, 0, 0, 0.78)',
              },
              children: displayValue,
            },
          },
          {
            type: 'div',
            props: {
              style: {
                width: '92px',
                height: '6px',
                backgroundColor: RED_ACCENT,
                marginTop: '14px',
                marginBottom: '14px',
              },
            },
          },
          ...(label
            ? [
                {
                  type: 'div',
                  props: {
                    style: {
                      fontSize: '38px',
                      fontWeight: 700,
                      lineHeight: 1.18,
                      color: '#F3F4F6',
                      textShadow: '0 4px 16px rgba(0, 0, 0, 0.85)',
                      maxWidth: '820px',
                    },
                    children: label,
                  },
                },
              ]
            : []),
        ],
      },
    },
    outPath,
    fonts,
    870,
    420
  );
}

export function formatConcatManifest(
  entries: ReadonlyArray<{ file: string; durationSec: number }>
): string {
  if (entries.length === 0) {
    return "ffconcat version 1.0\nfile 'ed_cap_blank.png'\nduration 1.000\nfile 'ed_cap_blank.png'\n";
  }
  const lines = ['ffconcat version 1.0'];
  for (const entry of entries) {
    const safeFile = entry.file.replace(/'/g, "\\'");
    lines.push(`file '${safeFile}'`);
    lines.push(`duration ${Math.max(0.03, entry.durationSec).toFixed(3)}`);
  }
  const lastFile = entries[entries.length - 1]!.file.replace(/'/g, "\\'");
  lines.push(`file '${lastFile}'`);
  return `${lines.join('\n')}\n`;
}

async function renderOutfitSvgToPng(
  node: Parameters<typeof satori>[0],
  outPath: string,
  fonts: LoadedFonts,
  width: number,
  height: number
): Promise<void> {
  const svg = await satori(node, {
    width,
    height,
    fonts: [
      { name: 'Outfit', data: fonts.sansRegular, weight: 400, style: 'normal' },
      { name: 'Outfit', data: fonts.sansBold, weight: 700, style: 'normal' },
      { name: 'Outfit', data: fonts.sansBlack, weight: 900, style: 'normal' },
    ],
  });
  const pngBuf = new Resvg(svg, { fitTo: { mode: 'width', value: width }, font: { loadSystemFonts: false } }).render().asPng();
  writeFileSync(outPath, pngBuf);
}

async function resolveOutroLogoDataUri(explicitPath?: string): Promise<string | null> {
  const candidates = [
    explicitPath,
    resolve(process.cwd(), 'apps/web/public/images/cholofino-logo-512.png'),
    resolve(process.cwd(), '../../apps/web/public/images/cholofino-logo-512.png'),
  ].filter((p): p is string => Boolean(p && existsSync(p)));

  for (const p of candidates) {
    try {
      const buf = await sharp(p).resize(216, 216).png().toBuffer();
      return `data:image/png;base64,${buf.toString('base64')}`;
    } catch {
      // Intentar siguiente candidato o respaldo SVG
    }
  }
  return null;
}

function buildInlineLogoFallbackSvg() {
  return {
    type: 'svg',
    props: {
      width: 216,
      height: 216,
      viewBox: '0 0 120 120',
      fill: 'none',
      children: [
        { type: 'rect', props: { width: 120, height: 120, rx: 24, fill: '#141210' } },
        { type: 'path', props: { d: 'M40 50C42 35 48 28 60 28C72 28 78 35 80 50H40Z', fill: '#F8F7F4' } },
        { type: 'rect', props: { x: 39, y: 49, width: 42, height: 8, rx: 2, fill: '#B91C1C' } },
        { type: 'ellipse', props: { cx: 60, cy: 58, rx: 42, ry: 8, fill: '#F8F7F4' } },
        { type: 'path', props: { d: 'M32 68L60 95L88 68H32Z', fill: '#B91C1C' } },
        { type: 'path', props: { d: 'M45 68L60 83L75 68H45Z', fill: '#F8F7F4' } },
        { type: 'path', props: { d: 'M54 68L60 74L66 68H54Z', fill: '#FBBF24' } },
      ],
    },
  };
}

/**
 * Parte cada escena larga en planos de unos 2,4 s: mismo material, pero saltando a otro momento del clip o cerrando el
 * encuadre. Los rótulos siguen atados a la escena, no al plano. Placas y mapas no se parten porque hay que leerlos.
 */
export function splitScenesIntoShots<
  T extends {
    imagePath: string;
    videoPath?: string;
    videoStartSec?: number;
    videoDurationSec?: number;
    startSec: number;
    endSec: number;
    durationSec: number;
  },
>(scenes: readonly T[]): Array<T & { continua: boolean; cerrado: boolean }> {
  return scenes.flatMap((s, idx) => {
    // Un dibujo animado tampoco se parte: el corte rompería la acción a la mitad.
    const fija =
      /incident_diagram_/i.test(s.imagePath) ||
      (!s.videoPath && (/editorial_facts_card/i.test(s.imagePath) || MAP_SCENE_FILE_RE.test(s.imagePath)));
    const n = fija || idx === scenes.length - 1 || s.durationSec <= 3 ? 1 : Math.ceil(s.durationSec / 2.6);
    const parte = s.durationSec / n;
    const inicio = s.videoStartSec ?? 0;
    const margen = typeof s.videoDurationSec === 'number' ? s.videoDurationSec - inicio - parte - 0.3 : 0;
    const salto = n > 1 ? Math.max(0, margen / (n - 1)) : 0;
    return Array.from({ length: n }, (_, k) => {
      const startSec = Number((s.startSec + parte * k).toFixed(3));
      const endSec = k === n - 1 ? s.endSec : Number((s.startSec + parte * (k + 1)).toFixed(3));
      return {
        ...s,
        ...(s.videoPath ? { videoStartSec: Number((inicio + salto * k).toFixed(2)) } : {}),
        startSec,
        endSec,
        durationSec: Number((endSec - startSec).toFixed(3)),
        continua: k > 0,
        cerrado: k % 2 === 1,
      };
    });
  });
}

/** "Has utilizado este servicio" no se lee como pregunta: siempre salen los dos signos. */
export function conSignosDePregunta(pregunta: string): string {
  const limpia = cleanEditorialText(pregunta)
    .replace(/\s*(?:Comenta abajo|Comenta|Te leemos)\.?$/i, '')
    .trim();
  if (!limpia) return '';
  const abierta = limpia.includes('¿') ? limpia : `¿${limpia}`;
  return abierta.includes('?') ? abierta : `${abierta.replace(/[.!…]+$/, '')}?`;
}

/** Pregunta del cierre, en tinta sobre el papel, encima de la marca. */
async function renderOutroQuestionPng(input: { question: string; outPath: string; fonts: LoadedFonts }): Promise<void> {
  const texto = conSignosDePregunta(input.question);
  await renderOutfitSvgToPng(
    {
      type: 'div',
      props: {
        style: {
          width: '960px',
          height: '170px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          textAlign: 'center',
          fontFamily: 'Outfit',
          fontSize: `${texto.length > 56 ? 46 : texto.length > 34 ? 56 : 72}px`,
          fontWeight: 900,
          lineHeight: 1.08,
          letterSpacing: '-0.02em',
          color: '#231D19',
        },
        children: texto,
      },
    },
    input.outPath,
    input.fonts,
    960,
    170
  );
}

async function renderFullscreenQuestionPng(input: {
  question: string;
  accentColor: string;
  outPath: string;
  fonts: LoadedFonts;
}): Promise<void> {
  const palabras = conSignosDePregunta(input.question)
    .toUpperCase()
    .split(' ')
    .filter(Boolean);
  const largo = palabras.join(' ').length;
  const size = largo > 70 ? 74 : largo > 48 ? 88 : largo > 30 ? 104 : 124;
  // Se resalta la palabra con más peso, no artículos ni preposiciones.
  const peso = (p: string) => (/^(AVENIDA|CALLE|CUENCA|AZUAY|ECUADOR|PROBLEMAS)/.test(p) ? 1 : p.length);
  const fuerte = palabras.reduce((mejor, p, i) => (peso(p) > peso(palabras[mejor]!) ? i : mejor), 0);
  await renderOutfitSvgToPng(
    {
      type: 'div',
      props: {
        style: {
          width: '1080px',
          height: '1920px',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          paddingTop: '430px',
          backgroundColor: 'rgba(8, 8, 10, 0.72)',
          fontFamily: 'Outfit',
        },
        children: [
          {
            type: 'div',
            props: {
              style: {
                display: 'flex',
                flexWrap: 'wrap',
                justifyContent: 'center',
                alignContent: 'center',
                columnGap: '22px',
                width: '900px',
                height: '560px',
                fontSize: `${size}px`,
                fontWeight: 900,
                lineHeight: 1.04,
                letterSpacing: '-0.02em',
              },
              children: palabras.map((p, i) => ({
                type: 'span',
                props: { style: { color: i === fuerte ? input.accentColor : '#FFFFFF' }, children: p },
              })),
            },
          },
        ],
      },
    },
    input.outPath,
    input.fonts,
    1080,
    1920
  );
}

async function renderRetentionCalloutCardPng(input: {
  kicker: string;
  headline: string;
  accentColor: string;
  outPath: string;
  fonts: LoadedFonts;
  width?: number;
  height?: number;
}): Promise<void> {
  const cardWidth = input.width ?? 940;
  const cardHeight = input.height ?? 300;
  const cleanKicker = cleanEditorialText(input.kicker).toUpperCase().slice(0, 34);
  const cleanHeadline = cleanEditorialText(input.headline).slice(0, 108);
  await renderOutfitSvgToPng(
    {
      type: 'div',
      props: {
        style: {
          width: `${cardWidth}px`,
          height: `${cardHeight}px`,
          display: 'flex',
          alignItems: 'flex-start',
          justifyContent: 'flex-start',
          backgroundColor: 'transparent',
          fontFamily: 'Outfit',
        },
        children: [
          {
            type: 'div',
            props: {
              style: {
                display: 'flex',
                flexDirection: 'row',
                alignItems: 'stretch',
                maxWidth: `${cardWidth}px`,
                backgroundColor: 'transparent',
              },
              children: [
                {
                  type: 'div',
                  props: {
                    style: {
                      width: '8px',
                      backgroundColor: input.accentColor,
                      flexShrink: 0,
                    },
                  },
                },
                {
                  type: 'div',
                  props: {
                    style: {
                      display: 'flex',
                      flexDirection: 'column',
                      padding: '4px 18px',
                      gap: '8px',
                    },
                    children: [
                      {
                        type: 'div',
                        props: {
                          style: {
                            fontSize: '24px',
                            fontWeight: 900,
                            letterSpacing: '0.09em',
                            color: '#FBBF24',
                            textShadow: '0 2px 8px rgba(0, 0, 0, 0.95)',
                          },
                          children: cleanKicker,
                        },
                      },
                      {
                        type: 'div',
                        props: {
                          style: {
                            fontSize: cleanHeadline.length > 44 ? '50px' : '58px',
                            fontWeight: 900,
                            lineHeight: 1.08,
                            color: '#FFFFFF',
                            textShadow: '0 3px 6px rgba(0, 0, 0, 0.95), 0 6px 28px rgba(0, 0, 0, 0.9)',
                          },
                          children: cleanHeadline,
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
    input.outPath,
    input.fonts,
    cardWidth,
    cardHeight
  );
}

/**
 * 5 placas ligeras Satori -> PNG (< 15 MB RAM) para el modo mini-documental estilo Vox (`investigacion`).
 */
export async function renderInvestigationTopRibbonPng(input: {
  outPath: string;
  fonts: LoadedFonts;
  kickerLabel?: string;
}): Promise<void> {
  const kicker = cleanEditorialText(
    input.kickerLabel || 'EXPEDIENTE CHOLOFINO · INVESTIGACIÓN'
  )
    .toUpperCase()
    .slice(0, 48);
  await renderOutfitSvgToPng(
    {
      type: 'div',
      props: {
        style: {
          width: '960px',
          height: '62px',
          display: 'flex',
          flexDirection: 'row',
          alignItems: 'center',
          backgroundColor: '#0E1116',
          borderLeft: '8px solid #F59E0B',
          borderBottom: '2px solid rgba(245, 158, 11, 0.45)',
          paddingLeft: '20px',
          paddingRight: '24px',
          fontFamily: 'Outfit',
          gap: '14px',
        },
        children: [
          {
            type: 'div',
            props: {
              style: {
                width: '12px',
                height: '12px',
                borderRadius: '999px',
                backgroundColor: '#B91C1C',
              },
            },
          },
          {
            type: 'span',
            props: {
              style: {
                fontSize: '23px',
                fontWeight: 900,
                letterSpacing: '0.12em',
                color: '#FDE047',
              },
              children: kicker,
            },
          },
        ],
      },
    },
    input.outPath,
    input.fonts,
    960,
    62
  );
}

export async function renderInvestigationDocumentPlatePng(
  input: InvestigationVideoDocumentQuote & { outPath: string; fonts: LoadedFonts }
): Promise<void> {
  const excerpt = cleanEditorialText(input.excerpt).slice(0, 260);
  const phrase = cleanEditorialText(input.highlightPhrase).slice(0, 120);
  const idx = phrase ? excerpt.toLowerCase().indexOf(phrase.toLowerCase()) : -1;
  const before = idx >= 0 ? excerpt.slice(0, idx) : excerpt;
  const match = idx >= 0 ? excerpt.slice(idx, idx + phrase.length) : '';
  const after = idx >= 0 ? excerpt.slice(idx + phrase.length) : '';
  const source = cleanEditorialText(input.sourceLabel).toUpperCase().slice(0, 48);
  const sha = input.sha256Short ? `SHA-256 ${cleanEditorialText(input.sha256Short).slice(0, 14)}` : '';
  const dateTxt = input.dateLabel ? cleanEditorialText(input.dateLabel).slice(0, 20) : '';

  await renderOutfitSvgToPng(
    {
      type: 'div',
      props: {
        style: {
          width: '920px',
          height: '560px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          backgroundColor: '#0E1116',
          border: '2px solid rgba(253, 224, 71, 0.35)',
          borderTop: '10px solid #FDE047',
          padding: '34px 38px',
          fontFamily: 'Outfit',
          borderRadius: '10px',
        },
        children: [
          {
            type: 'div',
            props: {
              style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' },
              children: [
                {
                  type: 'span',
                  props: {
                    style: { fontSize: '20px', fontWeight: 900, letterSpacing: '0.14em', color: '#FDE047' },
                    children: 'DOCUMENTO OFICIAL EN FOCO',
                  },
                },
                {
                  type: 'span',
                  props: {
                    style: { fontSize: '18px', fontWeight: 700, color: '#9CA3AF' },
                    children: dateTxt,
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
                backgroundColor: '#F8F6F1',
                color: '#141413',
                padding: '30px 32px',
                borderRadius: '6px',
                fontSize: '34px',
                fontWeight: 700,
                lineHeight: 1.32,
                flexWrap: 'wrap',
              },
              children: match
                ? [
                    { type: 'span', props: { children: `“${before}` } },
                    {
                      type: 'span',
                      props: {
                        style: {
                          backgroundColor: '#FDE047',
                          color: '#0E1116',
                          padding: '0 8px',
                          borderRadius: '4px',
                        },
                        children: match,
                      },
                    },
                    { type: 'span', props: { children: `${after}”` } },
                  ]
                : [{ type: 'span', props: { children: `“${excerpt}”` } }],
            },
          },
          {
            type: 'div',
            props: {
              style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' },
              children: [
                {
                  type: 'span',
                  props: {
                    style: { fontSize: '20px', fontWeight: 700, color: '#E5E7EB' },
                    children: `FUENTE: ${source}`,
                  },
                },
                {
                  type: 'span',
                  props: {
                    style: { fontSize: '17px', fontWeight: 700, color: '#F59E0B' },
                    children: sha,
                  },
                },
              ],
            },
          },
        ],
      },
    },
    input.outPath,
    input.fonts,
    920,
    560
  );
}

export async function renderInvestigationBenchmarkChartPlatePng(
  input: InvestigationVideoBenchmarkChart & { outPath: string; fonts: LoadedFonts }
): Promise<boolean> {
  const validBars = input.bars
    .filter((b) => Number.isFinite(b.value) && b.value > 0)
    .slice(0, 4);
  if (validBars.length === 0) return false;
  const maxVal = Math.max(...validBars.map((b) => b.value));
  const title = cleanEditorialText(input.title).slice(0, 56);
  const unit = cleanEditorialText(input.unitLabel).toUpperCase().slice(0, 22);
  const note = input.note ? cleanEditorialText(input.note).slice(0, 88) : '';

  await renderOutfitSvgToPng(
    {
      type: 'div',
      props: {
        style: {
          width: '920px',
          height: '580px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          backgroundColor: '#0E1116',
          border: '2px solid rgba(255, 255, 255, 0.16)',
          borderTop: '10px solid #B91C1C',
          padding: '34px 38px',
          fontFamily: 'Outfit',
          borderRadius: '10px',
        },
        children: [
          {
            type: 'div',
            props: {
              style: { display: 'flex', flexDirection: 'column', gap: '6px' },
              children: [
                {
                  type: 'span',
                  props: {
                    style: { fontSize: '18px', fontWeight: 900, letterSpacing: '0.14em', color: '#F59E0B' },
                    children: `DATOS COMPARATIVOS · ${unit}`,
                  },
                },
                {
                  type: 'span',
                  props: {
                    style: { fontSize: '36px', fontWeight: 900, color: '#FFFFFF', lineHeight: 1.12 },
                    children: title,
                  },
                },
              ],
            },
          },
          {
            type: 'div',
            props: {
              style: { display: 'flex', flexDirection: 'column', gap: '24px' },
              children: validBars.map((bar) => {
                const pct = Math.max(8, Math.round((bar.value / maxVal) * 100));
                const disp = bar.displayValue
                  ? cleanEditorialText(bar.displayValue).slice(0, 20)
                  : String(bar.value);
                return {
                  type: 'div',
                  props: {
                    style: { display: 'flex', flexDirection: 'column', gap: '8px' },
                    children: [
                      {
                        type: 'div',
                        props: {
                          style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' },
                          children: [
                            {
                              type: 'span',
                              props: {
                                style: { fontSize: '24px', fontWeight: 700, color: '#E5E7EB' },
                                children: cleanEditorialText(bar.label).slice(0, 32),
                              },
                            },
                            {
                              type: 'span',
                              props: {
                                style: {
                                  fontSize: '26px',
                                  fontWeight: 900,
                                  color: bar.highlight ? '#FDE047' : '#FFFFFF',
                                },
                                children: disp,
                              },
                            },
                          ],
                        },
                      },
                      {
                        type: 'div',
                        props: {
                          style: {
                            width: '100%',
                            height: '28px',
                            display: 'flex',
                            backgroundColor: 'rgba(255, 255, 255, 0.10)',
                            borderRadius: '4px',
                            overflow: 'hidden',
                          },
                          children: [
                            {
                              type: 'div',
                              props: {
                                style: {
                                  width: `${pct}%`,
                                  height: '28px',
                                  backgroundColor: bar.highlight ? '#F59E0B' : '#B91C1C',
                                },
                              },
                            },
                          ],
                        },
                      },
                    ],
                  },
                };
              }),
            },
          },
          {
            type: 'span',
            props: {
              style: { fontSize: '18px', fontWeight: 400, color: '#9CA3AF' },
              children: note || 'Fuente: registro público SERCOP / Cholofino Investigaciones.',
            },
          },
        ],
      },
    },
    input.outPath,
    input.fonts,
    920,
    580
  );
  return true;
}

export async function renderInvestigationTimelinePlatePng(input: {
  milestones: InvestigationVideoMilestone[];
  outPath: string;
  fonts: LoadedFonts;
}): Promise<boolean> {
  const items = input.milestones.filter((m) => m?.date && m?.label).slice(0, 3);
  if (items.length === 0) return false;

  await renderOutfitSvgToPng(
    {
      type: 'div',
      props: {
        style: {
          width: '920px',
          height: '520px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          backgroundColor: '#0E1116',
          border: '2px solid rgba(255, 255, 255, 0.16)',
          borderLeft: '10px solid #F59E0B',
          padding: '34px 40px',
          fontFamily: 'Outfit',
          borderRadius: '10px',
        },
        children: [
          {
            type: 'span',
            props: {
              style: { fontSize: '20px', fontWeight: 900, letterSpacing: '0.16em', color: '#FDE047' },
              children: 'CRONOLOGÍA DEL EXPEDIENTE',
            },
          },
          {
            type: 'div',
            props: {
              style: { display: 'flex', flexDirection: 'column', gap: '26px' },
              children: items.map((m) => ({
                type: 'div',
                props: {
                  style: {
                    display: 'flex',
                    flexDirection: 'row',
                    alignItems: 'flex-start',
                    gap: '22px',
                    borderLeft: '4px solid #F59E0B',
                    paddingLeft: '20px',
                  },
                  children: [
                    {
                      type: 'div',
                      props: {
                        style: { display: 'flex', flexDirection: 'column', gap: '4px' },
                        children: [
                          {
                            type: 'span',
                            props: {
                              style: { fontSize: '21px', fontWeight: 900, color: '#F59E0B' },
                              children: cleanEditorialText(m.date).slice(0, 20),
                            },
                          },
                          {
                            type: 'span',
                            props: {
                              style: { fontSize: '29px', fontWeight: 700, color: '#FFFFFF', lineHeight: 1.2 },
                              children: cleanEditorialText(m.label).slice(0, 88),
                            },
                          },
                        ],
                      },
                    },
                  ],
                },
              })),
            },
          },
          {
            type: 'span',
            props: {
              style: { fontSize: '18px', fontWeight: 700, color: '#9CA3AF' },
              children: 'CHOLOFINO INVESTIGACIONES · CUENCA',
            },
          },
        ],
      },
    },
    input.outPath,
    input.fonts,
    920,
    520
  );
  return true;
}

export async function renderInvestigationResponsePlatePng(
  input: InvestigationVideoInstitutionalResponse & { outPath: string; fonts: LoadedFonts }
): Promise<void> {
  const statusMap: Record<InvestigationVideoInstitutionalResponse['status'], string> = {
    pending: 'PENDIENTE DE RESPUESTA',
    requested: 'SOLICITUD LOTAIP ENVIADA',
    received: 'RESPUESTA RECIBIDA',
    declined: 'DECLINÓ RESPONDER',
  };
  const statusColor = input.status === 'received' ? '#22C55E' : '#F59E0B';
  const entity = cleanEditorialText(input.entity).slice(0, 56);
  const summary = cleanEditorialText(input.summary).slice(0, 160);
  const cta = cleanEditorialText(input.dossierUrl || 'cholofino.com/investigaciones/').slice(0, 52);

  await renderOutfitSvgToPng(
    {
      type: 'div',
      props: {
        style: {
          width: '920px',
          height: '440px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          backgroundColor: '#0E1116',
          border: '2px solid rgba(255, 255, 255, 0.18)',
          borderTop: `10px solid ${statusColor}`,
          padding: '32px 38px',
          fontFamily: 'Outfit',
          borderRadius: '10px',
        },
        children: [
          {
            type: 'div',
            props: {
              style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' },
              children: [
                {
                  type: 'span',
                  props: {
                    style: { fontSize: '20px', fontWeight: 900, letterSpacing: '0.14em', color: '#FFFFFF' },
                    children: 'DERECHO DE RÉPLICA · LOTAIP',
                  },
                },
                {
                  type: 'span',
                  props: {
                    style: {
                      fontSize: '18px',
                      fontWeight: 900,
                      color: '#0E1116',
                      backgroundColor: statusColor,
                      padding: '6px 14px',
                      borderRadius: '999px',
                    },
                    children: statusMap[input.status],
                  },
                },
              ],
            },
          },
          {
            type: 'div',
            props: {
              style: { display: 'flex', flexDirection: 'column', gap: '10px' },
              children: [
                {
                  type: 'span',
                  props: {
                    style: { fontSize: '30px', fontWeight: 900, color: '#FDE047' },
                    children: entity,
                  },
                },
                {
                  type: 'span',
                  props: {
                    style: { fontSize: '27px', fontWeight: 400, color: '#E5E7EB', lineHeight: 1.3 },
                    children: summary,
                  },
                },
              ],
            },
          },
          {
            type: 'span',
            props: {
              style: { fontSize: '21px', fontWeight: 900, color: '#F59E0B', letterSpacing: '0.04em' },
              children: `EXPEDIENTE COMPLETO: ${cta}`,
            },
          },
        ],
      },
    },
    input.outPath,
    input.fonts,
    920,
    440
  );
}

export async function renderNewsReelEditorialLite(input: {
  props: RemotionNewsReelProps;
  workDir: string;
  outMp4Path: string;
  fonts: LoadedFonts;
  fps?: number;
}): Promise<{
  outputPath: string;
  durationSec: number;
  renderMs: number;
  captionFrames: number;
}> {
  const t0 = Date.now();
  const fps = input.fps ?? 24;
  const { props, workDir, outMp4Path, fonts } = input;

  mkdirSync(workDir, { recursive: true });
  mkdirSync(dirname(outMp4Path), { recursive: true });

  const scenePlacements: Array<{
    imagePath: string;
    videoPath?: string;
    videoStartSec?: number;
    videoDurationSec?: number;
    videoTag?: string;
    startSec: number;
    endSec: number;
    durationSec: number;
    bigNumber?: string;
    bigNumberLabel?: string;
    lowerThird?: { name: string; role: string };
  }> = [];
  let cursorSec = 0;
  for (const s of props.scenes) {
    const dur = Math.max(1.2, Number(s.durationSec.toFixed(3)));
    scenePlacements.push({
      imagePath: s.imagePath,
      videoPath: s.videoPath,
      videoStartSec: s.videoStartSec,
      videoDurationSec: s.videoDurationSec,
      videoTag: s.videoTag,
      startSec: Number(cursorSec.toFixed(3)),
      endSec: Number((cursorSec + dur).toFixed(3)),
      durationSec: dur,
      bigNumber: s.bigNumber,
      bigNumberLabel: s.bigNumberLabel,
      lowerThird: s.lowerThird,
    });
    cursorSec = Number((cursorSec + dur).toFixed(3));
  }
  const totalDurationSec = Math.max(4, cursorSec);
  const minSceneDur = Math.min(...scenePlacements.map((s) => s.durationSec));
  const xf = Math.min(
    props.isUrgent ? 0.18 : 0.24,
    Number((minSceneDur * 0.3).toFixed(3))
  );

  // 1. Chrome permanente: gradiente cinematográfico, badge de categoría + crédito arriba (>210px) y riel de barra inferior
  const chromePath = resolve(workDir, 'ed_chrome.png');
  const sourceText = cleanEditorialText(props.sourceLabel).toUpperCase().slice(0, 62);
  const badgeText = cleanEditorialText(props.badgeLabel || '').toUpperCase().slice(0, 22);
  const accentColor = props.isUrgent ? RED_ACCENT : '#D97706';
  const hookAccentColor = props.isUrgent ? '#F87171' : '#FBBF24';
  // El sombreado que hace legible el texto sobre fotos va en su propia capa: encima del papel lo ensuciaba.
  await renderOutfitSvgToPng(
    {
      type: 'div',
      props: {
        style: {
          width: '1080px',
          height: '1920px',
          display: 'flex',
          background:
            'linear-gradient(180deg, rgba(6,8,12,0.58) 0%, rgba(6,8,12,0.30) 22%, rgba(6,8,12,0.0) 42%, rgba(6,8,12,0.0) 52%, rgba(6,8,12,0.34) 72%, rgba(6,8,12,0.62) 100%)',
        },
      },
    },
    resolve(workDir, 'ed_shade.png'),
    fonts,
    1080,
    1920
  );
  await renderOutfitSvgToPng(
    {
      type: 'div',
      props: {
        style: {
          width: '1080px',
          height: '1920px',
          display: 'flex',
          position: 'relative',
        },
        children: [
          {
            type: 'div',
            props: {
              style: {
                position: 'absolute',
                top: '216px',
                left: '60px',
                width: '880px',
                display: 'flex',
                flexDirection: 'row',
                alignItems: 'center',
                gap: '14px',
              },
              children: [
                ...(badgeText
                  ? [
                      {
                        type: 'div',
                        props: {
                          style: {
                            backgroundColor: accentColor,
                            color: '#FFFFFF',
                            fontFamily: 'Outfit',
                            fontSize: '18px',
                            fontWeight: 900,
                            letterSpacing: '0.08em',
                            padding: '6px 14px',
                            borderRadius: '6px',
                            flexShrink: 0,
                          },
                          children: badgeText,
                        },
                      },
                    ]
                  : [
                      {
                        type: 'div',
                        props: {
                          style: {
                            width: '6px',
                            height: '22px',
                            backgroundColor: RED_ACCENT,
                            flexShrink: 0,
                          },
                        },
                      },
                    ]),
                {
                  type: 'div',
                  props: {
                    style: {
                      fontFamily: 'Outfit',
                      fontSize: '21px',
                      fontWeight: 700,
                      letterSpacing: '0.09em',
                      color: 'rgba(255, 255, 255, 0.94)',
                      textShadow: '0 2px 10px rgba(0, 0, 0, 0.85)',
                    },
                    children: sourceText || 'CHOLOFINO NOTICIAS',
                  },
                },
              ],
            },
          },
          {
            type: 'div',
            props: {
              style: {
                position: 'absolute',
                top: '1542px',
                left: '0px',
                width: '1080px',
                height: '6px',
                backgroundColor: 'rgba(255, 255, 255, 0.20)',
              },
            },
          },
        ],
      },
    },
    chromePath,
    fonts,
    1080,
    1920
  );

  const isInvestigacionMode = props.editorialMode === 'investigacion';
  const progressBarPath = resolve(workDir, 'ed_progress.png');
  await sharp({
    create: {
      width: 1080,
      height: 6,
      channels: 4,
      background: isInvestigacionMode
        ? { r: 245, g: 158, b: 11, alpha: 1 }
        : props.isUrgent
          ? { r: 220, g: 38, b: 38, alpha: 1 }
          : { r: 245, g: 158, b: 11, alpha: 1 },
    },
  })
    .png()
    .toFile(progressBarPath);

  let invRibbonFile: string | null = null;
  const invPlates: Array<{ file: string; startSec: number; endSec: number; y: number }> = [];
  if (isInvestigacionMode) {
    invRibbonFile = 'ed_inv_ribbon.png';
    await renderInvestigationTopRibbonPng({
      outPath: resolve(workDir, invRibbonFile),
      fonts,
      kickerLabel: props.badgeLabel?.trim()
        ? `EXPEDIENTE CHOLOFINO · ${cleanEditorialText(props.badgeLabel).toUpperCase().slice(0, 22)}`
        : 'EXPEDIENTE CHOLOFINO · INVESTIGACIÓN',
    });

    const cards = props.investigationCards;
    const plateJobs: Array<{ file: string; y: number; build: (p: string) => Promise<boolean> }> = [];
    if (cards?.documentQuote) {
      plateJobs.push({
        file: 'ed_inv_doc.png',
        y: 340,
        build: async (p) => {
          await renderInvestigationDocumentPlatePng({ ...cards.documentQuote!, outPath: p, fonts });
          return true;
        },
      });
    }
    if (cards?.benchmarkChart && cards.benchmarkChart.bars.length > 0) {
      plateJobs.push({
        file: 'ed_inv_chart.png',
        y: 330,
        build: (p) => renderInvestigationBenchmarkChartPlatePng({ ...cards.benchmarkChart!, outPath: p, fonts }),
      });
    }
    if (cards?.timelineMilestones && cards.timelineMilestones.length > 0) {
      plateJobs.push({
        file: 'ed_inv_timeline.png',
        y: 350,
        build: (p) =>
          renderInvestigationTimelinePlatePng({
            milestones: cards.timelineMilestones!,
            outPath: p,
            fonts,
          }),
      });
    }
    if (cards?.institutionalResponse) {
      plateJobs.push({
        file: 'ed_inv_response.png',
        y: 390,
        build: async (p) => {
          await renderInvestigationResponsePlatePng({ ...cards.institutionalResponse!, outPath: p, fonts });
          return true;
        },
      });
    }

    const windowStart = Math.min(2.4, Math.max(1.2, totalDurationSec * 0.14));
    const windowEnd = Math.max(
      windowStart + 1.5,
      typeof props.outroStartSec === 'number' && props.outroStartSec > windowStart + 1
        ? props.outroStartSec - 0.2
        : totalDurationSec - 0.4
    );
    const slotCount = plateJobs.length;
    if (slotCount > 0 && windowEnd > windowStart) {
      const slotLen = (windowEnd - windowStart) / slotCount;
      for (let i = 0; i < slotCount; i += 1) {
        const job = plateJobs[i]!;
        const ok = await job.build(resolve(workDir, job.file));
        if (!ok) continue;
        const pStart = Number((windowStart + i * slotLen + 0.08).toFixed(3));
        const pEnd = Number(Math.max(pStart + 0.8, windowStart + (i + 1) * slotLen - 0.08).toFixed(3));
        invPlates.push({ file: job.file, startSec: pStart, endSec: pEnd, y: job.y });
      }
    }
  }

  // 2. Hook cinético de alto impacto en los primeros 1,5s (dato primero + bajada escalonada)
  const hookHeroFile = 'ed_hook_hero.png';
  const hookHeroPath = resolve(workDir, hookHeroFile);
  const openingStyle = selectReelOpeningStyle({
    hook: props.hook,
    badgeLabel: props.badgeLabel,
    isUrgent: props.isUrgent,
  });
  const kineticHook =
    props.kineticHook ||
    buildKineticOpeningHook({
      title: props.hook,
      hook: props.hook,
      badge: props.badgeLabel,
      isUrgent: props.isUrgent,
    });
  const firstSceneDur = scenePlacements[0]?.durationSec ?? 2.4;
  const hookEndSec = Number(Math.max(1.5, Math.min(2.4, firstSceneDur - 0.08)).toFixed(3));
  await renderKineticHookHeroPng({
    style: openingStyle,
    kinetic: kineticHook,
    isUrgent: props.isUrgent,
    outPath: hookHeroPath,
    fonts,
  });
  let hookSubFile: string | null = null;
  if (kineticHook.subLine) {
    hookSubFile = 'ed_hook_sub.png';
    await renderKineticHookSubPng({
      subLine: kineticHook.subLine,
      isUrgent: props.isUrgent,
      outPath: resolve(workDir, hookSubFile),
      fonts,
    });
  }

  const hasOutroCtaWindow =
    typeof props.outroStartSec === 'number' && props.outroStartSec < totalDurationSec - 0.8;
  const maxPreOutroSec = hasOutroCtaWindow
    ? Math.max(1.2, props.outroStartSec! - 0.14)
    : totalDurationSec - 0.2;

  // 3. Una sola cifra grande con conteo progresivo en 3 pasos (si aplica, siempre cerrando antes del CTA final)
  const bigNumScene = scenePlacements.find((s) => Boolean(s.bigNumber));
  const parsedBig = bigNumScene?.bigNumber
    ? parseEditorialBigNumber(bigNumScene.bigNumber, bigNumScene.bigNumberLabel)
    : null;
  const formatBigNumDisplay = (
    val: number,
    decimals: number,
    prefix: string,
    suffix?: string
  ) => {
    const formatted = decimals > 0 ? val.toFixed(decimals) : Math.round(val).toLocaleString('es-EC');
    const cleanSuffix = (suffix || '').trim();
    const unitSuffix = /^(%|K|M|B|km|h|d|g\/l)$/i.test(cleanSuffix)
      ? cleanSuffix === '%' || cleanSuffix === 'K' || cleanSuffix === 'M' || cleanSuffix === 'B'
        ? cleanSuffix
        : ` ${cleanSuffix}`
      : '';
    return `${prefix ? `${prefix} ` : ''}${formatted}${unitSuffix}`;
  };
  let bigNumTimeline: {
    animStartSec: number;
    frames: Array<{ file: string; startSec: number; endSec: number }>;
  } | null = null;
  if (bigNumScene && parsedBig && bigNumScene.startSec < maxPreOutroSec - 0.8) {
    const bnStart = Number((bigNumScene.startSec + 0.08).toFixed(3));
    const bnEnd = Number(
      Math.max(bnStart + 0.9, Math.min(bigNumScene.endSec - 0.15, maxPreOutroSec)).toFixed(3)
    );
    const finalFile = 'ed_bignum.png';
    await renderBigNumberCardPng(
      formatBigNumDisplay(parsedBig.target, parsedBig.decimals, parsedBig.prefix, parsedBig.suffix),
      parsedBig.label,
      resolve(workDir, finalFile),
      fonts
    );

    const bnFrames: Array<{ file: string; startSec: number; endSec: number }> = [];
    if (parsedBig.target >= 10 && bnEnd - bnStart >= 1.1) {
      const s1End = Number((bnStart + 0.15).toFixed(3));
      const s2Start = Number((bnStart + 0.151).toFixed(3));
      const s2End = Number((bnStart + 0.30).toFixed(3));
      const s3Start = Number((bnStart + 0.301).toFixed(3));
      await renderBigNumberCardPng(
        formatBigNumDisplay(parsedBig.target * 0.35, parsedBig.decimals, parsedBig.prefix, parsedBig.suffix),
        parsedBig.label,
        resolve(workDir, 'ed_bignum_s1.png'),
        fonts
      );
      await renderBigNumberCardPng(
        formatBigNumDisplay(parsedBig.target * 0.72, parsedBig.decimals, parsedBig.prefix, parsedBig.suffix),
        parsedBig.label,
        resolve(workDir, 'ed_bignum_s2.png'),
        fonts
      );
      bnFrames.push(
        { file: 'ed_bignum_s1.png', startSec: bnStart, endSec: s1End },
        { file: 'ed_bignum_s2.png', startSec: s2Start, endSec: s2End },
        { file: finalFile, startSec: s3Start, endSec: bnEnd }
      );
    } else {
      bnFrames.push({ file: finalFile, startSec: bnStart, endSec: bnEnd });
    }
    bigNumTimeline = { animStartSec: bnStart, frames: bnFrames };
  }

  // 3b. Pulso radar de telemetría satelital en zona segura superior-izquierda (evita doble pin encima del mapa)
  const mapPulseScene = scenePlacements.find(
    (s) => !s.videoPath && MAP_SCENE_FILE_RE.test(s.imagePath) && s.startSec < maxPreOutroSec - 0.8
  );
  let mapPulseInfo: { file: string; startSec: number; endSec: number } | null = null;
  if (mapPulseScene) {
    const pulseStroke = props.isUrgent ? '#EF4444' : '#F59E0B';
    const pulseFill = props.isUrgent ? 'rgba(239, 68, 68, 0.24)' : 'rgba(245, 158, 11, 0.24)';
    const pulseFile = 'ed_map_pulse.png';
    await renderOutfitSvgToPng(
      {
        type: 'div',
        props: {
          style: {
            width: '440px',
            height: '64px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'flex-start',
            backgroundColor: 'transparent',
            fontFamily: 'Outfit',
          },
          children: [
            {
              type: 'div',
              props: {
                style: {
                  display: 'flex',
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: '12px',
                  padding: '10px 18px',
                  backgroundColor: 'rgba(20, 18, 16, 0.90)',
                  border: '1.5px solid rgba(255, 255, 255, 0.22)',
                  borderRadius: '14px',
                },
                children: [
                  {
                    type: 'svg',
                    props: {
                      width: 28,
                      height: 28,
                      viewBox: '0 0 28 28',
                      fill: 'none',
                      children: [
                        {
                          type: 'circle',
                          props: { cx: 14, cy: 14, r: 12, fill: pulseFill, stroke: pulseStroke, strokeWidth: 2 },
                        },
                        {
                          type: 'circle',
                          props: { cx: 14, cy: 14, r: 5, fill: pulseStroke, stroke: '#FFFFFF', strokeWidth: 2 },
                        },
                      ],
                    },
                  },
                  {
                    type: 'span',
                    props: {
                      style: {
                        fontSize: '22px',
                        fontWeight: 800,
                        letterSpacing: '0.06em',
                        color: '#F8FAFC',
                      },
                      children: 'MAPA SATELITAL · CUENCA',
                    },
                  },
                ],
              },
            },
          ],
        },
      },
      resolve(workDir, pulseFile),
      fonts,
      440,
      64
    );
    const mpStart = Number((mapPulseScene.startSec + 0.08).toFixed(3));
    const mpEnd = Number(
      Math.max(mpStart + 0.8, Math.min(mapPulseScene.endSec - 0.12, maxPreOutroSec)).toFixed(3)
    );
    mapPulseInfo = { file: pulseFile, startSec: mpStart, endSec: mpEnd };
  }

  // 3c. Segundo impacto de retención en ventana crítica 3s-9s (ed_mid_beat.png) + pregunta de debate pre-cierre (ed_debate_prompt.png)
  const rangesOverlap = (aStart: number, aEnd: number, bStart: number, bEnd: number) =>
    Math.max(aStart, bStart) < Math.min(aEnd, bEnd) + 0.12;
  const blockedTopRanges: Array<{ startSec: number; endSec: number }> = [];
  if (bigNumTimeline && bigNumTimeline.frames.length > 0) {
    blockedTopRanges.push({
      startSec: bigNumTimeline.frames[0]!.startSec,
      endSec: bigNumTimeline.frames[bigNumTimeline.frames.length - 1]!.endSec,
    });
  }
  if (mapPulseInfo) {
    blockedTopRanges.push({ startSec: mapPulseInfo.startSec, endSec: mapPulseInfo.endSec });
  }

  // La pregunta solo ocupa la pantalla cuando el locutor la dice; si no, va en el cierre y no tapa la noticia.
  // En los videos dibujados la pregunta ya tiene su propio dibujo: nunca se tapa con una pantalla oscura.
  const preguntaDichaEn = !props.sinGancho && props.closingQuestion?.trim()
    ? props.captions.find((c) => c.word.includes('¿') && c.start > hookEndSec + 1 && c.start < maxPreOutroSec - 1.4)?.start
    : undefined;
  const reserveForDebateSec = preguntaDichaEn !== undefined && maxPreOutroSec >= 6.8 ? 2.1 : 0.18;
  let midBeatInfo: { file: string; startSec: number; endSec: number } | null = null;
  if (props.midBeatCallout && maxPreOutroSec > 3.6) {
    const candidateIdx = [2, 1, 3].find((idx) => {
      const s = scenePlacements[idx];
      if (!s) return false;
      if (s.bigNumber || MAP_SCENE_FILE_RE.test(s.imagePath)) return false;
      if (/editorial_facts_card|incident_diagram_/i.test(s.imagePath)) return false;
      return s.startSec >= 1.9 && s.startSec < maxPreOutroSec - 1.2;
    });
    if (candidateIdx !== undefined) {
      const targetScene = scenePlacements[candidateIdx]!;
      const mbStart = Number(Math.max(hookEndSec + 0.25, targetScene.startSec + 0.12).toFixed(3));
      const mbEnd = Number(
        Math.min(
          targetScene.startSec + 3.1,
          maxPreOutroSec - reserveForDebateSec,
          // Los dibujos y mapas traen su propio texto arriba: el dato sale antes de que entren.
          ...scenePlacements
            .filter((s, i) => i > candidateIdx && (/editorial_facts_card|incident_diagram_/i.test(s.imagePath) || MAP_SCENE_FILE_RE.test(s.imagePath)))
            .map((s) => s.startSec - 0.05)
        ).toFixed(3)
      );
      if (
        mbEnd - mbStart >= 1.0 &&
        !blockedTopRanges.some((r) => rangesOverlap(mbStart, mbEnd, r.startSec, r.endSec))
      ) {
        const mbFile = 'ed_mid_beat.png';
        await renderRetentionCalloutCardPng({
          kicker: props.midBeatCallout.kicker,
          headline: props.midBeatCallout.headline,
          accentColor,
          outPath: resolve(workDir, mbFile),
          fonts,
        });
        midBeatInfo = { file: mbFile, startSec: mbStart, endSec: mbEnd };
        blockedTopRanges.push({ startSec: mbStart, endSec: mbEnd });
      }
    }
  }

  // 4. Rótulo inferior limpio con barra roja (si aplica, calculado antes del debate para evitar solapamientos en y=1358..1550)
  const ltScene = scenePlacements.find((s) => Boolean(s.lowerThird));
  let lowerThirdInfo: { file: string; startSec: number; endSec: number } | null = null;
  if (ltScene?.lowerThird && ltScene.startSec < maxPreOutroSec - 0.8) {
    const ltPath = resolve(workDir, 'ed_lowerthird.png');
    const ltName = cleanEditorialText(ltScene.lowerThird.name).slice(0, 76);
    const ltRole = cleanEditorialText(ltScene.lowerThird.role).slice(0, 110);
    await renderOutfitSvgToPng(
      {
        type: 'div',
        props: {
          style: {
            width: '860px',
            height: '185px',
            display: 'flex',
            flexDirection: 'row',
            alignItems: 'flex-start',
            backgroundColor: 'transparent',
          },
          children: [
            {
              type: 'div',
              props: {
                style: {
                  display: 'flex',
                  flexDirection: 'row',
                  alignItems: 'stretch',
                  backgroundColor: 'rgba(10, 12, 16, 0.84)',
                  maxWidth: '860px',
                  fontFamily: 'Outfit',
                },
                children: [
                  {
                    type: 'div',
                    props: {
                      style: {
                        width: '9px',
                        backgroundColor: RED_ACCENT,
                        flexShrink: 0,
                      },
                    },
                  },
                  {
                    type: 'div',
                    props: {
                      style: {
                        display: 'flex',
                        flexDirection: 'column',
                        padding: '14px 24px 14px 18px',
                      },
                      children: [
                        {
                          type: 'div',
                          props: {
                            style: {
                              fontSize: '33px',
                              fontWeight: 900,
                              lineHeight: 1.12,
                              color: '#FFFFFF',
                              letterSpacing: '-0.01em',
                            },
                            children: ltName,
                          },
                        },
                        {
                          type: 'div',
                          props: {
                            style: {
                              fontSize: '23px',
                              fontWeight: 400,
                              lineHeight: 1.2,
                              color: '#D1D5DB',
                              marginTop: '4px',
                            },
                            children: ltRole,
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
      ltPath,
      fonts,
      860,
      185
    );
    const ltStart = Number((ltScene.startSec + 0.15).toFixed(3));
    const reserveLowerForDebate = preguntaDichaEn !== undefined && maxPreOutroSec >= 6.8 ? 1.75 : 0.2;
    const ltEnd = Number(
      Math.max(
        ltStart + 0.8,
        Math.min(
          ltScene.endSec - 0.2,
          Math.max(ltStart + 1.4, maxPreOutroSec - reserveLowerForDebate)
        )
      ).toFixed(3)
    );
    lowerThirdInfo = { file: 'ed_lowerthird.png', startSec: ltStart, endSec: ltEnd };
  }

  // 4a. Pregunta de debate pre-cierre en franja inferior segura (y=1358, bajo subtítulos y sin invadir placas superiores)
  let debatePromptInfo: { file: string; startSec: number; endSec: number } | null = null;
  if (props.closingQuestion?.trim() && preguntaDichaEn !== undefined && maxPreOutroSec >= 6.8) {
    const bottomBlockedEnd = lowerThirdInfo ? lowerThirdInfo.endSec : hookEndSec;
    const midBeatEnd = midBeatInfo ? midBeatInfo.endSec : hookEndSec;
    let dpInicio = Math.max(hookEndSec + 0.5, bottomBlockedEnd + 0.18, midBeatEnd + 0.15, preguntaDichaEn);
    // No se monta sobre la cifra ni sobre el mapa si después de ellos todavía cabe.
    for (const r of [...blockedTopRanges].sort((x, y) => x.startSec - y.startSec)) {
      if (rangesOverlap(dpInicio, dpInicio + 2.1, r.startSec, r.endSec) && r.endSec + 1.4 < maxPreOutroSec) {
        dpInicio = r.endSec + 0.15;
      }
    }
    const dpStart = Number(dpInicio.toFixed(3));
    const dpEnd = Number(Math.min(dpStart + 2.1, maxPreOutroSec).toFixed(3));
    if (dpEnd - dpStart >= 1.2) {
      const dpFile = 'ed_debate_prompt.png';
      await renderFullscreenQuestionPng({
        question: props.closingQuestion,
        accentColor: props.isUrgent ? '#F87171' : '#FBBF24',
        outPath: resolve(workDir, dpFile),
        fonts,
      });
      debatePromptInfo = { file: dpFile, startSec: dpStart, endSec: dpEnd };
    }
  }

  // 4b. Cierre de marca con revelado horizontal + paralaje en 3 planos (Logo Cholofino + cholofino.com + FB/Messenger/Instagram)
  let outroBrandInfo: {
    veilFile: string;
    logoFile: string;
    brandFile: string;
    socialsFile: string;
    questionFile?: string;
    startSec: number;
    endSec: number;
  } | null = null;
  if (typeof props.outroStartSec === 'number' && props.outroStartSec < totalDurationSec - 0.8) {
    const veilPath = resolve(workDir, 'ed_outro_veil.png');
    const logoOutPath = resolve(workDir, 'ed_outro_logo.png');
    const brandOutPath = resolve(workDir, 'ed_outro_brand.png');
    const socialsOutPath = resolve(workDir, 'ed_outro_socials.png');

    // El cierre va sobre el mismo papel, con los cerros por debajo de la marca para que ninguna línea la cruce.
    writeFileSync(veilPath, await renderFondoTinta({ width: 1080, height: 1920, tipo: 'cerros', baja: 380 }));
    const conPregunta = Boolean(props.closingQuestion?.trim()) && !debatePromptInfo;
    if (conPregunta) {
      await renderOutroQuestionPng({
        question: props.closingQuestion!,
        outPath: resolve(workDir, 'ed_outro_question.png'),
        fonts,
      });
    }

    const logoDataUri = await resolveOutroLogoDataUri(props.logoPath);
    await renderOutfitSvgToPng(
      {
        type: 'div',
        props: {
          style: {
            width: '360px',
            height: '260px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: 'transparent',
          },
          children: [
            {
              type: 'div',
              props: {
                style: {
                  width: '240px',
                  height: '240px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderRadius: '44px',
                  backgroundColor: '#141210',
                  border: '3px solid rgba(251, 191, 36, 0.55)',
                  overflow: 'hidden',
                },
                children: [
                  logoDataUri
                    ? {
                        type: 'img',
                        props: {
                          src: logoDataUri,
                          width: 216,
                          height: 216,
                          style: { width: '216px', height: '216px', borderRadius: '34px' },
                        },
                      }
                    : buildInlineLogoFallbackSvg(),
                ],
              },
            },
          ],
        },
      },
      logoOutPath,
      fonts,
      360,
      260
    );

    await renderOutfitSvgToPng(
      {
        type: 'div',
        props: {
          style: {
            width: '880px',
            height: '156px',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '12px',
            backgroundColor: 'transparent',
            fontFamily: 'Outfit',
          },
          children: [
            {
              type: 'div',
              props: {
                style: {
                  fontSize: '50px',
                  fontWeight: 900,
                  letterSpacing: '0.14em',
                  color: '#231D19',
                  lineHeight: 1,
                },
                children: esNotaDolorosa(props.hook || '') ? 'CHOLOFINO' : 'SIGUE A CHOLOFINO',
              },
            },
            {
              type: 'div',
              props: {
                style: {
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: 'rgba(24, 21, 19, 0.92)',
                  border: `2px solid ${RED_ACCENT}`,
                  borderRadius: '999px',
                  padding: '8px 30px',
                  fontSize: '30px',
                  fontWeight: 900,
                  letterSpacing: '0.03em',
                  color: '#FBBF24',
                },
                children: 'cholofino.com',
              },
            },
          ],
        },
      },
      brandOutPath,
      fonts,
      880,
      156
    );

    await renderOutfitSvgToPng(
      {
        type: 'div',
        props: {
          style: {
            width: '880px',
            height: '148px',
            display: 'flex',
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '44px',
            backgroundColor: 'transparent',
            fontFamily: 'Outfit',
          },
          children: [
            // Facebook
            {
              type: 'div',
              props: {
                style: {
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: '8px',
                },
                children: [
                  {
                    type: 'div',
                    props: {
                      style: {
                        width: '74px',
                        height: '74px',
                        borderRadius: '20px',
                        backgroundColor: '#1877F2',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        border: '2px solid rgba(255, 255, 255, 0.25)',
                      },
                      children: [
                        {
                          type: 'svg',
                          props: {
                            width: 38,
                            height: 38,
                            viewBox: '0 0 24 24',
                            fill: 'none',
                            children: [
                              {
                                type: 'path',
                                props: {
                                  d: 'M14 13.5h2.5l1-4H14v-2c0-1.03 0-2 2-2h1.5V2.14c-.326-.043-1.557-.14-2.857-.14C11.928 2 10 3.657 10 6.7v2.8H7v4h3V22h4v-8.5Z',
                                  fill: '#FFFFFF',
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
                      style: { fontSize: '18px', fontWeight: 700, color: '#231D19' },
                      children: 'Facebook',
                    },
                  },
                ],
              },
            },
            // Messenger
            {
              type: 'div',
              props: {
                style: {
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: '8px',
                },
                children: [
                  {
                    type: 'div',
                    props: {
                      style: {
                        width: '74px',
                        height: '74px',
                        borderRadius: '20px',
                        backgroundImage: 'linear-gradient(135deg, #00B2FF 0%, #006AFF 55%, #A033FF 100%)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        border: '2px solid rgba(255, 255, 255, 0.25)',
                      },
                      children: [
                        {
                          type: 'svg',
                          props: {
                            width: 38,
                            height: 38,
                            viewBox: '0 0 24 24',
                            fill: 'none',
                            children: [
                              {
                                type: 'path',
                                props: {
                                  d: 'M12 2C6.477 2 2 6.145 2 11.243c0 2.912 1.447 5.512 3.713 7.21V22l3.4-1.868c.906.252 1.868.387 2.887.387 5.523 0 10-4.145 10-9.243C22 6.145 17.523 2 12 2Z',
                                  fill: '#FFFFFF',
                                },
                              },
                              {
                                type: 'path',
                                props: {
                                  d: 'M6.9 14.1l3.05-4.82 2.48 2.42 4.67-2.42-3.04 4.82-2.48-2.42-4.68 2.42Z',
                                  fill: '#006AFF',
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
                      style: { fontSize: '18px', fontWeight: 700, color: '#231D19' },
                      children: 'Messenger',
                    },
                  },
                ],
              },
            },
            // Instagram
            {
              type: 'div',
              props: {
                style: {
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: '8px',
                },
                children: [
                  {
                    type: 'div',
                    props: {
                      style: {
                        width: '74px',
                        height: '74px',
                        borderRadius: '20px',
                        backgroundImage: 'linear-gradient(135deg, #F58529 0%, #DD2A7B 52%, #8134AF 100%)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        border: '2px solid rgba(255, 255, 255, 0.25)',
                      },
                      children: [
                        {
                          type: 'svg',
                          props: {
                            width: 38,
                            height: 38,
                            viewBox: '0 0 24 24',
                            fill: 'none',
                            children: [
                              {
                                type: 'rect',
                                props: {
                                  x: 3,
                                  y: 3,
                                  width: 18,
                                  height: 18,
                                  rx: 5,
                                  stroke: '#FFFFFF',
                                  strokeWidth: 2.3,
                                },
                              },
                              {
                                type: 'circle',
                                props: {
                                  cx: 12,
                                  cy: 12,
                                  r: 4,
                                  stroke: '#FFFFFF',
                                  strokeWidth: 2.3,
                                },
                              },
                              {
                                type: 'circle',
                                props: {
                                  cx: 17.5,
                                  cy: 6.5,
                                  r: 1.4,
                                  fill: '#FFFFFF',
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
                      style: { fontSize: '18px', fontWeight: 700, color: '#231D19' },
                      children: 'Instagram',
                    },
                  },
                ],
              },
            },
          ],
        },
      },
      socialsOutPath,
      fonts,
      880,
      148
    );

    outroBrandInfo = {
      veilFile: 'ed_outro_veil.png',
      logoFile: 'ed_outro_logo.png',
      brandFile: 'ed_outro_brand.png',
      socialsFile: 'ed_outro_socials.png',
      ...(conPregunta ? { questionFile: 'ed_outro_question.png' } : {}),
      startSec: Number(Math.max(0.5, props.outroStartSec).toFixed(3)),
      endSec: Number(totalDurationSec.toFixed(3)),
    };
  }

  // 5. Subtítulos palabra por palabra en zona segura de Facebook (y=1025..1335)
  const blankCapName = 'ed_cap_blank.png';
  await sharp({
    create: {
      width: 880,
      height: 310,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .png()
    .toFile(resolve(workDir, blankCapName));

  const chunks = groupEditorialCaptions(props.captions, 3, 20);
  const timeline = buildCaptionTimeline(chunks, totalDurationSec);
  const stateToFile = new Map<string, string>();
  stateToFile.set('-1:-1', blankCapName);

  const manifestEntries: Array<{ file: string; durationSec: number }> = [];
  for (const seg of timeline) {
    const key = `${seg.chunkIndex}:${seg.activeWordIndex}`;
    let fileName = stateToFile.get(key);
    if (!fileName) {
      const chunk = chunks[seg.chunkIndex];
      if (!chunk) {
        fileName = blankCapName;
      } else {
        fileName = `ed_cap_${String(seg.chunkIndex).padStart(3, '0')}_${seg.activeWordIndex < 0 ? 'x' : String(seg.activeWordIndex).padStart(2, '0')}.png`;
        await renderOutfitSvgToPng(
          {
            type: 'div',
            props: {
              style: {
                width: '880px',
                height: '310px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: 'transparent',
                fontFamily: 'Outfit',
              },
              children: [
                {
                  type: 'div',
                  props: {
                    style: {
                      display: 'flex',
                      flexWrap: 'wrap',
                      flexDirection: 'row',
                      justifyContent: 'center',
                      columnGap: '6px',
                      rowGap: '10px',
                      alignItems: 'center',
                      maxWidth: '862px',
                      backgroundColor: 'transparent',
                      padding: '8px 6px',
                    },
                    children: chunk.words.map((w, idx) => {
                      const isActive = idx === seg.activeWordIndex;
                      return {
                        type: 'span',
                        props: {
                          style: {
                            fontSize: '68px',
                            fontWeight: 900,
                            lineHeight: 1.14,
                            letterSpacing: '-0.015em',
                            color: '#FFFFFF',
                            backgroundColor: isActive
                              ? props.isUrgent
                                ? RED_ACCENT
                                : '#D97706'
                              : 'transparent',
                            padding: '2px 14px 6px',
                            borderRadius: '14px',
                            textShadow:
                              '0 4px 16px rgba(0, 0, 0, 0.96), 0 2px 5px rgba(0, 0, 0, 0.98)',
                          },
                          children: w.word,
                        },
                      };
                    }),
                  },
                },
              ],
            },
          },
          resolve(workDir, fileName),
          fonts,
          880,
          310
        );
      }
      stateToFile.set(key, fileName);
    }
    manifestEntries.push({ file: fileName, durationSec: seg.durationSec });
  }

  const captionsManifestName = 'ed_captions.txt';
  writeFileSync(resolve(workDir, captionsManifestName), formatConcatManifest(manifestEntries), 'utf-8');

  // 6. Planos y capas: se arman por tramos para que quepan en la memoria del servidor
  const armado: PlanoParaArmar[] = [];
  const capas: CapaParaArmar[] = [];
  /** Imagen fija: se lee una sola vez y ffmpeg repite ese cuadro, en lugar de abrirla en cada cuadro. */
  const poner = (archivo: string, opciones: string) =>
    capas.push({ entrada: ['-i', archivo], filtro: (video, capa) => `[${video}][${capa}]overlay=${opciones}` });

  const planos = splitScenesIntoShots(scenePlacements);
  const cortes = planos.map((p, i) => (planos[i + 1]?.continua ? Number((1 / fps).toFixed(3)) : i < planos.length - 1 ? xf : 0));

  for (let i = 0; i < planos.length; i++) {
    const s = planos[i]!;
    const agregar = (entrada: string[], filtro: string) =>
      armado.push({ inicioSec: i === 0 ? 0 : planos[i - 1]!.endSec, finSec: s.endSec, entrada, filtro });
    const isLast = i === planos.length - 1;
    const renderDur = Number((s.durationSec + cortes[i]!).toFixed(3));
    const encuadre = s.cerrado
      ? 'scale=1296:2304:force_original_aspect_ratio=increase,crop=1080:1920'
      : 'scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920';
    if (s.videoPath && existsSync(s.videoPath)) {
      const startSec = Math.max(0, Number((s.videoStartSec ?? 0).toFixed(2)));
      const hasKnownDur =
        typeof s.videoDurationSec === 'number' && Number.isFinite(s.videoDurationSec);
      const fitsWithoutLoop = hasKnownDur && startSec + renderDur <= s.videoDurationSec! + 0.08;
      if (fitsWithoutLoop) {
        const readDur = Number((renderDur + 0.25).toFixed(3));
        agregar(
          ['-ss', startSec.toFixed(2), '-t', readDur.toFixed(3), '-i', s.videoPath],
          `trim=duration=${renderDur.toFixed(3)},setpts=PTS-STARTPTS,${encuadre},fps=${fps},format=yuv420p,settb=AVTB`
        );
      } else {
        const feedLimit = Number((startSec + renderDur + 1.0).toFixed(3));
        agregar(
          ['-stream_loop', '-1', '-t', feedLimit.toFixed(3), '-i', s.videoPath],
          `trim=start=${startSec.toFixed(2)}:duration=${renderDur.toFixed(3)},setpts=PTS-STARTPTS,${encuadre},fps=${fps},format=yuv420p,settb=AVTB`
        );
      }
      continue;
    }

    const frames = Math.max(12, Math.round(renderDur * fps));
    const denom = Math.max(1, frames - 1);
    const isGraphicPlate = /editorial_facts_card|incident_diagram_/i.test(s.imagePath);
    const isMapScene = !isGraphicPlate && MAP_SCENE_FILE_RE.test(s.imagePath);
    const motionMode = i % 4;
    const zExpr = isGraphicPlate
      ? `min(1.015,1+0.015*on/${denom})`
      : isMapScene
        ? `min(1.045,1+0.045*on/${denom})`
        : i === 0
          ? `min(1.17,1+0.06*min(1,on/8)+0.11*on/${denom})`
          : isLast
            ? `min(1.09,1.045+0.045*on/${denom})`
            : s.cerrado
              ? `min(1.34,1.24+0.10*on/${denom})`
              : motionMode === 2
                ? `max(1.0,1.13-0.13*on/${denom})`
                : `min(1.14,1+0.04*min(1,on/8)+0.10*on/${denom})`;
    const xExpr = isGraphicPlate
      ? 'iw/2-(iw/zoom/2)'
      : isLast
        ? `(iw-iw/zoom)/2-((iw-iw/zoom)/2)*0.7*(on/${denom}*2-1)`
        : !isMapScene && motionMode === 1
          ? `min(iw-iw/zoom,(iw-iw/zoom)*on/${denom})`
          : !isMapScene && motionMode === 3
            ? `max(0,(iw-iw/zoom)*(1-on/${denom}))`
            : 'iw/2-(iw/zoom/2)';

    agregar(
      ['-i', s.imagePath],
      `zoompan=z='${zExpr}':x='${xExpr}':y='ih/2-(ih/zoom/2)':d=${frames}:s=1080x1920:fps=${fps},format=yuv420p,settb=AVTB,setpts=PTS-STARTPTS`
    );
  }

  const transitionTimesSec: number[] = [];
  for (let i = 0; i < planos.length - 1; i++) {
    const nextScene = planos[i + 1]!;
    const nombre = nextScene.continua ? 'fade' : selectEditorialSceneTransition({
      index: i,
      nextImagePath: nextScene.imagePath,
      nextHasVideo: Boolean(nextScene.videoPath),
      isUrgent: props.isUrgent,
      isLastCut: i === planos.length - 2,
    });
    if (!nextScene.continua) transitionTimesSec.push(planos[i]!.endSec);
    armado[i]!.transicion = { nombre, duracionSec: cortes[i]! };
  }

  const totalSecStr = totalDurationSec.toFixed(3);

  const enPapel = scenePlacements
    .filter((s) => /incident_diagram_|editorial_facts_card/i.test(s.imagePath))
    .map((s) => `between(t\\,${s.startSec.toFixed(3)}\\,${s.endSec.toFixed(3)})`);
  poner('ed_shade.png', `0:0:eof_action=repeat${enPapel.length > 0 ? `:enable='not(${enPapel.join('+')})'` : ''}`);

  if (outroBrandInfo) {
    const st = outroBrandInfo.startSec;
    const end = outroBrandInfo.endSec;
    const stStr = st.toFixed(3);
    const endStr = end.toFixed(3);
    poner(outroBrandInfo.veilFile, `x='if(lt(t-${stStr}\\,0.36)\\,1080*(1-(t-${stStr})/0.36)*(1-(t-${stStr})/0.36)\\,0)':y=0:eof_action=repeat:enable='between(t\\,${stStr}\\,${endStr})'`);
  }
  poner(chromePath, `0:0:eof_action=repeat`);
  if (invRibbonFile) {
    poner(invRibbonFile, `60:142:eof_action=repeat`);
  }
  for (const plate of invPlates) {
    const pSt = plate.startSec.toFixed(3);
    const pEnd = plate.endSec.toFixed(3);
    poner(plate.file, `80:${plate.y}:eof_action=repeat:enable='between(t\\,${pSt}\\,${pEnd})'`);
  }

  if (!props.sinGancho) {
    poner(hookHeroFile, `x=58:y=256:eof_action=repeat:enable='between(t\\,0\\,${hookEndSec.toFixed(3)})'`);

    if (hookSubFile) {
      poner(hookSubFile, `x='if(lt(t-0.18\\,0.24)\\,58-110*(1-(t-0.18)/0.24)*(1-(t-0.18)/0.24)\\,58)':y=636:eof_action=repeat:enable='between(t\\,0.18\\,${hookEndSec.toFixed(3)})'`);
    }
  }

  const accentTimesSec: number[] = [];
  if (bigNumTimeline) {
    accentTimesSec.push(bigNumTimeline.animStartSec);
    const bnSt = bigNumTimeline.animStartSec.toFixed(3);
    for (let bIdx = 0; bIdx < bigNumTimeline.frames.length; bIdx++) {
      const bf = bigNumTimeline.frames[bIdx]!;
      poner(bf.file, `x='if(lt(t-${bnSt}\\,0.32)\\,60-140*(1-(t-${bnSt})/0.32)*(1-(t-${bnSt})/0.32)\\,60)':y=292:eof_action=repeat:enable='between(t\\,${bf.startSec.toFixed(3)}\\,${bf.endSec.toFixed(3)})'`);
    }
  }

  if (mapPulseInfo) {
    accentTimesSec.push(mapPulseInfo.startSec);
    const mSt = mapPulseInfo.startSec.toFixed(3);
    const mEnd = mapPulseInfo.endSec.toFixed(3);
    poner(mapPulseInfo.file, `x='if(lt(t-${mSt}\\,0.30)\\,60-96*(1-(t-${mSt})/0.30)*(1-(t-${mSt})/0.30)\\,60)':y=292:eof_action=repeat:enable='between(t\\,${mSt}\\,${mEnd})'`);
  }

  if (midBeatInfo) {
    accentTimesSec.push(midBeatInfo.startSec);
    const mbSt = midBeatInfo.startSec.toFixed(3);
    const mbEnd = midBeatInfo.endSec.toFixed(3);
    poner(midBeatInfo.file, `x='if(lt(t-${mbSt}\\,0.28)\\,58-120*(1-(t-${mbSt})/0.28)*(1-(t-${mbSt})/0.28)\\,58)':y=292:eof_action=repeat:enable='between(t\\,${mbSt}\\,${mbEnd})'`);
  }

  if (debatePromptInfo) {
    accentTimesSec.push(debatePromptInfo.startSec);
    const dpSt = debatePromptInfo.startSec.toFixed(3);
    const dpEnd = debatePromptInfo.endSec.toFixed(3);
    poner(debatePromptInfo.file, `0:0:eof_action=repeat:enable='between(t\\,${dpSt}\\,${dpEnd})'`);
  }

  if (lowerThirdInfo) {
    const ltSt = lowerThirdInfo.startSec.toFixed(3);
    const ltEnd = lowerThirdInfo.endSec.toFixed(3);
    poner(lowerThirdInfo.file, `x='if(lt(t-${ltSt},0.22),60-(1-(t-${ltSt})/0.22)*36,60)':y=1365:eof_action=repeat:enable='between(t,${ltSt},${ltEnd})'`);
  }

  for (const [k, tag] of [...new Set(scenePlacements.map((e) => e.videoTag).filter((t): t is string => Boolean(t)))].entries()) {
    const tagFile = `ed_tag_${k}.png`;
    await renderOutfitSvgToPng(
      {
        type: 'div',
        props: {
          style: {
            width: '460px',
            height: '40px',
            display: 'flex',
            alignItems: 'center',
            fontFamily: 'Outfit',
            fontSize: '24px',
            fontWeight: 700,
            color: 'rgba(255, 255, 255, 0.92)',
            textShadow: '0 2px 6px rgba(0, 0, 0, 0.95)',
          },
          children: tag,
        },
      },
      resolve(workDir, tagFile),
      fonts,
      460,
      40
    );
    const tramos = scenePlacements
      .filter((e) => e.videoTag === tag)
      .map((e) => `between(t\\,${e.startSec.toFixed(3)}\\,${e.endSec.toFixed(3)})`)
      .join('+');
    poner(tagFile, `62:1490:eof_action=repeat:enable='${tramos}'`);
  }

  if (outroBrandInfo) {
    const st = outroBrandInfo.startSec;
    const end = outroBrandInfo.endSec;
    const stStr = st.toFixed(3);
    const endStr = end.toFixed(3);

    const yLogo = outroBrandInfo.questionFile ? 460 : 390;
    if (outroBrandInfo.questionFile) {
      poner(outroBrandInfo.questionFile, `x='if(lt(t-${stStr}\\,0.4)\\,60+1040*(1-(t-${stStr})/0.4)*(1-(t-${stStr})/0.4)\\,60)':y=292:eof_action=repeat:enable='between(t\\,${stStr}\\,${endStr})'`);
    }

    // Las tres capas entran escalonadas y se quedan centradas: con deriva acababan descuadradas entre sí.
    // Plano 1 (Logo Cholofino): revelado horizontal desde la derecha
    poner(outroBrandInfo.logoFile, `x='if(lt(t-${stStr}\\,0.52)\\,360+780*(1-(t-${stStr})/0.52)*(1-(t-${stStr})/0.52)\\,360)':y=${yLogo}:eof_action=repeat:enable='between(t\\,${stStr}\\,${endStr})'`);

    // Plano 2 (CHOLOFINO + cholofino.com): escalonado +0.10s
    const st2 = Math.min(end - 0.35, st + 0.10);
    const st2Str = st2.toFixed(3);
    poner(outroBrandInfo.brandFile, `x='if(lt(t-${st2Str}\\,0.56)\\,100+940*(1-(t-${st2Str})/0.56)*(1-(t-${st2Str})/0.56)\\,100)':y=${yLogo + 268}:eof_action=repeat:enable='between(t\\,${st2Str}\\,${endStr})'`);

    // Plano 3 (Iconos Facebook · Messenger · Instagram): escalonado +0.20s
    const st3 = Math.min(end - 0.25, st + 0.20);
    const st3Str = st3.toFixed(3);
    poner(outroBrandInfo.socialsFile, `x='if(lt(t-${st3Str}\\,0.60)\\,100+1040*(1-(t-${st3Str})/0.60)*(1-(t-${st3Str})/0.60)\\,100)':y=${yLogo + 434}:eof_action=repeat:enable='between(t\\,${st3Str}\\,${endStr})'`);

    if (props.notaCierre?.trim()) {
      const notaFile = 'ed_outro_nota.png';
      await renderOutfitSvgToPng(
        {
          type: 'div',
          props: {
            style: {
              width: '880px',
              height: '60px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontFamily: 'Outfit',
              fontSize: '30px',
              fontWeight: 700,
              letterSpacing: '0.04em',
              color: '#F6ECD6',
            },
            children: cleanEditorialText(props.notaCierre).slice(0, 52),
          },
        },
        resolve(workDir, notaFile),
        fonts,
        880,
        60
      );
      poner(notaFile, `100:1300:eof_action=repeat:enable='between(t\\,${st3Str}\\,${endStr})'`);
    }
  }

  capas.push({
    entrada: ['-f', 'concat', '-safe', '0', '-i', captionsManifestName],
    filtro: (video, capa) => `[${capa}]fps=${fps},format=rgba,settb=AVTB,setpts=PTS-STARTPTS[capv];[${video}][capv]overlay=100:1025:shortest=0:eof_action=pass`,
  });
  poner('ed_progress.png', `x='-1080+(1080*t/${totalSecStr})':y=1542:eof_action=repeat`);

  // El sonido de los videos dibujados llega terminado: no se le suma nada más.
  const enableSfx = !props.sonidoListo && process.env.DISABLE_EDITORIAL_SFX !== 'true';
  const sonido = {
    entradas: ['-i', props.audioPath],
    filtros: [] as string[],
    salida: '1:a',
    opciones: ['-c:a', 'aac', '-b:a', props.sonidoListo ? '192k' : '128k'],
  };
  if (enableSfx) {
    sonido.entradas.push(
      ...buildEditorialSoundDesignSfxArgs({
        totalSecStr,
        transitionTimesSec,
        accentTimesSec,
        isUrgent: props.isUrgent,
      })
    );
    sonido.filtros.push(
      `[1:a]aresample=44100,aformat=channel_layouts=stereo[main_a]`,
      `[2:a]aresample=44100,aformat=channel_layouts=stereo,highpass=f=180,lowpass=f=3200[sfx_a]`,
      `[main_a][sfx_a]amix=inputs=2:duration=first:dropout_transition=1:normalize=0,alimiter=limit=0.92:attack=5:release=50[aout]`
    );
    sonido.salida = '[aout]';
  }

  armarPorPartes({
    planos: armado,
    capas,
    totalSec: totalDurationSec,
    fps,
    // Un solo hilo: el servidor tiene un procesador, y cada hilo extra guarda más cuadros en memoria.
    // Sin mirar cuadros por adelantado, x264 guarda unos 85 MB menos; con crf 28 la imagen queda igual o mejor que antes
    // (SSIM 0,9955 frente a 0,9950 con crf 26) a cambio de un archivo algo más pesado.
    compresion: ['-preset', 'veryfast', '-crf', '28', '-rc-lookahead', '0', '-bf', '1', '-maxrate', '3200k', '-bufsize', '6400k', '-threads', '1', '-pix_fmt', 'yuv420p'],
    sonido,
    workDir,
    outPath: outMp4Path,
  });

  return {
    outputPath: outMp4Path,
    durationSec: totalDurationSec,
    renderMs: Date.now() - t0,
    captionFrames: Math.max(0, stateToFile.size - 1),
  };
}
