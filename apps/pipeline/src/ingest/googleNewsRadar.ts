import { XMLParser } from 'fast-xml-parser';
import { sanitizeText } from '@cholofino/shared';
import { BOT_USER_AGENT } from '../config/sources.js';

export interface GoogleNewsHit {
  title: string;
  link: string;
  sourceName: string;
  publishedAt: string;
}

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  trimValues: true,
});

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
          item?: Array<{
            title?: string;
            link?: string;
            pubDate?: string;
            source?: string | { '#text'?: string };
          }> | {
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
      const sourceName = sanitizeText(sourceRaw) || 'Google News Ecuador';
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
