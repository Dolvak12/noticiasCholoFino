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
}

export const SCRAPEATLAS_CUENCA_SOURCES: ScrapeAtlasSource[] = [
  {
    id: 'scrapeatlas-fb-cronicacuenca',
    platform: 'facebook',
    sourceName: 'CrónicaCuenca (ScrapeAtlas)',
    url: 'https://www.facebook.com/cronicacuenca',
  },
  {
    id: 'scrapeatlas-tt-cronicacuenca',
    platform: 'tiktok',
    sourceName: '@cronica_cuenca_ (ScrapeAtlas)',
    handle: 'cronica_cuenca_',
  },
  {
    id: 'scrapeatlas-fb-azuay24',
    platform: 'facebook',
    sourceName: 'Azuay 24/7 (ScrapeAtlas)',
    url: 'https://www.facebook.com/Azuay24',
  },
];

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
  lastStatus?: number;
  lastItems: RawNewsItem[];
}

export interface DiscoverScrapeAtlasOptions {
  nowMs?: number;
  ttlMs?: number;
  dailyMaxCalls?: number;
  allowNight?: boolean;
  apiKey?: string;
  baseUrl?: string;
  sources?: ScrapeAtlasSource[];
  fetchFn?: typeof fetch;
}

const DEFAULT_BASE_URL = 'https://api.scrapeatlas.com';
const DEFAULT_CACHE_TTL_MS = 45 * 60 * 1000;
const DEFAULT_DAILY_MAX_CALLS = 36;
const HARD_MAX_DAILY_CALLS = 200;
const COOLDOWN_MS = 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 12000;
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

function resolveCacheTtlMs(override?: number): number {
  if (typeof override === 'number' && Number.isFinite(override) && override >= 0) {
    return override;
  }
  const envVal = Number.parseInt(process.env.SCRAPEATLAS_CACHE_TTL_MS || '', 10);
  if (Number.isFinite(envVal) && envVal >= 0) return envVal;
  return DEFAULT_CACHE_TTL_MS;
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
      lastFetchedAtMs: Number.isFinite(parsed.lastFetchedAtMs) ? parsed.lastFetchedAtMs! : 0,
      lastStatus: typeof parsed.lastStatus === 'number' ? parsed.lastStatus : undefined,
      lastItems: Array.isArray(parsed.lastItems) ? parsed.lastItems : [],
    };
  } catch {
    return empty;
  }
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
 * - Caché 45 min, tope diario SCRAPEATLAS_DAILY_MAX_CALLS (default 36, máx 200).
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
  const ttlMs = resolveCacheTtlMs(options.ttlMs);
  const dailyMaxCalls = clampDailyMaxCalls(options.dailyMaxCalls ?? process.env.SCRAPEATLAS_DAILY_MAX_CALLS);
  const allowNight = options.allowNight ?? process.env.SCRAPEATLAS_ALLOW_NIGHT === 'true';
  const sources = options.sources ?? SCRAPEATLAS_CUENCA_SOURCES;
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

  const scored: Array<{ score: number; item: RawNewsItem }> = [];
  const seen = new Set<string>();
  let executedAnyCall = false;

  for (const source of sources) {
    if (state.callsToday >= dailyMaxCalls) {
      console.warn(`[ScrapeAtlas] Tope diario alcanzado (${state.callsToday}/${dailyMaxCalls}); deteniendo lote.`);
      break;
    }

    const endpoint = buildSourceEndpoint(baseUrl, source);
    if (!endpoint) continue;

    state.callsToday += 1;
    executedAnyCall = true;

    try {
      const res = await fetchFn(endpoint, {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        headers: {
          'x-api-key': apiKey,
          Accept: 'application/json',
        },
      });
      state.lastStatus = res.status;

      if (res.status === 401 || res.status === 402 || res.status === 403 || res.status === 429) {
        state.cooldownUntilMs = nowMs + COOLDOWN_MS;
        console.warn(`[ScrapeAtlas] ${source.id} HTTP ${res.status}; activando cooldown 60 min (fail-open).`);
        break;
      }

      if (!res.ok) {
        console.warn(`[ScrapeAtlas] ${source.id} HTTP ${res.status}; fail-open.`);
        continue;
      }

      const payload = (await res.json()) as unknown;
      const entries = extractScrapeAtlasEntries(payload, source);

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

        seen.add(key);
        scored.push({
          score: distilled.score,
          item: {
            sourceId: source.id,
            sourceName: source.sourceName,
            sourceType: isOfficialEcuadorDomain(entry.link) ? 'official' : 'verified-media',
            defaultCategory: 'actualidad',
            defaultZone: 'Cuenca',
            title: distilled.cleanTitle,
            link: entry.link,
            publishedAt: entry.publishedAt,
            rawSummary: distilled.cleanSummary,
            publisherLabel: `${source.sourceName} [${distilled.tier}]`,
            imageUrl: undefined,
          },
        });
      }
    } catch (err) {
      console.warn(`[ScrapeAtlas] ${source.id} omitido (${(err as Error).message}).`);
    }
  }

  const finalItems = scored
    .sort((a, b) => b.score - a.score)
    .map(({ item }) => item);

  if (executedAnyCall) {
    state.lastFetchedAtMs = nowMs;
    state.lastItems = finalItems;
    saveState(statePath, state);
  }

  return finalItems;
}
