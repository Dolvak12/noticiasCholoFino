import { sanitizeText } from '@cholofino/shared';
import type { LLMProvider } from '../ai/provider.js';
import { politeFetch } from './fetcher.js';
import { searchGoogleNewsEcuador } from './googleNewsRadar.js';
import type { RawNewsItem } from './rssIngestor.js';

export interface NewsCluster {
  primary: RawNewsItem;
  related: RawNewsItem[];
  allSourceNames: string[];
}

export interface EnrichedCluster {
  cluster: NewsCluster;
  combinedSummary: string;
  officialImageUrl?: string;
  visionNotes?: string;
  sourceNames: string[];
}

const STOPWORDS = new Set([
  'para', 'como', 'sobre', 'entre', 'desde', 'hasta', 'este', 'esta', 'estos',
  'estas', 'tras', 'ante', 'bajo', 'contra', 'donde', 'cuando', 'quien',
  'cuenca', 'azuay', 'ecuador', 'quito', 'guayaquil', 'noticia', 'noticias',
]);

function significantTokens(text: string): Set<string> {
  const cleaned = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ');
  return new Set(
    cleaned
      .split(/\s+/)
      .filter((w) => w.length >= 4 && !STOPWORDS.has(w))
  );
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const w of a) if (b.has(w)) inter++;
  return inter / (a.size + b.size - inter);
}

/**
 * Agrupa ítems de distintas fuentes que cubren un mismo hecho dentro de 24 horas
 * para redactar una síntesis multi-fuente más rica sin copiar a un solo medio.
 */
export function clusterRawItems(items: RawNewsItem[]): NewsCluster[] {
  const sorted = [...items].sort((a, b) => {
    const tDiff = new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime();
    if (Math.abs(tDiff) > 1000 * 60 * 60 * 6) return tDiff;
    if (a.sourceType === 'official' && b.sourceType !== 'official') return -1;
    if (b.sourceType === 'official' && a.sourceType !== 'official') return 1;
    return tDiff;
  });

  const clusters: Array<{ cluster: NewsCluster; tokens: Set<string>; ts: number }> = [];

  for (const item of sorted) {
    const tokens = significantTokens(`${item.title} ${item.rawSummary.slice(0, 140)}`);
    const ts = new Date(item.publishedAt).getTime();

    let matched = false;
    for (const c of clusters) {
      const within24h = Math.abs(c.ts - ts) <= 1000 * 60 * 60 * 24;
      if (within24h && jaccard(c.tokens, tokens) >= 0.42) {
        c.cluster.related.push(item);
        if (!c.cluster.allSourceNames.includes(item.sourceName)) {
          c.cluster.allSourceNames.push(item.sourceName);
        }
        matched = true;
        break;
      }
    }

    if (!matched) {
      clusters.push({
        cluster: {
          primary: item,
          related: [],
          allSourceNames: [item.sourceName],
        },
        tokens,
        ts,
      });
    }
  }

  return clusters.map((c) => c.cluster);
}

function extractArticleTextAndImage(html: string, baseUrl: string): {
  text: string;
  imageUrl?: string;
} {
  const ogMatch =
    html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i) ||
    html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i) ||
    html.match(/<meta[^>]+name=["']twitter:image["'][^>]+content=["']([^"']+)["']/i);

  let imageUrl: string | undefined;
  if (ogMatch?.[1]) {
    try {
      const resolved = new URL(ogMatch[1], baseUrl).toString();
      if (resolved.startsWith('https://')) imageUrl = resolved;
    } catch {
      imageUrl = undefined;
    }
  }

  const cleanHtml = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ');

  const pMatches = Array.from(cleanHtml.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi))
    .map((m) => sanitizeText(m[1]))
    .filter((p) => p.length >= 45 && !/cookies|pol[ií]tica de privacidad|derechos reservados/i.test(p));

  const text = pMatches.slice(0, 8).join('\n\n').slice(0, 2500);
  return { text, imageUrl };
}

function isOfficialDomain(urlStr: string): boolean {
  try {
    const host = new URL(urlStr).hostname.toLowerCase();
    return host.endsWith('.gob.ec') || host.endsWith('.net.ec');
  } catch {
    return false;
  }
}

async function analyzeOfficialInfographic(
  imageUrl: string,
  llm: LLMProvider
): Promise<string | undefined> {
  if (!llm.analyzeImage) return undefined;
  try {
    const res = await fetch(imageUrl, {
      signal: AbortSignal.timeout(8000),
      headers: { Accept: 'image/*' },
    });
    if (!res.ok) return undefined;
    const mime = res.headers.get('content-type')?.split(';')[0]?.trim() || 'image/jpeg';
    if (!mime.startsWith('image/')) return undefined;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength === 0 || buf.byteLength > 3 * 1024 * 1024) return undefined;

    const notes = await llm.analyzeImage(
      buf.toString('base64'),
      mime,
      'Analiza esta imagen o infografía de un comunicado oficial ecuatoriano. Si contiene texto útil (horarios, fechas, sectores, barrios, vías cerradas, requisitos o cifras), extráelo en máximo 3 viñetas cortas y precisas. Si es solo una foto sin datos escritos o no aporta datos concretos, responde exactamente: SIN_DATOS_ADICIONALES.'
    );

    if (!notes || notes.includes('SIN_DATOS_ADICIONALES')) return undefined;
    return sanitizeText(notes).slice(0, 600);
  } catch {
    return undefined;
  }
}

export async function enrichCluster(
  cluster: NewsCluster,
  llm: LLMProvider
): Promise<EnrichedCluster> {
  const { primary, related, allSourceNames } = cluster;
  const parts: string[] = [
    `DESPACHO PRINCIPAL (${primary.sourceName}):\n${sanitizeText(primary.rawSummary).slice(0, 1200)}`,
  ];

  let officialImageUrl =
    primary.imageUrl && isOfficialDomain(primary.imageUrl) ? primary.imageUrl : undefined;

  try {
    const pageRes = await politeFetch(primary.link, 1);
    const extracted = extractArticleTextAndImage(pageRes.body, primary.link);
    if (extracted.text.length > primary.rawSummary.length + 60) {
      parts[0] = `ARTÍCULO COMPLETO (${primary.sourceName}):\n${extracted.text}`;
    }
    if (!officialImageUrl && extracted.imageUrl && isOfficialDomain(extracted.imageUrl)) {
      officialImageUrl = extracted.imageUrl;
    }
  } catch {
    // Continuar con el resumen RSS si el sitio bloquea HTML o expira
  }

  const enrichedSources = [...allSourceNames];

  for (const rel of related.slice(0, 2)) {
    parts.push(
      `FUENTE COMPLEMENTARIA (${rel.sourceName}):\n${rel.title}. ${sanitizeText(rel.rawSummary).slice(0, 650)}`
    );
  }

  if (related.length < 2) {
    const primaryTokens = significantTokens(primary.title);
    const queryWords = Array.from(primaryTokens).slice(0, 5);
    if (queryWords.length >= 2) {
      const geo =
        primary.defaultZone === 'Cuenca' || primary.defaultZone === 'Azuay'
          ? 'Cuenca Ecuador'
          : 'Ecuador';
      const hits = await searchGoogleNewsEcuador(`${queryWords.join(' ')} ${geo}`, 3);
      const primarySourceLower = primary.sourceName.toLowerCase();
      const radarLines: string[] = [];

      for (const hit of hits) {
        if (radarLines.length >= 2) break;
        const hitSourceLower = hit.sourceName.toLowerCase();
        if (primarySourceLower.includes(hitSourceLower) || hitSourceLower.includes(primarySourceLower)) {
          continue;
        }
        const hitTokens = significantTokens(hit.title);
        let overlap = 0;
        for (const tok of hitTokens) {
          if (primaryTokens.has(tok)) overlap++;
        }
        if (overlap >= 2) {
          radarLines.push(`- ${hit.sourceName}: ${hit.title}`);
          if (!enrichedSources.some((s) => s.toLowerCase() === hitSourceLower)) {
            enrichedSources.push(hit.sourceName);
          }
        }
      }

      if (radarLines.length > 0) {
        parts.push(
          `REFERENCIAS ADICIONALES EN MEDIOS ECUATORIANOS (Google News Radar):\n${radarLines.join('\n')}`
        );
      }
    }
  }

  let visionNotes: string | undefined;
  if (primary.sourceType === 'official' && officialImageUrl && isOfficialDomain(officialImageUrl)) {
    visionNotes = await analyzeOfficialInfographic(officialImageUrl, llm);
    if (visionNotes) {
      parts.push(`DATOS EXTRAÍDOS DE INFOGRAFÍA OFICIAL (Gemini Vision):\n${visionNotes}`);
    }
  }

  return {
    cluster,
    combinedSummary: parts.join('\n\n').slice(0, 4200),
    officialImageUrl,
    visionNotes,
    sourceNames: enrichedSources,
  };
}
