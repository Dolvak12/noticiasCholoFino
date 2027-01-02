import { timingSafeEqual } from 'node:crypto';

function safeCompareSecret(actual: string, expected: string): boolean {
  if (!expected || !actual) return false;
  const a = Buffer.from(actual, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

function isAuthorizedBearerSecret(
  authHeader: string | string[] | undefined,
  expectedSecret: string | undefined
): boolean {
  const expected = expectedSecret?.trim() || '';
  if (!expected) return false;
  const rawHeader = Array.isArray(authHeader) ? authHeader[0] : authHeader;
  const incoming = String(rawHeader || '').trim();
  return safeCompareSecret(incoming, `Bearer ${expected}`);
}

interface ApiRequest {
  method?: string;
  url?: string;
  query?: Record<string, string | string[] | undefined>;
  headers: Record<string, string | string[] | undefined>;
}

interface ApiResponse {
  status: (code: number) => ApiResponse;
  setHeader: (name: string, value: string) => void;
  json: (body: unknown) => void;
}

const REQUEST_TIMEOUT_MS = 4500;

interface TableCountResult {
  count: number | null;
  status: number | null;
  missingSchema: boolean;
}

function parseContentRangeCount(header: string | null): number | null {
  if (!header) return null;
  const slashIdx = header.lastIndexOf('/');
  if (slashIdx < 0) return null;
  const raw = header.slice(slashIdx + 1).trim();
  if (!raw || raw === '*') return null;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

async function fetchExactCount(
  supabaseUrl: string,
  serviceKey: string,
  pathWithFilter: string
): Promise<TableCountResult> {
  try {
    const res = await fetch(`${supabaseUrl}${pathWithFilter}`, {
      method: 'HEAD',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        Prefer: 'count=exact',
      },
    });
    if (res.status === 404) {
      return { count: null, status: 404, missingSchema: true };
    }
    if (!res.ok) {
      return { count: null, status: res.status, missingSchema: false };
    }
    return {
      count: parseContentRangeCount(res.headers?.get('content-range') ?? null),
      status: res.status,
      missingSchema: false,
    };
  } catch {
    return { count: null, status: null, missingSchema: false };
  }
}

async function fetchRecentRows<T>(
  supabaseUrl: string,
  serviceKey: string,
  pathWithQuery: string
): Promise<T[]> {
  try {
    const res = await fetch(`${supabaseUrl}${pathWithQuery}`, {
      method: 'GET',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        Accept: 'application/json',
      },
    });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data) ? (data as T[]) : [];
  } catch {
    return [];
  }
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
  }

  const cronSecret = process.env.CRON_SECRET?.trim();
  const isAuthorized = isAuthorizedBearerSecret(req.headers.authorization, cronSecret);
  res.setHeader(
    'Cache-Control',
    isAuthorized ? 'no-store' : 'public, s-maxage=120, stale-while-revalidate=300'
  );

  const supabaseUrl = (process.env.SUPABASE_URL || process.env.PUBLIC_SUPABASE_URL || '')
    .trim()
    .replace(/\/$/, '');
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const hasSupabase = Boolean(supabaseUrl && serviceKey);
  const checkedAt = new Date().toISOString();

  const wantPublicDossiers =
    req.query?.view === 'public-dossiers' ||
    (Array.isArray(req.query?.view) && req.query.view.includes('public-dossiers')) ||
    String(req.url || '').includes('view=public-dossiers');

  if (!hasSupabase) {
    return res.status(200).json({
      ok: true,
      checkedAt,
      supabaseStatus: 'not_configured',
      schema005Ready: false,
      counts: {
        approvedCitizenReports: null,
        civicEntities: null,
        contractsHistory: null,
        documentsRegistry: null,
        investigationDossiers: null,
        reelPerformanceHistory: null,
      },
      ...(wantPublicDossiers ? { publishedDossiers: [] } : {}),
      ...(isAuthorized
        ? {
            envReady: {
              supabase: false,
              telegram: Boolean(
                process.env.TELEGRAM_BOT_TOKEN?.trim() &&
                  process.env.TELEGRAM_ADMIN_CHAT_ID?.trim()
              ),
              cronSecret: Boolean(cronSecret),
            },
            recentTelemetry: [],
            recentReels: [],
          }
        : {}),
    });
  }

  const [
    approvedReports,
    entities,
    contracts,
    documents,
    dossiers,
    reelHistory,
  ] = await Promise.all([
    fetchExactCount(supabaseUrl, serviceKey, '/rest/v1/citizen_reports?select=id&status=eq.approved'),
    fetchExactCount(supabaseUrl, serviceKey, '/rest/v1/civic_entities?select=id'),
    fetchExactCount(supabaseUrl, serviceKey, '/rest/v1/public_contracts_history?select=id'),
    fetchExactCount(supabaseUrl, serviceKey, '/rest/v1/documents_registry?select=id'),
    fetchExactCount(supabaseUrl, serviceKey, '/rest/v1/investigation_dossiers?select=id'),
    fetchExactCount(supabaseUrl, serviceKey, '/rest/v1/reel_performance_history?select=id'),
  ]);

  const coreTables = [entities, contracts, documents, dossiers, reelHistory];
  const anyMissing005 = coreTables.some((t) => t.missingSchema);
  const allUnreachable = [approvedReports, ...coreTables].every((t) => t.status === null);
  const schema005Ready = coreTables.every((t) => t.status !== null && t.status >= 200 && t.status < 300);
  const supabaseStatus = allUnreachable
    ? 'unreachable'
    : approvedReports.status === 401 || approvedReports.status === 403
      ? 'auth_error'
      : anyMissing005
        ? 'migration_005_pending'
        : schema005Ready
          ? 'ok'
          : 'degraded';

  const body: Record<string, unknown> = {
    ok: true,
    checkedAt,
    supabaseStatus,
    schema005Ready,
    counts: {
      approvedCitizenReports: approvedReports.count,
      civicEntities: entities.count,
      contractsHistory: contracts.count,
      documentsRegistry: documents.count,
      investigationDossiers: dossiers.count,
      reelPerformanceHistory: reelHistory.count,
    },
  };

  if (schema005Ready) {
    const judgeRows = await fetchRecentRows<{
      status?: string;
      metrics?: Record<string, unknown>;
    }>(
      supabaseUrl,
      serviceKey,
      '/rest/v1/pipeline_telemetry?select=status,metrics,created_at&service=eq.editorial&stage=eq.external_judge&order=created_at.desc&limit=25'
    );
    let rewrittenRecent = 0;
    let quarantinedRecent = 0;
    let externalUnavailableRecent = 0;
    for (const row of judgeRows) {
      const m = row && typeof row.metrics === 'object' && row.metrics ? row.metrics : {};
      if (m.rewritten === true) rewrittenRecent += 1;
      if (m.publishable === false) quarantinedRecent += 1;
      if (m.judgeStatus === 'external_unavailable') externalUnavailableRecent += 1;
    }
    body.externalJudgeSummary = {
      evaluatedRecent: judgeRows.length,
      rewrittenRecent,
      quarantinedRecent,
      externalUnavailableRecent,
    };
  } else {
    body.externalJudgeSummary = {
      evaluatedRecent: 0,
      rewrittenRecent: 0,
      quarantinedRecent: 0,
      externalUnavailableRecent: 0,
    };
  }

  if (wantPublicDossiers) {
    body.publishedDossiers = schema005Ready
      ? await fetchRecentRows<Record<string, unknown>>(
          supabaseUrl,
          serviceKey,
          '/rest/v1/investigation_dossiers?select=id,slug,title,summary,facts_json,timeline_json,human_approved_at,updated_at&status=eq.published&human_approved=eq.true&order=updated_at.desc&limit=20'
        )
      : [];
  }

  if (isAuthorized) {
    const [recentTelemetry, recentReels] = schema005Ready
      ? await Promise.all([
          fetchRecentRows<Record<string, unknown>>(
            supabaseUrl,
            serviceKey,
            '/rest/v1/pipeline_telemetry?select=service,stage,status,duration_ms,created_at&order=created_at.desc&limit=5'
          ),
          fetchRecentRows<Record<string, unknown>>(
            supabaseUrl,
            serviceKey,
            '/rest/v1/reel_performance_history?select=reel_id,slug,plays,avg_watch_sec,retention_3s_pct,retention_10s_pct,completion_pct,snapshot_date&order=captured_at.desc&limit=5'
          ),
        ])
      : [[], []];

    body.envReady = {
      supabase: true,
      telegram: Boolean(
        process.env.TELEGRAM_BOT_TOKEN?.trim() && process.env.TELEGRAM_ADMIN_CHAT_ID?.trim()
      ),
      cronSecret: Boolean(cronSecret),
    };
    body.recentTelemetry = recentTelemetry;
    body.recentReels = recentReels;
  }

  return res.status(200).json(body);
}
