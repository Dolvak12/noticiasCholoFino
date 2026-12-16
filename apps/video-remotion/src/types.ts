import { z } from 'zod';

export const LowerThirdSchema = z.object({
  name: z.string().min(1).max(80),
  role: z.string().min(1).max(120),
});

export const NewsSceneSchema = z.object({
  imagePath: z.string().min(1),
  videoPath: z.string().min(1).optional(),
  videoStartSec: z.number().min(0).optional(),
  videoDurationSec: z.number().positive().optional(),
  durationSec: z.number().positive(),
  lowerThird: LowerThirdSchema.optional(),
  bigNumber: z.string().max(64).optional(),
  bigNumberLabel: z.string().max(90).optional(),
});

export const WordCaptionSchema = z.object({
  word: z.string().min(1),
  start: z.number().min(0),
  end: z.number().min(0),
});

export const KineticOpeningHookSchema = z.object({
  eyebrow: z.string().min(1).max(60),
  heroLine: z.string().min(1).max(80),
  subLine: z.string().max(110).optional(),
  hasNumericPunch: z.boolean(),
});

export const NewsReelSchema = z.object({
  hook: z.string().min(1).max(180),
  kineticHook: KineticOpeningHookSchema.optional(),
  scenes: z.array(NewsSceneSchema).min(1),
  captions: z.array(WordCaptionSchema),
  audioPath: z.string(),
  sourceLabel: z.string().min(1).max(100),
  badgeLabel: z.string().max(40).optional(),
  isUrgent: z.boolean().optional(),
  outroStartSec: z.number().min(0).optional(),
  logoPath: z.string().optional(),
});

export type LowerThird = z.infer<typeof LowerThirdSchema>;
export type NewsScene = z.infer<typeof NewsSceneSchema>;
export type WordCaption = z.infer<typeof WordCaptionSchema>;
export type KineticOpeningHook = z.infer<typeof KineticOpeningHookSchema>;
export type NewsReelProps = z.infer<typeof NewsReelSchema>;

export interface ParsedBigNumber {
  target: number;
  decimals: number;
  prefix: string;
  suffix: string;
  label: string;
}

export function parseBigNumberDisplay(raw: string, explicitLabel?: string): ParsedBigNumber | null {
  const clean = raw.trim();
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
    label: (explicitLabel?.trim() || inlineSuffix || '').slice(0, 80),
  };
}

export interface CaptionChunk {
  words: WordCaption[];
  startSec: number;
  endSec: number;
}

export function groupWordCaptions(
  captions: readonly WordCaption[],
  maxWordsPerChunk = 4,
  maxCharsPerChunk = 28
): CaptionChunk[] {
  const chunks: CaptionChunk[] = [];
  let current: WordCaption[] = [];
  let charCount = 0;

  for (const rawWord of captions) {
    const word = rawWord.word.trim();
    if (!word) continue;
    const item: WordCaption = {
      word,
      start: Math.max(0, rawWord.start),
      end: Math.max(rawWord.start + 0.08, rawWord.end),
    };

    const nextChars = charCount + (current.length > 0 ? 1 : 0) + word.length;
    const prevEndedClause =
      current.length > 0 && /[.!?,;:]$/.test(current[current.length - 1].word);

    if (
      current.length > 0 &&
      (current.length >= maxWordsPerChunk || nextChars > maxCharsPerChunk || prevEndedClause)
    ) {
      chunks.push({
        words: current,
        startSec: current[0].start,
        endSec: current[current.length - 1].end,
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
      startSec: current[0].start,
      endSec: current[current.length - 1].end,
    });
  }

  return chunks;
}
