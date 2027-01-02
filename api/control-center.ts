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

function parseNumberOrNull(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function computeServerCantonBenchmarks(contracts: ReadonlyArray<Record<string, unknown>>) {
  const valid = contracts.filter((c) => {
    const n = parseNumberOrNull(c.adjudicado);
    return n !== null && n > 0;
  });
  if (valid.length === 0) {
    return {
      totalContracts: 0,
      totalAdjudicado: null,
      avgAdjudicado: null,
      medianAdjudicado: null,
      avgParticipantes: null,
      directaPct: null,
      avgDeltaVsReferencialPct: null,
    };
  }
  const amounts = valid.map((c) => Number(c.adjudicado)).sort((a, b) => a - b);
  const totalAdjudicado = amounts.reduce((a, b) => a + b, 0);
  const mid = Math.floor(amounts.length / 2);
  const medianAdjudicado =
    amounts.length % 2 === 0 ? (amounts[mid - 1]! + amounts[mid]!) / 2 : amounts[mid]!;
  const parts = valid
    .map((c) => parseNumberOrNull(c.participantes))
    .filter((n): n is number => n !== null && n >= 1);
  const directa = valid.filter((c) => String(c.modalidad || '').toLowerCase() === 'directa').length;
  const deltas: number[] = [];
  for (const c of valid) {
    const ref = parseNumberOrNull(c.referencial);
    const adj = Number(c.adjudicado);
    if (ref !== null && ref > 0) deltas.push(((adj - ref) / ref) * 100);
  }
  const r1 = (n: number) => Math.round(n * 10) / 10;
  const r2 = (n: number) => Math.round(n * 100) / 100;
  return {
    totalContracts: valid.length,
    totalAdjudicado: r2(totalAdjudicado),
    avgAdjudicado: r2(totalAdjudicado / valid.length),
    medianAdjudicado: r2(medianAdjudicado),
    avgParticipantes: parts.length > 0 ? r2(parts.reduce((a, b) => a + b, 0) / parts.length) : null,
    directaPct: r1((directa / valid.length) * 100),
    avgDeltaVsReferencialPct:
      deltas.length > 0 ? r1(deltas.reduce((a, b) => a + b, 0) / deltas.length) : null,
  };
}

async function fetchRecentRowsWithStatus<T>(
  supabaseUrl: string,
  serviceKey: string,
  pathWithQuery: string
): Promise<{ ok: boolean; status: number | null; rows: T[] }> {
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
    if (!res.ok) return { ok: false, status: res.status, rows: [] };
    const data = await res.json();
    return { ok: true, status: res.status, rows: Array.isArray(data) ? (data as T[]) : [] };
  } catch {
    return { ok: false, status: null, rows: [] };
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

  const wantPublicObras =
    req.query?.view === 'public-obras' ||
    (Array.isArray(req.query?.view) && req.query.view.includes('public-obras')) ||
    String(req.url || '').includes('view=public-obras');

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
      ...(wantPublicDossiers
        ? {
            publishedDossiers: [],
            publicContracts: [],
            publicDocuments: [],
            cantonBenchmarks: computeServerCantonBenchmarks([]),
          }
        : {}),
      ...(wantPublicObras
        ? {
            schema007Ready: false,
            publicObras: [],
          }
        : {}),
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
    const includeAiDossiers =
      req.query?.includeAi === '1' ||
      (Array.isArray(req.query?.includeAi) && req.query.includeAi.includes('1')) ||
      String(req.url || '').includes('includeAi=1');

    if (!schema005Ready) {
      body.publishedDossiers = [];
      body.publicContracts = [];
      body.publicDocuments = [];
      body.cantonBenchmarks = computeServerCantonBenchmarks([]);
    } else {
      const [dossiersHumanRes, dossiersAiRes, publicContracts, publicDocuments] = await Promise.all([
        fetchRecentRowsWithStatus<Record<string, unknown>>(
          supabaseUrl,
          serviceKey,
          '/rest/v1/investigation_dossiers?select=id,slug,title,summary,autonomy_level,facts_json,hypotheses_json,timeline_json,human_approved,human_approved_at,updated_at&status=eq.published&human_approved=eq.true&order=updated_at.desc&limit=20'
        ),
        includeAiDossiers
          ? fetchRecentRowsWithStatus<Record<string, unknown>>(
              supabaseUrl,
              serviceKey,
              '/rest/v1/investigation_dossiers?select=id,slug,title,summary,autonomy_level,facts_json,hypotheses_json,timeline_json,human_approved,human_approved_at,ai_supervisor_approved,ai_supervisor_approved_at,ai_supervisor_provider,retracted_at,updated_at&status=eq.published&human_approved=eq.false&ai_supervisor_approved=eq.true&order=updated_at.desc&limit=20'
            )
          : Promise.resolve({ ok: true, status: 200, rows: [] as Array<Record<string, unknown>> }),
        fetchRecentRows<Record<string, unknown>>(
          supabaseUrl,
          serviceKey,
          '/rest/v1/public_contracts_history?select=ocid,codigo,entidad,objeto,tipo,modalidad,referencial,adjudicado,fecha_adjudicacion,proveedor,participantes,firmado,termina_plazo&order=fecha_adjudicacion.desc&limit=100'
        ),
        fetchRecentRows<Record<string, unknown>>(
          supabaseUrl,
          serviceKey,
          '/rest/v1/documents_registry?select=sha256,source_url,institution,document_date,engine,status,confidence,extracted_meta&status=eq.ok&order=document_date.desc&limit=30'
        ),
      ]);

      const mergedBySlug = new Map<string, Record<string, unknown>>();
      for (const row of [...dossiersHumanRes.rows, ...(dossiersAiRes.ok ? dossiersAiRes.rows : [])]) {
        if (!row || row.retracted_at) continue;
        const key = String(row.slug || row.id || '');
        if (key && !mergedBySlug.has(key)) mergedBySlug.set(key, row);
      }

      body.publishedDossiers = [...mergedBySlug.values()];
      body.publicContracts = publicContracts;
      body.publicDocuments = publicDocuments;
      body.cantonBenchmarks = computeServerCantonBenchmarks(publicContracts);
    }
  }

  if (wantPublicObras) {
    const obrasRes = await fetchRecentRowsWithStatus<Record<string, unknown>>(
      supabaseUrl,
      serviceKey,
      '/rest/v1/civic_projects?select=slug,title,stage,category,origin,promoter,contractor,budget_usd,territory_id,territory_name,lat,lng,cantonal,codigo,fecha_adjudicacion,firmado,termina_plazo,official_source_url,verification_note,updated_at&order=updated_at.desc&limit=100'
    );
    if (obrasRes.status === 404) {
      body.schema007Ready = false;
      body.publicObras = [];
    } else if (obrasRes.ok) {
      body.schema007Ready = true;
      body.publicObras = obrasRes.rows;
    } else {
      body.schema007Ready = false;
      body.publicObras = [];
    }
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
