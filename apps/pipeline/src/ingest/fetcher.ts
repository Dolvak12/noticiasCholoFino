import { BOT_USER_AGENT } from '../config/sources.js';
import { isUrlAllowedByRobots } from './robots.js';

const lastRequestByHost = new Map<string, number>();
const etagCache = new Map<string, { etag?: string; lastModified?: string; body: string }>();

const MIN_HOST_DELAY_MS = 1500;
const MAX_ETAG_CACHE_ENTRIES = 25;
const MAX_ETAG_CACHE_BODY_CHARS = 512_000;

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForHostRateLimit(host: string): Promise<void> {
  const last = lastRequestByHost.get(host) ?? 0;
  const elapsed = Date.now() - last;
  if (elapsed < MIN_HOST_DELAY_MS) {
    await sleep(MIN_HOST_DELAY_MS - elapsed);
  }
  lastRequestByHost.set(host, Date.now());
}

export interface FetchResult {
  url: string;
  status: number;
  body: string;
  fromCache: boolean;
}

/**
 * Cliente HTTP cortés y transparente:
 * - Verifica robots.txt
 * - Aplica rate limiting por host
 * - Soporta ETag / If-Modified-Since
 * - Reintentos con backoff ante fallos transitorios
 */
export async function politeFetch(url: string, maxRetries = 2): Promise<FetchResult> {
  const allowed = await isUrlAllowedByRobots(url);
  if (!allowed) {
    throw new Error(`Bloqueado por robots.txt: ${url}`);
  }

  const parsed = new URL(url);
  const cached = etagCache.get(url);

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    await waitForHostRateLimit(parsed.hostname);

    const headers: Record<string, string> = {
      'User-Agent': BOT_USER_AGENT,
      Accept: 'application/rss+xml, application/atom+xml, application/xml, application/json, text/xml, text/html;q=0.8',
      'Accept-Language': 'es-EC,es;q=0.9',
    };

    if (cached?.etag) headers['If-None-Match'] = cached.etag;
    if (cached?.lastModified) headers['If-Modified-Since'] = cached.lastModified;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);

    try {
      const res = await fetch(url, { headers, signal: controller.signal });

      if (res.status === 304 && cached) {
        return { url, status: 304, body: cached.body, fromCache: true };
      }

      if (!res.ok) {
        if (res.status >= 500 && attempt < maxRetries) {
          await sleep(1000 * (attempt + 1));
          continue;
        }
        throw new Error(`HTTP ${res.status} al consultar ${url}`);
      }

      const body = await res.text();
      const etag = res.headers.get('etag') ?? undefined;
      const lastModified = res.headers.get('last-modified') ?? undefined;
      if ((etag || lastModified) && body.length <= MAX_ETAG_CACHE_BODY_CHARS) {
        if (etagCache.size >= MAX_ETAG_CACHE_ENTRIES && !etagCache.has(url)) {
          const oldestKey = etagCache.keys().next().value;
          if (oldestKey !== undefined) etagCache.delete(oldestKey);
        }
        etagCache.set(url, { etag, lastModified, body });
      }

      return { url, status: res.status, body, fromCache: false };
    } catch (err) {
      if (attempt >= maxRetries) throw err;
      await sleep(1000 * (attempt + 1));
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error(`No se pudo obtener ${url}`);
}
