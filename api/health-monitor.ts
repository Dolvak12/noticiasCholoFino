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
  headers: Record<string, string | string[] | undefined>;
}

interface ApiResponse {
  status: (code: number) => ApiResponse;
  json: (body: unknown) => void;
}

async function sendTelegramAlert(message: string): Promise<boolean> {
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.TELEGRAM_ADMIN_CHAT_ID?.trim();
  if (!botToken || !chatId) return false;

  try {
    const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      signal: AbortSignal.timeout(6000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: message,
        disable_web_page_preview: true,
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

function classifyFailureKind(rawError: string): 'auth' | 'rate_limit' | 'budget_exceeded' | 'other' {
  const err = rawError.toLowerCase();
  if (/\b(401|403|oauth|invalid token|expired|unauthorized|permission)\b/.test(err)) {
    return 'auth';
  }
  if (/budget has been exceeded|budget_exceeded|quota/.test(err)) {
    return 'budget_exceeded';
  }
  if (/\b429\b|rate[_\s-]?limit|too many requests/.test(err)) {
    return 'rate_limit';
  }
  return 'other';
}

export type SupabaseHealthStatus =
  | 'ok'
  | 'not_configured'
  | 'auth_error'
  | 'unreachable'
  | 'error';

export interface SupabaseHealthResult {
  status: SupabaseHealthStatus;
  httpStatuses: number[];
  latencyMs: number;
}

const SUPABASE_HEALTH_PATHS = [
  '/rest/v1/citizen_reports?select=id&limit=1',
  '/rest/v1/citizen_profiles?select=id&limit=1',
  '/rest/v1/citizen_report_pulses?select=report_id&limit=1',
] as const;

const SUPABASE_STATE_PATH = 'data/supabase-monitor-state.json';

interface PersistedSupabaseAlertState {
  alertState: 'ok' | 'down';
  lastStatus: SupabaseHealthStatus;
  updatedAt: string;
}

async function readSupabaseAlertState(
  githubRepo: string,
  githubToken?: string
): Promise<{ state: 'ok' | 'down' | null; sha: string | null; readable: boolean }> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'CholofinoHealthMonitor/2.0',
  };
  if (githubToken) headers.Authorization = `Bearer ${githubToken}`;

  try {
    const res = await fetch(
      `https://api.github.com/repos/${githubRepo}/contents/${SUPABASE_STATE_PATH}?ref=main`,
      { headers, signal: AbortSignal.timeout(5000) }
    );
    if (res.status === 404) {
      return { state: null, sha: null, readable: true };
    }
    if (!res.ok) {
      return { state: null, sha: null, readable: false };
    }
    const json = (await res.json()) as { content?: string; sha?: string };
    if (typeof json.content !== 'string' || !json.content.trim()) {
      return { state: null, sha: json.sha ?? null, readable: false };
    }
    const decoded = Buffer.from(json.content.replace(/\s+/g, ''), 'base64').toString('utf8');
    const parsed = JSON.parse(decoded) as Partial<PersistedSupabaseAlertState>;
    if (parsed.alertState === 'ok' || parsed.alertState === 'down') {
      return { state: parsed.alertState, sha: json.sha ?? null, readable: true };
    }
    return { state: null, sha: json.sha ?? null, readable: false };
  } catch {
    return { state: null, sha: null, readable: false };
  }
}

async function writeSupabaseAlertState(
  githubRepo: string,
  githubToken: string | undefined,
  nextState: 'ok' | 'down',
  lastStatus: SupabaseHealthStatus,
  sha: string | null
): Promise<boolean> {
  if (!githubToken) return false;
  const bodyContent =
    JSON.stringify(
      {
        alertState: nextState,
        lastStatus,
        updatedAt: new Date().toISOString(),
      } satisfies PersistedSupabaseAlertState,
      null,
      2
    ) + '\n';

  try {
    const res = await fetch(
      `https://api.github.com/repos/${githubRepo}/contents/${SUPABASE_STATE_PATH}`,
      {
        method: 'PUT',
        signal: AbortSignal.timeout(5000),
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${githubToken}`,
          'Content-Type': 'application/json',
          'User-Agent': 'CholofinoHealthMonitor/2.0',
        },
        body: JSON.stringify({
          message: 'chore(monitor): actualizar estado alerta Supabase [skip ci]',
          content: Buffer.from(bodyContent, 'utf8').toString('base64'),
          branch: 'main',
          ...(sha ? { sha } : {}),
        }),
      }
    );
    return res.ok;
  } catch {
    return false;
  }
}

function getSupabaseEnv(): { url: string; serviceKey: string } {
  const url = (process.env.SUPABASE_URL || process.env.PUBLIC_SUPABASE_URL || '')
    .trim()
    .replace(/\/$/, '');
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  return { url, serviceKey };
}

async function checkSupabase(): Promise<SupabaseHealthResult> {
  const { url, serviceKey } = getSupabaseEnv();
  if (!url || !serviceKey) {
    return { status: 'not_configured', httpStatuses: [], latencyMs: 0 };
  }

  const startedAt = Date.now();
  const httpStatuses = await Promise.all(
    SUPABASE_HEALTH_PATHS.map(async (path) => {
      try {
        const res = await fetch(`${url}${path}`, {
          method: 'GET',
          headers: {
            apikey: serviceKey,
            Authorization: `Bearer ${serviceKey}`,
            Accept: 'application/json',
          },
          signal: AbortSignal.timeout(5000),
        });
        return res.status;
      } catch {
        return 0;
      }
    })
  );
  const latencyMs = Math.max(0, Date.now() - startedAt);

  if (httpStatuses.every((code) => code >= 200 && code < 300)) {
    return { status: 'ok', httpStatuses, latencyMs };
  }
  if (httpStatuses.some((code) => code === 401 || code === 403)) {
    return { status: 'auth_error', httpStatuses, latencyMs };
  }
  if (httpStatuses.some((code) => code === 0 || code >= 500)) {
    return { status: 'unreachable', httpStatuses, latencyMs };
  }
  return { status: 'error', httpStatuses, latencyMs };
}

function isVercelCronRequest(headers: Record<string, string | string[] | undefined>): boolean {
  const rawUa = headers['user-agent'] ?? headers['User-Agent'];
  const ua = Array.isArray(rawUa) ? rawUa[0] : rawUa;
  return /^vercel-cron/i.test(String(ua || '').trim());
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  const siteUrl = (process.env.SITE_URL || 'https://cholofino.com').replace(/\/$/, '');
  const githubRepo = (process.env.GITHUB_REPO || 'Dolvak12/noticiasCholoFino').trim();
  const githubToken = process.env.GITHUB_TOKEN?.trim();
  const cronSecret = process.env.CRON_SECRET?.trim();
  const isAuthorized = isAuthorizedBearerSecret(req.headers.authorization, cronSecret);

  let rssStatus = 0;
  let rssItemCount = 0;
  let rssHoursSinceLatest: number | null = null;
  let rssJpegCards = 0;
  let publishedTodayEc = 0;

  try {
    const rssRes = await fetch(`${siteUrl}/rss.xml`, { signal: AbortSignal.timeout(8000) });
    rssStatus = rssRes.status;
    if (rssRes.ok) {
      const xml = await rssRes.text();
      rssItemCount = (xml.match(/<item>/g) || []).length;
      rssJpegCards = (xml.match(/type="image\/(jpeg|png)"/g) || []).length;

      const todayEc = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Guayaquil',
      }).format(new Date());

      const pubMatches = xml.matchAll(/<item>[\s\S]*?<pubDate>([^<]+)<\/pubDate>/g);
      for (const m of pubMatches) {
        const dt = new Date(m[1]).getTime();
        if (Number.isNaN(dt)) continue;
        if (rssHoursSinceLatest === null) {
          rssHoursSinceLatest = Number((Math.max(0, Date.now() - dt) / 3600000).toFixed(2));
        }
        const itemDayEc = new Intl.DateTimeFormat('en-CA', {
          timeZone: 'America/Guayaquil',
        }).format(new Date(dt));
        if (itemDayEc === todayEc) {
          publishedTodayEc++;
        }
      }
    }
  } catch {
    rssStatus = 0;
  }

  let videosStatus = 0;
  let videoCount = 0;
  let latestVideoName: string | null = null;
  let latestVideoUpdatedAt: string | null = null;

  try {
    const ghHeaders: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'CholofinoHealthMonitor/2.0',
    };
    if (githubToken) ghHeaders.Authorization = `Bearer ${githubToken}`;

    const relRes = await fetch(
      `https://api.github.com/repos/${githubRepo}/releases/tags/videos-latest`,
      { headers: ghHeaders, signal: AbortSignal.timeout(7000) }
    );
    videosStatus = relRes.status;
    if (relRes.ok) {
      const relJson = (await relRes.json()) as {
        assets?: Array<{ name?: string; updated_at?: string }>;
      };
      const assets = Array.isArray(relJson.assets) ? relJson.assets : [];
      videoCount = assets.length;
      const latest = assets
        .slice()
        .sort(
          (a, b) =>
            new Date(b.updated_at || 0).getTime() - new Date(a.updated_at || 0).getTime()
        )[0];
      latestVideoName = latest?.name ?? null;
      latestVideoUpdatedAt = latest?.updated_at ?? null;
    }
  } catch {
    videosStatus = 0;
  }

  let recentFailures: Array<{ timestamp: string; stage: string; error: string }> = [];
  let outboxSummary = {
    pending: 0,
    posted_needs_comment: 0,
    posted_needs_story: 0,
    done: 0,
    failed: 0,
  };
  // Con token se usa la API de GitHub, que también sirve si algún día el repo pasa a privado.
  const leerDato = (archivo: string) =>
    githubToken
      ? fetch(`https://api.github.com/repos/${githubRepo}/contents/data/${archivo}?ref=main`, {
          headers: {
            Accept: 'application/vnd.github.raw+json',
            'User-Agent': 'CholofinoHealthMonitor/2.0',
            Authorization: `Bearer ${githubToken}`,
          },
          signal: AbortSignal.timeout(5000),
        })
      : fetch(`https://raw.githubusercontent.com/${githubRepo}/main/data/${archivo}`, {
          signal: AbortSignal.timeout(5000),
        });
  const retryHealth = { auth: 0, rate_limit: 0, budget_exceeded: 0, other: 0 };

  try {
    const [failRes, outboxRes] = await Promise.all([
      leerDato('publish-failures.json'),
      leerDato('outbox.json'),
    ]);
    if (failRes.ok) {
      const parsed = (await failRes.json()) as Array<{
        timestamp: string;
        stage: string;
        error: string;
      }>;
      if (Array.isArray(parsed)) {
        recentFailures = parsed.slice(-5);
        for (const f of recentFailures) {
          retryHealth[classifyFailureKind(f.error || '')]++;
        }
      }
    }
    if (outboxRes.ok) {
      const parsedOutbox = (await outboxRes.json()) as Array<{
        status?: string;
        lastError?: string;
      }>;
      if (Array.isArray(parsedOutbox)) {
        for (const item of parsedOutbox) {
          if (item.status === 'pending') outboxSummary.pending++;
          else if (item.status === 'posted_needs_comment') outboxSummary.posted_needs_comment++;
          else if (item.status === 'posted_needs_story') outboxSummary.posted_needs_story++;
          else if (item.status === 'done') outboxSummary.done++;
          else if (item.status === 'failed') outboxSummary.failed++;
          if (item.lastError && item.status !== 'done') {
            retryHealth[classifyFailureKind(item.lastError)]++;
          }
        }
      }
    }
  } catch {
    recentFailures = [];
  }

  const rssHealthy = rssStatus === 200 && rssItemCount > 0 && rssJpegCards > 0;
  const videosHealthy = videosStatus === 200 || videosStatus === 404;
  const overallHealthy = rssHealthy && videosHealthy;

  let alertSent = false;
  if (!overallHealthy && isAuthorized) {
    alertSent = await sendTelegramAlert(
      `[Cholofino Monitor] Estado degradado:\nRSS=${rssStatus} (${rssItemCount} notas, JPEG/PNG=${rssJpegCards})\nVideos Release=${videosStatus} (${videoCount} MP4)\nRevisa /api/health-monitor/ en Vercel.`
    );
  }

  const checkedAt = new Date().toISOString();
  if (!isAuthorized) {
    return res.status(200).json({
      ok: overallHealthy,
      status: overallHealthy ? 'healthy' : 'degraded',
      checkedAt,
      rss: {
        httpStatus: rssStatus,
        items: rssItemCount,
        publishedTodayEc,
        hoursSinceLatestPubDate: rssHoursSinceLatest,
      },
    });
  }

  const supabaseEnv = getSupabaseEnv();
  const supabase = await checkSupabase();
  let supabaseAlertSent = false;
  if (isVercelCronRequest(req.headers)) {
    const persisted = await readSupabaseAlertState(githubRepo, githubToken);
    if (supabase.status !== 'ok') {
      if (!persisted.readable || persisted.state !== 'down') {
        supabaseAlertSent = await sendTelegramAlert(
          `[Cholofino Monitor] Denuncias sin base de datos (estado: ${supabase.status}). Si está pausada, entra a Supabase, proyecto cholofino-cuenca, y pulsa Resume project.`
        );
        if (supabaseAlertSent) {
          await writeSupabaseAlertState(
            githubRepo,
            githubToken,
            'down',
            supabase.status,
            persisted.sha
          );
        }
      }
    } else if (persisted.readable && persisted.state === 'down') {
      supabaseAlertSent = await sendTelegramAlert(
        `[Cholofino Monitor] Denuncias recuperó conexión con Supabase (estado: ok).`
      );
      if (supabaseAlertSent) {
        await writeSupabaseAlertState(githubRepo, githubToken, 'ok', 'ok', persisted.sha);
      }
    }
  }

  return res.status(200).json({
    ok: overallHealthy,
    status: overallHealthy ? 'healthy' : 'degraded',
    checkedAt,
    rss: {
      httpStatus: rssStatus,
      items: rssItemCount,
      publishedTodayEc,
      jpegOrPngEnclosures: rssJpegCards,
      hoursSinceLatestPubDate: rssHoursSinceLatest,
    },
    schedules: {
      timezone: 'America/Guayaquil (ECT, UTC-5)',
      cloudVercelCron: ['07:00 ECT (/api/cron-news/)', '13:00 ECT (/api/health-monitor/)'],
      primaryCloudCadence: 'Cada 1h15m-1h35m (tope 9/dia, reintento 30m si no publica, 06:00-21:59 ECT)',
      dailyDigestWindow: '19:00-21:59 ECT (Cuenca en 60 segundos)',
      localOrWorkerVideo: [
        '06:00-21:59 ECT (VPS cada 1h15m-1h35m, tope 9/dia)',
        'Respaldo jerarquico: GitLab >= 4.0h -> GitHub >= 5.0h -> Vercel >= 5.5h -> Windows >= 6.0h',
      ],
    },
    hierarchy: [
      { level: 1, role: 'primary-cloud-docker', stack: 'Oracle Free VPS (9/dia, cada 1h15m-1h35m, alterna video/carrusel)' },
      { level: 2, role: 'failover-gitlab-ci', stack: 'GitLab CI (si ultima nota >= 4.0h, auto-sync GitHub + flush-outbox)' },
      { level: 2, role: 'failover-github-actions', stack: 'GitHub Actions (si ultima nota >= 5.0h, defer-social + flush-outbox)' },
      { level: 3, role: 'failover-serverless', stack: 'Vercel Cron /api/cron-news/ (si ultima nota >= 5.5h / 330 min)' },
      { level: 4, role: 'local-windows-node', stack: 'PC Windows Task Scheduler (si ultima nota >= 6.0h)' },
    ],
    videos: {
      releaseHttpStatus: videosStatus,
      mp4Assets: videoCount,
      latestVideoName,
      latestVideoUpdatedAt,
    },
    envReady: {
      gemini: Boolean(process.env.GEMINI_API_KEY?.trim()),
      github: Boolean(githubToken),
      cronSecret: Boolean(cronSecret),
      fbPageToken: Boolean(process.env.FB_PAGE_TOKEN?.trim()),
      fbStoryReady: Boolean(process.env.FB_PAGE_TOKEN?.trim()),
      telegramAlerts: Boolean(
        process.env.TELEGRAM_BOT_TOKEN?.trim() && process.env.TELEGRAM_ADMIN_CHAT_ID?.trim()
      ),
      supabase: Boolean(supabaseEnv.url && supabaseEnv.serviceKey),
    },
    supabase,
    recentFailures,
    outbox: outboxSummary,
    retryHealth,
    alertSent,
    supabaseAlertSent,
  });
}
