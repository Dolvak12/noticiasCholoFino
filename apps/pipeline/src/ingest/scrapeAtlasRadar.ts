import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { sanitizeText } from '@cholofino/shared';
import type { RawNewsItem } from './rssIngestor.js';
import { isOfficialEcuadorDomain } from './tavilyClient.js';
import { distillBreakingSignal } from './signalDistiller.js';

export type ScrapeAtlasPlatform = 'facebook' | 'tiktok';

export interface ScrapeAtlasSource {
  id: string;
  platform: ScrapeAtlasPlatform;
  sourceName: string;
  url?: string;
  handle?: string;
  slot?: 'core' | 'rotating';
  /** Dentro de la rotación, se consulta un barrido sí y uno no. */
  cadaDos?: boolean;
  crimeFocusOnly?: boolean;
  defaultZone?: 'Cuenca' | 'Azuay';
}

/**
 * Opción A — mismo presupuesto de 3 llamadas/barrido (12/día):
 * - 2 fijas (core): CrónicaCuenca + Azuay 24/7
 * - 1 rotativa por barrido: Troncal Live (Cañar) -> El Azuayo (Austro) -> Red Informativa Cuenca -> Azogues Unido (Cañar)
 * - Especialistas EC (Paute, Gualaceo y Cuenca) se intercala en esa rotativa: un barrido sí y uno no, sin gastar más
 * Todas enfocadas en crónica roja y emergencias graves (P0_CRIME_EMERGENCY) sin copiar imágenes de terceros.
 */
export const SCRAPEATLAS_CUENCA_SOURCES: ScrapeAtlasSource[] = [
  {
    id: 'scrapeatlas-fb-cronicacuenca',
    platform: 'facebook',
    sourceName: 'CrónicaCuenca (ScrapeAtlas)',
    url: 'https://www.facebook.com/cronicacuenca',
    slot: 'core',
    crimeFocusOnly: true,
    defaultZone: 'Cuenca',
  },
  {
    id: 'scrapeatlas-fb-azuay24',
    platform: 'facebook',
    sourceName: 'Azuay 24/7 (ScrapeAtlas)',
    url: 'https://www.facebook.com/Azuay24',
    slot: 'core',
    crimeFocusOnly: true,
    defaultZone: 'Cuenca',
  },
  {
    id: 'scrapeatlas-fb-especialistasec',
    platform: 'facebook',
    sourceName: 'Especialistas EC (ScrapeAtlas)',
    url: 'https://www.facebook.com/profile.php?id=100086181035933',
    slot: 'rotating',
    cadaDos: true,
    crimeFocusOnly: true,
    defaultZone: 'Azuay',
  },
  {
    id: 'scrapeatlas-fb-troncallive',
    platform: 'facebook',
    sourceName: 'Troncal Live · Cañar (ScrapeAtlas)',
    url: 'https://www.facebook.com/troncallive',
    slot: 'rotating',
    crimeFocusOnly: true,
    defaultZone: 'Azuay',
  },
  {
    id: 'scrapeatlas-fb-lavozdelaustro',
    platform: 'facebook',
    sourceName: 'El Azuayo · Austro (ScrapeAtlas)',
    url: 'https://www.facebook.com/LavozdelAustro',
    slot: 'rotating',
    crimeFocusOnly: true,
    defaultZone: 'Azuay',
  },
  {
    id: 'scrapeatlas-fb-redinformativacuenca',
    platform: 'facebook',
    sourceName: 'Red Informativa Cuenca (ScrapeAtlas)',
    url: 'https://www.facebook.com/RedInformativaCuenca',
    slot: 'rotating',
    crimeFocusOnly: true,
    defaultZone: 'Cuenca',
  },
  {
    id: 'scrapeatlas-fb-azoguesunido',
    platform: 'facebook',
    sourceName: 'Azogues Unido · Cañar (ScrapeAtlas)',
    url: 'https://www.facebook.com/azoguesunido',
    slot: 'rotating',
    crimeFocusOnly: true,
    defaultZone: 'Azuay',
  },
];

export function selectScrapeAtlasSweepSources(
  sources: ScrapeAtlasSource[],
  rotationCursor: number
): { selected: ScrapeAtlasSource[]; nextCursor: number; usedRotating: boolean } {
  const core = sources.filter((s) => s.slot !== 'rotating');
  const seguidas = sources.filter((s) => s.slot === 'rotating' && s.cadaDos);
  const resto = sources.filter((s) => s.slot === 'rotating' && !s.cadaDos);
  const rotating =
    seguidas.length > 0 && resto.length > 0
      ? resto.flatMap((s, i) => [seguidas[i % seguidas.length], s])
      : [...seguidas, ...resto];
  if (rotating.length === 0) {
    return { selected: core, nextCursor: 0, usedRotating: false };
  }
  const safeIdx = ((Math.floor(rotationCursor) % rotating.length) + rotating.length) % rotating.length;
  return {
    selected: [...core, rotating[safeIdx]],
    nextCursor: (safeIdx + 1) % rotating.length,
    usedRotating: true,
  };
}

export interface ScrapeAtlasRawEntry {
  title: string;
  summary: string;
  link: string;
  publishedAt: string;
}

export interface ScrapeAtlasStateFile {
  dateEc: string;
  callsToday: number;
  cooldownUntilMs: number;
  lastFetchedAtMs: number;
  rotationCursor?: number;
  lastStatus?: number;
  lastLatencyMs?: number;
  timeoutsToday?: number;
  lastError?: string;
  lastItems: RawNewsItem[];
}

export interface DiscoverScrapeAtlasOptions {
  nowMs?: number;
  ttlMs?: number;
  timeoutMs?: number;
  retryDelayMs?: number;
  dailyMaxCalls?: number;
  allowNight?: boolean;
  apiKey?: string;
  baseUrl?: string;
  sources?: ScrapeAtlasSource[];
  fetchFn?: typeof fetch;
}

const DEFAULT_BASE_URL = 'https://api.scrapeatlas.com';
const DEFAULT_CACHE_TTL_MS = 45 * 60 * 1000;
const AUTO_PACE_WINDOW_MS = 16 * 60 * 60 * 1000;
const DEFAULT_DAILY_MAX_CALLS = 36;
const HARD_MAX_DAILY_CALLS = 200;
const COOLDOWN_MS = 60 * 60 * 1000;
const DEFAULT_FETCH_TIMEOUT_MS = 28000;
const MIN_FETCH_TIMEOUT_MS = 5000;
const MAX_FETCH_TIMEOUT_MS = 60000;
const TRANSIENT_RETRY_DELAY_MS = 1200;
const ALL_FAILED_BACKOFF_MS = 15 * 60 * 1000;
const MAX_ENTRIES_PER_SOURCE = 15;
const ECUADOR_TZ = 'America/Guayaquil';

function getStatePath(repoRoot: string): string {
  return resolve(repoRoot, 'apps/pipeline/out/cache/scrapeatlas-state.json');
}

function getEcuadorDateKey(nowMs: number): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: ECUADOR_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(nowMs));
  const y = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const m = parts.find((p) => p.type === 'month')?.value ?? '01';
  const d = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${y}-${m}-${d}`;
}

function getEcuadorHour(nowMs: number): number {
  const raw = new Intl.DateTimeFormat('en-US', {
    timeZone: ECUADOR_TZ,
    hour: '2-digit',
    hour12: false,
  }).format(new Date(nowMs));
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return 12;
  return parsed === 24 ? 0 : parsed;
}

function isAllowedBaseUrl(baseUrl: string): boolean {
  try {
    const parsed = new URL(baseUrl);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function clampDailyMaxCalls(raw: number | string | undefined): number {
  const parsed =
    typeof raw === 'number'
      ? raw
      : raw !== undefined && raw.trim() !== ''
        ? Number.parseInt(raw, 10)
        : DEFAULT_DAILY_MAX_CALLS;
  if (!Number.isFinite(parsed)) return DEFAULT_DAILY_MAX_CALLS;
  return Math.max(0, Math.min(HARD_MAX_DAILY_CALLS, Math.floor(parsed)));
}

export function resolveEffectiveCacheTtlMs(options: {
  override?: number;
  dailyMaxCalls?: number;
  sweepSize?: number;
} = {}): number {
  if (typeof options.override === 'number' && Number.isFinite(options.override) && options.override >= 0) {
    return options.override;
  }
  const envVal = Number.parseInt(process.env.SCRAPEATLAS_CACHE_TTL_MS || '', 10);
  if (Number.isFinite(envVal) && envVal >= 0) return envVal;

  const dailyMax = Math.max(0, Math.floor(options.dailyMaxCalls ?? DEFAULT_DAILY_MAX_CALLS));
  const sweepSize = Math.max(1, Math.floor(options.sweepSize ?? 1));
  const sweepsPerDay = Math.floor(dailyMax / sweepSize);
  if (sweepsPerDay >= 2) {
    return Math.max(DEFAULT_CACHE_TTL_MS, Math.floor(AUTO_PACE_WINDOW_MS / sweepsPerDay));
  }
  return DEFAULT_CACHE_TTL_MS;
}

export function resolveFetchTimeoutMs(override?: number): number {
  const raw =
    typeof override === 'number' && Number.isFinite(override)
      ? override
      : Number.parseInt(process.env.SCRAPEATLAS_FETCH_TIMEOUT_MS || '', 10);
  if (!Number.isFinite(raw)) return DEFAULT_FETCH_TIMEOUT_MS;
  return Math.max(MIN_FETCH_TIMEOUT_MS, Math.min(MAX_FETCH_TIMEOUT_MS, Math.floor(raw)));
}

function normalizeUrlKey(raw: string): string {
  return raw.trim().replace(/\/+$/, '').toLowerCase();
}

function pickFirstString(record: Record<string, unknown>, keys: string[]): string {
  for (const k of keys) {
    const val = record[k];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  return '';
}

function parseTimestampToIso(record: Record<string, unknown>): string {
  const candidateKeys = [
    'publishedAt',
    'published_at',
    'createdAt',
    'created_at',
    'createdTime',
    'createTime',
    'create_time',
    'timestamp',
    'time',
    'date',
    'takenAt',
    'taken_at',
  ];

  for (const key of candidateKeys) {
    const val = record[key];
    if (val === undefined || val === null || val === '') continue;

    if (typeof val === 'number' && Number.isFinite(val)) {
      const ms = val < 1e12 ? val * 1000 : val;
      const d = new Date(ms);
      if (Number.isFinite(d.getTime())) return d.toISOString();
    }

    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (/^\d{10,13}$/.test(trimmed)) {
        const num = Number(trimmed);
        const ms = num < 1e12 ? num * 1000 : num;
        const d = new Date(ms);
        if (Number.isFinite(d.getTime())) return d.toISOString();
      }
      const parsedMs = Date.parse(trimmed);
      if (Number.isFinite(parsedMs)) {
        return new Date(parsedMs).toISOString();
      }
    }
  }

  return '';
}

function deriveHeadline(explicitTitle: string, bodyText: string): string {
  const cleanTitle = sanitizeText(explicitTitle.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
  if (cleanTitle.length >= 18) return cleanTitle.slice(0, 180);

  const cleanBody = sanitizeText(bodyText.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
  if (!cleanBody) return cleanTitle.slice(0, 180);

  const firstLine = cleanBody.split(/\r?\n/)[0]?.trim() || cleanBody;
  const firstSentence = firstLine.split(/(?<=[.!?])\s+/)[0]?.trim() || firstLine;
  const chosen = firstSentence.length >= 18 ? firstSentence : cleanBody;
  return chosen.slice(0, 180);
}

/**
 * Extrae publicaciones de respuestas JSON heterogéneas de ScrapeAtlas
 * (Facebook profile/posts y TikTok profile/videos).
 */
export function extractScrapeAtlasEntries(
  payload: unknown,
  source: ScrapeAtlasSource
): ScrapeAtlasRawEntry[] {
  let rawList: unknown[] = [];

  if (Array.isArray(payload)) {
    rawList = payload;
  } else if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    const data = obj.data && typeof obj.data === 'object' ? (obj.data as Record<string, unknown>) : undefined;

    if (data && Array.isArray(data.posts)) rawList = data.posts;
    else if (data && Array.isArray(data.videos)) rawList = data.videos;
    else if (data && Array.isArray(data.items)) rawList = data.items;
    else if (Array.isArray(obj.posts)) rawList = obj.posts;
    else if (Array.isArray(obj.videos)) rawList = obj.videos;
    else if (Array.isArray(obj.items)) rawList = obj.items;
    else if (Array.isArray(obj.data)) rawList = obj.data;
  }

  const results: ScrapeAtlasRawEntry[] = [];
  for (const rawItem of rawList.slice(0, MAX_ENTRIES_PER_SOURCE)) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const rec = rawItem as Record<string, unknown>;

    const bodyText = pickFirstString(rec, ['text', 'message', 'caption', 'description', 'title']);
    const explicitTitle = pickFirstString(rec, ['title']);
    if (!bodyText && !explicitTitle) continue;

    let link = pickFirstString(rec, [
      'url',
      'permalink',
      'postUrl',
      'post_url',
      'shareUrl',
      'share_url',
      'videoUrl',
      'video_url',
      'link',
    ]);

    if (!link && source.platform === 'tiktok' && source.handle) {
      const id = rec.id ?? rec.videoId ?? rec.aweme_id;
      if (typeof id === 'string' || typeof id === 'number') {
        const cleanHandle = source.handle.replace(/^@+/, '');
        link = `https://www.tiktok.com/@${cleanHandle}/video/${String(id).trim()}`;
      }
    }

    if (!link || !/^https?:\/\//i.test(link)) continue;

    const publishedAt = parseTimestampToIso(rec);
    const title = deriveHeadline(explicitTitle, bodyText);
    const summary = sanitizeText((bodyText || explicitTitle).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, 1400);

    if (!title || !summary) continue;

    results.push({ title, summary, link: link.trim(), publishedAt });
  }

  return results;
}

function buildSourceEndpoint(baseUrl: string, source: ScrapeAtlasSource): string | null {
  if (source.platform === 'facebook' && source.url) {
    return `${baseUrl}/v1/facebook/profile/posts?url=${encodeURIComponent(source.url)}&format=camelCase`;
  }
  if (source.platform === 'tiktok' && source.handle) {
    const cleanHandle = source.handle.replace(/^@+/, '');
    return `${baseUrl}/v1/tiktok/profile/videos?handle=${encodeURIComponent(cleanHandle)}`;
  }
  return null;
}

function loadState(statePath: string, todayEc: string): ScrapeAtlasStateFile {
  const empty: ScrapeAtlasStateFile = {
    dateEc: todayEc,
    callsToday: 0,
    cooldownUntilMs: 0,
    lastFetchedAtMs: 0,
    rotationCursor: 0,
    timeoutsToday: 0,
    lastItems: [],
  };
  if (!existsSync(statePath)) return empty;
  try {
    const parsed = JSON.parse(readFileSync(statePath, 'utf-8')) as Partial<ScrapeAtlasStateFile>;
    const sameDay = parsed.dateEc === todayEc;
    return {
      dateEc: todayEc,
      callsToday: sameDay && Number.isFinite(parsed.callsToday) ? Math.max(0, Math.floor(parsed.callsToday!)) : 0,
      cooldownUntilMs: Number.isFinite(parsed.cooldownUntilMs) ? parsed.cooldownUntilMs! : 0,
      lastFetchedAtMs: sameDay && Number.isFinite(parsed.lastFetchedAtMs) ? parsed.lastFetchedAtMs! : 0,
      rotationCursor:
        typeof parsed.rotationCursor === 'number' && Number.isFinite(parsed.rotationCursor)
          ? Math.max(0, Math.floor(parsed.rotationCursor))
          : 0,
      lastStatus: typeof parsed.lastStatus === 'number' ? parsed.lastStatus : undefined,
      lastLatencyMs: typeof parsed.lastLatencyMs === 'number' ? parsed.lastLatencyMs : undefined,
      timeoutsToday: sameDay && Number.isFinite(parsed.timeoutsToday) ? Math.max(0, Math.floor(parsed.timeoutsToday!)) : 0,
      lastError: typeof parsed.lastError === 'string' ? parsed.lastError : undefined,
      lastItems: sameDay && Array.isArray(parsed.lastItems) ? parsed.lastItems : [],
    };
  } catch {
    return empty;
  }
}

interface SourceFetchResult {
  source: ScrapeAtlasSource;
  status?: number;
  payload?: unknown;
  latencyMs: number;
  timedOut: boolean;
  quotaOrAuthBlocked: boolean;
  billedCall: boolean;
  errorMessage?: string;
}

function isTimeoutError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = 'name' in err ? String((err as { name?: unknown }).name || '') : '';
  const msg = 'message' in err ? String((err as { message?: unknown }).message || '') : '';
  return name === 'TimeoutError' || name === 'AbortError' || /timeout|aborted/i.test(msg);
}

function delayMs(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Consulta una fuente con política de reintento segura para créditos:
 * - Reintenta 1 vez SOLO ante HTTP 502/503/504 explícitos (llamadas fallidas son gratis en ScrapeAtlas).
 * - NUNCA reintenta ante timeout/aborto del cliente (riesgo de doble cobro si upstream sí terminó)
 *   ni ante HTTP 401/402/403/429.
 */
async function fetchSourceWithSafeRetry(
  source: ScrapeAtlasSource,
  endpoint: string,
  apiKey: string,
  timeoutMs: number,
  retryDelayMs: number,
  fetchFn: typeof fetch
): Promise<SourceFetchResult> {
  const startedAt = Date.now();
  const maxAttempts = 2;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const res = await fetchFn(endpoint, {
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          'x-api-key': apiKey,
          Accept: 'application/json',
        },
      });
      const latencyMs = Date.now() - startedAt;

      if (res.status === 401 || res.status === 402 || res.status === 403 || res.status === 429) {
        console.warn(`[ScrapeAtlas] ${source.id} HTTP ${res.status}; activando cooldown 60 min (fail-open).`);
        return {
          source,
          status: res.status,
          latencyMs,
          timedOut: false,
          quotaOrAuthBlocked: true,
          billedCall: false,
          errorMessage: `HTTP ${res.status}`,
        };
      }

      if ((res.status === 502 || res.status === 503 || res.status === 504) && attempt < maxAttempts) {
        console.warn(`[ScrapeAtlas] ${source.id} HTTP ${res.status} (transitorio); reintentando 1 vez...`);
        await delayMs(retryDelayMs);
        continue;
      }

      if (!res.ok) {
        console.warn(`[ScrapeAtlas] ${source.id} HTTP ${res.status}; fail-open.`);
        return {
          source,
          status: res.status,
          latencyMs,
          timedOut: false,
          quotaOrAuthBlocked: false,
          billedCall: false,
          errorMessage: `HTTP ${res.status}`,
        };
      }

      const payload = (await res.json()) as unknown;
      return {
        source,
        status: res.status,
        payload,
        latencyMs,
        timedOut: false,
        quotaOrAuthBlocked: false,
        billedCall: true,
      };
    } catch (err) {
      const latencyMs = Date.now() - startedAt;
      const timedOut = isTimeoutError(err);
      const message = err instanceof Error ? err.message : String(err);
      console.warn(
        `[ScrapeAtlas] ${source.id} omitido (${timedOut ? `timeout tras ${latencyMs}ms, sin reintento` : message}).`
      );
      return {
        source,
        latencyMs,
        timedOut,
        quotaOrAuthBlocked: false,
        billedCall: timedOut,
        errorMessage: message,
      };
    }
  }

  return {
    source,
    latencyMs: Date.now() - startedAt,
    timedOut: false,
    quotaOrAuthBlocked: false,
    billedCall: false,
    errorMessage: 'reintentos agotados',
  };
}

function saveState(statePath: string, state: ScrapeAtlasStateFile): void {
  try {
    mkdirSync(dirname(statePath), { recursive: true });
    writeFileSync(statePath, JSON.stringify(state, null, 2) + '\n', 'utf-8');
  } catch {
    // Continuar sin persistencia si hay error de disco
  }
}

/**
 * Radar social ScrapeAtlas estrictamente presupuestado y fail-open.
 * - Sin SCRAPEATLAS_API_KEY: devuelve [] con 0 llamadas.
 * - Ventana diurna Ecuador (06:00–22:59 America/Guayaquil) salvo SCRAPEATLAS_ALLOW_NIGHT=true.
 * - Timeout default 28 s (SCRAPEATLAS_FETCH_TIMEOUT_MS, rango 5–60 s) y reintento único solo en HTTP 502/503/504.
 * - Ejecución canary-first + resto en paralelo dentro del tope diario SCRAPEATLAS_DAILY_MAX_CALLS (default 36, máx 200).
 * - Cooldown 60 min ante HTTP 401/402/403/429.
 * - Pasa cada entrada por distillBreakingSignal y fuerza imageUrl: undefined.
 */
export async function discoverScrapeAtlasNews(
  repoRoot: string,
  options: DiscoverScrapeAtlasOptions = {}
): Promise<RawNewsItem[]> {
  const apiKey = (options.apiKey ?? process.env.SCRAPEATLAS_API_KEY ?? '').trim();
  if (!apiKey) return [];

  const baseUrlRaw = (options.baseUrl ?? process.env.SCRAPEATLAS_BASE_URL ?? DEFAULT_BASE_URL).trim();
  const baseUrl = baseUrlRaw.replace(/\/+$/, '');
  if (!isAllowedBaseUrl(baseUrl)) return [];

  const nowMs = options.nowMs ?? Date.now();
  const dailyMaxCalls = clampDailyMaxCalls(options.dailyMaxCalls ?? process.env.SCRAPEATLAS_DAILY_MAX_CALLS);
  const sources = options.sources ?? SCRAPEATLAS_CUENCA_SOURCES;
  const sweepSize = Math.max(1, selectScrapeAtlasSweepSources(sources, 0).selected.length);
  const ttlMs = resolveEffectiveCacheTtlMs({ override: options.ttlMs, dailyMaxCalls, sweepSize });
  const timeoutMs = resolveFetchTimeoutMs(options.timeoutMs);
  const retryDelayMs =
    typeof options.retryDelayMs === 'number' && Number.isFinite(options.retryDelayMs) && options.retryDelayMs >= 0
      ? options.retryDelayMs
      : TRANSIENT_RETRY_DELAY_MS;
  const allowNight = options.allowNight ?? process.env.SCRAPEATLAS_ALLOW_NIGHT === 'true';
  const fetchFn = options.fetchFn ?? fetch;

  const todayEc = getEcuadorDateKey(nowMs);
  const statePath = getStatePath(repoRoot);
  const state = loadState(statePath, todayEc);

  if (state.cooldownUntilMs > nowMs) {
    console.warn('[ScrapeAtlas] Cooldown activo; omitiendo llamadas.');
    return [];
  }

  if (!allowNight) {
    const hourEc = getEcuadorHour(nowMs);
    if (hourEc < 6 || hourEc >= 23) {
      return [];
    }
  }

  if (state.lastFetchedAtMs > 0 && nowMs - state.lastFetchedAtMs < ttlMs) {
    return state.lastItems;
  }

  if (state.callsToday >= dailyMaxCalls) {
    console.warn(`[ScrapeAtlas] Tope diario alcanzado (${state.callsToday}/${dailyMaxCalls}).`);
    return [];
  }

  const remainingBudget = Math.max(0, dailyMaxCalls - state.callsToday);
  const { selected: sweepSources, nextCursor, usedRotating } = selectScrapeAtlasSweepSources(
    sources,
    state.rotationCursor ?? 0
  );
  const candidates = sweepSources
    .map((source) => ({ source, endpoint: buildSourceEndpoint(baseUrl, source) }))
    .filter((entry): entry is { source: ScrapeAtlasSource; endpoint: string } => Boolean(entry.endpoint));
  const batch = candidates.slice(0, remainingBudget);
  if (batch.length === 0) return [];
  if (batch.length < candidates.length) {
    console.warn(
      `[ScrapeAtlas] Tope diario limita lote a ${batch.length}/${candidates.length} fuentes (${state.callsToday}/${dailyMaxCalls}).`
    );
  }
  const rotatingIncludedInBatch = usedRotating && batch.some((b) => b.source.slot === 'rotating');

  // Canary-first: valida la primera fuente antes de paralelizar el resto.
  const canaryResult = await fetchSourceWithSafeRetry(
    batch[0].source,
    batch[0].endpoint,
    apiKey,
    timeoutMs,
    retryDelayMs,
    fetchFn
  );

  const results: SourceFetchResult[] = [canaryResult];
  let quotaOrAuthBlocked = canaryResult.quotaOrAuthBlocked;

  if (!quotaOrAuthBlocked && batch.length > 1) {
    const restResults = await Promise.all(
      batch
        .slice(1)
        .map((entry) =>
          fetchSourceWithSafeRetry(entry.source, entry.endpoint, apiKey, timeoutMs, retryDelayMs, fetchFn)
        )
    );
    results.push(...restResults);
    quotaOrAuthBlocked = restResults.some((r) => r.quotaOrAuthBlocked);
  }

  const scored: Array<{ score: number; item: RawNewsItem }> = [];
  const seen = new Set<string>();
  let succeededCount = 0;
  let maxLatencyMs = 0;
  let rawEntriesTotal = 0;

  for (const res of results) {
    maxLatencyMs = Math.max(maxLatencyMs, res.latencyMs);
    if (res.status !== undefined) state.lastStatus = res.status;
    if (res.billedCall) state.callsToday += 1;
    if (res.timedOut) state.timeoutsToday = (state.timeoutsToday ?? 0) + 1;
    if (res.errorMessage) state.lastError = `${res.source.id}: ${res.errorMessage}`;

    if (res.payload === undefined) continue;
    succeededCount += 1;

    const entries = extractScrapeAtlasEntries(res.payload, res.source);
    rawEntriesTotal += entries.length;
    for (const entry of entries) {
      const key = normalizeUrlKey(entry.link);
      if (seen.has(key)) continue;

      const distilled = distillBreakingSignal({
        title: entry.title,
        summary: entry.summary,
        link: entry.link,
        publishedAt: entry.publishedAt,
        origin: 'rsshub-social',
        nowMs,
      });
      if (!distilled.accepted) continue;
      if (res.source.crimeFocusOnly && distilled.tier !== 'P0_CRIME_EMERGENCY') continue;

      seen.add(key);
      scored.push({
        score: distilled.score,
        item: {
          sourceId: res.source.id,
          sourceName: res.source.sourceName,
          sourceType: isOfficialEcuadorDomain(entry.link) ? 'official' : 'verified-media',
          defaultCategory: 'actualidad',
          defaultZone: res.source.defaultZone ?? 'Cuenca',
          title: distilled.cleanTitle,
          link: entry.link,
          publishedAt: entry.publishedAt,
          rawSummary: distilled.cleanSummary,
          publisherLabel: `${res.source.sourceName} [${distilled.tier}]`,
          imageUrl: undefined,
        },
      });
    }
  }

  state.lastLatencyMs = maxLatencyMs;

  if (quotaOrAuthBlocked) {
    state.cooldownUntilMs = nowMs + COOLDOWN_MS;
  } else if (rotatingIncludedInBatch) {
    state.rotationCursor = nextCursor;
  }

  const finalItems = scored
    .sort((a, b) => b.score - a.score)
    .map(({ item }) => item);

  if (succeededCount > 0) {
    state.lastError = undefined;
    state.lastFetchedAtMs = nowMs;
    state.lastItems = finalItems;
  } else if (!quotaOrAuthBlocked) {
    // Backoff corto (15 min) tras fallo total para recuperar sin martillar ni esperar 45 min.
    state.lastFetchedAtMs = Math.max(0, nowMs - ttlMs + ALL_FAILED_BACKOFF_MS);
    if (state.lastFetchedAtMs > 0 && nowMs - state.lastFetchedAtMs > 2 * ttlMs) {
      state.lastItems = [];
    }
  } else {
    state.lastFetchedAtMs = nowMs;
    state.lastItems = [];
  }

  console.log(
    `[ScrapeAtlas] barrido: fuentes=${results.map((r) => r.source.id.replace('scrapeatlas-fb-', '')).join(',')} ok=${succeededCount}/${results.length} raw=${rawEntriesTotal} aceptados=${finalItems.length} calls=${state.callsToday}/${dailyMaxCalls} ttl=${Math.round(ttlMs / 60000)}m maxMs=${maxLatencyMs}`
  );
  saveState(statePath, state);
  return succeededCount > 0 ? finalItems : [];
}
