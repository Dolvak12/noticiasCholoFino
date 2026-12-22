import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { XMLParser } from 'fast-xml-parser';
import { sanitizeText } from '@cholofino/shared';
import type { RawNewsItem } from './rssIngestor.js';
import { isOfficialEcuadorDomain } from './tavilyClient.js';
import {
  distillBreakingSignal,
  extractNewLinesFromHtmlDiff,
  type DistilledSignalOrigin,
} from './signalDistiller.js';

export interface RsshubDistilledRoute {
  id: string;
  path: string;
  sourceName: string;
  origin: Extract<DistilledSignalOrigin, 'rsshub-social' | 'rsshub-telegram'>;
  stripImages: boolean;
}

export const DISTILLED_RSSHUB_ROUTES: RsshubDistilledRoute[] = [
  {
    id: 'rsshub-fb-cronicacuenca',
    path: '/facebook/page/cronicacuenca',
    sourceName: 'CrónicaCuenca (RSSHub)',
    origin: 'rsshub-social',
    stripImages: true,
  },
  {
    id: 'rsshub-fb-azuay24',
    path: '/facebook/page/Azuay24',
    sourceName: 'Azuay 24/7 (RSSHub)',
    origin: 'rsshub-social',
    stripImages: true,
  },
  {
    id: 'rsshub-fb-guardiaciudadana',
    path: '/facebook/page/GuardiaCiudadanaCuenca',
    sourceName: 'Guardia Ciudadana Cuenca (RSSHub)',
    origin: 'rsshub-social',
    stripImages: true,
  },
  {
    id: 'rsshub-fb-bomberoscuenca',
    path: '/facebook/page/BomberosCuenca',
    sourceName: 'Bomberos Cuenca (RSSHub)',
    origin: 'rsshub-social',
    stripImages: true,
  },
  {
    id: 'rsshub-tt-cronicacuenca',
    path: '/tiktok/user/@cronica_cuenca_',
    sourceName: '@cronica_cuenca_ (RSSHub)',
    origin: 'rsshub-social',
    stripImages: true,
  },
  {
    id: 'rsshub-tt-cuenca360',
    path: '/tiktok/user/@cuenca360ec',
    sourceName: 'Cuenca 360 (RSSHub)',
    origin: 'rsshub-social',
    stripImages: true,
  },
  {
    id: 'rsshub-tg-primicias',
    path: '/telegram/channel/PrimiciasEC',
    sourceName: 'Primicias Ecuador (Telegram/RSSHub)',
    origin: 'rsshub-telegram',
    stripImages: true,
  },
  {
    id: 'rsshub-tg-alertaecuador',
    path: '/telegram/channel/AlertaEcuador',
    sourceName: 'Alerta Ecuador (Telegram/RSSHub)',
    origin: 'rsshub-telegram',
    stripImages: true,
  },
];

interface ScoredRawNewsItem {
  item: RawNewsItem;
  distilledScore: number;
}

interface SidecarCacheFile {
  fetchedAt: string;
  items: RawNewsItem[];
}

const DEFAULT_CACHE_TTL_MS = 15 * 60 * 1000;
const FETCH_TIMEOUT_MS = 8000;
const MAX_CHANGEDETECTION_WATCHES = 12;

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  trimValues: true,
  processEntities: {
    enabled: true,
    maxTotalExpansions: 3000,
  },
});

function toArray<T>(val: T | T[] | undefined | null): T[] {
  if (!val) return [];
  return Array.isArray(val) ? val : [val];
}

function normalizeUrlKey(raw: string): string {
  return raw.trim().replace(/\/+$/, '').toLowerCase();
}

function extractXmlText(val: unknown): string {
  if (!val) return '';
  if (typeof val === 'string') return sanitizeText(val.replace(/<[^>]+>/g, ' '));
  if (typeof val === 'object' && '#text' in val) {
    return sanitizeText(String((val as { '#text': unknown })['#text'] || '').replace(/<[^>]+>/g, ' '));
  }
  return sanitizeText(String(val));
}

function getCachePath(repoRoot: string): string {
  return resolve(repoRoot, 'apps/pipeline/out/sidecar-radar-cache.json');
}

function isAllowedSidecarBaseUrl(baseUrl: string): boolean {
  try {
    const parsed = new URL(baseUrl);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Consulta rutas públicas de un sidecar RSSHub interno y destila cada ítem
 * antes de devolverlo (sin cookies de Facebook, sin imágenes de redes y fail-open).
 */
export async function fetchDistilledRsshubItems(
  baseUrl: string,
  options: { nowMs?: number; routes?: RsshubDistilledRoute[] } = {}
): Promise<ScoredRawNewsItem[]> {
  const cleanBase = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!cleanBase || !isAllowedSidecarBaseUrl(cleanBase)) return [];

  const nowMs = options.nowMs ?? Date.now();
  const routes = options.routes ?? DISTILLED_RSSHUB_ROUTES;
  const collected: ScoredRawNewsItem[] = [];
  const seen = new Set<string>();

  for (const route of routes) {
    const feedUrl = `${cleanBase}${route.path}`;
    try {
      const res = await fetch(feedUrl, {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        headers: {
          Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml',
        },
      });
      if (!res.ok) {
        console.warn(`[Sidecar RSSHub] ${route.id} HTTP ${res.status}; fail-open.`);
        continue;
      }

      const xml = await res.text();
      const doc = xmlParser.parse(xml) as Record<string, any>;
      const rssEntries = toArray(doc?.rss?.channel?.item);
      const atomEntries = rssEntries.length === 0 ? toArray(doc?.feed?.entry) : [];
      const entries = rssEntries.length > 0 ? rssEntries : atomEntries;

      for (const entry of entries.slice(0, 10)) {
        const title = extractXmlText(entry.title);
        const linkRaw =
          rssEntries.length > 0
            ? extractXmlText(entry.link)
            : (() => {
                const lObj = toArray(entry.link).find(
                  (l: any) => !l?.['@_rel'] || l['@_rel'] === 'alternate'
                );
                return typeof lObj === 'string' ? lObj : String(lObj?.['@_href'] || '');
              })();
        const link = linkRaw.trim();
        if (!title || !link || !/^https?:\/\//i.test(link)) continue;

        const key = normalizeUrlKey(link);
        if (seen.has(key)) continue;

        const rawSummary =
          extractXmlText(entry.description || entry['content:encoded'] || entry.summary || entry.content) ||
          title;
        const pubDateRaw = entry.pubDate || entry.updated || entry.published;
        const pubMs = pubDateRaw ? Date.parse(String(pubDateRaw)) : NaN;
        const publishedAt = Number.isFinite(pubMs) ? new Date(pubMs).toISOString() : '';

        const distilled = distillBreakingSignal({
          title,
          summary: rawSummary,
          link,
          publishedAt,
          origin: route.origin,
          nowMs,
        });
        if (!distilled.accepted) continue;

        seen.add(key);
        collected.push({
          distilledScore: distilled.score,
          item: {
            sourceId: route.id,
            sourceName: route.sourceName,
            sourceType: isOfficialEcuadorDomain(link) ? 'official' : 'verified-media',
            defaultCategory: 'actualidad',
            defaultZone: 'Cuenca',
            title: distilled.cleanTitle,
            link,
            publishedAt,
            rawSummary: distilled.cleanSummary,
            publisherLabel: `${route.sourceName} [${distilled.tier}]`,
            imageUrl: undefined,
          },
        });
      }
    } catch (err) {
      console.warn(`[Sidecar RSSHub] ${route.id} omitido (${(err as Error).message}).`);
    }
  }

  return collected;
}

/**
 * Consulta cambios recientes (<24h) en un sidecar changedetection.io interno,
 * extrae solo líneas nuevas del diff y las destila antes de ingresar al pipeline.
 */
export async function fetchDistilledChangedetectionItems(
  baseUrl: string,
  apiKey?: string,
  options: { nowMs?: number } = {}
): Promise<ScoredRawNewsItem[]> {
  const cleanBase = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!cleanBase || !isAllowedSidecarBaseUrl(cleanBase)) return [];

  const nowMs = options.nowMs ?? Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (apiKey && apiKey.trim()) headers['x-api-key'] = apiKey.trim();

  try {
    const res = await fetch(`${cleanBase}/api/v1/watch`, {
      headers,
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) {
      console.warn(`[Sidecar Changedetection] /api/v1/watch HTTP ${res.status}; fail-open.`);
      return [];
    }

    const watchesMap = (await res.json()) as Record<
      string,
      { url?: string; title?: string; last_changed?: number }
    >;
    const changed = Object.entries(watchesMap || {})
      .filter(([, w]) => {
        const lc = Number(w?.last_changed || 0);
        return Boolean(w?.url) && Number.isFinite(lc) && lc > 0 && nowSec - lc <= 86400;
      })
      .sort((a, b) => Number(b[1].last_changed || 0) - Number(a[1].last_changed || 0))
      .slice(0, MAX_CHANGEDETECTION_WATCHES);

    const collected: ScoredRawNewsItem[] = [];
    for (const [uuid, watch] of changed) {
      try {
        const histRes = await fetch(`${cleanBase}/api/v1/watch/${encodeURIComponent(uuid)}/history`, {
          headers,
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        });
        if (!histRes.ok) continue;

        const histObj = (await histRes.json()) as Record<string, string>;
        const timestamps = Object.keys(histObj || {}).sort((a, b) => Number(a) - Number(b));
        if (timestamps.length === 0) continue;

        const latestTs = timestamps[timestamps.length - 1]!;
        const prevTs = timestamps.length >= 2 ? timestamps[timestamps.length - 2] : undefined;

        const latestSnapRes = await fetch(
          `${cleanBase}/api/v1/watch/${encodeURIComponent(uuid)}/history/${encodeURIComponent(latestTs)}`,
          { headers, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }
        );
        if (!latestSnapRes.ok) continue;
        const latestText = await latestSnapRes.text();

        let prevText: string | undefined;
        if (prevTs) {
          const prevSnapRes = await fetch(
            `${cleanBase}/api/v1/watch/${encodeURIComponent(uuid)}/history/${encodeURIComponent(prevTs)}`,
            { headers, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }
          );
          if (prevSnapRes.ok) prevText = await prevSnapRes.text();
        }

        const newLines = extractNewLinesFromHtmlDiff(latestText, prevText);
        if (newLines.length === 0) continue;

        const watchUrl = String(watch.url || '').trim();
        const watchTitle = sanitizeText(String(watch.title || 'Monitor institucional Cuenca'));
        const headline = newLines[0]!;
        const summary = newLines.join(' · ');
        const publishedAt = new Date(Number(watch.last_changed) * 1000).toISOString();

        const distilled = distillBreakingSignal({
          title: headline,
          summary,
          link: watchUrl,
          publishedAt,
          origin: 'changedetection',
          nowMs,
        });
        if (!distilled.accepted) continue;

        collected.push({
          distilledScore: distilled.score,
          item: {
            sourceId: 'changedetection-cuenca',
            sourceName: watchTitle,
            sourceType: isOfficialEcuadorDomain(watchUrl) ? 'official' : 'verified-media',
            defaultCategory: 'actualidad',
            defaultZone: 'Cuenca',
            title: distilled.cleanTitle,
            link: `${watchUrl}${watchUrl.includes('#') ? '' : `#cd-${latestTs}`}`,
            publishedAt,
            rawSummary: distilled.cleanSummary,
            publisherLabel: `${watchTitle} (Changedetection [${distilled.tier}])`,
            imageUrl: undefined,
          },
        });
      } catch (err) {
        console.warn(`[Sidecar Changedetection] Watch ${uuid} omitido (${(err as Error).message}).`);
      }
    }
    return collected;
  } catch (err) {
    console.warn(`[Sidecar Changedetection] Error general (${(err as Error).message}).`);
    return [];
  }
}

/**
 * Orquesta RSSHub + changedetection.io con caché de 15 min y salida fail-open.
 * Si ninguna variable está configurada, devuelve [] sin overhead.
 */
export async function discoverDistilledSidecarNews(
  repoRoot: string,
  options: { ttlMs?: number; nowMs?: number } = {}
): Promise<RawNewsItem[]> {
  const rsshubBase = (process.env.RSSHUB_BASE_URL || '').trim();
  const cdBase = (process.env.CHANGEDETECTION_BASE_URL || '').trim();
  const cdApiKey = (process.env.CHANGEDETECTION_API_KEY || '').trim() || undefined;
  if (!rsshubBase && !cdBase) return [];

  const nowMs = options.nowMs ?? Date.now();
  const ttlMs = options.ttlMs ?? DEFAULT_CACHE_TTL_MS;
  const cachePath = getCachePath(repoRoot);

  if (existsSync(cachePath)) {
    try {
      const cached = JSON.parse(readFileSync(cachePath, 'utf-8')) as Partial<SidecarCacheFile>;
      const fetchedMs = Date.parse(String(cached.fetchedAt || ''));
      if (
        Number.isFinite(fetchedMs) &&
        nowMs - fetchedMs < ttlMs &&
        Array.isArray(cached.items)
      ) {
        return cached.items;
      }
    } catch {
      // Ignorar caché corrupto
    }
  }

  const [rsshubResults, cdResults] = await Promise.all([
    fetchDistilledRsshubItems(rsshubBase, { nowMs }),
    fetchDistilledChangedetectionItems(cdBase, cdApiKey, { nowMs }),
  ]);

  const seen = new Set<string>();
  const combined = [...rsshubResults, ...cdResults]
    .sort((a, b) => b.distilledScore - a.distilledScore)
    .filter(({ item }) => {
      const k = normalizeUrlKey(item.link);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .map(({ item }) => item);

  try {
    mkdirSync(dirname(cachePath), { recursive: true });
    writeFileSync(
      cachePath,
      JSON.stringify(
        { fetchedAt: new Date(nowMs).toISOString(), items: combined } satisfies SidecarCacheFile,
        null,
        2
      ) + '\n',
      'utf-8'
    );
  } catch {
    // Continuar sin caché
  }

  return combined;
}
