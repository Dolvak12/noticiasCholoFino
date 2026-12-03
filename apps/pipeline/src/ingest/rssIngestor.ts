import { XMLParser } from 'fast-xml-parser';
import { sanitizeText, type Category, type NewsSource, type SourceType, type Zone } from '@cholofino/shared';
import { politeFetch } from './fetcher.js';

export interface RawNewsItem {
  sourceId: string;
  sourceName: string;
  sourceType: SourceType;
  defaultCategory: Category;
  defaultZone: Zone;
  title: string;
  link: string;
  publishedAt: string;
  rawSummary: string;
  publisherLabel: string;
  imageUrl?: string;
}

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  trimValues: true,
  processEntities: {
    enabled: true,
    maxTotalExpansions: 5000,
  },
});

function toArray<T>(val: T | T[] | undefined | null): T[] {
  if (!val) return [];
  return Array.isArray(val) ? val : [val];
}

function normalizeIso(rawDate: unknown): string {
  const d = rawDate ? new Date(String(rawDate)) : new Date();
  if (Number.isNaN(d.getTime())) return new Date().toISOString();
  return d.toISOString();
}

function extractTextField(field: unknown): string {
  if (!field) return '';
  if (typeof field === 'string') return sanitizeText(field);
  if (typeof field === 'object' && '#text' in field) {
    return sanitizeText((field as { '#text': unknown })['#text']);
  }
  return sanitizeText(field);
}

/**
 * Ingesta ética de una fuente RSS / Atom / WordPress JSON.
 */
export async function ingestSource(source: NewsSource): Promise<RawNewsItem[]> {
  if (!source.active) return [];

  const res = await politeFetch(source.url);
  const items: RawNewsItem[] = [];

  if (source.type === 'wp-json') {
    const posts = JSON.parse(res.body) as Array<Record<string, unknown>>;
    for (const post of posts.slice(0, source.maxItemsPerFetch)) {
      const title = extractTextField(post.title && (post.title as { rendered?: string }).rendered);
      const excerpt = extractTextField(post.excerpt && (post.excerpt as { rendered?: string }).rendered);
      const content = extractTextField(post.content && (post.content as { rendered?: string }).rendered);
      const link = String(post.link || '').trim();
      if (!title || !link) continue;

      items.push({
        sourceId: source.id,
        sourceName: source.name,
        sourceType: source.sourceType,
        defaultCategory: source.defaultCategory,
        defaultZone: source.defaultZone,
        title,
        link,
        publishedAt: normalizeIso(post.date_gmt || post.date),
        rawSummary: (content || excerpt).slice(0, 1800),
        publisherLabel: source.name,
      });
    }
    return items;
  }

  const doc = xmlParser.parse(res.body) as Record<string, any>;

  // RSS 2.0
  const rssItems = toArray(doc?.rss?.channel?.item);
  for (const entry of rssItems.slice(0, source.maxItemsPerFetch)) {
    const rawTitle = extractTextField(entry.title);
    const link = extractTextField(entry.link);
    if (!rawTitle || !link) continue;

    // En Google News RSS el título suele venir como "Titular - Nombre del Medio"
    let title = rawTitle;
    let publisherLabel = extractTextField(entry.source) || source.name;
    const splitIdx = rawTitle.lastIndexOf(' - ');
    if (splitIdx > 20) {
      title = rawTitle.slice(0, splitIdx).trim();
      publisherLabel = rawTitle.slice(splitIdx + 3).trim() || publisherLabel;
    }

    const description = extractTextField(entry.description || entry['content:encoded']);
    const mediaUrl =
      entry['media:content']?.['@_url'] ||
      entry.enclosure?.['@_url'] ||
      undefined;

    items.push({
      sourceId: source.id,
      sourceName: publisherLabel,
      sourceType: source.sourceType,
      defaultCategory: source.defaultCategory,
      defaultZone: source.defaultZone,
      title,
      link,
      publishedAt: normalizeIso(entry.pubDate),
      rawSummary: description || title,
      publisherLabel,
      imageUrl: typeof mediaUrl === 'string' && mediaUrl.startsWith('https://') ? mediaUrl : undefined,
    });
  }

  // Atom
  if (rssItems.length === 0) {
    const atomEntries = toArray(doc?.feed?.entry);
    for (const entry of atomEntries.slice(0, source.maxItemsPerFetch)) {
      const title = extractTextField(entry.title);
      const linkObj = toArray(entry.link).find((l: any) => !l['@_rel'] || l['@_rel'] === 'alternate');
      const link = typeof linkObj === 'string' ? linkObj : String(linkObj?.['@_href'] || '');
      if (!title || !link) continue;

      items.push({
        sourceId: source.id,
        sourceName: source.name,
        sourceType: source.sourceType,
        defaultCategory: source.defaultCategory,
        defaultZone: source.defaultZone,
        title,
        link,
        publishedAt: normalizeIso(entry.updated || entry.published),
        rawSummary: extractTextField(entry.summary || entry.content) || title,
        publisherLabel: source.name,
      });
    }
  }

  return items;
}
