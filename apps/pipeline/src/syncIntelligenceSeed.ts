import dotenv from 'dotenv';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  extractCivicEntitiesFromContract,
  leerContratos,
  locateCuencaTerritory,
  type CivicEntity,
  type Contrato,
} from '@cholofino/shared';
import type { VideoInsightsReport } from './publish/videoInsights.js';
import {
  recordContractSnapshots,
  recordPipelineTelemetry,
  recordReelPerformanceBatch,
  upsertCivicEntities,
} from './store/intelligenceDb.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../..');
dotenv.config({ path: resolve(REPO_ROOT, '.env') });
dotenv.config();

export interface IntelligenceSeedSummary {
  contractsCount: number;
  entitiesCount: number;
  territoriesCovered: number;
  reelsCount: number;
  reelsSnapshotDate: string | null;
  ocrProcessedTotal: number;
  contracts: Contrato[];
  entities: CivicEntity[];
  reels: VideoInsightsReport['reels'];
}

export function buildIntelligenceSeedSummary(repoRoot = REPO_ROOT): IntelligenceSeedSummary {
  const contratosPath = resolve(repoRoot, 'apps/web/src/content/contratos.json');
  const contratosRaw = existsSync(contratosPath)
    ? JSON.parse(readFileSync(contratosPath, 'utf-8'))
    : null;
  const contratosParsed = contratosRaw ? leerContratos(contratosRaw).datos : null;
  const contracts = contratosParsed?.contratos ?? [];

  const entityMap = new Map<string, CivicEntity>();
  const territoryIds = new Set<string>();
  for (const c of contracts) {
    const geo = locateCuencaTerritory(`${c.objeto} ${c.entidad}`);
    territoryIds.add(geo.id);
    for (const e of extractCivicEntitiesFromContract(c)) {
      entityMap.set(e.slug, e);
    }
  }

  const insightsPath = resolve(repoRoot, 'data/video-insights.json');
  const insights = existsSync(insightsPath)
    ? (JSON.parse(readFileSync(insightsPath, 'utf-8')) as Partial<VideoInsightsReport>)
    : null;
  const reels = Array.isArray(insights?.reels) ? insights.reels : [];
  const reelsSnapshotDate =
    typeof insights?.updatedAt === 'string' && insights.updatedAt.length >= 10
      ? insights.updatedAt.slice(0, 10)
      : null;

  const ocrPath = resolve(repoRoot, 'data/ocr-audit-log.json');
  const ocr = existsSync(ocrPath)
    ? (JSON.parse(readFileSync(ocrPath, 'utf-8')) as { totalProcessed?: number })
    : null;

  return {
    contractsCount: contracts.length,
    entitiesCount: entityMap.size,
    territoriesCovered: territoryIds.size,
    reelsCount: reels.length,
    reelsSnapshotDate,
    ocrProcessedTotal: Number(ocr?.totalProcessed ?? 0),
    contracts,
    entities: [...entityMap.values()],
    reels,
  };
}

async function main(): Promise<void> {
  const dryRun =
    process.argv.includes('--dry-run') || process.env.npm_config_dry_run === 'true';
  const summary = buildIntelligenceSeedSummary(REPO_ROOT);

  console.log(
    JSON.stringify(
      {
        mode: dryRun ? 'dry-run' : 'sync',
        contractsCount: summary.contractsCount,
        entitiesCount: summary.entitiesCount,
        territoriesCovered: summary.territoriesCovered,
        reelsCount: summary.reelsCount,
        reelsSnapshotDate: summary.reelsSnapshotDate,
        ocrProcessedTotal: summary.ocrProcessedTotal,
      },
      null,
      2
    )
  );

  if (dryRun) return;

  const entRes = await upsertCivicEntities(summary.entities);
  const conRes = await recordContractSnapshots(summary.contracts);
  const reelRes =
    summary.reels.length > 0 && summary.reelsSnapshotDate
      ? await recordReelPerformanceBatch(summary.reels, summary.reelsSnapshotDate)
      : { ok: true, count: 0, skipped: true };

  await recordPipelineTelemetry({
    service: 'seed',
    stage: 'sync_intelligence',
    status: entRes.ok && conRes.ok && reelRes.ok ? 'ok' : 'warn',
    metrics: {
      entitiesOk: entRes.ok,
      entitiesCount: entRes.count ?? 0,
      contractsOk: conRes.ok,
      contractsCount: conRes.count ?? 0,
      reelsOk: reelRes.ok,
      reelsCount: reelRes.count ?? 0,
    },
  });
}

const isDirectEntry =
  Boolean(process.argv[1]) && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isDirectEntry) {
  main().catch((err) => {
    console.error('[sync-intelligence] Error:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
