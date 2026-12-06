import { XMLParser } from 'fast-xml-parser';
import { sanitizeText } from '@cholofino/shared';
import { BOT_USER_AGENT } from '../config/sources.js';

export interface GoogleNewsHit {
  title: string;
  link: string;
  sourceName: string;
  publishedAt: string;
  snippet?: string;
}

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  trimValues: true,
});

/**
 * Strips aggregator suffixes like "on MSN", "en MSN", "via Yahoo News", etc. from source names.
 */
export function cleanSourceAttribution(raw: string): string {
  const cleaned = sanitizeText(raw)
    .replace(
      /\s+(?:on|en|v[ií]a)\s+(?:MSN|Yahoo(?:\s+News)?|Google\s+News|Flipboard|Bing\s+News)\b.*$/i,
      ''
    )
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned;
}

function cleanHeadline(rawTitle: string, sourceName: string): string {
  const clean = sanitizeText(rawTitle);
  if (!sourceName) return clean;
  const suffix = ` - ${sourceName}`;
  return clean.endsWith(suffix) ? clean.slice(0, -suffix.length).trim() : clean;
}

function safeIsoDate(pubDate?: string): string {
  if (!pubDate) return new Date().toISOString();
  const ts = Date.parse(pubDate);
  return Number.isFinite(ts) ? new Date(ts).toISOString() : new Date().toISOString();
}

/**
 * Consulta titulares recientes en tiempo real desde Google News RSS localizado para Ecuador (gl=EC).
 * Devuelve arreglo vacío ante errores de red para no bloquear el pipeline.
 */
export async function searchGoogleNewsEcuador(
  query: string,
  maxItems = 4
): Promise<GoogleNewsHit[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  try {
    const rssUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(
      `${trimmed} when:3d`
    )}&hl=es-419&gl=EC&ceid=EC:es-419`;

    const res = await fetch(rssUrl, {
      signal: AbortSignal.timeout(8000),
      headers: {
        'User-Agent': BOT_USER_AGENT,
        Accept: 'application/rss+xml, application/xml, text/xml',
      },
    });
    if (!res.ok) return [];

    const xmlText = await res.text();
    const parsed = xmlParser.parse(xmlText) as {
      rss?: {
        channel?: {
          item?:
            | Array<{
                title?: string;
                link?: string;
                pubDate?: string;
                source?: string | { '#text'?: string };
              }>
            | {
                title?: string;
                link?: string;
                pubDate?: string;
                source?: string | { '#text'?: string };
              };
        };
      };
    };

    const rawItems = parsed.rss?.channel?.item;
    if (!rawItems) return [];
    const list = Array.isArray(rawItems) ? rawItems : [rawItems];

    const hits: GoogleNewsHit[] = [];
    for (const item of list) {
      if (hits.length >= maxItems) break;
      const sourceRaw =
        typeof item.source === 'string'
          ? item.source
          : item.source?.['#text'] || 'Google News Ecuador';
      const sourceName = cleanSourceAttribution(sourceRaw) || 'Google News Ecuador';
      const title = cleanHeadline(String(item.title || ''), sourceName);
      const link = String(item.link || '').trim();
      if (!title || !link) continue;

      hits.push({
        title,
        link,
        sourceName,
        publishedAt: safeIsoDate(item.pubDate),
      });
    }

    return hits;
  } catch {
    return [];
  }
}

/**
 * Consulta Bing News RSS (open web search sin API key ni cuota) para obtener titulares y extractos.
 */
export async function searchBingNewsEcuador(
  query: string,
  maxItems = 4
): Promise<GoogleNewsHit[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  try {
    const rssUrl = `https://www.bing.com/news/search?q=${encodeURIComponent(
      trimmed
    )}&format=rss&mkt=es-XL`;

    const res = await fetch(rssUrl, {
      signal: AbortSignal.timeout(8000),
      headers: {
        'User-Agent': BOT_USER_AGENT,
        Accept: 'application/rss+xml, application/xml, text/xml',
      },
    });
    if (!res.ok) return [];

    const xmlText = await res.text();
    const parsed = xmlParser.parse(xmlText) as {
      rss?: {
        channel?: {
          item?:
            | Array<Record<string, unknown>>
            | Record<string, unknown>;
        };
      };
    };

    const rawItems = parsed.rss?.channel?.item;
    if (!rawItems) return [];
    const list = Array.isArray(rawItems) ? rawItems : [rawItems];

    const hits: GoogleNewsHit[] = [];
    for (const item of list) {
      if (hits.length >= maxItems) break;
      const sourceField = item['News:Source'] || item['news:Source'] || item.source;
      const sourceRaw =
        typeof sourceField === 'string'
          ? sourceField
          : (sourceField as { '#text'?: string } | undefined)?.['#text'] || 'Bing News';
      const sourceName = cleanSourceAttribution(sourceRaw) || 'Bing News';
      const title = cleanHeadline(String(item.title || ''), sourceName);
      let link = String(item.link || '').trim();
      // Bing RSS a veces envuelve ?url=https://...
      try {
        const u = new URL(link);
        const embedded = u.searchParams.get('url');
        if (embedded && embedded.startsWith('http')) link = embedded;
      } catch {
        // mantener link original
      }
      const snippet = sanitizeText(String(item.description || '')).slice(0, 420);
      if (!title || !link) continue;

      hits.push({
        title,
        link,
        sourceName,
        publishedAt: safeIsoDate(item.pubDate ? String(item.pubDate) : undefined),
        snippet: snippet || undefined,
      });
    }

    return hits;
  } catch {
    return [];
  }
}

function normKey(title: string): string {
  return title
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 48);
}

/**
 * Buscador multi-motor 100% abierto (Bing News RSS + Google News RSS) sin cuotas de API.
 */
export async function searchOpenNewsEcuador(
  query: string,
  maxItems = 6
): Promise<GoogleNewsHit[]> {
  const [bingHits, googleHits] = await Promise.all([
    searchBingNewsEcuador(query, maxItems),
    searchGoogleNewsEcuador(query, maxItems),
  ]);

  const seen = new Set<string>();
  const combined: GoogleNewsHit[] = [];

  for (const hit of [...bingHits, ...googleHits]) {
    const key = normKey(hit.title);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    combined.push(hit);
    if (combined.length >= maxItems) break;
  }

  return combined;
}
