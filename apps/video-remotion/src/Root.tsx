import React from 'react';
import { Composition, type CalculateMetadataFunction } from 'remotion';
import { NewsReel } from './NewsReel.js';
import { NewsReelSchema, type NewsReelProps } from './types.js';

export const FPS = 30;
export const WIDTH = 1080;
export const HEIGHT = 1920;

export const DEFAULT_NEWS_REEL_PROPS: NewsReelProps = {
  hook: 'Cuenca suma 48 muertes en vías durante 2026',
  scenes: [
    {
      imagePath: 'https://placehold.co/1080x1920/111827/FFFFFF/png?text=Cholofino+News',
      durationSec: 4,
    },
    {
      imagePath: 'https://placehold.co/1080x1920/1f2937/FFFFFF/png?text=Escena+2',
      durationSec: 4,
      bigNumber: '48 muertes',
      bigNumberLabel: 'registradas en lo que va de 2026',
    },
  ],
  captions: [
    { word: 'Cuenca', start: 0.1, end: 0.5 },
    { word: 'acumula', start: 0.5, end: 0.9 },
    { word: '48', start: 0.9, end: 1.3 },
    { word: 'muertes', start: 1.3, end: 1.8 },
  ],
  audioPath: '',
  sourceLabel: 'Cholofino · Cuenca',
};

export const calculateNewsReelMetadata: CalculateMetadataFunction<NewsReelProps> = ({
  props,
}) => {
  const totalSec = props.scenes.reduce((sum, s) => sum + Math.max(0.5, s.durationSec), 0);
  const durationInFrames = Math.max(90, Math.round(totalSec * FPS));
  return {
    fps: FPS,
    width: WIDTH,
    height: HEIGHT,
    durationInFrames,
  };
};

export const RemotionRoot: React.FC = () => {
  return (
    <Composition
      id="NewsReel"
      component={NewsReel}
      durationInFrames={240}
      fps={FPS}
      width={WIDTH}
      height={HEIGHT}
      schema={NewsReelSchema}
      defaultProps={DEFAULT_NEWS_REEL_PROPS}
      calculateMetadata={calculateNewsReelMetadata}
    />
  );
};
