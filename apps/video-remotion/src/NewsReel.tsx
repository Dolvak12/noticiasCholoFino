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
  type KineticOpeningHook,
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
          suffix={parsedNumber.suffix}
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

const UNIT_SUFFIX_RE = /^(%|K|M|B|km|h|d|g\/l|m|s)$/i;

const BigNumberBlock: React.FC<{
  target: number;
  decimals: number;
  prefix: string;
  suffix?: string;
  label: string;
  progress: number;
  opacity: number;
}> = ({ target, decimals, prefix, suffix = '', label, progress, opacity }) => {
  const current = target * progress;
  const formatted =
    decimals > 0
      ? current.toFixed(decimals)
      : Math.round(current).toLocaleString('es-EC');
  const trimmedSuffix = suffix.trim();
  const isUnitSuffix = UNIT_SUFFIX_RE.test(trimmedSuffix);
  const inlineSuffix = isUnitSuffix
    ? /^(%|K|M|B)$/i.test(trimmedSuffix)
      ? trimmedSuffix
      : ` ${trimmedSuffix}`
    : '';
  const showLabel = Boolean(label) && label.trim().toLowerCase() !== trimmedSuffix.toLowerCase();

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
        {inlineSuffix}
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
      {showLabel ? (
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

const AMBER_ACCENT = '#F59E0B';
const GOLD_WORD = '#FBBF24';

function buildFallbackKineticHook(
  hook: string,
  badgeLabel?: string,
  isUrgent?: boolean
): KineticOpeningHook {
  const clean = hook.replace(/\s+/g, ' ').trim();
  const numMatch = clean.match(
    /(?:[−\-+]\s*)?\d+(?:[.,]\d+)?\s*%|\b\d{1,5}(?:[.,]\d+)?\s+(?:muertes|fallecidos|casos|días|dias|siniestros|detenidos|millones|personas)\b/i
  );
  const words = clean.split(' ').filter(Boolean);
  const heroLine = (numMatch?.[0] || words.slice(0, 4).join(' ') || clean)
    .slice(0, 34)
    .toUpperCase();
  const rest = words.slice(4).join(' ').trim();
  const eyebrow = (badgeLabel || (isUrgent ? 'URGENTE' : 'CUENCA HOY')).toUpperCase().slice(0, 32);
  return {
    eyebrow,
    heroLine,
    ...(numMatch?.[0] ? { subLine: clean.slice(0, 56) } : rest ? { subLine: rest.slice(0, 56) } : {}),
    hasNumericPunch: Boolean(numMatch?.[0]),
  };
}

const HookHeadline: React.FC<{
  hook: string;
  kineticHook?: KineticOpeningHook;
  badgeLabel?: string;
  isUrgent?: boolean;
  durationFrames: number;
}> = ({ hook, kineticHook, badgeLabel, isUrgent, durationFrames }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const resolved = kineticHook || buildFallbackKineticHook(hook, badgeLabel, isUrgent);
  const heroSpring = spring({
    frame,
    fps,
    config: { mass: 0.7, damping: 16, stiffness: 220 },
  });
  const subSpring = spring({
    frame: Math.max(0, frame - 5),
    fps,
    config: { mass: 0.7, damping: 18, stiffness: 200 },
  });
  const exit = interpolate(
    frame,
    [Math.max(12, durationFrames - 8), Math.max(13, durationFrames)],
    [1, 0],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }
  );

  const heroFontSize = resolved.hasNumericPunch
    ? resolved.heroLine.length > 20
      ? 64
      : 78
    : resolved.heroLine.length > 24
      ? 52
      : 60;
  const barColor = isUrgent ? RED_ACCENT : AMBER_ACCENT;
  const highlightColor = isUrgent ? '#F87171' : GOLD_WORD;
  const ruleWidth = Math.round(118 * heroSpring);

  return (
    <div
      style={{
        position: 'absolute',
        top: 282,
        left: 58,
        right: 132,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'flex-start',
        gap: 14,
        opacity: exit,
        fontFamily: FONT_FAMILY,
      }}
    >
      <div
        style={{
          display: 'flex',
          flexDirection: 'row',
          alignItems: 'stretch',
          width: '100%',
          backgroundColor: 'rgba(10, 10, 12, 0.80)',
          borderRadius: 12,
          overflow: 'hidden',
          opacity: (0.42 + 0.58 * heroSpring) * exit,
          transform: `translateY(${((1 - heroSpring) * 26).toFixed(1)}px) scale(${(0.93 + 0.07 * heroSpring).toFixed(3)})`,
          transformOrigin: 'left center',
        }}
      >
        <div style={{ width: 10, backgroundColor: barColor, flexShrink: 0 }} />
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
            padding: '18px 24px 20px 22px',
          }}
        >
          <div
            style={{
              display: 'flex',
              flexDirection: 'row',
              alignItems: 'center',
              gap: 12,
            }}
          >
            <div
              style={{
                backgroundColor: barColor,
                color: isUrgent ? '#FFFFFF' : '#141210',
                fontSize: 19,
                fontWeight: 900,
                letterSpacing: '0.11em',
                padding: '5px 14px',
                borderRadius: 6,
              }}
            >
              {resolved.eyebrow}
            </div>
            <div
              style={{
                width: ruleWidth,
                height: 4,
                backgroundColor: highlightColor,
                borderRadius: 2,
              }}
            />
          </div>
          <div
            style={{
              fontSize: heroFontSize,
              fontWeight: 900,
              lineHeight: 0.98,
              color: resolved.hasNumericPunch ? highlightColor : '#FFFFFF',
              letterSpacing: '-0.03em',
              textShadow: '0 4px 22px rgba(0,0,0,0.88)',
            }}
          >
            {resolved.heroLine}
          </div>
        </div>
      </div>

      {resolved.subLine ? (
        <div
          style={{
            display: 'flex',
            flexDirection: 'row',
            alignItems: 'stretch',
            maxWidth: '100%',
            backgroundColor: 'rgba(14, 12, 11, 0.86)',
            borderRadius: 10,
            overflow: 'hidden',
            opacity: subSpring * exit,
            transform: `translateX(${((1 - subSpring) * -44).toFixed(1)}px)`,
          }}
        >
          <div style={{ width: 6, backgroundColor: highlightColor, flexShrink: 0 }} />
          <div
            style={{
              fontSize: 33,
              fontWeight: 700,
              lineHeight: 1.18,
              color: '#F3F4F6',
              padding: '12px 20px',
              textShadow: '0 2px 12px rgba(0,0,0,0.85)',
            }}
          >
            {resolved.subLine}
          </div>
        </div>
      ) : null}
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
                backgroundColor: isCurrent ? '#FBBF24' : 'transparent',
                color: isCurrent ? '#141210' : '#FFFFFF',
                padding: isCurrent ? '2px 12px' : '2px 2px',
                borderRadius: 10,
                transform: isCurrent ? 'scale(1.04)' : 'scale(1)',
                transformOrigin: 'left center',
                display: 'inline-block',
                maxWidth: '100%',
                overflowWrap: 'break-word',
                textShadow: isCurrent ? 'none' : '0 4px 16px rgba(0,0,0,0.9)',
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

const OutroScrollParallaxCta: React.FC<{ outroStartSec?: number; logoPath?: string }> = ({
  outroStartSec,
  logoPath,
}) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  if (typeof outroStartSec !== 'number') return null;

  const startFrame = Math.round(outroStartSec * fps);
  if (frame < startFrame || startFrame >= durationInFrames - 12) return null;

  const elapsed = frame - startFrame;
  const totalOutroFrames = Math.max(18, durationInFrames - startFrame);
  const progress = Math.min(1, elapsed / totalOutroFrames);

  const veilSlide = interpolate(elapsed, [0, Math.max(8, Math.round(0.36 * fps))], [1080, 0], {
    easing: Easing.out(Easing.cubic),
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const logoRevealFrames = Math.max(10, Math.round(0.52 * fps));
  const logoSlide = interpolate(elapsed, [0, logoRevealFrames], [780, 0], {
    easing: Easing.out(Easing.cubic),
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const logoDrift = interpolate(progress, [0, 1], [18, -18], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const brandStart = Math.round(0.10 * fps);
  const brandSlide = interpolate(
    elapsed,
    [brandStart, brandStart + Math.max(10, Math.round(0.56 * fps))],
    [940, 0],
    {
      easing: Easing.out(Easing.cubic),
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
    }
  );
  const brandDrift = interpolate(progress, [0, 1], [34, -34], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const socialStart = Math.round(0.20 * fps);
  const socialSlide = interpolate(
    elapsed,
    [socialStart, socialStart + Math.max(10, Math.round(0.60 * fps))],
    [1040, 0],
    {
      easing: Easing.out(Easing.cubic),
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
    }
  );
  const socialDrift = interpolate(progress, [0, 1], [56, -56], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  return (
    <div style={{ position: 'absolute', inset: 0, fontFamily: FONT_FAMILY, pointerEvents: 'none' }}>
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background:
            'linear-gradient(135deg, rgba(12, 10, 9, 0.88) 0%, rgba(20, 17, 15, 0.78) 52%, rgba(28, 12, 12, 0.88) 100%)',
          transform: `translateX(${veilSlide.toFixed(1)}px)`,
        }}
      />
      <div
        style={{
          position: 'absolute',
          top: 385,
          left: 420,
          width: 240,
          height: 240,
          borderRadius: 44,
          backgroundColor: '#141210',
          border: '3px solid rgba(251, 191, 36, 0.55)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          overflow: 'hidden',
          transform: `translateX(${(logoSlide + logoDrift).toFixed(1)}px)`,
        }}
      >
        {logoPath ? (
          <img src={logoPath} style={{ width: 216, height: 216, borderRadius: 34 }} />
        ) : (
          <svg width="216" height="216" viewBox="0 0 120 120" fill="none">
            <rect width="120" height="120" rx="24" fill="#141210" />
            <path d="M40 50C42 35 48 28 60 28C72 28 78 35 80 50H40Z" fill="#F8F7F4" />
            <rect x="39" y="49" width="42" height="8" rx="2" fill="#B91C1C" />
            <ellipse cx="60" cy="58" rx="42" ry="8" fill="#F8F7F4" />
            <path d="M32 68L60 95L88 68H32Z" fill="#B91C1C" />
            <path d="M45 68L60 83L75 68H45Z" fill="#F8F7F4" />
            <path d="M54 68L60 74L66 68H54Z" fill="#FBBF24" />
          </svg>
        )}
      </div>
      <div
        style={{
          position: 'absolute',
          top: 650,
          left: 100,
          width: 880,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 12,
          transform: `translateX(${(brandSlide + brandDrift).toFixed(1)}px)`,
        }}
      >
        <div
          style={{
            fontSize: 50,
            fontWeight: 900,
            letterSpacing: '0.14em',
            color: '#FFFFFF',
            lineHeight: 1,
          }}
        >
          CHOLOFINO
        </div>
        <div
          style={{
            backgroundColor: 'rgba(24, 21, 19, 0.92)',
            border: `2px solid ${RED_ACCENT}`,
            borderRadius: 999,
            padding: '8px 30px',
            fontSize: 30,
            fontWeight: 900,
            letterSpacing: '0.03em',
            color: '#FBBF24',
          }}
        >
          cholofino.com
        </div>
      </div>
      <div
        style={{
          position: 'absolute',
          top: 824,
          left: 100,
          width: 880,
          display: 'flex',
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 44,
          transform: `translateX(${(socialSlide + socialDrift).toFixed(1)}px)`,
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
          <div
            style={{
              width: 74,
              height: 74,
              borderRadius: 20,
              backgroundColor: '#1877F2',
              border: '2px solid rgba(255, 255, 255, 0.25)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <svg width="38" height="38" viewBox="0 0 24 24" fill="none">
              <path
                d="M14 13.5h2.5l1-4H14v-2c0-1.03 0-2 2-2h1.5V2.14c-.326-.043-1.557-.14-2.857-.14C11.928 2 10 3.657 10 6.7v2.8H7v4h3V22h4v-8.5Z"
                fill="#FFFFFF"
              />
            </svg>
          </div>
          <div style={{ fontSize: 18, fontWeight: 700, color: '#E5E7EB' }}>Facebook</div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
          <div
            style={{
              width: 74,
              height: 74,
              borderRadius: 20,
              background: 'linear-gradient(135deg, #00B2FF 0%, #006AFF 55%, #A033FF 100%)',
              border: '2px solid rgba(255, 255, 255, 0.25)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <svg width="38" height="38" viewBox="0 0 24 24" fill="none">
              <path
                d="M12 2C6.477 2 2 6.145 2 11.243c0 2.912 1.447 5.512 3.713 7.21V22l3.4-1.868c.906.252 1.868.387 2.887.387 5.523 0 10-4.145 10-9.243C22 6.145 17.523 2 12 2Z"
                fill="#FFFFFF"
              />
              <path
                d="M6.9 14.1l3.05-4.82 2.48 2.42 4.67-2.42-3.04 4.82-2.48-2.42-4.68 2.42Z"
                fill="#006AFF"
              />
            </svg>
          </div>
          <div style={{ fontSize: 18, fontWeight: 700, color: '#E5E7EB' }}>Messenger</div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
          <div
            style={{
              width: 74,
              height: 74,
              borderRadius: 20,
              background: 'linear-gradient(135deg, #F58529 0%, #DD2A7B 52%, #8134AF 100%)',
              border: '2px solid rgba(255, 255, 255, 0.25)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <svg width="38" height="38" viewBox="0 0 24 24" fill="none">
              <rect x="3" y="3" width="18" height="18" rx="5" stroke="#FFFFFF" strokeWidth="2.3" />
              <circle cx="12" cy="12" r="4" stroke="#FFFFFF" strokeWidth="2.3" />
              <circle cx="17.5" cy="6.5" r="1.4" fill="#FFFFFF" />
            </svg>
          </div>
          <div style={{ fontSize: 18, fontWeight: 700, color: '#E5E7EB' }}>Instagram</div>
        </div>
      </div>
    </div>
  );
};

export const NewsReel: React.FC<NewsReelProps> = ({
  hook,
  kineticHook,
  scenes,
  captions,
  audioPath,
  sourceLabel,
  badgeLabel,
  isUrgent,
  outroStartSec,
  logoPath,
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

  const firstSceneFrames = scenePlacements[0]?.durationFrames ?? 72;
  const hookDurationFrames = Math.max(45, Math.min(72, firstSceneFrames - 4));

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

      {/* Hook cinético de alto impacto en los primeros 1,5s */}
      <Sequence from={0} durationInFrames={hookDurationFrames} layout="none">
        <HookHeadline
          hook={hook}
          kineticHook={kineticHook}
          badgeLabel={badgeLabel}
          isUrgent={isUrgent}
          durationFrames={hookDurationFrames}
        />
      </Sequence>

      {/* Subtítulos palabra por palabra en zona segura de Facebook (y=1000..1350px) */}
      <WordCaptionsOverlay chunks={captionChunks} />

      <OutroScrollParallaxCta outroStartSec={outroStartSec} logoPath={logoPath} />

      {audioPath ? <Audio src={audioPath} /> : null}
    </AbsoluteFill>
  );
};
