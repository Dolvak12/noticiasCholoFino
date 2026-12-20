import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

function resolveDefaultRepoRoot(): string {
  const candidates = [
    process.cwd(),
    resolve(process.cwd(), '../..'),
    resolve(process.cwd(), '..'),
    resolve(__dirname, '../../../..'),
    resolve(__dirname, '../../../../..'),
    resolve(__dirname, '../../../../../..'),
  ];
  for (const cand of candidates) {
    if (
      existsSync(resolve(cand, 'data/outbox.json')) ||
      existsSync(resolve(cand, 'data/cuenca-broll-manifest.json'))
    ) {
      return cand;
    }
  }
  return resolve(process.cwd(), '../..');
}

const DEFAULT_REPO_ROOT = resolveDefaultRepoRoot();

export interface SanitizedOutboxEntry {
  slug: string;
  title: string;
  mode: 'video' | 'carousel' | 'photo';
  status: string;
  createdAt: string;
  updatedAt: string;
  reasonLabel: string;
  articleExists?: boolean;
}

export interface DailyThroughputPoint {
  date: string;
  label: string;
  articles: number;
  videos: number;
}

export interface PipelineStatusSnapshot {
  generatedAt: string;
  overallStatus: 'ok' | 'degraded' | 'critical';
  queue: {
    totalItems: number;
    pendingCount: number;
    deferredCapCount: number;
    failedCount: number;
    doneLast24h: number;
    oldestPendingHours: number;
    stuckCount: number;
  };
  editorial: {
    totalPublished: number;
    publishedLast24h: number;
    cuencaPhotosCount: number;
    cuencaBrollCount: number;
  };
  broll?: {
    total: number;
    approved: number;
    dayCount: number;
    nightCount: number;
    syntheticCount: number;
    withSha256Count: number;
  };
  videoInsights?: {
    reelsAnalyzed: number;
    avgDurationSec: number;
    avgRetention3sPct: number;
    avgRetention10sPct: number;
    avgCompletionPct: number;
  };
  imageAi?: {
    productionStatus: string;
    latestCandidateId: string;
    latestOverallScore: number;
    humanApproved: boolean;
  };
  editorialQuality?: {
    articlesAnalyzed: number;
    avgScore: number;
    medianScore: number;
    gradeCounts: { A: number; B: number; C: number; D: number };
    humanReviewRatePct: number;
    weakestIndicatorKey: string;
    weakestIndicatorScore: number;
  };
  ocr?: {
    totalProcessed: number;
    okCount: number;
    runtimeUnavailableCount: number;
    avgConfidence: number;
    lastRunAt: string | null;
  };
  throughput7d: DailyThroughputPoint[];
  recentOutbox: SanitizedOutboxEntry[];
}

function readJsonArraySafe<T>(filePath: string): T[] {
  try {
    if (!existsSync(filePath)) return [];
    const parsed = JSON.parse(readFileSync(filePath, 'utf-8'));
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function formatEcDateKey(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Guayaquil',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

export function formatOutboxReasonLabel(status: string, lastError?: string): string {
  const err = String(lastError || '').trim();
  if (status === 'done') return 'Publicado';
  if (/^fb-daily-cap/i.test(err)) return 'En espera (tope diario)';
  if (/^fb-cooldown/i.test(err)) return 'En espera (enfriamiento)';
  if (/^expired-stale/i.test(err)) return 'Caducada por frescura';
  if (err === 'waiting-vercel-200') return 'Esperando deploy web';
  if (err === 'max-attempts-reached') return 'Reintentos agotados';
  if (status === 'posted_needs_comment') return 'Pendiente de comentario';
  if (status === 'posted_needs_story') return 'Pendiente de historia';
  if (status === 'pending' && !err) return 'En cola de despacho';
  if (!err) return status === 'failed' ? 'Descartado' : 'Activo';

  return err
    .replace(/([A-Za-z]:)?[\\/][^\s]+/g, '[ruta]')
    .replace(/(access_token|token|key)=[^\s&]+/gi, '$1=***')
    .slice(0, 60);
}

interface RawOutboxShape {
  slug?: string;
  title?: string;
  mode?: 'video' | 'carousel' | 'photo';
  status?: string;
  createdAt?: string;
  updatedAt?: string;
  lastError?: string;
}

interface RawIndexShape {
  slug?: string;
  publishedAt?: string;
  firstPublishedAt?: string;
  isUpdate?: boolean;
}

/**
 * Builds a sanitized operational snapshot for `/estado/` and `/estado-stats.json`
 * without exposing local filesystem paths, credentials, or internal tokens.
 */
export function buildPipelineStatusSnapshot(
  repoRoot = DEFAULT_REPO_ROOT,
  nowMs = Date.now()
): PipelineStatusSnapshot {
  const outbox = readJsonArraySafe<RawOutboxShape>(resolve(repoRoot, 'data/outbox.json'));
  const publishedIndex = readJsonArraySafe<RawIndexShape>(
    resolve(repoRoot, 'data/published-index.json')
  );
  const cuencaPhotos = readJsonArraySafe<unknown>(
    resolve(repoRoot, 'apps/web/public/images/cuenca-bank/manifest.json')
  );
  const cuencaBroll = readJsonArraySafe<{
    quality?: string;
    approvalStatus?: string;
    timeOfDay?: string;
    syntheticIllustrative?: boolean;
    sha256?: string;
  }>(resolve(repoRoot, 'data/cuenca-broll-manifest.json'));
  const brollApproved = cuencaBroll.filter(
    (b) => b && b.quality !== 'reject' && b.approvalStatus !== 'rejected'
  ).length;
  const brollDay = cuencaBroll.filter((b) => b && b.timeOfDay === 'day').length;
  const brollNight = cuencaBroll.filter((b) => b && b.timeOfDay === 'night').length;
  const brollSynthetic = cuencaBroll.filter((b) => b && Boolean(b.syntheticIllustrative)).length;
  const brollWithSha256 = cuencaBroll.filter((b) => b && Boolean(b.sha256)).length;

  let videoInsightsSummary: PipelineStatusSnapshot['videoInsights'];
  try {
    const viPath = resolve(repoRoot, 'data/video-insights.json');
    if (existsSync(viPath)) {
      const vi = JSON.parse(readFileSync(viPath, 'utf-8')) as {
        summary?: Record<string, number>;
      };
      if (vi?.summary) {
        videoInsightsSummary = {
          reelsAnalyzed: Number(vi.summary.reelsAnalyzed || 0),
          avgDurationSec: Number(vi.summary.avgDurationSec || 0),
          avgRetention3sPct: Number(vi.summary.avgRetention3sPct || 0),
          avgRetention10sPct: Number(vi.summary.avgRetention10sPct || 0),
          avgCompletionPct: Number(vi.summary.avgCompletionPct || 0),
        };
      }
    }
  } catch {
    // opcional
  }

  let imageAiSummary: PipelineStatusSnapshot['imageAi'];
  try {
    const regPath = resolve(repoRoot, 'data/image-ai-registry.json');
    if (existsSync(regPath)) {
      const reg = JSON.parse(readFileSync(regPath, 'utf-8')) as {
        productionStatus?: string;
        versions?: Array<{
          id?: string;
          status?: string;
          scores?: { overall?: number };
          humanReview?: { approved?: boolean };
        }>;
      };
      const candidate =
        reg.versions?.find((v) => v.status === 'experimental_candidate') ||
        reg.versions?.[reg.versions.length - 1];
      if (candidate) {
        imageAiSummary = {
          productionStatus: String(reg.productionStatus || 'disconnected'),
          latestCandidateId: String(candidate.id || 'unknown'),
          latestOverallScore: Number(candidate.scores?.overall || 0),
          humanApproved: Boolean(candidate.humanReview?.approved),
        };
      }
    }
  } catch {
    // opcional
  }

  let editorialQualitySummary: PipelineStatusSnapshot['editorialQuality'];
  try {
    const eqPath = resolve(repoRoot, 'data/editorial-quality-baseline.json');
    if (existsSync(eqPath)) {
      const eq = JSON.parse(readFileSync(eqPath, 'utf-8')) as {
        articlesAnalyzed?: number;
        avgScore?: number;
        medianScore?: number;
        gradeCounts?: { A: number; B: number; C: number; D: number };
        humanReviewRatePct?: number;
        weakestIndicator?: { key?: string; avgScore?: number };
      };
      if (eq?.articlesAnalyzed) {
        editorialQualitySummary = {
          articlesAnalyzed: Number(eq.articlesAnalyzed),
          avgScore: Number(eq.avgScore || 0),
          medianScore: Number(eq.medianScore || 0),
          gradeCounts: eq.gradeCounts || { A: 0, B: 0, C: 0, D: 0 },
          humanReviewRatePct: Number(eq.humanReviewRatePct || 0),
          weakestIndicatorKey: String(eq.weakestIndicator?.key || 'unknown'),
          weakestIndicatorScore: Number(eq.weakestIndicator?.avgScore || 0),
        };
      }
    }
  } catch {
    // opcional
  }

  let ocrSummary: PipelineStatusSnapshot['ocr'] = {
    totalProcessed: 0,
    okCount: 0,
    runtimeUnavailableCount: 0,
    avgConfidence: 0,
    lastRunAt: null,
  };
  try {
    const ocrPath = resolve(repoRoot, 'data/ocr-audit-log.json');
    if (existsSync(ocrPath)) {
      const ocrRaw = JSON.parse(readFileSync(ocrPath, 'utf-8')) as {
        totalProcessed?: number;
        okCount?: number;
        runtimeUnavailableCount?: number;
        avgConfidence?: number;
        lastRunAt?: string | null;
      };
      ocrSummary = {
        totalProcessed: Number(ocrRaw.totalProcessed || 0),
        okCount: Number(ocrRaw.okCount || 0),
        runtimeUnavailableCount: Number(ocrRaw.runtimeUnavailableCount || 0),
        avgConfidence: Number(ocrRaw.avgConfidence || 0),
        lastRunAt: typeof ocrRaw.lastRunAt === 'string' ? ocrRaw.lastRunAt : null,
      };
    }
  } catch {
    // opcional
  }

  let pendingCount = 0;
  let deferredCapCount = 0;
  let failedCount = 0;
  let doneLast24h = 0;
  let oldestPendingHours = 0;
  let stuckCount = 0;

  const dispatchedVideoSlugs = new Set<string>();

  for (const item of outbox) {
    if (!item) continue;
    const status = String(item.status || 'pending');
    const updatedMs = Date.parse(item.updatedAt || item.createdAt || '');
    const createdMs = Date.parse(item.createdAt || item.updatedAt || '');

    if (item.mode === 'video' && status === 'done' && item.slug) {
      dispatchedVideoSlugs.add(item.slug);
    }

    if (status === 'failed') {
      failedCount += 1;
      continue;
    }

    if (status === 'done') {
      if (Number.isFinite(updatedMs) && nowMs - updatedMs <= 24 * 3600_000) {
        doneLast24h += 1;
      }
      continue;
    }

    pendingCount += 1;
    const isCapDeferred = /^fb-(?:daily-cap|cooldown)/i.test(String(item.lastError || ''));
    if (isCapDeferred) {
      deferredCapCount += 1;
    }

    const ageHours = Number.isFinite(createdMs)
      ? Number(Math.max(0, (nowMs - createdMs) / 3600_000).toFixed(2))
      : 0;
    if (ageHours > oldestPendingHours) {
      oldestPendingHours = ageHours;
    }
    if (ageHours > 6 && !isCapDeferred) {
      stuckCount += 1;
    }
  }

  let overallStatus: 'ok' | 'degraded' | 'critical' = 'ok';
  if (stuckCount >= 3 || oldestPendingHours >= 24) {
    overallStatus = 'critical';
  } else if (stuckCount >= 1) {
    overallStatus = 'degraded';
  }

  const uniquePublished = publishedIndex.filter((e) => e && !e.isUpdate);
  let publishedLast24h = 0;

  // Build 7-day ECT throughput map
  const days: DailyThroughputPoint[] = [];
  const dayMap = new Map<string, DailyThroughputPoint>();
  for (let offset = 6; offset >= 0; offset -= 1) {
    const dt = new Date(nowMs - offset * 24 * 3600_000);
    const key = formatEcDateKey(dt);
    const point: DailyThroughputPoint = {
      date: key,
      label: key.slice(5),
      articles: 0,
      videos: 0,
    };
    days.push(point);
    dayMap.set(key, point);
  }

  for (const entry of uniquePublished) {
    const rawTs = entry.firstPublishedAt || entry.publishedAt || '';
    const tsMs = Date.parse(rawTs);
    if (!Number.isFinite(tsMs)) continue;
    if (nowMs - tsMs <= 24 * 3600_000) {
      publishedLast24h += 1;
    }
    const key = formatEcDateKey(new Date(tsMs));
    const bucket = dayMap.get(key);
    if (bucket) {
      bucket.articles += 1;
      if (entry.slug && dispatchedVideoSlugs.has(entry.slug)) {
        bucket.videos += 1;
      }
    }
  }

  const recentOutbox: SanitizedOutboxEntry[] = [...outbox]
    .filter((x) => Boolean(x && x.slug && x.title))
    .sort((a, b) => {
      const ta = Date.parse(a.updatedAt || a.createdAt || '') || 0;
      const tb = Date.parse(b.updatedAt || b.createdAt || '') || 0;
      return tb - ta;
    })
    .slice(0, 15)
    .map((item) => {
      const slug = String(item.slug || '');
      const mdExists = Boolean(
        slug && existsSync(resolve(repoRoot, 'apps/web/src/content/news', `${slug}.md`))
      );
      return {
        slug,
        title: String(item.title || '').slice(0, 140),
        mode: item.mode === 'video' || item.mode === 'carousel' ? item.mode : 'photo',
        status: String(item.status || 'pending'),
        createdAt: String(item.createdAt || ''),
        updatedAt: String(item.updatedAt || ''),
        reasonLabel: formatOutboxReasonLabel(String(item.status || 'pending'), item.lastError),
        articleExists: mdExists,
      };
    });

  return {
    generatedAt: new Date(nowMs).toISOString(),
    overallStatus,
    queue: {
      totalItems: outbox.length,
      pendingCount,
      deferredCapCount,
      failedCount,
      doneLast24h,
      oldestPendingHours,
      stuckCount,
    },
    editorial: {
      totalPublished: uniquePublished.length,
      publishedLast24h,
      cuencaPhotosCount: cuencaPhotos.length,
      cuencaBrollCount: cuencaBroll.length,
    },
    broll: {
      total: cuencaBroll.length,
      approved: brollApproved,
      dayCount: brollDay,
      nightCount: brollNight,
      syntheticCount: brollSynthetic,
      withSha256Count: brollWithSha256,
    },
    ...(videoInsightsSummary ? { videoInsights: videoInsightsSummary } : {}),
    ...(imageAiSummary ? { imageAi: imageAiSummary } : {}),
    ...(editorialQualitySummary ? { editorialQuality: editorialQualitySummary } : {}),
    ocr: ocrSummary,
    throughput7d: days,
    recentOutbox,
  };
}
