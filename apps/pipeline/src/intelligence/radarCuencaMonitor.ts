import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import {
  buildRadarCuencaSnapshot,
  type RadarCuencaSnapshot,
  type RadarSourceArticle,
} from '@cholofino/shared';
import { leerNotas } from '../historias.js';
import { recordPipelineTelemetry } from '../store/intelligenceDb.js';

export interface RunRadarCuencaMonitorOptions {
  repoRoot: string;
  dryRun?: boolean;
  nowMs?: number;
  articlesOverride?: readonly RadarSourceArticle[];
  skipTelemetry?: boolean;
}

export interface RunRadarCuencaMonitorResult {
  snapshot: RadarCuencaSnapshot;
  snapshotPath: string;
  snapshotWritten: boolean;
  telemetryOk: boolean;
}

function writeFileAtomic(filePath: string, content: string): void {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  writeFileSync(tmpPath, content, 'utf-8');
  renameSync(tmpPath, filePath);
}

/**
 * Ejecuta un escaneo territorial ligero para Radar Cuenca, persiste el snapshot
 * público en data/radar-cuenca-snapshot.json y reporta telemetría fail-open en Supabase.
 */
export async function runRadarCuencaMonitor(
  options: RunRadarCuencaMonitorOptions
): Promise<RunRadarCuencaMonitorResult> {
  const startedAt = Date.now();
  const snapshotPath = resolve(options.repoRoot, 'data/radar-cuenca-snapshot.json');

  const newsDir = resolve(options.repoRoot, 'apps/web/src/content/news');
  const articles: RadarSourceArticle[] = options.articlesOverride
    ? [...options.articlesOverride]
    : existsSync(newsDir)
      ? leerNotas(newsDir).map((n) => ({
          slug: n.slug,
          title: n.title,
          summary: n.summary,
          category: n.category,
          zone: n.zone,
          publishedAt: n.publishedAt,
          tags: n.tags,
        }))
      : [];

  const snapshot = buildRadarCuencaSnapshot(articles, options.nowMs ?? Date.now());
  let snapshotWritten = false;

  if (!options.dryRun) {
    writeFileAtomic(snapshotPath, `${JSON.stringify(snapshot, null, 2)}\n`);
    snapshotWritten = true;
  }

  let telemetryOk = false;
  if (!options.dryRun && !options.skipTelemetry) {
    const res = await recordPipelineTelemetry({
      service: 'radar_cuenca',
      stage: 'territorial_scan',
      status: snapshot.spikes.some((s) => s.severity === 'alta') ? 'warn' : 'ok',
      durationMs: Date.now() - startedAt,
      metrics: {
        localArticlesEvaluated: snapshot.totals.localArticlesEvaluated,
        activeAlertTracks: snapshot.totals.activeAlertTracks,
        recentNoticeTracks: snapshot.totals.recentNoticeTracks,
        activeTerritories72h: snapshot.totals.activeTerritories72h,
        spikesDetected: snapshot.totals.spikesDetected,
      },
    });
    telemetryOk = res.ok;
  }

  return {
    snapshot,
    snapshotPath,
    snapshotWritten,
    telemetryOk,
  };
}

/**
 * Formatea líneas breves y no alarmistas para Telegram solo cuando existen picos detectados.
 */
export function formatRadarTelegramDigestLines(snapshot: RadarCuencaSnapshot): string[] {
  if (snapshot.spikes.length === 0) return [];
  const top = snapshot.spikes.slice(0, 4);
  return [
    `Radar Cuenca: ${snapshot.spikes.length} señal(es) de atención detectada(s):`,
    ...top.map((s) => `- [${s.severity.toUpperCase()}] ${s.reason}`),
  ];
}
