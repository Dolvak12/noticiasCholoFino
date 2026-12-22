import { XMLParser } from 'fast-xml-parser';
import {
  isForeignCuencaSpainStory,
  normalizeForMatch,
  sanitizeText,
  stripHydrographicCuenca,
  type Category,
  type NewsSource,
  type SourceType,
  type Zone,
} from '@cholofino/shared';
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
  /** El listado no trae fecha: `publishedAt` es la hora de lectura, no la de la noticia. */
  fechaSupuesta?: boolean;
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

/**
 * Parses WordPress REST `date_gmt` timestamps (which omit the trailing `Z` and would otherwise
 * be interpreted in local timezone such as America/Guayaquil) strictly as UTC.
 */
export function normalizeWordPressGmtIso(dateGmt?: unknown, fallbackDate?: unknown): string {
  if (typeof dateGmt === 'string') {
    const trimmed = dateGmt.trim();
    if (trimmed) {
      const normalized = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(trimmed)
        ? `${trimmed.replace(' ', 'T')}Z`
        : trimmed;
      const d = new Date(normalized);
      if (!Number.isNaN(d.getTime())) {
        return d.toISOString();
      }
    }
  }
  return normalizeIso(fallbackDate);
}

function extractTextField(field: unknown): string {
  if (!field) return '';
  if (typeof field === 'string') return sanitizeText(field);
  if (typeof field === 'object' && '#text' in field) {
    return sanitizeText((field as { '#text': unknown })['#text']);
  }
  return sanitizeText(field);
}

function unwrapRedirectLink(rawLink: string): string {
  const trimmed = rawLink.trim();
  try {
    const parsed = new URL(trimmed);
    const embedded = parsed.searchParams.get('url');
    if (embedded && /^https?:\/\//i.test(embedded)) {
      return embedded;
    }
  } catch {
    // Mantener enlace original si no es URL parseable
  }
  return trimmed;
}

function extractImageFromHtml(htmlRaw: unknown): string | undefined {
  if (typeof htmlRaw !== 'string') return undefined;
  const m = htmlRaw.match(/<img[^>]+(?:data-src|data-lazy-src|src)=["'](https:\/\/[^"']+)["']/i);
  if (!m?.[1]) return undefined;
  if (/\.(svg|gif)(\?|$)/i.test(m[1])) return undefined;
  return m[1];
}

const NON_ARTICLE_PATH_RE = /\/(?:tag|etiqueta|temas?|autor|author|category|categoria|page|archivo|search|perfil)\b/i;

function extractArticleDateFromHtml(blockHtml: string, articleUrl: string): string | undefined {
  const timeMatch = blockHtml.match(/<time[^>]+datetime=["']([^"']+)["']/i);
  if (timeMatch?.[1]) {
    return normalizeIso(timeMatch[1]);
  }
  const urlDateMatch = articleUrl.match(/\/(20\d{2})\/(0[1-9]|1[0-2])\/(0[1-9]|[12]\d|3[01])\//);
  if (urlDateMatch) {
    return normalizeIso(`${urlDateMatch[1]}-${urlDateMatch[2]}-${urlDateMatch[3]}T12:00:00Z`);
  }
  return undefined;
}

/**
 * Listados sin fecha, o guardados en cola antes de que existiera la marca: su hora es la de lectura.
 * Así llegaron a la cola, con fecha de hoy, noticias de otros meses sobre la cárcel de Turi.
 */
export function tieneFechaDudosa(item: RawNewsItem, listados: ReadonlySet<string>): boolean {
  if (item.fechaSupuesta !== undefined) return item.fechaSupuesta;
  return listados.has(item.sourceId) && !/\/20\d{2}\/(?:0[1-9]|1[0-2])\/\d{2}\//.test(item.link);
}

/**
 * Extrae titulares y enlaces de portales de noticias desde listados HTML (etiquetas/secciones)
 * respetando allowedHosts, deduplicación por URL y filtros regionales de la fuente.
 */
export function parseHtmlArticleListing(
  html: string,
  baseUrl: string,
  source: NewsSource
): RawNewsItem[] {
  const allowedHosts = new Set(source.allowedHosts.map((h) => h.toLowerCase()));
  const items: RawNewsItem[] = [];
  const seenUrls = new Set<string>();

  const articleBlocks = html.match(/<article\b[^>]*>[\s\S]*?<\/article>/gi) || [];
  const candidates: Array<{ rawHref: string; rawTitle: string; blockHtml: string }> = [];

  if (articleBlocks.length > 0) {
    for (const block of articleBlocks) {
      const headingLink =
        block.match(/<h[1-4][^>]*>\s*<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i) ||
        block.match(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i);
      if (headingLink?.[1] && headingLink[2]) {
        candidates.push({ rawHref: headingLink[1], rawTitle: headingLink[2], blockHtml: block });
      }
    }
  } else {
    const headingRegex = /<h[23][^>]*>\s*<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>\s*<\/h[23]>/gi;
    let m: RegExpExecArray | null;
    while ((m = headingRegex.exec(html)) !== null) {
      if (m[1] && m[2]) {
        candidates.push({ rawHref: m[1], rawTitle: m[2], blockHtml: m[0] });
      }
    }
  }

  for (const cand of candidates) {
    let parsed: URL;
    try {
      parsed = new URL(cand.rawHref.trim(), baseUrl);
    } catch {
      continue;
    }
    if (parsed.protocol !== 'https:') continue;
    if (!allowedHosts.has(parsed.hostname.toLowerCase())) continue;
    if (parsed.pathname === '/' || NON_ARTICLE_PATH_RE.test(parsed.pathname)) continue;

    const canonicalUrl = `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}${parsed.pathname.endsWith('/') ? '/' : ''}`;
    if (seenUrls.has(canonicalUrl)) continue;

    const title = sanitizeText(cand.rawTitle.replace(/<[^>]+>/g, ' '));
    if (title.length < 18) continue;

    seenUrls.add(canonicalUrl);
    const pMatch = cand.blockHtml.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
    const summaryText = pMatch?.[1] ? sanitizeText(pMatch[1].replace(/<[^>]+>/g, ' ')) : '';
    const imageUrl = extractImageFromHtml(cand.blockHtml);
    const fecha = extractArticleDateFromHtml(cand.blockHtml, parsed.href);

    items.push({
      sourceId: source.id,
      sourceName: source.name,
      sourceType: source.sourceType,
      defaultCategory: source.defaultCategory,
      defaultZone: source.defaultZone,
      title,
      link: parsed.href,
      publishedAt: fecha ?? new Date().toISOString(),
      fechaSupuesta: !fecha,
      rawSummary: summaryText || title,
      publisherLabel: source.name,
      ...(imageUrl ? { imageUrl } : {}),
    });

    if (items.length >= source.maxItemsPerFetch) break;
  }

  return applySourceFilter(source, items);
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
      const contentHtml = String((post.content as { rendered?: string } | undefined)?.rendered || '');
      const content = extractTextField(contentHtml);
      const link = String(post.link || '').trim();
      if (!title || !link) continue;

      const yoastOg = (
        post.yoast_head_json as { og_image?: Array<{ url?: string }> } | undefined
      )?.og_image?.[0]?.url;
      const jetpackImg =
        typeof post.jetpack_featured_media_url === 'string' ? post.jetpack_featured_media_url : undefined;
      const candidateImg = jetpackImg || yoastOg || extractImageFromHtml(contentHtml);

      items.push({
        sourceId: source.id,
        sourceName: source.name,
        sourceType: source.sourceType,
        defaultCategory: source.defaultCategory,
        defaultZone: source.defaultZone,
        title,
        link,
        publishedAt: normalizeWordPressGmtIso(post.date_gmt, post.date),
        rawSummary: (content || excerpt).slice(0, 4500),
        publisherLabel: source.name,
        imageUrl: candidateImg && candidateImg.startsWith('https://') ? candidateImg : undefined,
      });
    }
    return applySourceFilter(source, items);
  }

  if (source.type === 'html-list') {
    return parseHtmlArticleListing(res.body, source.url, source);
  }

  const doc = xmlParser.parse(res.body) as Record<string, any>;

  // RSS 2.0
  const rssItems = toArray(doc?.rss?.channel?.item);
  for (const entry of rssItems.slice(0, source.maxItemsPerFetch)) {
    const rawTitle = extractTextField(entry.title);
    const rawLink = extractTextField(entry.link);
    const link = unwrapRedirectLink(rawLink);
    if (!rawTitle || !link) continue;

    // En Google/Bing News RSS el medio viene en News:Source, source o al final del titular
    let title = rawTitle;
    let publisherLabel =
      extractTextField(entry['News:Source'] || entry['news:Source'] || entry.source) || source.name;
    const splitIdx = rawTitle.lastIndexOf(' - ');
    if (splitIdx > 20) {
      title = rawTitle.slice(0, splitIdx).trim();
      publisherLabel = rawTitle.slice(splitIdx + 3).trim() || publisherLabel;
    }

    const rawDesc = entry['content:encoded'] || entry.description;
    const description = extractTextField(entry.description || entry['content:encoded']);
    const mediaContent = Array.isArray(entry['media:content'])
      ? entry['media:content'][0]
      : entry['media:content'];
    const mediaThumb = Array.isArray(entry['media:thumbnail'])
      ? entry['media:thumbnail'][0]
      : entry['media:thumbnail'];
    const mediaUrl =
      mediaContent?.['@_url'] ||
      mediaThumb?.['@_url'] ||
      entry.enclosure?.['@_url'] ||
      extractImageFromHtml(rawDesc) ||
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

  return applySourceFilter(source, items);
}

function applySourceFilter(source: NewsSource, items: RawNewsItem[]): RawNewsItem[] {
  const withoutForeignSpain = items.filter(
    (item) => !isForeignCuencaSpainStory(item.title, item.rawSummary, item.link)
  );
  if (!source.requiredRegex) return withoutForeignSpain;
  const re = new RegExp(source.requiredRegex, 'i');
  return withoutForeignSpain.filter((item) => {
    const clean = stripHydrographicCuenca(normalizeForMatch(`${item.title} ${item.rawSummary}`));
    return re.test(clean);
  });
}
