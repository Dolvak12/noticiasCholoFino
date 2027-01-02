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

export type MontageStyle =
  | 'kinetic-viral'
  | 'documentary-punch'
  | 'editorial-flash'
  | 'investigacion-vox';

export type BeatKind =
  | 'photo-hook'
  | 'kinetic-title'
  | 'photo-clean'
  | 'kinetic-stat'
  | 'photo-detail'
  | 'kinetic-context'
  | 'photo-outro';

export type BeatMotion =
  | 'zoom-in'
  | 'zoom-out'
  | 'pan-left'
  | 'pan-right'
  | 'static-punch';

export interface DynamicBeatSpec {
  id: string;
  kind: BeatKind;
  durationSec: number;
  motion: BeatMotion;
  transitionAfter: string;
  transitionDurSec: number;
  offsetSec: number;
  noirOpening?: boolean;
  sourcePhotoSlot: 1 | 2 | 3 | 4;
}

export interface DynamicVideoBeatPlan {
  style: MontageStyle;
  beats: DynamicBeatSpec[];
  totalDuration: number;
  wordsPerChunk: number;
  scene1FocusY: string;
  sfxOffsetsSec: number[];
  audio: VideoBrandMemory['audio'];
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
  version: 2,
  brandName: 'Cholofino Noticias',
  cityFocus: 'Cuenca y Azuay',
  pacing: {
    hookRatio: 0.14,
    hookMinSec: 2.0,
    hookMaxSec: 2.8,
    scene2Ratio: 0.36,
    scene3Ratio: 0.28,
    scene4MinSec: 3.0,
    transitionSec: 0.16,
  },
  audio: {
    enableSidechainDucking: true,
    bedBaseVolume: 0.18,
    duckThreshold: 0.03,
    duckRatio: 6,
    enableTransitionSfx: true,
    sfxVolume: 0.17,
  },
  captions: {
    wordsPerChunk: 2,
    highlightActiveWord: true,
    uppercaseEmphasis: true,
  },
  camera: {
    portraitPunchInZoom: 1.15,
    landscapeMaxZoom: 1.12,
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
    wordsPerChunk: Math.max(1, Math.min(4, mem.captions.wordsPerChunk)),
    audio: mem.audio,
  };
}

/**
 * Diseña una escaleta multi-corte de 6 a 8 beats dinámicos (2.0-4.2s por plano)
 * alternando fotografía limpia con placas tipográficas negras y rotación automática
 * de arquetipos para evitar videos repetitivos.
 */
export function buildDynamicBeatPlan(input: {
  repoRoot: string;
  slug: string;
  outroStart: number;
  outroDuration: number;
  categoryLabel: string;
  hasFeaturedPerson?: boolean;
  hasStatCard?: boolean;
  editorialMode?: 'standard' | 'investigacion';
}): DynamicVideoBeatPlan {
  const mem = loadVideoBrandMemory(input.repoRoot);
  if (input.editorialMode === 'investigacion') {
    const bodyDur = Math.max(18.0, input.outroStart);
    const outroDur = Number(Math.max(3.5, input.outroDuration + 0.6).toFixed(2));
    const docTr = 0.30;
    const protoDoc: Array<{
      kind: BeatKind;
      minSec: number;
      maxSec: number;
      motion: BeatMotion;
      slot: 1 | 2 | 3 | 4;
    }> = [
      { kind: 'photo-hook', minSec: 3.8, maxSec: 5.8, motion: 'zoom-in', slot: 1 },
      { kind: 'kinetic-context', minSec: 4.0, maxSec: 5.8, motion: 'pan-left', slot: 2 },
      { kind: 'kinetic-stat', minSec: 4.2, maxSec: 5.8, motion: 'zoom-out', slot: 3 },
      { kind: 'photo-clean', minSec: 3.8, maxSec: 5.6, motion: 'pan-right', slot: 1 },
      { kind: 'kinetic-title', minSec: 3.8, maxSec: 5.6, motion: 'zoom-in', slot: 2 },
    ];
    const totalOverlap = (protoDoc.length - 1) * docTr + docTr;
    const perBeat = Number(
      Math.min(5.8, Math.max(3.8, (bodyDur + totalOverlap) / protoDoc.length)).toFixed(2)
    );
    const beats: DynamicBeatSpec[] = [];
    let cursor = 0;
    for (let i = 0; i < protoDoc.length; i++) {
      const p = protoDoc[i]!;
      const offsetSec = Number(Math.max(0.6, cursor + perBeat - docTr).toFixed(2));
      beats.push({
        id: `doc_b${i + 1}`,
        kind: p.kind,
        durationSec: perBeat,
        motion: p.motion,
        transitionAfter: 'fade',
        transitionDurSec: docTr,
        offsetSec,
        noirOpening: false,
        sourcePhotoSlot: p.slot,
      });
      cursor = offsetSec;
    }
    beats.push({
      id: `doc_b${protoDoc.length + 1}`,
      kind: 'photo-outro',
      durationSec: outroDur,
      motion: 'pan-right',
      transitionAfter: 'fade',
      transitionDurSec: docTr,
      offsetSec: Number((cursor + outroDur).toFixed(2)),
      sourcePhotoSlot: 1,
    });
    const totalDuration = Number((cursor + outroDur).toFixed(2));
    return {
      style: 'investigacion-vox',
      beats,
      totalDuration,
      wordsPerChunk: 2,
      scene1FocusY: input.hasFeaturedPerson ? 'ih*0.28-(ih/zoom/2)' : 'ih/2-(ih/zoom/2)',
      audio: mem.audio,
      sfxOffsetsSec: beats
        .filter((b) => b.kind === 'kinetic-stat' || b.kind === 'kinetic-context')
        .map((b) => Number(Math.max(0.2, b.offsetSec - b.durationSec + b.transitionDurSec).toFixed(2))),
    };
  }

  const h = hashSlug(input.slug);
  const styles: MontageStyle[] = ['kinetic-viral', 'documentary-punch', 'editorial-flash'];
  const style = styles[h % styles.length] || 'kinetic-viral';

  const bodyDur = Math.max(10.0, input.outroStart);
  const outroDur = Number(Math.max(mem.pacing.scene4MinSec || 3.0, input.outroDuration + 0.5).toFixed(2));
  const snapTr = Number(Math.min(0.22, Math.max(0.10, mem.pacing.transitionSec)).toFixed(2));

  // Escaleta fotográfica a todo color (v6): elimina placas negras de relleno y secuencias en blanco y negro
  const longEnoughForExtra = bodyDur >= 20.0;
  type ProtoBeat = {
    kind: BeatKind;
    weight: number;
    minSec: number;
    maxSec: number;
    motion: BeatMotion;
    tr: string;
    trDur: number;
    noirOpening?: boolean;
    slot: 1 | 2 | 3 | 4;
  };

  const protoBody: ProtoBeat[] =
    style === 'editorial-flash'
      ? [
          { kind: 'photo-hook', weight: 1.35, minSec: 2.5, maxSec: 3.4, motion: 'zoom-in', tr: 'slideleft', trDur: snapTr, noirOpening: false, slot: 1 },
          { kind: 'photo-clean', weight: 1.5, minSec: 2.6, maxSec: 4.4, motion: 'pan-left', tr: 'wipeleft', trDur: snapTr, slot: 2 },
          { kind: 'photo-detail', weight: 1.45, minSec: 2.6, maxSec: 4.4, motion: 'zoom-out', tr: 'smoothleft', trDur: snapTr, slot: 3 },
          { kind: 'photo-clean', weight: 1.45, minSec: 2.6, maxSec: 4.3, motion: 'pan-right', tr: 'fade', trDur: snapTr, slot: 1 },
          { kind: 'photo-detail', weight: 1.4, minSec: 2.5, maxSec: 4.2, motion: 'zoom-in', tr: 'slideleft', trDur: snapTr, slot: 2 },
          ...(longEnoughForExtra
            ? [{ kind: 'photo-clean' as const, weight: 1.35, minSec: 2.4, maxSec: 4.2, motion: 'zoom-out' as const, tr: 'smoothleft', trDur: snapTr, slot: 3 as const }]
            : []),
        ]
      : style === 'documentary-punch'
        ? [
            { kind: 'photo-hook', weight: 1.35, minSec: 2.5, maxSec: 3.4, motion: 'zoom-in', tr: 'fade', trDur: snapTr, noirOpening: false, slot: 1 },
            { kind: 'photo-detail', weight: 1.5, minSec: 2.6, maxSec: 4.4, motion: 'pan-right', tr: 'smoothleft', trDur: snapTr, slot: 2 },
            { kind: 'photo-clean', weight: 1.5, minSec: 2.6, maxSec: 4.4, motion: 'zoom-out', tr: 'slideleft', trDur: snapTr, slot: 3 },
            { kind: 'photo-clean', weight: 1.4, minSec: 2.5, maxSec: 4.3, motion: 'pan-left', tr: 'wipeleft', trDur: snapTr, slot: 2 },
            { kind: 'photo-detail', weight: 1.4, minSec: 2.5, maxSec: 4.2, motion: 'zoom-in', tr: 'fade', trDur: snapTr, slot: 1 },
            ...(longEnoughForExtra
              ? [{ kind: 'photo-clean' as const, weight: 1.35, minSec: 2.4, maxSec: 4.2, motion: 'pan-right' as const, tr: 'slideleft', trDur: snapTr, slot: 3 as const }]
              : []),
          ]
        : [
            { kind: 'photo-hook', weight: 1.35, minSec: 2.5, maxSec: 3.4, motion: 'zoom-in', tr: 'smoothleft', trDur: snapTr, noirOpening: false, slot: 1 },
            { kind: 'photo-clean', weight: 1.5, minSec: 2.6, maxSec: 4.4, motion: h % 2 === 0 ? 'pan-left' : 'pan-right', tr: 'slideleft', trDur: snapTr, slot: 2 },
            { kind: 'photo-clean', weight: 1.5, minSec: 2.6, maxSec: 4.4, motion: 'zoom-out', tr: 'wipeleft', trDur: snapTr, slot: 3 },
            { kind: 'photo-detail', weight: 1.45, minSec: 2.6, maxSec: 4.3, motion: h % 2 === 0 ? 'pan-right' : 'pan-left', tr: 'fade', trDur: snapTr, slot: 1 },
            { kind: 'photo-clean', weight: 1.4, minSec: 2.5, maxSec: 4.2, motion: 'zoom-in', tr: 'smoothleft', trDur: snapTr, slot: 2 },
            ...(longEnoughForExtra
              ? [{ kind: 'photo-detail' as const, weight: 1.35, minSec: 2.4, maxSec: 4.2, motion: 'zoom-out' as const, tr: 'fade', trDur: snapTr, slot: 3 as const }]
              : []),
          ];

  const totalOverlapBody = protoBody.slice(0, -1).reduce((acc, b) => acc + b.trDur, 0) + snapTr;
  const targetSum = bodyDur + totalOverlapBody;
  const weightSum = protoBody.reduce((a, b) => a + b.weight, 0);

  const durs = protoBody.map((b) =>
    Number(Math.min(b.maxSec, Math.max(b.minSec, (b.weight / weightSum) * targetSum)).toFixed(2))
  );
  // Ajustar diferencia en el último beat fotográfico del cuerpo para mantener duración exacta sin desfasar subtítulos
  const currentBodyRendered = durs.reduce((a, b) => a + b, 0) - totalOverlapBody;
  const delta = Number((bodyDur - currentBodyRendered).toFixed(2));
  durs[durs.length - 1] = Number(Math.max(1.8, durs[durs.length - 1] + delta).toFixed(2));

  const beats: DynamicBeatSpec[] = [];
  let cursor = 0;
  for (let i = 0; i < protoBody.length; i++) {
    const p = protoBody[i];
    const dur = durs[i];
    const offsetSec = Number(Math.max(0.4, cursor + dur - p.trDur).toFixed(2));
    beats.push({
      id: `b${i + 1}`,
      kind: p.kind,
      durationSec: dur,
      motion: p.motion,
      transitionAfter: p.tr,
      transitionDurSec: p.trDur,
      offsetSec,
      noirOpening: p.noirOpening,
      sourcePhotoSlot: p.slot,
    });
    cursor = offsetSec;
  }

  beats.push({
    id: `b${protoBody.length + 1}`,
    kind: 'photo-outro',
    durationSec: outroDur,
    motion: 'pan-right',
    transitionAfter: 'fade',
    transitionDurSec: 0,
    offsetSec: Number((cursor + outroDur).toFixed(2)),
    sourcePhotoSlot: 4,
  });

  const totalDuration = Number((cursor + outroDur).toFixed(2));
  const sfxOffsetsSec = beats
    .filter((b) => b.kind === 'kinetic-title' || b.kind === 'kinetic-stat' || b.kind === 'kinetic-context')
    .map((_, idx) => beats[idx]?.offsetSec)
    .filter((v): v is number => typeof v === 'number' && v >= 0.2);

  // Obtener offsets exactos donde ENTRAN placas cinéticas
  const impactEntries: number[] = [];
  for (let i = 1; i < beats.length; i++) {
    if (
      beats[i].kind === 'kinetic-title' ||
      beats[i].kind === 'kinetic-stat' ||
      beats[i].kind === 'kinetic-context'
    ) {
      impactEntries.push(beats[i - 1].offsetSec);
    }
  }

  return {
    style,
    beats,
    totalDuration,
    wordsPerChunk: Math.max(1, Math.min(3, mem.captions.wordsPerChunk)),
    scene1FocusY: input.hasFeaturedPerson ? 'ih*0.28-(ih/zoom/2)' : 'ih/2-(ih/zoom/2)',
    sfxOffsetsSec: impactEntries.length > 0 ? impactEntries : sfxOffsetsSec,
    audio: mem.audio,
  };
}

/**
 * Construye la expresión aevalsrc para micro-SFX sutiles en entradas de placas/transiciones.
 */
export function buildTransitionSfxInputArgs(input: {
  totalSecStr: string;
  transitionsSec: number[];
  sfxVolume: number;
}): string[] {
  const amp = Math.min(0.25, Math.max(0.05, input.sfxVolume)).toFixed(2);
  const points = input.transitionsSec.length > 0 ? input.transitionsSec : [2.2];
  const terms = points.slice(0, 6).map((ox) => {
    const t0 = Math.max(0.2, ox).toFixed(2);
    const t1 = (Math.max(0.2, ox) + 0.18).toFixed(2);
    return `between(t,${t0},${t1})*${amp}*sin(2*PI*(320+440*max(0,t-${t0})/0.18)*t)*exp(-16*max(0,t-${t0}))`;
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

/**
 * Synthesizes an editorial sound-design SFX track (initial hook drop, scene-cut whooshes,
 * and subtle graphic reveal pings) for the single-pass editorial-lite FFmpeg renderer.
 */
export function buildEditorialSoundDesignSfxArgs(input: {
  totalSecStr: string;
  transitionTimesSec: number[];
  accentTimesSec?: number[];
  isUrgent?: boolean;
  sfxVolume?: number;
}): string[] {
  const rawVol = input.sfxVolume ?? (input.isUrgent ? 0.09 : 0.07);
  const amp = Math.min(0.14, Math.max(0.04, rawVol));
  const terms: string[] = [
    // Gancho inicial sutil en t=0.08s para fijar atención antes del segundo 1
    `between(t,0.08,0.20)*${(amp * 0.85).toFixed(3)}*sin(2*PI*(440+220*max(0,t-0.08)/0.12)*t)*exp(-22*max(0,t-0.08))`,
  ];

  for (const rawCut of input.transitionTimesSec.slice(0, 6)) {
    const t0Num = Math.max(0.25, Number(rawCut) || 0);
    const t0 = t0Num.toFixed(2);
    const t1 = (t0Num + 0.16).toFixed(2);
    terms.push(
      `between(t,${t0},${t1})*${amp.toFixed(3)}*sin(2*PI*(260+320*max(0,t-${t0})/0.16)*t)*exp(-18*max(0,t-${t0}))`
    );
  }

  for (const rawAcc of (input.accentTimesSec || []).slice(0, 2)) {
    const t0Num = Math.max(0.25, Number(rawAcc) || 0);
    const t0 = t0Num.toFixed(2);
    const t1 = (t0Num + 0.11).toFixed(2);
    terms.push(
      `between(t,${t0},${t1})*${(amp * 0.8).toFixed(3)}*sin(2*PI*(520+260*max(0,t-${t0})/0.11)*t)*exp(-24*max(0,t-${t0}))`
    );
  }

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

/**
 * Mezcla de audio viral (-14 LUFS como referencia TikTok/Reels) con barra superior limpia
 * y subtítulos dinámicos de 1-2 palabras sin saturar la pantalla con ondas ni cintillo inferior.
 */
export function buildDynamicAudioMixFilterGraph(input: {
  fps: number;
  totalSecStr: string;
  fadeOutStart: string;
  baseVideoLabel: string;
  voiceInputIndex: number;
  bedInputIndex: number;
  progressInputIndex: number;
  hasRealBed: boolean;
  hasSfxStream: boolean;
  sfxInputIndex: number;
  audio: VideoBrandMemory['audio'];
}): string[] {
  const bedBase = input.hasRealBed
    ? `[${input.bedInputIndex}:a]aresample=24000,aformat=channel_layouts=mono,volume=${input.audio.bedBaseVolume.toFixed(
        2
      )},afade=t=in:st=0:d=0.6,afade=t=out:st=${input.fadeOutStart}:d=1.2[bed_pre]`
    : `[${input.bedInputIndex}:a]aresample=24000,aformat=channel_layouts=mono,lowpass=f=240,volume=0.015,afade=t=in:st=0:d=0.6,afade=t=out:st=${input.fadeOutStart}:d=1.2[bed_pre]`;

  const lines: string[] = [
    `[${input.voiceInputIndex}:a]apad=pad_dur=0.90,atrim=0:${input.totalSecStr},aresample=24000,aformat=channel_layouts=mono,asplit=2[sp1][sp2]`,
    `[${input.baseVideoLabel}][${input.progressInputIndex}:v]overlay=x='-1080+1080*(t/${input.totalSecStr})':y=0:shortest=1,ass=subtitles.ass,format=yuv420p[vout]`,
    bedBase,
  ];

  const bedOutLabel = input.audio.enableSidechainDucking ? 'bed_ducked' : 'bed_pre';
  if (input.audio.enableSidechainDucking) {
    lines.push(
      `[bed_pre][sp2]sidechaincompress=threshold=${input.audio.duckThreshold.toFixed(
        3
      )}:ratio=${input.audio.duckRatio}:attack=22:release=240[bed_ducked]`
    );
  } else {
    lines.push(`[sp2]anullsink`);
  }

  if (input.hasSfxStream) {
    lines.push(
      `[${input.sfxInputIndex}:a]aresample=24000,aformat=channel_layouts=mono[sfx]`,
      `[sp1][${bedOutLabel}][sfx]amix=inputs=3:duration=first:dropout_transition=2:normalize=0,loudnorm=I=-14:TP=-1.2:LRA=7,aresample=48000[aout]`
    );
  } else {
    lines.push(
      `[sp1][${bedOutLabel}]amix=inputs=2:duration=first:dropout_transition=2:normalize=0,loudnorm=I=-14:TP=-1.2:LRA=7,aresample=48000[aout]`
    );
  }

  return lines;
}
