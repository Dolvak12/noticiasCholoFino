import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse as parseYaml } from 'yaml';
import {
  EDITORIAL_BENCHMARK_DISCLAIMER,
  evaluateEditorialQuality,
  type EditorialIndicatorKey,
} from './qualityBenchmark.js';

export interface EditorialQualityBaseline {
  generatedAt: string;
  sampleSize: number;
  articlesAnalyzed: number;
  avgScore: number;
  medianScore: number;
  gradeCounts: { A: number; B: number; C: number; D: number };
  humanReviewRatePct: number;
  safetyFlagCount: number;
  repetitionFlagCount: number;
  staleRecapCount: number;
  entitySpellingFlagCount: number;
  weakestIndicator: { key: EditorialIndicatorKey; avgScore: number };
  indicatorAverages: Record<EditorialIndicatorKey, number>;
  disclaimer: string;
}

function splitFrontmatter(raw: string): { data: Record<string, unknown>; body: string } {
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
  if (!m) return { data: {}, body: raw };
  try {
    const parsed = parseYaml(m[1] || '');
    return {
      data: parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {},
      body: m[2] || '',
    };
  } catch {
    return { data: {}, body: m[2] || '' };
  }
}

function parseBodySectionsAndParagraphs(markdown: string): {
  bodyParagraphs: string[];
  sections: Array<{ heading: string; paragraphs: string[] }>;
} {
  const lines = markdown.split(/\r?\n/);
  const bodyParagraphs: string[] = [];
  const sections: Array<{ heading: string; paragraphs: string[] }> = [];
  let currentHeading: string | null = null;
  let currentParagraphs: string[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('## ')) {
      if (currentHeading) {
        sections.push({ heading: currentHeading, paragraphs: currentParagraphs });
      }
      currentHeading = line.slice(3).trim();
      currentParagraphs = [];
      continue;
    }
    if (line.startsWith('#') || line.startsWith('---') || line.startsWith('>')) continue;
    if (currentHeading) {
      currentParagraphs.push(line);
    } else {
      bodyParagraphs.push(line);
    }
  }
  if (currentHeading) {
    sections.push({ heading: currentHeading, paragraphs: currentParagraphs });
  }
  return {
    bodyParagraphs: [...bodyParagraphs, ...sections.flatMap((s) => s.paragraphs)],
    sections,
  };
}

function readPublishedAtMs(filePath: string): number {
  try {
    const raw = readFileSync(filePath, 'utf-8');
    const { data } = splitFrontmatter(raw);
    const ms = Date.parse(String(data.publishedAt || ''));
    return Number.isFinite(ms) ? ms : 0;
  } catch {
    return 0;
  }
}

export function computeEditorialQualityBaseline(
  repoRoot: string,
  sampleSize = 40
): EditorialQualityBaseline {
  const newsDir = resolve(repoRoot, 'apps/web/src/content/news');
  const files = existsSync(newsDir)
    ? readdirSync(newsDir)
        .filter((f) => f.endsWith('.md'))
        .map((f) => ({ file: f, ts: readPublishedAtMs(resolve(newsDir, f)) }))
        .sort((a, b) => b.ts - a.ts || b.file.localeCompare(a.file))
        .slice(0, sampleSize)
        .map((x) => x.file)
    : [];

  const indicatorTotals: Record<EditorialIndicatorKey, number> = {
    headlinePrecision: 0,
    leadClarity: 0,
    localContext: 0,
    sourceAttribution: 0,
    verifiableData: 0,
    structureAndScannability: 0,
    factualSeparation: 0,
    minorAndSensitiveSafety: 0,
    readability: 0,
    readerUtility: 0,
  };
  const gradeCounts = { A: 0, B: 0, C: 0, D: 0 };
  const scores: number[] = [];
  let humanReviewCount = 0;
  let safetyFlagCount = 0;
  let repetitionFlagCount = 0;
  let staleRecapCount = 0;
  let entitySpellingFlagCount = 0;

  for (const file of files) {
    const raw = readFileSync(resolve(newsDir, file), 'utf-8');
    const { data, body } = splitFrontmatter(raw);
    const { bodyParagraphs, sections } = parseBodySectionsAndParagraphs(body);
    const sources: Array<{ name?: string; url?: string }> = [];
    if (data.sourceName || data.sourceUrl) {
      sources.push({
        name: typeof data.sourceName === 'string' ? data.sourceName : undefined,
        url: typeof data.sourceUrl === 'string' ? data.sourceUrl : undefined,
      });
    }
    if (Array.isArray(data.additionalSources)) {
      for (const s of data.additionalSources) {
        if (s && typeof s === 'object') {
          const obj = s as { name?: string; url?: string };
          sources.push({ name: obj.name, url: obj.url });
        }
      }
    }

    const rawPublishedAt = String(data.publishedAt || '');
    const publishedDateEc = /^\d{4}-\d{2}-\d{2}/.test(rawPublishedAt)
      ? rawPublishedAt.slice(0, 10)
      : undefined;

    const report = evaluateEditorialQuality({
      title: String(data.title || ''),
      summary: String(data.summary || ''),
      keyPoints: Array.isArray(data.keyPoints) ? data.keyPoints.map(String) : undefined,
      bodyParagraphs,
      sections: sections.length > 0 ? sections : undefined,
      factBox: Array.isArray(data.factBox)
        ? data.factBox
            .filter((x) => x && typeof x === 'object')
            .map((x) => {
              const obj = x as { label?: unknown; value?: unknown };
              return { label: String(obj.label || ''), value: String(obj.value || '') };
            })
        : undefined,
      citizenImpact: typeof data.citizenImpact === 'string' ? data.citizenImpact : undefined,
      locationQuery: typeof data.locationLabel === 'string' ? data.locationLabel : undefined,
      category: typeof data.category === 'string' ? data.category : undefined,
      zone: typeof data.zone === 'string' ? data.zone : undefined,
      sources,
      publishedDateEc,
    });

    scores.push(report.score);
    gradeCounts[report.grade] += 1;
    if (report.requiresHumanReview) humanReviewCount += 1;
    safetyFlagCount += report.safetyFlags.length;
    if (report.recommendations.some((r) => /repite|genérico de relleno/i.test(r))) {
      repetitionFlagCount += 1;
    }
    if (report.indicators.headlinePrecision.note.includes('hecho antiguo')) {
      staleRecapCount += 1;
    }
    if (report.indicators.factualSeparation.note.includes('ortografía de entidad')) {
      entitySpellingFlagCount += 1;
    }
    for (const key of Object.keys(indicatorTotals) as EditorialIndicatorKey[]) {
      indicatorTotals[key] += report.indicators[key].score;
    }
  }

  const n = scores.length;
  const sorted = [...scores].sort((a, b) => a - b);
  const avgScore = n > 0 ? Number((scores.reduce((a, b) => a + b, 0) / n).toFixed(1)) : 0;
  const medianScore = n > 0 ? sorted[Math.floor(n / 2)]! : 0;

  const indicatorAverages = {} as Record<EditorialIndicatorKey, number>;
  let weakest: { key: EditorialIndicatorKey; avgScore: number } = {
    key: 'headlinePrecision',
    avgScore: 10,
  };
  for (const key of Object.keys(indicatorTotals) as EditorialIndicatorKey[]) {
    const avg = n > 0 ? Number((indicatorTotals[key] / n).toFixed(2)) : 0;
    indicatorAverages[key] = avg;
    if (avg < weakest.avgScore) {
      weakest = { key, avgScore: avg };
    }
  }

  return {
    generatedAt: new Date().toISOString(),
    sampleSize,
    articlesAnalyzed: n,
    avgScore,
    medianScore,
    gradeCounts,
    humanReviewRatePct: n > 0 ? Number(((humanReviewCount / n) * 100).toFixed(1)) : 0,
    safetyFlagCount,
    repetitionFlagCount,
    staleRecapCount,
    entitySpellingFlagCount,
    weakestIndicator: weakest,
    indicatorAverages,
    disclaimer: EDITORIAL_BENCHMARK_DISCLAIMER,
  };
}

// CLI entrypoint
if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}` || process.argv[1]?.endsWith('corpusBenchmark.ts')) {
  const repoRoot = resolve(import.meta.dirname, '../../../..');
  const baseline = computeEditorialQualityBaseline(repoRoot, 40);
  const outPath = resolve(repoRoot, 'data/editorial-quality-baseline.json');
  writeFileSync(outPath, JSON.stringify(baseline, null, 2) + '\n', 'utf-8');
  console.log(
    `[qa:corpus] Analyzed=${baseline.articlesAnalyzed} | avg=${baseline.avgScore}/100 | median=${baseline.medianScore} | grades=${JSON.stringify(baseline.gradeCounts)} | weakest=${baseline.weakestIndicator.key}(${baseline.weakestIndicator.avgScore}/10) -> ${outPath}`
  );
}
