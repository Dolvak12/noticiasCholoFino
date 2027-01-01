import dotenv from 'dotenv';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { metaAuthHeaders, resolveFbGraphVersion } from './publish/metaGraph.js';
import { loadOutbox, type OutboxReceipt } from './publish/outbox.js';
import { createTraceId, logPipelineEvent } from './utils/structuredLogger.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../..');
dotenv.config({ path: resolve(REPO_ROOT, '.env') });
dotenv.config();

export interface OutboxHealthSummary {
  status: 'ok' | 'degraded' | 'critical';
  totalItems: number;
  pendingCount: number;
  deferredCapCount: number;
  failedCount: number;
  doneLast24h: number;
  oldestPendingHours: number;
  stuckItems: Array<{ slug: string; status: string; ageHours: number; lastError?: string }>;
}

const INTENTIONAL_CAP_HOLD_RE = /^fb-(daily-cap|cooldown)/i;

/**
 * Computes queue health metrics from `data/outbox.json` and detects stuck items (>6h pending),
 * excluding intentional daily-cap or anti-spam cooldown deferrals from stuck alerts.
 */
export function analyzeOutboxHealth(
  items: OutboxReceipt[],
  nowMs = Date.now()
): OutboxHealthSummary {
  let pendingCount = 0;
  let deferredCapCount = 0;
  let failedCount = 0;
  let doneLast24h = 0;
  let oldestPendingHours = 0;
  const stuckItems: Array<{ slug: string; status: string; ageHours: number; lastError?: string }> = [];

  for (const item of items) {
    if (!item) continue;
    if (item.status === 'failed') {
      failedCount += 1;
      continue;
    }

    const updatedMs = Date.parse(item.updatedAt || item.createdAt || '');
    if (item.status === 'done') {
      if (Number.isFinite(updatedMs) && nowMs - updatedMs <= 24 * 3600_000) {
        doneLast24h += 1;
      }
      continue;
    }

    pendingCount += 1;
    if (item.lastError && INTENTIONAL_CAP_HOLD_RE.test(item.lastError.trim())) {
      deferredCapCount += 1;
      continue;
    }

    const createdMs = Date.parse(item.createdAt || item.updatedAt || '');
    const ageHours = Number.isFinite(createdMs)
      ? Number(((nowMs - createdMs) / 3600_000).toFixed(2))
      : 0;
    if (ageHours > oldestPendingHours) {
      oldestPendingHours = ageHours;
    }
    if (ageHours > 6) {
      stuckItems.push({
        slug: item.slug,
        status: item.status,
        ageHours,
        lastError: item.lastError,
      });
    }
  }

  let status: 'ok' | 'degraded' | 'critical' = 'ok';
  if (stuckItems.length >= 3 || oldestPendingHours >= 18) {
    status = 'critical';
  } else if (stuckItems.length >= 1) {
    status = 'degraded';
  }

  return {
    status,
    totalItems: items.length,
    pendingCount,
    deferredCapCount,
    failedCount,
    doneLast24h,
    oldestPendingHours,
    stuckItems,
  };
}

async function checkExternalEndpoint(
  url: string,
  headers?: Record<string, string>
): Promise<{ ok: boolean; status: number | null; latencyMs: number; error?: string }> {
  const started = Date.now();
  try {
    const res = await fetch(url, {
      headers: { Accept: 'application/json', ...(headers || {}) },
      signal: AbortSignal.timeout(8000),
    });
    const latencyMs = Date.now() - started;
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      return { ok: false, status: res.status, latencyMs, error: body.slice(0, 180) };
    }
    return { ok: true, status: res.status, latencyMs };
  } catch (err) {
    return {
      ok: false,
      status: null,
      latencyMs: Date.now() - started,
      error: (err as Error).message,
    };
  }
}

async function sendTelegramHealthAlert(text: string): Promise<void> {
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.TELEGRAM_ADMIN_CHAT_ID?.trim();
  if (!botToken || !chatId) return;

  await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(6000),
    body: JSON.stringify({ chat_id: chatId, text }),
  }).catch(() => {});
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const checkApis = argv.includes('--check-apis') || Boolean(process.env.FB_PAGE_TOKEN?.trim());
  const sendAlert = argv.includes('--alert');
  const traceId = createTraceId('hc');
  const started = Date.now();

  const outbox = loadOutbox(REPO_ROOT);
  const queueHealth = analyzeOutboxHealth(outbox, Date.now());

  const apiChecks: Record<string, unknown> = {};
  let overallStatus = queueHealth.status;
  let fbTokenExpired = false;

  if (checkApis) {
    const ghHeaders: Record<string, string> = { 'User-Agent': 'Cholofino-Healthcheck/1.0' };
    if (process.env.GITHUB_TOKEN?.trim()) {
      ghHeaders.Authorization = `Bearer ${process.env.GITHUB_TOKEN.trim()}`;
    }
    const ghRes = await checkExternalEndpoint('https://api.github.com/rate_limit', ghHeaders);
    apiChecks.github = ghRes;

    const fbToken = process.env.FB_PAGE_TOKEN?.trim();
    const graphVersion = resolveFbGraphVersion();
    if (fbToken) {
      const fbRes = await checkExternalEndpoint(
        `https://graph.facebook.com/${graphVersion}/me?fields=id,name`,
        metaAuthHeaders(fbToken)
      );
      apiChecks.facebook = fbRes;
      if (!fbRes.ok && (fbRes.status === 401 || /190|OAuthException/i.test(fbRes.error || ''))) {
        fbTokenExpired = true;
        overallStatus = 'critical';
      } else if (!fbRes.ok && overallStatus === 'ok') {
        overallStatus = 'degraded';
      }
    }
  }

  const report = {
    checkedAt: new Date().toISOString(),
    status: overallStatus,
    fbTokenExpired,
    queue: queueHealth,
    apis: apiChecks,
  };

  const outDir = resolve(REPO_ROOT, 'apps/pipeline/out');
  if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });
  const reportPath = resolve(outDir, 'health-latest.json');
  writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n', 'utf-8');

  logPipelineEvent(
    {
      event_type: 'healthcheck',
      service: 'pipeline',
      status_code: overallStatus === 'critical' ? 503 : 200,
      duration_ms: Date.now() - started,
      error_code: fbTokenExpired ? 'FB_TOKEN_EXPIRED' : overallStatus === 'ok' ? null : 'QUEUE_STUCK',
      trace_id: traceId,
      message: `Healthcheck ${overallStatus}: pending=${queueHealth.pendingCount}, deferredCap=${queueHealth.deferredCapCount}, stuck=${queueHealth.stuckItems.length}, done24h=${queueHealth.doneLast24h}`,
      details: {
        status: overallStatus,
        pendingCount: queueHealth.pendingCount,
        deferredCapCount: queueHealth.deferredCapCount,
        stuckCount: queueHealth.stuckItems.length,
      },
    },
    { repoRoot: REPO_ROOT }
  );

  if (sendAlert && overallStatus === 'critical') {
    const reason = fbTokenExpired
      ? 'Token de Facebook vencido/inválido (HTTP 401).'
      : `${queueHealth.stuckItems.length} ítems atascados (>6h), mayor=${queueHealth.oldestPendingHours}h.`;
    await sendTelegramHealthAlert(`[Cholofino Healthcheck CRÍTICO] ${reason}`);
  }

  console.log(JSON.stringify(report, null, 2));
}

const isDirectRun = Boolean(
  process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
);

if (isDirectRun) {
  main().catch((err) => {
    console.error('[Healthcheck] Error:', err);
    process.exit(1);
  });
}
