import dotenv from 'dotenv';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  fetchFacebookReelsInsights,
  saveVideoInsightsReport,
} from './publish/videoInsights.js';
import { recordPipelineTelemetry, recordReelPerformanceBatch } from './store/intelligenceDb.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../..');
dotenv.config({ path: resolve(REPO_ROOT, '.env') });
dotenv.config();

async function main(): Promise<void> {
  const limitArg = process.argv.find((a) => a.startsWith('--limit='));
  const parsedLimit = limitArg ? Number.parseInt(limitArg.split('=')[1] || '20', 10) : 20;
  const limit = Number.isFinite(parsedLimit) && parsedLimit > 0 ? parsedLimit : 20;

  const report = await fetchFacebookReelsInsights({ repoRoot: REPO_ROOT, limit });
  if (report.reels.length > 0 || report.permissionStatus === 'ok') {
    const outPath = saveVideoInsightsReport(REPO_ROOT, report);
    console.log(`[Video Insights] Guardado en ${outPath}`);
  } else {
    console.warn(`[Video Insights] Estado=${report.permissionStatus}: ${report.diagnostic || 'sin datos'}`);
  }

  const s = report.summary;
  if (report.reels.length > 0) {
    const dbRes = await recordReelPerformanceBatch(report.reels, report.updatedAt.slice(0, 10));
    if (dbRes.ok) {
      console.log(`[Video Insights] Histórico Supabase sincronizado (${dbRes.count ?? 0} Reels).`);
    }
  }
  await recordPipelineTelemetry({
    service: 'video_insights',
    stage: 'sync_reels',
    status: report.permissionStatus === 'ok' ? 'ok' : 'warn',
    metrics: {
      reelsAnalyzed: s.reelsAnalyzed,
      avgWatchSec: s.avgWatchSec,
      avgRetention3sPct: s.avgRetention3sPct,
      avgRetention10sPct: s.avgRetention10sPct,
      avgCompletionPct: s.avgCompletionPct,
    },
  });

  console.log(
    `[Video Insights] status=${report.permissionStatus} · reels=${s.reelsAnalyzed} · con_retencion=${s.reelsWithRetention} · plays_totales=${s.totalPlays} (inicial=${s.totalInitialPlays}, replays=${s.totalReplays})`
  );
  console.log(
    `[Video Insights] promedio: duracion=${s.avgDurationSec}s · vista=${s.avgWatchSec}s · retencion_3s=${s.avgRetention3sPct ?? 'n/a'}% · retencion_10s=${s.avgRetention10sPct ?? 'n/a'}% · completado=${s.avgCompletionPct ?? 'n/a'}%`
  );
  if (s.bestByAvgWatch) {
    console.log(
      `[Video Insights] mejor: ${s.bestByAvgWatch.avgWatchSec}s (${s.bestByAvgWatch.completionRatePct ?? 'n/a'}%) -> ${s.bestByAvgWatch.title}`
    );
  }
  if (s.worstByAvgWatch) {
    console.log(
      `[Video Insights] menor: ${s.worstByAvgWatch.avgWatchSec}s (${s.worstByAvgWatch.completionRatePct ?? 'n/a'}%) -> ${s.worstByAvgWatch.title}`
    );
  }
}

const isDirectEntry =
  Boolean(process.argv[1]) && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isDirectEntry) {
  main().catch((err) => {
    console.error('[Video Insights] Error fatal:', err);
    process.exit(1);
  });
}
