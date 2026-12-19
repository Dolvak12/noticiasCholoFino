import { existsSync, readFileSync } from 'node:fs';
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
