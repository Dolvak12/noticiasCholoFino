import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { Resvg } from '@resvg/resvg-js';
import satori from 'satori';
import sharp from 'sharp';
import type { RemotionCaptionWord, RemotionNewsReelProps } from './remotionBridge.js';
import { buildEditorialSoundDesignSfxArgs } from './videoDirector.js';
import type { LoadedFonts } from './videoGenerator.js';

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
  if (/editorial_facts_card|incident_diagram_scene/i.test(input.nextImagePath)) return 'slideleft';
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

async function renderReelOpeningGraphic(input: {
  style: ReelOpeningStyle;
  hook: string;
  badgeLabel?: string;
  isUrgent?: boolean;
  outPath: string;
  fonts: LoadedFonts;
}): Promise<void> {
  const accentColor = input.isUrgent ? RED_ACCENT : '#D97706';
  const hookAccentColor = input.isUrgent ? '#F87171' : '#FBBF24';
  const hookText = cleanEditorialText(input.hook).slice(0, 125);
  const hookWords = hookText.split(' ').filter(Boolean);
  const splitIdx =
    hookWords.length >= 5
      ? hookWords.length - Math.min(3, Math.ceil(hookWords.length * 0.28))
      : hookWords.length;
  const hookLead = hookWords.slice(0, splitIdx).join(' ');
  const hookTail = hookWords.slice(splitIdx).join(' ');
  const wordSize = hookText.length > 90 ? 38 : hookText.length > 62 ? 42 : 44;
  const sectionLabel =
    cleanEditorialText(input.badgeLabel || (input.isUrgent ? 'ÚLTIMA HORA' : 'CUENCA HOY'))
      .toUpperCase()
      .slice(0, 26) || 'CUENCA HOY';

  let tree: Parameters<typeof satori>[0];

  if (input.style === 'breaking-banner') {
    tree = {
      type: 'div',
      props: {
        style: {
          width: '890px',
          height: '380px',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'flex-start',
          gap: '14px',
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
              },
              children: [
                {
                  type: 'div',
                  props: {
                    style: {
                      backgroundColor: accentColor,
                      color: input.isUrgent ? '#FFFFFF' : '#090D16',
                      fontSize: '20px',
                      fontWeight: 900,
                      letterSpacing: '0.10em',
                      padding: '8px 18px',
                      borderRadius: '6px',
                    },
                    children: input.isUrgent ? `ÚLTIMA HORA · ${sectionLabel}` : sectionLabel,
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
                flexWrap: 'wrap',
                flexDirection: 'row',
                columnGap: '12px',
                rowGap: '4px',
                fontFamily: 'Outfit',
                fontSize: `${wordSize}px`,
                fontWeight: 900,
                lineHeight: 1.1,
                letterSpacing: '-0.02em',
                background:
                  'linear-gradient(180deg, rgba(8,11,18,0.68) 0%, rgba(8,11,18,0.34) 100%)',
                borderRadius: '10px',
                padding: '16px 22px',
              },
              children: [
                ...(hookLead
                  ? hookLead.split(' ').map((w) => ({
                      type: 'span',
                      props: {
                        style: {
                          color: '#FFFFFF',
                          textShadow: '0 4px 18px rgba(0, 0, 0, 0.92)',
                        },
                        children: w,
                      },
                    }))
                  : []),
                ...(hookTail
                  ? hookTail.split(' ').map((w) => ({
                      type: 'span',
                      props: {
                        style: {
                          color: hookAccentColor,
                          textShadow: '0 4px 18px rgba(0, 0, 0, 0.92)',
                        },
                        children: w,
                      },
                    }))
                  : []),
              ],
            },
          },
        ],
      },
    };
  } else if (input.style === 'editorial-headline') {
    tree = {
      type: 'div',
      props: {
        style: {
          width: '890px',
          height: '380px',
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
                display: 'flex',
                flexDirection: 'column',
                width: '890px',
                gap: '12px',
                background:
                  'linear-gradient(180deg, rgba(8, 11, 18, 0.76) 0%, rgba(8, 11, 18, 0.44) 100%)',
                borderRadius: '12px',
                padding: '20px 30px',
              },
              children: [
                {
                  type: 'div',
                  props: {
                    style: {
                      display: 'flex',
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: '14px',
                    },
                    children: [
                      {
                        type: 'div',
                        props: {
                          style: {
                            width: '72px',
                            height: '5px',
                            backgroundColor: hookAccentColor,
                            borderRadius: '3px',
                          },
                        },
                      },
                      {
                        type: 'div',
                        props: {
                          style: {
                            fontSize: '19px',
                            fontWeight: 700,
                            letterSpacing: '0.14em',
                            color: hookAccentColor,
                          },
                          children: sectionLabel,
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
                      flexWrap: 'wrap',
                      flexDirection: 'row',
                      columnGap: '12px',
                      rowGap: '4px',
                      fontFamily: 'Outfit',
                      fontSize: `${wordSize}px`,
                      fontWeight: 900,
                      lineHeight: 1.14,
                      letterSpacing: '-0.02em',
                    },
                    children: [
                      ...(hookLead
                        ? hookLead.split(' ').map((w) => ({
                            type: 'span',
                            props: { style: { color: '#F8FAFC' }, children: w },
                          }))
                        : []),
                      ...(hookTail
                        ? hookTail.split(' ').map((w) => ({
                            type: 'span',
                            props: { style: { color: hookAccentColor }, children: w },
                          }))
                        : []),
                    ],
                  },
                },
              ],
            },
          },
        ],
      },
    };
  } else {
    // 'bicolor-card'
    tree = {
      type: 'div',
      props: {
        style: {
          width: '890px',
          height: '380px',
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
                width: '890px',
                backgroundColor: 'rgba(8, 11, 18, 0.72)',
                borderRadius: '10px',
                overflow: 'hidden',
              },
              children: [
                {
                  type: 'div',
                  props: {
                    style: {
                      width: '10px',
                      backgroundColor: accentColor,
                      flexShrink: 0,
                    },
                  },
                },
                {
                  type: 'div',
                  props: {
                    style: {
                      display: 'flex',
                      flexWrap: 'wrap',
                      flexDirection: 'row',
                      columnGap: '12px',
                      rowGap: '4px',
                      fontFamily: 'Outfit',
                      fontSize: `${wordSize}px`,
                      fontWeight: 900,
                      lineHeight: 1.14,
                      letterSpacing: '-0.02em',
                      padding: '20px 24px',
                      flex: 1,
                    },
                    children: [
                      ...(hookLead
                        ? hookLead.split(' ').map((w) => ({
                            type: 'span',
                            props: { style: { color: '#FFFFFF' }, children: w },
                          }))
                        : []),
                      ...(hookTail
                        ? hookTail.split(' ').map((w) => ({
                            type: 'span',
                            props: { style: { color: hookAccentColor }, children: w },
                          }))
                        : []),
                    ],
                  },
                },
              ],
            },
          },
        ],
      },
    };
  }

  await renderOutfitSvgToPng(tree, input.outPath, input.fonts, 890, 380);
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

    const nextChars = charCount + (current.length > 0 ? 1 : 0) + word.length;
    const prevEndedClause =
      current.length > 0 && /[.!?,;:]$/.test(current[current.length - 1]!.word);

    if (
      current.length > 0 &&
      (current.length >= maxWordsPerChunk || nextChars > maxCharsPerChunk || prevEndedClause)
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
  const pngBuf = new Resvg(svg, { fitTo: { mode: 'width', value: width } }).render().asPng();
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
  const fps = input.fps ?? 20;
  const { props, workDir, outMp4Path, fonts } = input;

  mkdirSync(workDir, { recursive: true });
  mkdirSync(dirname(outMp4Path), { recursive: true });

  const scenePlacements: Array<{
    imagePath: string;
    videoPath?: string;
    videoStartSec?: number;
    videoDurationSec?: number;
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
  const xf = Math.min(0.28, Number((minSceneDur * 0.35).toFixed(3)));

  // 1. Chrome permanente: gradiente cinematográfico, badge de categoría + crédito arriba (>210px) y riel de barra inferior
  const chromePath = resolve(workDir, 'ed_chrome.png');
  const sourceText = cleanEditorialText(props.sourceLabel).toUpperCase().slice(0, 62);
  const badgeText = cleanEditorialText(props.badgeLabel || '').toUpperCase().slice(0, 22);
  const accentColor = props.isUrgent ? RED_ACCENT : '#D97706';
  const hookAccentColor = props.isUrgent ? '#F87171' : '#FBBF24';
  await renderOutfitSvgToPng(
    {
      type: 'div',
      props: {
        style: {
          width: '1080px',
          height: '1920px',
          display: 'flex',
          position: 'relative',
          background:
            'linear-gradient(180deg, rgba(6,8,12,0.74) 0%, rgba(6,8,12,0.16) 28%, rgba(6,8,12,0.10) 52%, rgba(6,8,12,0.70) 76%, rgba(6,8,12,0.88) 100%)',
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

  const progressBarPath = resolve(workDir, 'ed_progress.png');
  await sharp({
    create: {
      width: 1080,
      height: 6,
      channels: 4,
      background: props.isUrgent ? { r: 220, g: 38, b: 38, alpha: 1 } : { r: 245, g: 158, b: 11, alpha: 1 },
    },
  })
    .png()
    .toFile(progressBarPath);

  // 2. Hook de apertura variado (rotación entre 3 estilos editoriales para no repetir el arranque visual)
  const hookPath = resolve(workDir, 'ed_hook.png');
  const openingStyle = selectReelOpeningStyle({
    hook: props.hook,
    badgeLabel: props.badgeLabel,
    isUrgent: props.isUrgent,
  });
  const firstSceneDur = scenePlacements[0]?.durationSec ?? 3.0;
  const hookEndSec = Number(Math.max(1.5, Math.min(3.5, firstSceneDur - 0.1)).toFixed(3));
  await renderReelOpeningGraphic({
    style: openingStyle,
    hook: props.hook,
    badgeLabel: props.badgeLabel,
    isUrgent: props.isUrgent,
    outPath: hookPath,
    fonts,
  });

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
  const formatBigNumDisplay = (val: number, decimals: number, prefix: string) => {
    const formatted = decimals > 0 ? val.toFixed(decimals) : Math.round(val).toLocaleString('es-EC');
    return `${prefix ? `${prefix} ` : ''}${formatted}`;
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
      formatBigNumDisplay(parsedBig.target, parsedBig.decimals, parsedBig.prefix),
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
        formatBigNumDisplay(parsedBig.target * 0.35, parsedBig.decimals, parsedBig.prefix),
        parsedBig.label,
        resolve(workDir, 'ed_bignum_s1.png'),
        fonts
      );
      await renderBigNumberCardPng(
        formatBigNumDisplay(parsedBig.target * 0.72, parsedBig.decimals, parsedBig.prefix),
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
                  backgroundColor: 'rgba(11, 17, 32, 0.86)',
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

  // 4. Rótulo inferior limpio con barra roja (si aplica, nunca chocando con el CTA de cierre)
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
    const ltEnd = Number(
      Math.max(ltStart + 0.8, Math.min(ltScene.endSec - 0.2, maxPreOutroSec)).toFixed(3)
    );
    lowerThirdInfo = { file: 'ed_lowerthird.png', startSec: ltStart, endSec: ltEnd };
  }

  // 4b. Cierre de marca con revelado horizontal + paralaje en 3 planos (Logo Cholofino + cholofino.com + FB/Messenger/Instagram)
  let outroBrandInfo: {
    veilFile: string;
    logoFile: string;
    brandFile: string;
    socialsFile: string;
    startSec: number;
    endSec: number;
  } | null = null;
  if (typeof props.outroStartSec === 'number' && props.outroStartSec < totalDurationSec - 0.8) {
    const veilPath = resolve(workDir, 'ed_outro_veil.png');
    const logoOutPath = resolve(workDir, 'ed_outro_logo.png');
    const brandOutPath = resolve(workDir, 'ed_outro_brand.png');
    const socialsOutPath = resolve(workDir, 'ed_outro_socials.png');

    await renderOutfitSvgToPng(
      {
        type: 'div',
        props: {
          style: {
            width: '1080px',
            height: '1920px',
            display: 'flex',
            backgroundImage:
              'linear-gradient(135deg, rgba(12, 10, 9, 0.88) 0%, rgba(20, 17, 15, 0.78) 52%, rgba(28, 12, 12, 0.88) 100%)',
          },
        },
      },
      veilPath,
      fonts,
      1080,
      1920
    );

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
                  color: '#FFFFFF',
                  lineHeight: 1,
                },
                children: 'CHOLOFINO',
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
                      style: { fontSize: '18px', fontWeight: 700, color: '#E5E7EB' },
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
                      style: { fontSize: '18px', fontWeight: 700, color: '#E5E7EB' },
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
                      style: { fontSize: '18px', fontWeight: 700, color: '#E5E7EB' },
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

  const chunks = groupEditorialCaptions(props.captions);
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
                      flexWrap: 'wrap',
                      flexDirection: 'row',
                      columnGap: '15px',
                      rowGap: '10px',
                      alignItems: 'baseline',
                      maxWidth: '862px',
                      backgroundColor: 'rgba(6, 9, 15, 0.52)',
                      padding: '10px 18px',
                      borderRadius: '12px',
                    },
                    children: chunk.words.map((w, idx) => ({
                      type: 'span',
                      props: {
                        style: {
                          fontSize: '50px',
                          fontWeight: 900,
                          lineHeight: 1.16,
                          letterSpacing: '-0.015em',
                          color: idx === seg.activeWordIndex ? RED_WORD : '#FFFFFF',
                          textShadow: '0 4px 16px rgba(0, 0, 0, 0.92)',
                        },
                        children: w.word,
                      },
                    })),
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

  // 6. Grafo FFmpeg en 1 pasada ligera
  const ffmpegInputs: string[] = ['-y'];
  const filterChains: string[] = [];

  for (let i = 0; i < scenePlacements.length; i++) {
    const s = scenePlacements[i]!;
    const isLast = i === scenePlacements.length - 1;
    const renderDur = isLast ? s.durationSec : Number((s.durationSec + xf).toFixed(3));
    if (s.videoPath && existsSync(s.videoPath)) {
      const startSec = Math.max(0, Number((s.videoStartSec ?? 0).toFixed(2)));
      const hasKnownDur =
        typeof s.videoDurationSec === 'number' && Number.isFinite(s.videoDurationSec);
      const fitsWithoutLoop = hasKnownDur && startSec + renderDur <= s.videoDurationSec! + 0.08;
      if (fitsWithoutLoop) {
        const readDur = Number((renderDur + 0.25).toFixed(3));
        ffmpegInputs.push('-ss', startSec.toFixed(2), '-t', readDur.toFixed(3), '-i', s.videoPath);
        filterChains.push(
          `[${i}:v]trim=duration=${renderDur.toFixed(3)},setpts=PTS-STARTPTS,scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,fps=${fps},format=yuv420p,settb=AVTB[s${i}]`
        );
      } else {
        const feedLimit = Number((startSec + renderDur + 1.0).toFixed(3));
        ffmpegInputs.push('-stream_loop', '-1', '-t', feedLimit.toFixed(3), '-i', s.videoPath);
        filterChains.push(
          `[${i}:v]trim=start=${startSec.toFixed(2)}:duration=${renderDur.toFixed(3)},setpts=PTS-STARTPTS,scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,fps=${fps},format=yuv420p,settb=AVTB[s${i}]`
        );
      }
      continue;
    }

    const frames = Math.max(12, Math.round(renderDur * fps));
    const denom = Math.max(1, frames - 1);
    const isGraphicPlate = /editorial_facts_card|incident_diagram_scene/i.test(s.imagePath);
    const isMapScene = !isGraphicPlate && MAP_SCENE_FILE_RE.test(s.imagePath);
    const zExpr = isGraphicPlate
      ? `min(1.015,1+0.015*on/${denom})`
      : isMapScene
        ? `min(1.045,1+0.045*on/${denom})`
        : isLast
          ? `min(1.09,1.045+0.045*on/${denom})`
          : i % 2 === 0
            ? `min(1.065,1+0.065*on/${denom})`
            : `max(1.0,1.065-0.065*on/${denom})`;
    const xExpr =
      isLast && !isGraphicPlate
        ? `(iw-iw/zoom)/2-((iw-iw/zoom)/2)*0.7*(on/${denom}*2-1)`
        : 'iw/2-(iw/zoom/2)';

    ffmpegInputs.push('-i', s.imagePath);
    filterChains.push(
      `[${i}:v]zoompan=z='${zExpr}':x='${xExpr}':y='ih/2-(ih/zoom/2)':d=${frames}:s=1080x1920:fps=${fps},format=yuv420p,settb=AVTB,setpts=PTS-STARTPTS[s${i}]`
    );
  }

  let baseVideoLabel = 's0';
  const transitionTimesSec: number[] = [];
  if (scenePlacements.length > 1) {
    let prevLabel = 's0';
    for (let i = 0; i < scenePlacements.length - 1; i++) {
      const outLabel = i === scenePlacements.length - 2 ? 'basev' : `xf${i + 1}`;
      const offsetSec = scenePlacements[i]!.endSec;
      const nextScene = scenePlacements[i + 1]!;
      const transitionName = selectEditorialSceneTransition({
        index: i,
        nextImagePath: nextScene.imagePath,
        nextHasVideo: Boolean(nextScene.videoPath),
        isUrgent: props.isUrgent,
        isLastCut: i === scenePlacements.length - 2,
      });
      transitionTimesSec.push(offsetSec);
      filterChains.push(
        `[${prevLabel}][s${i + 1}]xfade=transition=${transitionName}:duration=${xf.toFixed(3)}:offset=${offsetSec.toFixed(3)}[${outLabel}]`
      );
      prevLabel = outLabel;
    }
    baseVideoLabel = 'basev';
  }

  let nextInputIdx = scenePlacements.length;
  const totalSecStr = totalDurationSec.toFixed(3);
  let currentLabel = baseVideoLabel;

  if (outroBrandInfo) {
    const st = outroBrandInfo.startSec;
    const end = outroBrandInfo.endSec;
    const stStr = st.toFixed(3);
    const endStr = end.toFixed(3);
    const veilIdx = nextInputIdx++;
    ffmpegInputs.push('-loop', '1', '-framerate', String(fps), '-t', totalSecStr, '-i', outroBrandInfo.veilFile);
    filterChains.push(
      `[${currentLabel}][${veilIdx}:v]overlay=x='if(lt(t-${stStr}\\,0.36)\\,1080*(1-(t-${stStr})/0.36)*(1-(t-${stStr})/0.36)\\,0)':y=0:eof_action=repeat:enable='between(t\\,${stStr}\\,${endStr})'[v_veil]`
    );
    currentLabel = 'v_veil';
  }

  const chromeIdx = nextInputIdx++;
  ffmpegInputs.push('-i', chromePath);
  filterChains.push(`[${currentLabel}][${chromeIdx}:v]overlay=0:0:eof_action=repeat[v_chrome]`);
  currentLabel = 'v_chrome';

  const hookIdx = nextInputIdx++;
  ffmpegInputs.push('-loop', '1', '-framerate', String(fps), '-t', totalSecStr, '-i', hookPath);
  filterChains.push(
    `[${currentLabel}][${hookIdx}:v]overlay=x=60:y='if(lt(t\\,0.34)\\,288+72*(1-t/0.34)*(1-t/0.34)\\,288)':eof_action=repeat:enable='between(t\\,0\\,${hookEndSec.toFixed(3)})'[v_hook]`
  );
  currentLabel = 'v_hook';

  const accentTimesSec: number[] = [];
  if (bigNumTimeline) {
    accentTimesSec.push(bigNumTimeline.animStartSec);
    const bnSt = bigNumTimeline.animStartSec.toFixed(3);
    for (let bIdx = 0; bIdx < bigNumTimeline.frames.length; bIdx++) {
      const bf = bigNumTimeline.frames[bIdx]!;
      const bnInputIdx = nextInputIdx++;
      const outLbl = `v_bn_${bIdx}`;
      ffmpegInputs.push('-loop', '1', '-framerate', String(fps), '-t', totalSecStr, '-i', bf.file);
      filterChains.push(
        `[${currentLabel}][${bnInputIdx}:v]overlay=x='if(lt(t-${bnSt}\\,0.32)\\,60-140*(1-(t-${bnSt})/0.32)*(1-(t-${bnSt})/0.32)\\,60)':y=292:eof_action=repeat:enable='between(t\\,${bf.startSec.toFixed(3)}\\,${bf.endSec.toFixed(3)})'[${outLbl}]`
      );
      currentLabel = outLbl;
    }
  }

  if (mapPulseInfo) {
    accentTimesSec.push(mapPulseInfo.startSec);
    const mpIdx = nextInputIdx++;
    const mSt = mapPulseInfo.startSec.toFixed(3);
    const mEnd = mapPulseInfo.endSec.toFixed(3);
    ffmpegInputs.push('-loop', '1', '-framerate', String(fps), '-t', totalSecStr, '-i', mapPulseInfo.file);
    filterChains.push(
      `[${currentLabel}][${mpIdx}:v]overlay=x='if(lt(t-${mSt}\\,0.30)\\,60-96*(1-(t-${mSt})/0.30)*(1-(t-${mSt})/0.30)\\,60)':y=292:eof_action=repeat:enable='between(t\\,${mSt}\\,${mEnd})'[v_mappulse]`
    );
    currentLabel = 'v_mappulse';
  }

  if (lowerThirdInfo) {
    const ltIdx = nextInputIdx++;
    ffmpegInputs.push('-i', lowerThirdInfo.file);
    const ltSt = lowerThirdInfo.startSec.toFixed(3);
    const ltEnd = lowerThirdInfo.endSec.toFixed(3);
    filterChains.push(
      `[${currentLabel}][${ltIdx}:v]overlay=x='if(lt(t-${ltSt},0.22),60-(1-(t-${ltSt})/0.22)*36,60)':y=1365:eof_action=repeat:enable='between(t,${ltSt},${ltEnd})'[v_lt]`
    );
    currentLabel = 'v_lt';
  }

  if (outroBrandInfo) {
    const st = outroBrandInfo.startSec;
    const end = outroBrandInfo.endSec;
    const stStr = st.toFixed(3);
    const endStr = end.toFixed(3);

    // Plano 1 (Logo Cholofino): revelado horizontal desde la derecha + deriva paralaje suave
    const rem1 = Math.max(0.45, end - st - 0.52).toFixed(3);
    const logoIdx = nextInputIdx++;
    ffmpegInputs.push('-loop', '1', '-framerate', String(fps), '-t', totalSecStr, '-i', outroBrandInfo.logoFile);
    filterChains.push(
      `[${currentLabel}][${logoIdx}:v]overlay=x='if(lt(t-${stStr}\\,0.52)\\,360+780*(1-(t-${stStr})/0.52)*(1-(t-${stStr})/0.52)\\,360+18-36*(t-${stStr}-0.52)/${rem1})':y=375:eof_action=repeat:enable='between(t\\,${stStr}\\,${endStr})'[v_ologo]`
    );
    currentLabel = 'v_ologo';

    // Plano 2 (CHOLOFINO + cholofino.com): escalonado +0.10s con paralaje medio
    const st2 = Math.min(end - 0.35, st + 0.10);
    const st2Str = st2.toFixed(3);
    const rem2 = Math.max(0.4, end - st2 - 0.56).toFixed(3);
    const brandIdx = nextInputIdx++;
    ffmpegInputs.push('-loop', '1', '-framerate', String(fps), '-t', totalSecStr, '-i', outroBrandInfo.brandFile);
    filterChains.push(
      `[${currentLabel}][${brandIdx}:v]overlay=x='if(lt(t-${st2Str}\\,0.56)\\,100+940*(1-(t-${st2Str})/0.56)*(1-(t-${st2Str})/0.56)\\,100+34-68*(t-${st2Str}-0.56)/${rem2})':y=650:eof_action=repeat:enable='between(t\\,${st2Str}\\,${endStr})'[v_obrand]`
    );
    currentLabel = 'v_obrand';

    // Plano 3 (Iconos Facebook · Messenger · Instagram): escalonado +0.20s con paralaje rápido frontal
    const st3 = Math.min(end - 0.25, st + 0.20);
    const st3Str = st3.toFixed(3);
    const rem3 = Math.max(0.35, end - st3 - 0.60).toFixed(3);
    const socIdx = nextInputIdx++;
    ffmpegInputs.push('-loop', '1', '-framerate', String(fps), '-t', totalSecStr, '-i', outroBrandInfo.socialsFile);
    filterChains.push(
      `[${currentLabel}][${socIdx}:v]overlay=x='if(lt(t-${st3Str}\\,0.60)\\,100+1040*(1-(t-${st3Str})/0.60)*(1-(t-${st3Str})/0.60)\\,100+56-112*(t-${st3Str}-0.60)/${rem3})':y=824:eof_action=repeat:enable='between(t\\,${st3Str}\\,${endStr})'[v_osoc]`
    );
    currentLabel = 'v_osoc';
  }

  const capIdx = nextInputIdx++;
  ffmpegInputs.push('-f', 'concat', '-safe', '0', '-i', captionsManifestName);
  filterChains.push(`[${capIdx}:v]fps=${fps},format=rgba,settb=AVTB,setpts=PTS-STARTPTS[capv]`);
  filterChains.push(
    `[${currentLabel}][capv]overlay=56:1025:shortest=0:eof_action=pass[v_cap]`
  );
  currentLabel = 'v_cap';

  const progIdx = nextInputIdx++;
  ffmpegInputs.push('-loop', '1', '-framerate', String(fps), '-t', totalSecStr, '-i', 'ed_progress.png');
  filterChains.push(
    `[${currentLabel}][${progIdx}:v]overlay=x='-1080+(1080*t/${totalSecStr})':y=1542:eof_action=repeat,format=yuv420p[vout]`
  );

  const audioIdx = nextInputIdx++;
  ffmpegInputs.push('-i', props.audioPath);

  const enableSfx = process.env.DISABLE_EDITORIAL_SFX !== 'true';
  let audioMapTarget = `${audioIdx}:a`;
  if (enableSfx) {
    const sfxIdx = nextInputIdx++;
    ffmpegInputs.push(
      ...buildEditorialSoundDesignSfxArgs({
        totalSecStr,
        transitionTimesSec,
        accentTimesSec,
        isUrgent: props.isUrgent,
      })
    );
    filterChains.push(
      `[${audioIdx}:a]aresample=44100,aformat=channel_layouts=stereo[main_a]`,
      `[${sfxIdx}:a]aresample=44100,aformat=channel_layouts=stereo,highpass=f=180,lowpass=f=3200[sfx_a]`,
      `[main_a][sfx_a]amix=inputs=2:duration=first:dropout_transition=1:normalize=0,alimiter=limit=0.92:attack=5:release=50[aout]`
    );
    audioMapTarget = '[aout]';
  }

  execFileSync(
    'ffmpeg',
    [
      ...ffmpegInputs,
      '-filter_complex',
      filterChains.join(';'),
      '-map',
      '[vout]',
      '-map',
      audioMapTarget,
      '-c:v',
      'libx264',
      '-preset',
      'superfast',
      '-crf',
      '24',
      '-threads',
      '2',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-movflags',
      '+faststart',
      '-t',
      totalSecStr,
      outMp4Path,
    ],
    { cwd: workDir, stdio: 'pipe' }
  );

  return {
    outputPath: outMp4Path,
    durationSec: totalDurationSec,
    renderMs: Date.now() - t0,
    captionFrames: Math.max(0, stateToFile.size - 1),
  };
}
