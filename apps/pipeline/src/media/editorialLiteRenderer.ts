import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { Resvg } from '@resvg/resvg-js';
import satori from 'satori';
import sharp from 'sharp';
import type { RemotionCaptionWord, RemotionNewsReelProps } from './remotionBridge.js';
import type { LoadedFonts } from './videoGenerator.js';

const RED_ACCENT = '#DC2626';
const RED_WORD = '#EF4444';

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
    .replace(/[\u{1F300}-\u{1FAFF}]/gu, '')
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

  // 1. Chrome permanente: gradiente sutil + crédito discreto arriba (zona segura >210px)
  const chromePath = resolve(workDir, 'ed_chrome.png');
  const sourceText = cleanEditorialText(props.sourceLabel).toUpperCase().slice(0, 72);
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
            'linear-gradient(180deg, rgba(6,8,12,0.68) 0%, rgba(6,8,12,0.16) 28%, rgba(6,8,12,0.12) 52%, rgba(6,8,12,0.66) 76%, rgba(6,8,12,0.84) 100%)',
        },
        children: [
          {
            type: 'div',
            props: {
              style: {
                position: 'absolute',
                top: '224px',
                left: '60px',
                width: '870px',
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
                      width: '6px',
                      height: '22px',
                      backgroundColor: RED_ACCENT,
                      flexShrink: 0,
                    },
                  },
                },
                {
                  type: 'div',
                  props: {
                    style: {
                      fontFamily: 'Outfit',
                      fontSize: '22px',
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
        ],
      },
    },
    chromePath,
    fonts,
    1080,
    1920
  );

  // 2. Hook de apertura con barra roja
  const hookPath = resolve(workDir, 'ed_hook.png');
  const hookText = cleanEditorialText(props.hook).slice(0, 125);
  const firstSceneDur = scenePlacements[0]?.durationSec ?? 3.0;
  const hookEndSec = Number(Math.max(1.5, Math.min(3.3, firstSceneDur - 0.15)).toFixed(3));
  await renderOutfitSvgToPng(
    {
      type: 'div',
      props: {
        style: {
          width: '870px',
          height: '360px',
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
                width: '870px',
              },
              children: [
                {
                  type: 'div',
                  props: {
                    style: {
                      width: '8px',
                      backgroundColor: RED_ACCENT,
                      marginRight: '20px',
                      flexShrink: 0,
                    },
                  },
                },
                {
                  type: 'div',
                  props: {
                    style: {
                      fontFamily: 'Outfit',
                      fontSize: '48px',
                      fontWeight: 900,
                      lineHeight: 1.12,
                      letterSpacing: '-0.02em',
                      color: '#FFFFFF',
                      textShadow: '0 4px 20px rgba(0, 0, 0, 0.88)',
                      flex: 1,
                    },
                    children: hookText,
                  },
                },
              ],
            },
          },
        ],
      },
    },
    hookPath,
    fonts,
    870,
    360
  );

  // 3. Una sola cifra grande (si aplica)
  const bigNumScene = scenePlacements.find((s) => Boolean(s.bigNumber));
  const parsedBig = bigNumScene?.bigNumber
    ? parseEditorialBigNumber(bigNumScene.bigNumber, bigNumScene.bigNumberLabel)
    : null;
  let bigNumInfo: { file: string; startSec: number; endSec: number } | null = null;
  if (bigNumScene && parsedBig) {
    const bigNumPath = resolve(workDir, 'ed_bignum.png');
    const formattedNum =
      parsedBig.decimals > 0
        ? parsedBig.target.toFixed(parsedBig.decimals)
        : Math.round(parsedBig.target).toLocaleString('es-EC');
    const displayValue = `${parsedBig.prefix ? `${parsedBig.prefix} ` : ''}${formattedNum}`;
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
            ...(parsedBig.label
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
                      children: parsedBig.label,
                    },
                  },
                ]
              : []),
          ],
        },
      },
      bigNumPath,
      fonts,
      870,
      420
    );
    const bnStart = Number((bigNumScene.startSec + 0.08).toFixed(3));
    const bnEnd = Number(Math.max(bnStart + 1.0, bigNumScene.endSec - 0.15).toFixed(3));
    bigNumInfo = { file: 'ed_bignum.png', startSec: bnStart, endSec: bnEnd };
  }

  // 4. Rótulo inferior limpio con barra roja (si aplica)
  const ltScene = scenePlacements.find((s) => Boolean(s.lowerThird));
  let lowerThirdInfo: { file: string; startSec: number; endSec: number } | null = null;
  if (ltScene?.lowerThird) {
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
    const ltEnd = Number(Math.max(ltStart + 1.0, ltScene.endSec - 0.2).toFixed(3));
    lowerThirdInfo = { file: 'ed_lowerthird.png', startSec: ltStart, endSec: ltEnd };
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
    const frames = Math.max(12, Math.round(renderDur * fps));
    const denom = Math.max(1, frames - 1);
    const zExpr =
      i % 2 === 0
        ? `min(1.065,1+0.065*on/${denom})`
        : `max(1.0,1.065-0.065*on/${denom})`;

    ffmpegInputs.push('-i', s.imagePath);
    filterChains.push(
      `[${i}:v]zoompan=z='${zExpr}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=1080x1920:fps=${fps},format=yuv420p,settb=AVTB,setpts=PTS-STARTPTS[s${i}]`
    );
  }

  let baseVideoLabel = 's0';
  if (scenePlacements.length > 1) {
    let prevLabel = 's0';
    for (let i = 0; i < scenePlacements.length - 1; i++) {
      const outLabel = i === scenePlacements.length - 2 ? 'basev' : `xf${i + 1}`;
      const offsetSec = scenePlacements[i]!.endSec;
      filterChains.push(
        `[${prevLabel}][s${i + 1}]xfade=transition=fade:duration=${xf.toFixed(3)}:offset=${offsetSec.toFixed(3)}[${outLabel}]`
      );
      prevLabel = outLabel;
    }
    baseVideoLabel = 'basev';
  }

  let nextInputIdx = scenePlacements.length;
  const totalSecStr = totalDurationSec.toFixed(3);

  const chromeIdx = nextInputIdx++;
  ffmpegInputs.push('-loop', '1', '-framerate', '4', '-t', totalSecStr, '-i', chromePath);
  filterChains.push(`[${baseVideoLabel}][${chromeIdx}:v]overlay=0:0:eof_action=repeat[v_chrome]`);
  let currentLabel = 'v_chrome';

  const hookIdx = nextInputIdx++;
  ffmpegInputs.push('-loop', '1', '-framerate', String(fps), '-t', (hookEndSec + 0.15).toFixed(3), '-i', hookPath);
  const hookFadeOut = Math.max(0.2, hookEndSec - 0.25).toFixed(3);
  filterChains.push(
    `[${hookIdx}:v]format=rgba,fade=t=in:st=0:d=0.18:alpha=1,fade=t=out:st=${hookFadeOut}:d=0.25:alpha=1[hook_ov]`
  );
  filterChains.push(
    `[${currentLabel}][hook_ov]overlay=60:288:eof_action=pass:enable='between(t,0,${hookEndSec.toFixed(3)})'[v_hook]`
  );
  currentLabel = 'v_hook';

  if (bigNumInfo) {
    const bnIdx = nextInputIdx++;
    ffmpegInputs.push('-loop', '1', '-framerate', String(fps), '-t', totalSecStr, '-i', bigNumInfo.file);
    const bnFadeOut = Math.max(bigNumInfo.startSec + 0.2, bigNumInfo.endSec - 0.22).toFixed(3);
    filterChains.push(
      `[${bnIdx}:v]format=rgba,fade=t=in:st=${bigNumInfo.startSec.toFixed(3)}:d=0.22:alpha=1,fade=t=out:st=${bnFadeOut}:d=0.22:alpha=1[bn_ov]`
    );
    filterChains.push(
      `[${currentLabel}][bn_ov]overlay=60:292:eof_action=pass:enable='between(t,${bigNumInfo.startSec.toFixed(3)},${bigNumInfo.endSec.toFixed(3)})'[v_bn]`
    );
    currentLabel = 'v_bn';
  }

  if (lowerThirdInfo) {
    const ltIdx = nextInputIdx++;
    ffmpegInputs.push('-loop', '1', '-framerate', String(fps), '-t', totalSecStr, '-i', lowerThirdInfo.file);
    const ltFadeOut = Math.max(lowerThirdInfo.startSec + 0.2, lowerThirdInfo.endSec - 0.22).toFixed(3);
    const ltSt = lowerThirdInfo.startSec.toFixed(3);
    const ltEnd = lowerThirdInfo.endSec.toFixed(3);
    filterChains.push(
      `[${ltIdx}:v]format=rgba,fade=t=in:st=${ltSt}:d=0.20:alpha=1,fade=t=out:st=${ltFadeOut}:d=0.22:alpha=1[lt_ov]`
    );
    filterChains.push(
      `[${currentLabel}][lt_ov]overlay=x='if(lt(t-${ltSt},0.22),60-(1-(t-${ltSt})/0.22)*36,60)':y=1365:eof_action=pass:enable='between(t,${ltSt},${ltEnd})'[v_lt]`
    );
    currentLabel = 'v_lt';
  }

  const capIdx = nextInputIdx++;
  ffmpegInputs.push('-f', 'concat', '-safe', '0', '-i', captionsManifestName);
  filterChains.push(`[${capIdx}:v]fps=${fps},format=rgba,settb=AVTB,setpts=PTS-STARTPTS[capv]`);
  filterChains.push(
    `[${currentLabel}][capv]overlay=56:1025:shortest=0:eof_action=pass,format=yuv420p[vout]`
  );

  const audioIdx = nextInputIdx++;
  ffmpegInputs.push('-i', props.audioPath);

  execFileSync(
    'ffmpeg',
    [
      ...ffmpegInputs,
      '-filter_complex',
      filterChains.join(';'),
      '-map',
      '[vout]',
      '-map',
      `${audioIdx}:a`,
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '23',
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
