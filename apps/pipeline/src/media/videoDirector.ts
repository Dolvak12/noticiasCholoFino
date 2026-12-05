import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export interface VideoBrandMemory {
  version: number;
  brandName: string;
  cityFocus: string;
  pacing: {
    hookRatio: number;
    hookMinSec: number;
    hookMaxSec: number;
    scene2Ratio: number;
    scene3Ratio: number;
    scene4MinSec: number;
    transitionSec: number;
  };
  audio: {
    enableSidechainDucking: boolean;
    bedBaseVolume: number;
    duckThreshold: number;
    duckRatio: number;
    enableTransitionSfx: boolean;
    sfxVolume: number;
  };
  captions: {
    wordsPerChunk: number;
    highlightActiveWord: boolean;
    uppercaseEmphasis: boolean;
  };
  camera: {
    portraitPunchInZoom: number;
    landscapeMaxZoom: number;
    alternatePanDirections: boolean;
  };
  styleRules: string[];
  feedbackLog: Array<{ date: string; note: string }>;
}

export interface VideoDirectorPlan {
  d1: number;
  d2: number;
  d3: number;
  d4: number;
  xf: number;
  o1: number;
  o2: number;
  o3: number;
  totalDuration: number;
  scene1FocusY: string;
  scene1MaxZoom: number;
  panReverseScene2: boolean;
  wordsPerChunk: number;
  audio: VideoBrandMemory['audio'];
}

const DEFAULT_BRAND_MEMORY: VideoBrandMemory = {
  version: 1,
  brandName: 'Cholofino Noticias',
  cityFocus: 'Cuenca y Azuay',
  pacing: {
    hookRatio: 0.2,
    hookMinSec: 3.0,
    hookMaxSec: 4.6,
    scene2Ratio: 0.34,
    scene3Ratio: 0.28,
    scene4MinSec: 3.4,
    transitionSec: 0.42,
  },
  audio: {
    enableSidechainDucking: true,
    bedBaseVolume: 0.17,
    duckThreshold: 0.03,
    duckRatio: 6,
    enableTransitionSfx: true,
    sfxVolume: 0.16,
  },
  captions: {
    wordsPerChunk: 3,
    highlightActiveWord: true,
    uppercaseEmphasis: false,
  },
  camera: {
    portraitPunchInZoom: 1.14,
    landscapeMaxZoom: 1.11,
    alternatePanDirections: true,
  },
  styleRules: [],
  feedbackLog: [],
};

export function loadVideoBrandMemory(repoRoot: string): VideoBrandMemory {
  const path = resolve(repoRoot, 'data/video-brand-memory.json');
  if (!existsSync(path)) return DEFAULT_BRAND_MEMORY;
  try {
    const raw = JSON.parse(readFileSync(path, 'utf-8')) as Partial<VideoBrandMemory>;
    return {
      ...DEFAULT_BRAND_MEMORY,
      ...raw,
      pacing: { ...DEFAULT_BRAND_MEMORY.pacing, ...(raw.pacing || {}) },
      audio: { ...DEFAULT_BRAND_MEMORY.audio, ...(raw.audio || {}) },
      captions: { ...DEFAULT_BRAND_MEMORY.captions, ...(raw.captions || {}) },
      camera: { ...DEFAULT_BRAND_MEMORY.camera, ...(raw.camera || {}) },
    };
  } catch {
    return DEFAULT_BRAND_MEMORY;
  }
}

function hashSlug(slug: string): number {
  let h = 0;
  for (let i = 0; i < slug.length; i++) {
    h = (h * 31 + slug.charCodeAt(i)) >>> 0;
  }
  return h;
}

/**
 * Calcula un plan de dirección audiovisual autónomo (ritmo rápido en los primeros 3s,
 * enfoque seguro de rostro cuando hay protagonista, alternancia de paneo y mezcla de audio).
 */
export function buildVideoDirectorPlan(input: {
  repoRoot: string;
  slug: string;
  outroStart: number;
  outroDuration: number;
  categoryLabel: string;
  hasFeaturedPerson?: boolean;
}): VideoDirectorPlan {
  const mem = loadVideoBrandMemory(input.repoRoot);
  const xf = Math.min(0.48, Math.max(0.28, mem.pacing.transitionSec));

  const bodyTargetTotal = Math.max(7.5, input.outroStart + 3 * xf);
  const rawD1 = bodyTargetTotal * mem.pacing.hookRatio;
  const d1 = Number(
    Math.min(
      bodyTargetTotal * 0.34,
      Math.max(mem.pacing.hookMinSec, Math.min(mem.pacing.hookMaxSec, rawD1))
    ).toFixed(2)
  );

  const remainingBody = Math.max(4.0, bodyTargetTotal - d1);
  const ratioSum = mem.pacing.scene2Ratio + mem.pacing.scene3Ratio || 0.62;
  const d2 = Number((remainingBody * (mem.pacing.scene2Ratio / ratioSum)).toFixed(2));
  const d3 = Number(Math.max(2.2, bodyTargetTotal - d1 - d2).toFixed(2));
  const d4 = Number(Math.max(mem.pacing.scene4MinSec, input.outroDuration + 0.65).toFixed(2));

  const o1 = Number(Math.max(0.8, d1 - xf).toFixed(2));
  const o2 = Number(Math.max(o1 + 1.2, o1 + d2 - xf).toFixed(2));
  const o3 = Number(Math.max(o2 + 1.2, o2 + d3 - xf).toFixed(2));
  const totalDuration = Number((o3 + d4).toFixed(2));

  const h = hashSlug(input.slug);
  return {
    d1,
    d2,
    d3,
    d4,
    xf,
    o1,
    o2,
    o3,
    totalDuration,
    scene1FocusY: input.hasFeaturedPerson ? 'ih*0.32-(ih/zoom/2)' : 'ih/2-(ih/zoom/2)',
    scene1MaxZoom: input.hasFeaturedPerson
      ? mem.camera.portraitPunchInZoom
      : mem.camera.landscapeMaxZoom,
    panReverseScene2: mem.camera.alternatePanDirections ? h % 2 === 1 : false,
    wordsPerChunk: Math.max(2, Math.min(4, mem.captions.wordsPerChunk)),
    audio: mem.audio,
  };
}

/**
 * Construye la expresión aevalsrc para micro-SFX sutiles en cada transición de escena
 * más la cadena FFmpeg filter_complex de voz + showwaves + ducking sidechain.
 */
export function buildTransitionSfxInputArgs(input: {
  totalSecStr: string;
  transitionsSec: [number, number, number];
  sfxVolume: number;
}): string[] {
  const amp = Math.min(0.25, Math.max(0.05, input.sfxVolume)).toFixed(2);
  const terms = input.transitionsSec.map((ox) => {
    const t0 = Math.max(0.2, ox).toFixed(2);
    const t1 = (Math.max(0.2, ox) + 0.22).toFixed(2);
    return `between(t,${t0},${t1})*${amp}*sin(2*PI*(340+380*(t-${t0})/0.22)*t)*exp(-14*(t-${t0}))`;
  });
  return [
    '-f',
    'lavfi',
    '-t',
    input.totalSecStr,
    '-i',
    `aevalsrc='${terms.join('+')}':s=24000:c=mono`,
  ];
}

export function buildAudioMixFilterGraph(input: {
  fps: number;
  totalSecStr: string;
  fadeOutStart: string;
  hasRealBed: boolean;
  hasSfxStream: boolean;
  sfxInputIndex: number;
  audio: VideoBrandMemory['audio'];
}): string[] {
  const bedBase = input.hasRealBed
    ? `[9:a]aresample=24000,aformat=channel_layouts=mono,volume=${input.audio.bedBaseVolume.toFixed(
        2
      )},afade=t=in:st=0:d=0.8,afade=t=out:st=${input.fadeOutStart}:d=1.4[bed_pre]`
    : `[9:a]aresample=24000,aformat=channel_layouts=mono,lowpass=f=240,volume=0.015,afade=t=in:st=0:d=0.8,afade=t=out:st=${input.fadeOutStart}:d=1.4[bed_pre]`;

  const lines: string[] = [
    `[8:a]apad=pad_dur=1.20,atrim=0:${input.totalSecStr},aresample=24000,aformat=channel_layouts=mono,asplit=3[sp1][sp2][sp3]`,
    `[sp2]showwaves=s=240x44:mode=cline:colors=0xFBBF24@0.94:rate=${input.fps},format=rgba[wave]`,
    `[basev][wave]overlay=x=48:y=1794:shortest=1[wavev]`,
    `[wavev][10:v]overlay=x='1080-mod(t*145,1080+w)':y=1862:shortest=1[tickv]`,
    `[tickv][11:v]overlay=x='-1080+1080*(t/${input.totalSecStr})':y=0:shortest=1,ass=subtitles.ass,format=yuv420p[vout]`,
    bedBase,
  ];

  const bedOutLabel = input.audio.enableSidechainDucking ? 'bed_ducked' : 'bed_pre';
  if (input.audio.enableSidechainDucking) {
    lines.push(
      `[bed_pre][sp3]sidechaincompress=threshold=${input.audio.duckThreshold.toFixed(
        3
      )}:ratio=${input.audio.duckRatio}:attack=25:release=260[bed_ducked]`
    );
  } else {
    lines.push(`[sp3]anullsink`);
  }

  if (input.hasSfxStream) {
    lines.push(
      `[${input.sfxInputIndex}:a]aresample=24000,aformat=channel_layouts=mono[sfx]`,
      `[sp1][${bedOutLabel}][sfx]amix=inputs=3:duration=first:dropout_transition=2:normalize=0,loudnorm=I=-16:TP=-1.5:LRA=9[aout]`
    );
  } else {
    lines.push(
      `[sp1][${bedOutLabel}]amix=inputs=2:duration=first:dropout_transition=2:normalize=0,loudnorm=I=-16:TP=-1.5:LRA=9[aout]`
    );
  }

  return lines;
}
