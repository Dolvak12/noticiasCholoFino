import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

export interface VideoInsightsSnapshot {
  updatedAt?: string;
  summary?: {
    reelsAnalyzed?: number;
    avgDurationSec?: number;
    avgWatchSec?: number;
    avgCompletionPct?: number;
    avgRetention3sPct?: number;
    avgRetention10sPct?: number;
    avgReplayRatePct?: number;
    byCategory?: Array<{
      category: string;
      reelsCount: number;
      avgWatchSec: number;
      avgCompletionPct: number;
      avgRetention3sPct: number;
      totalPlays: number;
    }>;
  };
}

export interface VideoLearningReport {
  reelsAnalyzed: number;
  avgDurationSec: number;
  avgWatchSec: number;
  avgRetention3sPct: number;
  avgRetention10sPct: number;
  avgCompletionPct: number;
  dropOff3to10PctPoints: number;
  bottleneck: 'hook_0_3s' | 'mid_3_10s' | 'ending_retention' | 'healthy';
  actions: string[];
}

export function analyzeVideoInsightsFile(repoRoot: string): VideoLearningReport | null {
  const path = resolve(repoRoot, 'data/video-insights.json');
  if (!existsSync(path)) return null;
  try {
    const raw = JSON.parse(readFileSync(path, 'utf-8')) as VideoInsightsSnapshot;
    const s = raw.summary || {};
    const avgRetention3sPct = Number(s.avgRetention3sPct ?? 0);
    const avgRetention10sPct = Number(s.avgRetention10sPct ?? 0);
    const avgCompletionPct = Number(s.avgCompletionPct ?? 0);
    const avgDurationSec = Number(s.avgDurationSec ?? 0);
    const avgWatchSec = Number(s.avgWatchSec ?? 0);
    const dropOff3to10PctPoints = Number((avgRetention3sPct - avgRetention10sPct).toFixed(1));

    let bottleneck: VideoLearningReport['bottleneck'] = 'healthy';
    const actions: string[] = [];

    if (avgRetention3sPct > 0 && avgRetention3sPct < 65) {
      bottleneck = 'hook_0_3s';
      actions.push('Reforzar apertura 0–3s con impacto ciudadano concreto y titular visual legible.');
    } else if (dropOff3to10PctPoints >= 45) {
      bottleneck = 'mid_3_10s';
      actions.push(
        `Caída fuerte de ${dropOff3to10PctPoints} puntos entre 3s y 10s: adelantar segundo dato duro y cambio de plano antes del segundo 5.`
      );
    } else if (avgCompletionPct > 0 && avgCompletionPct < 20) {
      bottleneck = 'ending_retention';
      actions.push('Reducir relleno previo al cierre y ubicar pregunta ciudadana antes del CTA.');
    }

    if (avgDurationSec > 24) {
      actions.push(
        `Duración media actual ${avgDurationSec.toFixed(1)}s: recortar Reels estándar al rango 15–22s.`
      );
    }
    if (actions.length === 0) {
      actions.push('Mantener rotación de estilos y monitorear categorías con menor retención.');
    }

    return {
      reelsAnalyzed: Number(s.reelsAnalyzed ?? 0),
      avgDurationSec,
      avgWatchSec,
      avgRetention3sPct,
      avgRetention10sPct,
      avgCompletionPct,
      dropOff3to10PctPoints,
      bottleneck,
      actions,
    };
  } catch {
    return null;
  }
}

export interface VideoBrandSyncResult {
  updated: boolean;
  report: VideoLearningReport | null;
  reason: 'synced' | 'already_synced' | 'missing_insights' | 'missing_brand_memory' | 'error';
  appliedAdjustments: string[];
}

export function syncVideoBrandMemoryFromInsights(
  repoRoot: string,
  options: { nowIso?: string } = {}
): VideoBrandSyncResult {
  const insightsPath = resolve(repoRoot, 'data/video-insights.json');
  const brandMemoryPath = resolve(repoRoot, 'data/video-brand-memory.json');
  if (!existsSync(insightsPath)) {
    return { updated: false, report: null, reason: 'missing_insights', appliedAdjustments: [] };
  }
  if (!existsSync(brandMemoryPath)) {
    return { updated: false, report: null, reason: 'missing_brand_memory', appliedAdjustments: [] };
  }

  try {
    const rawInsights = JSON.parse(readFileSync(insightsPath, 'utf-8')) as VideoInsightsSnapshot;
    const report = analyzeVideoInsightsFile(repoRoot);
    if (!report) {
      return { updated: false, report: null, reason: 'error', appliedAdjustments: [] };
    }

    const brandMemory = JSON.parse(readFileSync(brandMemoryPath, 'utf-8')) as Record<string, unknown>;
    const insightsUpdatedAt = String(rawInsights.updatedAt || '');
    const existingLog = Array.isArray(brandMemory.feedbackLog)
      ? (brandMemory.feedbackLog as Array<Record<string, unknown>>)
      : [];

    if (
      insightsUpdatedAt &&
      existingLog.some((entry) => entry && entry.insightsUpdatedAt === insightsUpdatedAt)
    ) {
      return { updated: false, report, reason: 'already_synced', appliedAdjustments: [] };
    }

    const appliedAdjustments: string[] = [];
    const pacing = { ...((brandMemory.pacing as Record<string, unknown>) || {}) };
    const audio = { ...((brandMemory.audio as Record<string, unknown>) || {}) };

    if (report.bottleneck === 'mid_3_10s') {
      const currentScene2 = Number(pacing.scene2Ratio ?? 0.36);
      const nextScene2 = Math.min(currentScene2, 0.32);
      if (nextScene2 !== currentScene2) {
        pacing.scene2Ratio = nextScene2;
        appliedAdjustments.push(`pacing.scene2Ratio:${currentScene2}->${nextScene2}`);
      }
      if (pacing.jCutPreRollSec !== 0.18) {
        pacing.jCutPreRollSec = 0.18;
        appliedAdjustments.push('pacing.jCutPreRollSec=0.18');
      }
      if (audio.enableJCutOverlap !== true) {
        audio.enableJCutOverlap = true;
        appliedAdjustments.push('audio.enableJCutOverlap=true');
      }
    } else if (report.bottleneck === 'hook_0_3s') {
      const currentHookMax = Number(pacing.hookMaxSec ?? 2.8);
      const nextHookMax = Math.min(currentHookMax, 2.4);
      if (nextHookMax !== currentHookMax) {
        pacing.hookMaxSec = nextHookMax;
        appliedAdjustments.push(`pacing.hookMaxSec:${currentHookMax}->${nextHookMax}`);
      }
    }

    if (report.avgDurationSec > 24 || report.bottleneck === 'mid_3_10s') {
      const currentMaxChars = Number.isFinite(Number(pacing.maxNarrationChars))
        ? Number(pacing.maxNarrationChars)
        : 560;
      const nextMaxChars = Math.max(320, currentMaxChars - 80);
      if (nextMaxChars !== currentMaxChars) {
        pacing.maxNarrationChars = nextMaxChars;
        appliedAdjustments.push(`pacing.maxNarrationChars:${currentMaxChars}->${nextMaxChars}`);
      }
      if (pacing.targetMaxDurationSec !== 22) {
        pacing.targetMaxDurationSec = 22;
        appliedAdjustments.push('pacing.targetMaxDurationSec=22');
      }
    }

    const syncedAt = options.nowIso || new Date().toISOString();
    const updatedBaseline = {
      reelsAnalyzed: report.reelsAnalyzed,
      avgDurationSec: report.avgDurationSec,
      avgWatchSec: report.avgWatchSec,
      avgRetention3sPct: report.avgRetention3sPct,
      avgRetention10sPct: report.avgRetention10sPct,
      avgCompletionPct: report.avgCompletionPct,
      avgReplayRatePct: Number(rawInsights.summary?.avgReplayRatePct ?? 0),
    };

    const nextLog = [
      ...existingLog,
      {
        syncedAt,
        insightsUpdatedAt: insightsUpdatedAt || syncedAt.slice(0, 10),
        bottleneck: report.bottleneck,
        dropOff3to10PctPoints: report.dropOff3to10PctPoints,
        appliedAdjustments,
      },
    ].slice(-20);

    const nextMemory: Record<string, unknown> = {
      ...brandMemory,
      updatedAt: syncedAt.slice(0, 10),
      pacing,
      audio,
      baselineSnapshot: updatedBaseline,
      diagnosedBottleneck:
        report.actions[0] || String(brandMemory.diagnosedBottleneck || ''),
      feedbackLog: nextLog,
    };

    writeFileSync(brandMemoryPath, JSON.stringify(nextMemory, null, 2) + '\n', 'utf-8');
    return { updated: true, report, reason: 'synced', appliedAdjustments };
  } catch {
    return { updated: false, report: null, reason: 'error', appliedAdjustments: [] };
  }
}

/**
 * Reads the self-learned narration character cap from `data/video-brand-memory.json`
 * (clamped safely to [260, 600]) so Reels actually converge toward the 15-22s target.
 */
export function readLearnedMaxNarrationChars(repoRoot: string, fallback = 560): number {
  const brandMemoryPath = resolve(repoRoot, 'data/video-brand-memory.json');
  if (!existsSync(brandMemoryPath)) return fallback;
  try {
    const raw = JSON.parse(readFileSync(brandMemoryPath, 'utf-8')) as {
      pacing?: { maxNarrationChars?: unknown; targetMaxDurationSec?: unknown };
    };
    const val = Number(raw?.pacing?.maxNarrationChars);
    if (!Number.isFinite(val)) return fallback;
    // La voz lee unos 15 caracteres por segundo y el cierre ocupa 2,5 s: sin este tope, 480 caracteres daban reels de 30 s
    // aunque el objetivo guardado fuera 22 s.
    const objetivo = Number(raw?.pacing?.targetMaxDurationSec);
    const porDuracion = Number.isFinite(objetivo) && objetivo > 0 ? (objetivo - 2.5) * 15 : Infinity;
    return Math.min(600, Math.max(260, Math.round(Math.min(val, porDuracion))));
  } catch {
    return fallback;
  }
}

/**
 * Clips narration cleanly at sentence or word boundaries up to `maxChars`.
 */
export function clipNarrationAtBoundary(text: string, maxChars: number): string {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= maxChars) return clean;
  const slice = clean.slice(0, maxChars);
  const lastPeriod = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('! '), slice.lastIndexOf('? '));
  if (lastPeriod >= Math.floor(maxChars * 0.55)) {
    return slice.slice(0, lastPeriod + 1).trim();
  }
  const lastSpace = slice.lastIndexOf(' ');
  if (lastSpace >= Math.floor(maxChars * 0.55)) {
    return `${slice.slice(0, lastSpace).replace(/[,;:\-–—]+$/u, '').trim()}.`;
  }
  return slice.trim();
}
