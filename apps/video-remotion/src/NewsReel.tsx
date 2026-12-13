import '@fontsource/outfit/500.css';
import '@fontsource/outfit/700.css';
import '@fontsource/outfit/800.css';
import '@fontsource/outfit/900.css';
import React from 'react';
import {
  AbsoluteFill,
  Audio,
  Easing,
  Img,
  Sequence,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import {
  groupWordCaptions,
  parseBigNumberDisplay,
  type LowerThird,
  type NewsReelProps,
  type NewsScene,
} from './types.js';

const FONT_FAMILY = "'Outfit', 'DejaVu Sans', Arial, sans-serif";
const RED_ACCENT = '#DC2626';
const RED_WORD = '#EF4444';

const SceneLayer: React.FC<{
  scene: NewsScene;
  index: number;
  durationFrames: number;
  isFirst: boolean;
}> = ({ scene, index, durationFrames, isFirst }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const zoomIn = index % 2 === 0;
  const scale = interpolate(
    frame,
    [0, Math.max(1, durationFrames - 1)],
    zoomIn ? [1.0, 1.07] : [1.07, 1.0],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }
  );
  const panX = interpolate(
    frame,
    [0, Math.max(1, durationFrames - 1)],
    index % 2 === 0 ? [-14, 14] : [14, -14],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }
  );

  const fadeIn = isFirst
    ? 1
    : interpolate(frame, [0, 8], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });

  const parsedNumber = scene.bigNumber
    ? parseBigNumberDisplay(scene.bigNumber, scene.bigNumberLabel)
    : null;

  const counterProgress = interpolate(frame, [4, 28], [0, 1], {
    easing: Easing.out(Easing.cubic),
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const counterFade = interpolate(frame, [0, 8], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const lowerThirdEntrance = spring({
    frame: Math.max(0, frame - 6),
    fps,
    config: { damping: 200 },
  });
  const lowerThirdExit = interpolate(
    frame,
    [Math.max(12, durationFrames - 10), Math.max(13, durationFrames)],
    [1, 0],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }
  );

  return (
    <AbsoluteFill style={{ opacity: fadeIn, overflow: 'hidden', backgroundColor: '#0A0C10' }}>
      <Img
        src={scene.imagePath}
        style={{
          width: '100%',
          height: '100%',
          objectFit: 'cover',
          transform: `scale(${scale.toFixed(4)}) translateX(${panX.toFixed(1)}px)`,
          transformOrigin: 'center center',
        }}
      />

      {/* Gradiente sutil únicamente para legibilidad de texto sin tapar la foto real */}
      <AbsoluteFill
        style={{
          background:
            'linear-gradient(180deg, rgba(6,8,12,0.68) 0%, rgba(6,8,12,0.16) 28%, rgba(6,8,12,0.12) 52%, rgba(6,8,12,0.66) 76%, rgba(6,8,12,0.84) 100%)',
        }}
      />

      {parsedNumber ? (
        <BigNumberBlock
          target={parsedNumber.target}
          decimals={parsedNumber.decimals}
          prefix={parsedNumber.prefix}
          label={parsedNumber.label}
          progress={counterProgress}
          opacity={counterFade}
        />
      ) : null}

      {scene.lowerThird ? (
        <LowerThirdBanner
          lowerThird={scene.lowerThird}
          entrance={lowerThirdEntrance}
          exitOpacity={lowerThirdExit}
        />
      ) : null}
    </AbsoluteFill>
  );
};

const BigNumberBlock: React.FC<{
  target: number;
  decimals: number;
  prefix: string;
  label: string;
  progress: number;
  opacity: number;
}> = ({ target, decimals, prefix, label, progress, opacity }) => {
  const current = target * progress;
  const formatted =
    decimals > 0
      ? current.toFixed(decimals)
      : Math.round(current).toLocaleString('es-EC');

  return (
    <div
      style={{
        position: 'absolute',
        top: 295,
        left: 60,
        right: 150,
        opacity,
        transform: `translateY(${((1 - progress) * 18).toFixed(1)}px)`,
        fontFamily: FONT_FAMILY,
      }}
    >
      <div
        style={{
          fontSize: 136,
          fontWeight: 900,
          lineHeight: 0.94,
          color: '#FFFFFF',
          fontVariantNumeric: 'tabular-nums',
          letterSpacing: '-0.03em',
          textShadow: '0 6px 22px rgba(0,0,0,0.75)',
        }}
      >
        {prefix ? `${prefix} ` : ''}
        {formatted}
      </div>
      <div
        style={{
          width: 92,
          height: 6,
          backgroundColor: RED_ACCENT,
          marginTop: 14,
          marginBottom: 14,
        }}
      />
      {label ? (
        <div
          style={{
            fontSize: 38,
            fontWeight: 700,
            lineHeight: 1.18,
            color: '#F3F4F6',
            textShadow: '0 4px 16px rgba(0,0,0,0.82)',
            maxWidth: 820,
          }}
        >
          {label}
        </div>
      ) : null}
    </div>
  );
};

const LowerThirdBanner: React.FC<{
  lowerThird: LowerThird;
  entrance: number;
  exitOpacity: number;
}> = ({ lowerThird, entrance, exitOpacity }) => {
  return (
    <div
      style={{
        position: 'absolute',
        top: 1365,
        left: 60,
        maxWidth: 860,
        display: 'flex',
        flexDirection: 'row',
        alignItems: 'stretch',
        backgroundColor: 'rgba(10, 12, 16, 0.84)',
        opacity: entrance * exitOpacity,
        transform: `translateX(${((1 - entrance) * -36).toFixed(1)}px)`,
        fontFamily: FONT_FAMILY,
      }}
    >
      <div style={{ width: 9, backgroundColor: RED_ACCENT, flexShrink: 0 }} />
      <div style={{ padding: '14px 24px 14px 18px' }}>
        <div
          style={{
            fontSize: 33,
            fontWeight: 800,
            lineHeight: 1.12,
            color: '#FFFFFF',
            letterSpacing: '-0.01em',
          }}
        >
          {lowerThird.name}
        </div>
        <div
          style={{
            fontSize: 23,
            fontWeight: 500,
            lineHeight: 1.2,
            color: '#D1D5DB',
            marginTop: 4,
          }}
        >
          {lowerThird.role}
        </div>
      </div>
    </div>
  );
};

const HookHeadline: React.FC<{ hook: string; durationFrames: number }> = ({
  hook,
  durationFrames,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const enter = spring({
    frame,
    fps,
    config: { damping: 200 },
  });
  const exit = interpolate(
    frame,
    [Math.max(10, durationFrames - 10), Math.max(11, durationFrames)],
    [1, 0],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }
  );

  return (
    <div
      style={{
        position: 'absolute',
        top: 290,
        left: 60,
        right: 150,
        display: 'flex',
        flexDirection: 'row',
        alignItems: 'stretch',
        opacity: enter * exit,
        transform: `translateY(${((1 - enter) * 20).toFixed(1)}px)`,
        fontFamily: FONT_FAMILY,
      }}
    >
      <div
        style={{
          width: 8,
          backgroundColor: RED_ACCENT,
          marginRight: 20,
          flexShrink: 0,
        }}
      />
      <div
        style={{
          fontSize: 50,
          fontWeight: 800,
          lineHeight: 1.12,
          color: '#FFFFFF',
          letterSpacing: '-0.02em',
          textShadow: '0 4px 20px rgba(0,0,0,0.85)',
        }}
      >
        {hook}
      </div>
    </div>
  );
};

const WordCaptionsOverlay: React.FC<{
  chunks: ReturnType<typeof groupWordCaptions>;
}> = ({ chunks }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const currentSec = frame / fps;

  const activeChunk = chunks.find(
    (c, idx) =>
      currentSec >= c.startSec - 0.04 &&
      (currentSec <= c.endSec + 0.14 ||
        (idx + 1 < chunks.length &&
          currentSec > c.endSec &&
          currentSec < chunks[idx + 1].startSec &&
          chunks[idx + 1].startSec - c.endSec < 0.35))
  );

  if (!activeChunk) return null;

  return (
    <div
      style={{
        position: 'absolute',
        top: 1025,
        height: 310,
        left: 56,
        right: 145,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'flex-start',
        pointerEvents: 'none',
        fontFamily: FONT_FAMILY,
      }}
    >
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: '10px 15px',
          alignItems: 'baseline',
          maxWidth: '100%',
          paddingRight: 18,
          overflow: 'visible',
        }}
      >
        {activeChunk.words.map((w, idx) => {
          const isCurrent = currentSec >= w.start - 0.03 && currentSec <= w.end + 0.04;
          return (
            <span
              key={`${idx}-${w.word}`}
              style={{
                fontSize: 50,
                fontWeight: 900,
                lineHeight: 1.16,
                letterSpacing: '-0.015em',
                color: isCurrent ? RED_WORD : '#FFFFFF',
                transform: isCurrent ? 'scale(1.04)' : 'scale(1)',
                transformOrigin: 'left center',
                display: 'inline-block',
                maxWidth: '100%',
                overflowWrap: 'break-word',
                textShadow: '0 4px 16px rgba(0,0,0,0.9)',
              }}
            >
              {w.word}
            </span>
          );
        })}
      </div>
    </div>
  );
};

const OutroScrollParallaxCta: React.FC<{ outroStartSec?: number }> = ({ outroStartSec }) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  if (typeof outroStartSec !== 'number') return null;

  const startFrame = Math.round(outroStartSec * fps);
  if (frame < startFrame || startFrame >= durationInFrames - 12) return null;

  const elapsed = frame - startFrame;
  const totalOutroFrames = Math.max(18, durationInFrames - startFrame);
  const progress = Math.min(1, elapsed / totalOutroFrames);

  const revealFrames = Math.max(10, Math.round(0.55 * fps));
  const cardSlide = interpolate(elapsed, [0, revealFrames], [1020, 0], {
    easing: Easing.out(Easing.cubic),
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const cardDrift = interpolate(progress, [0, 1], [16, -2], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const subRevealStart = Math.round(0.12 * fps);
  const subSlide = interpolate(
    elapsed,
    [subRevealStart, subRevealStart + Math.round(0.58 * fps)],
    [1080, 0],
    {
      easing: Easing.out(Easing.cubic),
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
    }
  );
  const subDrift = interpolate(progress, [0, 1], [36, -6], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  return (
    <div
      style={{
        position: 'absolute',
        top: 1344,
        left: 60,
        width: 860,
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        fontFamily: FONT_FAMILY,
      }}
    >
      <div
        style={{
          height: 106,
          display: 'flex',
          flexDirection: 'row',
          alignItems: 'center',
          gap: 16,
          backgroundColor: 'rgba(10, 12, 18, 0.90)',
          borderLeft: `8px solid ${RED_ACCENT}`,
          borderRadius: 12,
          padding: '14px 22px',
          transform: `translateX(${(cardSlide + cardDrift).toFixed(1)}px)`,
        }}
      >
        <div
          style={{
            backgroundColor: RED_ACCENT,
            color: '#FFFFFF',
            fontSize: 22,
            fontWeight: 900,
            letterSpacing: '0.06em',
            padding: '10px 16px',
            borderRadius: 8,
            flexShrink: 0,
          }}
        >
          CHOLOFINO.COM
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <div style={{ fontSize: 25, fontWeight: 900, color: '#FFFFFF', lineHeight: 1.12 }}>
            Para más noticias, visita nuestra web
          </div>
          <div style={{ fontSize: 19, fontWeight: 500, color: '#D1D5DB' }}>
            Cobertura continua de Cuenca y el Austro
          </div>
        </div>
      </div>
      <div
        style={{
          height: 44,
          display: 'flex',
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          backgroundColor: 'rgba(220, 38, 38, 0.94)',
          borderRadius: 8,
          padding: '0 18px',
          transform: `translateX(${(subSlide + subDrift).toFixed(1)}px)`,
        }}
      >
        <div style={{ fontSize: 17, fontWeight: 900, letterSpacing: '0.09em', color: '#FFFFFF' }}>
          VISITA NUESTRA PÁGINA WEB · CHOLOFINO.COM
        </div>
        <div style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <div style={{ fontSize: 17, fontWeight: 900, letterSpacing: '0.06em', color: '#FDE68A' }}>
            VER NOTAS
          </div>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
            <path
              d="M5 12h14M13 5l7 7-7 7"
              stroke="#FDE68A"
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </div>
      </div>
    </div>
  );
};

export const NewsReel: React.FC<NewsReelProps> = ({
  hook,
  scenes,
  captions,
  audioPath,
  sourceLabel,
  outroStartSec,
}) => {
  const { fps, durationInFrames } = useVideoConfig();
  const captionChunks = React.useMemo(() => groupWordCaptions(captions), [captions]);

  let cursorFrame = 0;
  const scenePlacements = scenes.map((scene, index) => {
    const rawFrames = Math.max(15, Math.round(scene.durationSec * fps));
    const isLast = index === scenes.length - 1;
    const durationFrames = isLast
      ? Math.max(15, durationInFrames - cursorFrame)
      : rawFrames;
    const from = cursorFrame;
    cursorFrame += durationFrames;
    return { scene, index, from, durationFrames };
  });

  const firstSceneFrames = scenePlacements[0]?.durationFrames ?? 96;
  const hookDurationFrames = Math.max(45, Math.min(96, firstSceneFrames - 6));

  return (
    <AbsoluteFill style={{ backgroundColor: '#0A0C10', fontFamily: FONT_FAMILY }}>
      {scenePlacements.map(({ scene, index, from, durationFrames }) => (
        <Sequence
          key={`scene-${index}`}
          from={from}
          durationInFrames={durationFrames}
          layout="none"
        >
          <SceneLayer
            scene={scene}
            index={index}
            durationFrames={durationFrames}
            isFirst={index === 0}
          />
        </Sequence>
      ))}

      {/* Crédito discreto en zona superior segura (bajo UI de 0-210 px) */}
      <div
        style={{
          position: 'absolute',
          top: 224,
          left: 60,
          right: 150,
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          fontFamily: FONT_FAMILY,
        }}
      >
        <div style={{ width: 6, height: 22, backgroundColor: RED_ACCENT, flexShrink: 0 }} />
        <div
          style={{
            fontSize: 22,
            fontWeight: 700,
            letterSpacing: '0.09em',
            textTransform: 'uppercase',
            color: 'rgba(255, 255, 255, 0.92)',
            textShadow: '0 2px 10px rgba(0,0,0,0.85)',
          }}
        >
          {sourceLabel}
        </div>
      </div>

      {/* Hook de apertura limpio */}
      <Sequence from={0} durationInFrames={hookDurationFrames} layout="none">
        <HookHeadline hook={hook} durationFrames={hookDurationFrames} />
      </Sequence>

      {/* Subtítulos palabra por palabra en zona segura de Facebook (y=1000..1350px) */}
      <WordCaptionsOverlay chunks={captionChunks} />

      <OutroScrollParallaxCta outroStartSec={outroStartSec} />

      {audioPath ? <Audio src={audioPath} /> : null}
    </AbsoluteFill>
  );
};
