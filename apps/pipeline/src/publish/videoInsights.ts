import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { loadOutbox, type OutboxReceipt } from './outbox.js';
import { metaAuthHeaders, resolveFbGraphVersion } from './metaGraph.js';

export type VideoInsightsPermissionStatus =
  | 'ok'
  | 'missing_credentials'
  | 'permission_denied'
  | 'api_error';

export interface ReelRetentionCheckpoints {
  retentionAt3sPct: number | null;
  retentionAt10sPct: number | null;
  retentionAt50Pct: number | null;
  retentionAt90Pct: number | null;
  bucketCount: number;
}

export interface ParsedMetaVideoInsights {
  initialPlays: number;
  totalPlays: number;
  replays: number;
  avgWatchSec: number;
  totalViewSec: number;
  completionRatePct: number | null;
  replayRatePct: number | null;
  retention: ReelRetentionCheckpoints;
  reactionsTotal: number;
  comments: number;
  shares: number;
  followersGained: number;
}

export interface ReelInsightRecord extends ParsedMetaVideoInsights {
  reelId: string;
  createdTime: string;
  permalinkUrl: string;
  durationSec: number;
  viewsField: number;
  slug?: string;
  title?: string;
  categoryLabel?: string;
  zone?: string;
  isBreaking?: boolean;
  brollRealRatio?: number;
  insightsAvailable: boolean;
}

export interface CategoryInsightStats {
  category: string;
  reelsCount: number;
  avgWatchSec: number;
  avgCompletionPct: number | null;
  avgRetention3sPct: number | null;
  totalPlays: number;
}

export interface VideoInsightsSummary {
  reelsAnalyzed: number;
  reelsWithRetention: number;
  totalPlays: number;
  totalInitialPlays: number;
  totalReplays: number;
  avgDurationSec: number;
  avgWatchSec: number;
  avgCompletionPct: number | null;
  avgRetention3sPct: number | null;
  avgRetention10sPct: number | null;
  avgReplayRatePct: number | null;
  bestByAvgWatch: { reelId: string; title: string; avgWatchSec: number; completionRatePct: number | null } | null;
  worstByAvgWatch: { reelId: string; title: string; avgWatchSec: number; completionRatePct: number | null } | null;
  byCategory: CategoryInsightStats[];
}

export interface VideoInsightsReport {
  updatedAt: string;
  pageId: string;
  graphVersion: string;
  permissionStatus: VideoInsightsPermissionStatus;
  diagnostic?: string;
  summary: VideoInsightsSummary;
  reels: ReelInsightRecord[];
}

function round1(val: number): number {
  return Number(val.toFixed(1));
}

function round2(val: number): number {
  return Number(val.toFixed(2));
}

function emptyRetentionCheckpoints(): ReelRetentionCheckpoints {
  return {
    retentionAt3sPct: null,
    retentionAt10sPct: null,
    retentionAt50Pct: null,
    retentionAt90Pct: null,
    bucketCount: 0,
  };
}

/**
 * Samples key retention checkpoints (3s hook hold, 10s, 50%, 90%) from Meta's
 * `post_video_retention_graph` bucket map (`{"0": 1, "1": 0.9, ...}`).
 */
export function sampleRetentionGraph(
  graph: Record<string, number> | undefined,
  durationSec: number
): ReelRetentionCheckpoints {
  if (!graph || typeof graph !== 'object' || !Number.isFinite(durationSec) || durationSec <= 0) {
    return emptyRetentionCheckpoints();
  }

  const buckets = Object.entries(graph)
    .map(([k, v]) => ({ idx: Number.parseInt(k, 10), val: Number(v) }))
    .filter((b) => Number.isFinite(b.idx) && b.idx >= 0 && Number.isFinite(b.val))
    .sort((a, b) => a.idx - b.idx);

  if (buckets.length === 0) {
    return emptyRetentionCheckpoints();
  }

  const byIdx = new Map<number, number>();
  let maxBucket = 0;
  for (const b of buckets) {
    byIdx.set(b.idx, Math.max(0, Math.min(1, b.val)));
    if (b.idx > maxBucket) maxBucket = b.idx;
  }

  const pickAtFraction = (fraction: number): number | null => {
    if (maxBucket <= 0) {
      const only = byIdx.get(0);
      return only === undefined ? null : round1(only * 100);
    }
    const targetIdx = Math.max(0, Math.min(maxBucket, Math.round(fraction * maxBucket)));
    const direct = byIdx.get(targetIdx);
    if (direct !== undefined) return round1(direct * 100);
    // Nearest-bucket fallback in case Meta skips sparse bucket indices
    let nearestVal: number | null = null;
    let nearestDist = Number.POSITIVE_INFINITY;
    for (const [idx, val] of byIdx.entries()) {
      const d = Math.abs(idx - targetIdx);
      if (d < nearestDist) {
        nearestDist = d;
        nearestVal = val;
      }
    }
    return nearestVal === null ? null : round1(nearestVal * 100);
  };

  return {
    retentionAt3sPct: durationSec >= 3 ? pickAtFraction(3 / durationSec) : null,
    retentionAt10sPct: durationSec >= 10 ? pickAtFraction(10 / durationSec) : null,
    retentionAt50Pct: pickAtFraction(0.5),
    retentionAt90Pct: pickAtFraction(0.9),
    bucketCount: buckets.length,
  };
}

/**
 * Normalizes the array returned by Meta Graph `/{videoId}/video_insights` into structured
 * watch-time, replay, engagement, and retention metrics.
 */
export function parseMetaVideoInsightsPayload(
  rawMetrics: ReadonlyArray<{ name?: string; values?: Array<{ value?: unknown }> }> | undefined,
  durationSec: number,
  viewsFallback = 0
): ParsedMetaVideoInsights {
  const byName = new Map<string, unknown>();
  for (const entry of rawMetrics || []) {
    if (entry?.name && Array.isArray(entry.values) && entry.values.length > 0) {
      byName.set(entry.name, entry.values[0]?.value);
    }
  }

  const num = (key: string, fallback = 0): number => {
    const v = Number(byName.get(key));
    return Number.isFinite(v) && v >= 0 ? v : fallback;
  };
  const sumRecord = (val: unknown): number => {
    if (!val || typeof val !== 'object') return 0;
    let total = 0;
    for (const n of Object.values(val as Record<string, unknown>)) {
      const parsed = Number(n);
      if (Number.isFinite(parsed) && parsed > 0) total += parsed;
    }
    return total;
  };

  const initialPlays = num('blue_reels_play_count', num('total_video_views', viewsFallback));
  const replays = num('fb_reels_replay_count', 0);
  const totalPlays = num(
    'fb_reels_total_plays',
    Math.max(viewsFallback, initialPlays + replays)
  );
  const avgWatchMs = num('post_video_avg_time_watched', num('total_video_avg_time_watched', 0));
  const totalViewMs = num('post_video_view_time', 0);
  const avgWatchSec = round2(avgWatchMs / 1000);
  const totalViewSec = round1(totalViewMs / 1000);

  const completionRatePct =
    durationSec > 0 && avgWatchSec > 0
      ? round1(Math.min(100, (avgWatchSec / durationSec) * 100))
      : null;
  const replayRatePct =
    initialPlays > 0 ? round1((replays / initialPlays) * 100) : null;

  const rawGraph = byName.get('post_video_retention_graph');
  const retention = sampleRetentionGraph(
    rawGraph && typeof rawGraph === 'object'
      ? (rawGraph as Record<string, number>)
      : undefined,
    durationSec
  );

  const socialRaw = byName.get('post_video_social_actions');
  const social =
    socialRaw && typeof socialRaw === 'object'
      ? (socialRaw as Record<string, unknown>)
      : {};
  const comments = Number.isFinite(Number(social.COMMENT)) ? Number(social.COMMENT) : 0;
  const shares = Number.isFinite(Number(social.SHARE)) ? Number(social.SHARE) : 0;
  const reactionsTotal = sumRecord(byName.get('post_video_likes_by_reaction_type'));
  const followersGained = num('post_video_followers', 0);

  return {
    initialPlays,
    totalPlays,
    replays,
    avgWatchSec,
    totalViewSec,
    completionRatePct,
    replayRatePct,
    retention,
    reactionsTotal,
    comments,
    shares,
    followersGained,
  };
}

function avgOrNull(values: Array<number | null | undefined>): number | null {
  const valid = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (valid.length === 0) return null;
  return round1(valid.reduce((a, b) => a + b, 0) / valid.length);
}

/**
 * Aggregates per-Reel retention and engagement records into dashboard-ready averages and breakdowns.
 */
export function summarizeVideoInsights(records: readonly ReelInsightRecord[]): VideoInsightsSummary {
  if (records.length === 0) {
    return {
      reelsAnalyzed: 0,
      reelsWithRetention: 0,
      totalPlays: 0,
      totalInitialPlays: 0,
      totalReplays: 0,
      avgDurationSec: 0,
      avgWatchSec: 0,
      avgCompletionPct: null,
      avgRetention3sPct: null,
      avgRetention10sPct: null,
      avgReplayRatePct: null,
      bestByAvgWatch: null,
      worstByAvgWatch: null,
      byCategory: [],
    };
  }

  const withMetrics = records.filter((r) => r.insightsAvailable && r.avgWatchSec > 0);
  const watchPool = withMetrics.length > 0 ? withMetrics : records;
  const totalPlays = records.reduce((a, r) => a + r.totalPlays, 0);
  const totalInitialPlays = records.reduce((a, r) => a + r.initialPlays, 0);
  const totalReplays = records.reduce((a, r) => a + r.replays, 0);
  const avgDurationSec = round2(
    records.reduce((a, r) => a + r.durationSec, 0) / records.length
  );
  const avgWatchSec = round2(
    watchPool.reduce((a, r) => a + r.avgWatchSec, 0) / watchPool.length
  );

  const sortedByWatch = [...withMetrics].sort((a, b) => b.avgWatchSec - a.avgWatchSec);
  const best = sortedByWatch[0];
  const worst = sortedByWatch.length > 1 ? sortedByWatch[sortedByWatch.length - 1] : undefined;

  const groups = new Map<string, ReelInsightRecord[]>();
  for (const r of records) {
    const key = (r.categoryLabel || 'Sin categoría').trim() || 'Sin categoría';
    const arr = groups.get(key) || [];
    arr.push(r);
    groups.set(key, arr);
  }
  const byCategory: CategoryInsightStats[] = [...groups.entries()]
    .map(([category, items]) => {
      const active = items.filter((i) => i.insightsAvailable && i.avgWatchSec > 0);
      const pool = active.length > 0 ? active : items;
      return {
        category,
        reelsCount: items.length,
        avgWatchSec: round2(pool.reduce((a, i) => a + i.avgWatchSec, 0) / pool.length),
        avgCompletionPct: avgOrNull(items.map((i) => i.completionRatePct)),
        avgRetention3sPct: avgOrNull(items.map((i) => i.retention.retentionAt3sPct)),
        totalPlays: items.reduce((a, i) => a + i.totalPlays, 0),
      };
    })
    .sort((a, b) => b.avgWatchSec - a.avgWatchSec);

  return {
    reelsAnalyzed: records.length,
    reelsWithRetention: records.filter((r) => r.retention.bucketCount > 0).length,
    totalPlays,
    totalInitialPlays,
    totalReplays,
    avgDurationSec,
    avgWatchSec,
    avgCompletionPct: avgOrNull(records.map((r) => r.completionRatePct)),
    avgRetention3sPct: avgOrNull(records.map((r) => r.retention.retentionAt3sPct)),
    avgRetention10sPct: avgOrNull(records.map((r) => r.retention.retentionAt10sPct)),
    avgReplayRatePct: avgOrNull(records.map((r) => r.replayRatePct)),
    bestByAvgWatch: best
      ? {
          reelId: best.reelId,
          title: best.title || best.slug || best.reelId,
          avgWatchSec: best.avgWatchSec,
          completionRatePct: best.completionRatePct,
        }
      : null,
    worstByAvgWatch: worst
      ? {
          reelId: worst.reelId,
          title: worst.title || worst.slug || worst.reelId,
          avgWatchSec: worst.avgWatchSec,
          completionRatePct: worst.completionRatePct,
        }
      : null,
    byCategory,
  };
}

function getInsightsFilePath(repoRoot: string): string {
  return resolve(repoRoot, 'data/video-insights.json');
}

export function loadVideoInsightsReport(repoRoot: string): VideoInsightsReport | null {
  const path = getInsightsFilePath(repoRoot);
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, 'utf-8')) as VideoInsightsReport;
  } catch {
    return null;
  }
}

export function saveVideoInsightsReport(repoRoot: string, report: VideoInsightsReport): string {
  const path = getInsightsFilePath(repoRoot);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(report, null, 2) + '\n', 'utf-8');
  return path;
}

function isMetaPermissionFailure(status: number, bodyText: string): boolean {
  if (status === 401 || status === 403) return true;
  try {
    const parsed = JSON.parse(bodyText) as { error?: { code?: number; message?: string } };
    const code = parsed.error?.code;
    const msg = parsed.error?.message || '';
    return code === 10 || code === 190 || code === 200 || /read_insights|permission|OAuthException/i.test(msg);
  } catch {
    return /read_insights|permission/i.test(bodyText);
  }
}

function matchOutboxItem(reelId: string, outbox: readonly OutboxReceipt[]): OutboxReceipt | undefined {
  return outbox.find(
    (item) =>
      item.postId === reelId ||
      Boolean(item.videoUrl && (item.videoUrl.includes(`/reel/${reelId}`) || item.videoUrl.includes(`/videos/${reelId}`)))
  );
}

/**
 * Fetches per-Reel watch time, plays, replays, and retention curves from Meta Graph API
 * (`/{pageId}/video_reels` + `/{reelId}/video_insights`), enriches against `data/outbox.json`,
 * and persists the consolidated report in `data/video-insights.json`.
 */
export async function fetchFacebookReelsInsights(options: {
  repoRoot: string;
  limit?: number;
  fetchFn?: typeof fetch;
}): Promise<VideoInsightsReport> {
  const pageId = process.env.FB_PAGE_ID?.trim() || '';
  const pageToken = process.env.FB_PAGE_TOKEN?.trim() || '';
  const graphVersion = resolveFbGraphVersion();
  const fetchFn = options.fetchFn || globalThis.fetch;
  const limit = Math.max(1, Math.min(40, options.limit ?? 20));
  const updatedAt = new Date().toISOString();

  if (!pageId || !pageToken) {
    return {
      updatedAt,
      pageId,
      graphVersion,
      permissionStatus: 'missing_credentials',
      diagnostic: 'Faltan FB_PAGE_ID o FB_PAGE_TOKEN para consultar insights de Reels en Meta.',
      summary: summarizeVideoInsights([]),
      reels: [],
    };
  }

  let listRes: Response;
  try {
    listRes = await fetchFn(
      `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(pageId)}/video_reels?limit=${limit}&fields=id,created_time,length,views,description,permalink_url`,
      { headers: metaAuthHeaders(pageToken), signal: AbortSignal.timeout(15_000) }
    );
  } catch (err) {
    return {
      updatedAt,
      pageId,
      graphVersion,
      permissionStatus: 'api_error',
      diagnostic: `Error de red al consultar /video_reels: ${(err as Error).message}`,
      summary: summarizeVideoInsights([]),
      reels: [],
    };
  }

  const listBody = await listRes.text();
  if (!listRes.ok) {
    const denied = isMetaPermissionFailure(listRes.status, listBody);
    return {
      updatedAt,
      pageId,
      graphVersion,
      permissionStatus: denied ? 'permission_denied' : 'api_error',
      diagnostic: denied
        ? `Token sin permiso suficiente para leer Reels (HTTP ${listRes.status}). Verifica read_insights / pages_read_engagement en Meta App.`
        : `Meta /video_reels HTTP ${listRes.status}: ${listBody.slice(0, 220)}`,
      summary: summarizeVideoInsights([]),
      reels: [],
    };
  }

  const parsedList = JSON.parse(listBody) as {
    data?: Array<{
      id?: string;
      created_time?: string;
      length?: number;
      views?: number;
      description?: string;
      permalink_url?: string;
    }>;
  };
  const outbox = loadOutbox(options.repoRoot);
  const existing = loadVideoInsightsReport(options.repoRoot)?.reels || [];
  const fetchedById = new Map<string, ReelInsightRecord>();

  let permissionStatus: VideoInsightsPermissionStatus = 'ok';
  let diagnostic: string | undefined;

  for (const reel of parsedList.data || []) {
    if (!reel?.id) continue;
    const durationSec = round2(Number(reel.length) || 0);
    const viewsField = Math.max(0, Number(reel.views) || 0);
    const matched = matchOutboxItem(reel.id, outbox);
    const titleFallback = String(reel.description || '')
      .split(/\r?\n/)[0]
      ?.replace(/^[\p{Extended_Pictographic}\s]+/u, '')
      .trim()
      .slice(0, 140);
    const permalinkUrl = reel.permalink_url
      ? reel.permalink_url.startsWith('http')
        ? reel.permalink_url
        : `https://www.facebook.com${reel.permalink_url}`
      : `https://www.facebook.com/reel/${encodeURIComponent(reel.id)}/`;

    let parsedMetrics: ParsedMetaVideoInsights = parseMetaVideoInsightsPayload(
      undefined,
      durationSec,
      viewsField
    );
    let insightsAvailable = false;

    if (permissionStatus === 'ok') {
      try {
        // Sin parámetro ?metric=...: Meta Graph devuelve el paquete completo válido de Reels.
        const insRes = await fetchFn(
          `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(reel.id)}/video_insights`,
          { headers: metaAuthHeaders(pageToken), signal: AbortSignal.timeout(12_000) }
        );
        const insBody = await insRes.text();
        if (insRes.ok) {
          const insJson = JSON.parse(insBody) as {
            data?: Array<{ name?: string; values?: Array<{ value?: unknown }> }>;
          };
          parsedMetrics = parseMetaVideoInsightsPayload(insJson.data, durationSec, viewsField);
          insightsAvailable = (insJson.data?.length || 0) > 0;
        } else if (isMetaPermissionFailure(insRes.status, insBody)) {
          permissionStatus = 'permission_denied';
          diagnostic = `FB_PAGE_TOKEN carece de permiso read_insights para /{videoId}/video_insights (HTTP ${insRes.status}).`;
        } else if (!diagnostic) {
          diagnostic = `Aviso parcial en ${reel.id}/video_insights: HTTP ${insRes.status}`;
        }
      } catch (err) {
        if (!diagnostic) {
          diagnostic = `Timeout/red leyendo video_insights de ${reel.id}: ${(err as Error).message}`;
        }
      }
    }

    fetchedById.set(reel.id, {
      reelId: reel.id,
      createdTime: reel.created_time || updatedAt,
      permalinkUrl,
      durationSec,
      viewsField,
      ...(matched?.slug ? { slug: matched.slug } : {}),
      title: matched?.title || titleFallback || reel.id,
      ...(matched?.categoryLabel ? { categoryLabel: matched.categoryLabel } : {}),
      ...(matched?.zone ? { zone: matched.zone } : {}),
      ...(typeof matched?.isBreaking === 'boolean' ? { isBreaking: matched.isBreaking } : {}),
      ...(typeof matched?.brollRealRatio === 'number' ? { brollRealRatio: matched.brollRealRatio } : {}),
      insightsAvailable,
      ...parsedMetrics,
    });
  }

  for (const prev of existing) {
    if (prev?.reelId && !fetchedById.has(prev.reelId)) {
      fetchedById.set(prev.reelId, prev);
    }
  }

  const mergedReels = [...fetchedById.values()]
    .sort((a, b) => (Date.parse(b.createdTime) || 0) - (Date.parse(a.createdTime) || 0))
    .slice(0, 50);

  return {
    updatedAt,
    pageId,
    graphVersion,
    permissionStatus,
    ...(diagnostic ? { diagnostic } : {}),
    summary: summarizeVideoInsights(mergedReels),
    reels: mergedReels,
  };
}
