import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { sanitizeText } from '@cholofino/shared';
import type { RawNewsItem } from './rssIngestor.js';

const TAVILY_API_BASE = 'https://api.tavily.com';
const DEFAULT_DAILY_CREDIT_BUDGET = 28; // ~840 créditos/mes (< 1.000 del plan gratuito)
const DEFAULT_DISCOVERY_TTL_MS = 3 * 60 * 60 * 1000; // Máx. 1 consulta de radar cada 3h (~6/día)

export const CUENCA_RESEARCH_DOMAINS = [
  'unsion.tv',
  'telerama.ec',
  'teleamazonas.com',
  'ecuavisa.com',
  'elmercurio.com.ec',
  'lavozdeltomebamba.com',
  'wradio.com.ec',
  'elnuevotiempo.com',
  'codigocuenca.com',
  'cuenca.gob.ec',
  'azuay.gob.ec',
  'etapa.net.ec',
  'emov.gob.ec',
  'centrosur.gob.ec',
  'emac.gob.ec',
  'gualaceo.gob.ec',
  'paute.gob.ec',
  'farmasol.gob.ec',
  'inamhi.gob.ec',
  'cronica.com.ec',
  'primicias.ec',
  'eluniverso.com',
  'elcomercio.com',
  'gestionderiesgos.gob.ec',
  'ecu911.gob.ec',
  'policia.gob.ec',
] as const;

export const CUENCA_DISCOVERY_DOMAINS = [
  'unsion.tv',
  'telerama.ec',
  'teleamazonas.com',
  'ecuavisa.com',
  'elmercurio.com.ec',
  'lavozdeltomebamba.com',
  'wradio.com.ec',
  'elnuevotiempo.com',
  'codigocuenca.com',
  'cuenca.gob.ec',
  'etapa.net.ec',
  'emac.gob.ec',
  'gualaceo.gob.ec',
  'paute.gob.ec',
  'farmasol.gob.ec',
] as const;

const AGGREGATOR_HOSTS_RE = /(?:^|\.)(?:bing\.com|news\.google\.com|google\.com|msn\.com|yahoo\.com)$/i;
const HUB_OR_LIVE_URL_RE =
  /\/(?:envivo|en-vivo|vivo|live|categoria|category|tag|etiqueta|autor|author|seccion|noticias)\/?$/i;
const CUENCA_AUSTRO_SIGNAL_RE =
  /\b(cuenca|cuencan[oa]s?|azuay|azuay[oa]s?|austro|etapa\s*ep|emov|centrosur|tranv[ií]a|tomebamba|yanuncay|s[uú]stag|molleturo|cajas|gualaceo|paute|gir[oó]n|s[ií]gsig|santa\s+isabel|nab[oó]n|chordeleg|ponce\s+enr[ií]quez|ricaurte|sayaus[ií]|ba[nñ]os\s+de\s+cuenca|turi|tarqui|cumbe|parque\s+calder[oó]n|concejo\s+cantonal|alcald[ií]a\s+de\s+cuenca|cristian\s+zamora|marisol\s+pe[nñ]aloza|juan\s+crist[oó]bal\s+lloret|deportivo\s+cuenca)\b/i;

export interface TavilyBudgetState {
  dateEc: string;
  creditsUsed: number;
  quotaExhausted?: boolean;
  updatedAt: string;
}

interface TavilyDiscoveryCache {
  fetchedAt: string;
  items: RawNewsItem[];
}

export interface TavilySearchHit {
  title: string;
  url: string;
  content: string;
  score: number;
  publishedDate?: string;
  sourceName: string;
}

function getEcuadorDateKey(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Guayaquil' }).format(now);
}

function getBudgetPath(repoRoot: string): string {
  return resolve(repoRoot, 'apps/pipeline/out/tavily-budget.json');
}

function getDiscoveryCachePath(repoRoot: string): string {
  return resolve(repoRoot, 'apps/pipeline/out/tavily-discovery-cache.json');
}

function getApiKey(): string {
  if (process.env.TAVILY_DISABLED === 'true') return '';
  return (process.env.TAVILY_API_KEY || '').trim();
}

export function isTavilyConfigured(): boolean {
  return getApiKey().length >= 8;
}

export function getTavilyDailyBudgetLimit(): number {
  const raw = Number.parseInt(process.env.TAVILY_DAILY_CREDIT_BUDGET || '', 10);
  if (Number.isFinite(raw) && raw > 0) return raw;
  return DEFAULT_DAILY_CREDIT_BUDGET;
}

export function loadTavilyBudgetState(repoRoot: string, now = new Date()): TavilyBudgetState {
  const today = getEcuadorDateKey(now);
  const path = getBudgetPath(repoRoot);
  if (!existsSync(path)) {
    return { dateEc: today, creditsUsed: 0, updatedAt: now.toISOString() };
  }
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf-8')) as Partial<TavilyBudgetState>;
    if (parsed.dateEc === today && typeof parsed.creditsUsed === 'number') {
      return {
        dateEc: today,
        creditsUsed: Math.max(0, parsed.creditsUsed),
        ...(parsed.quotaExhausted ? { quotaExhausted: true } : {}),
        updatedAt: String(parsed.updatedAt || now.toISOString()),
      };
    }
  } catch {
    // Reiniciar estado si el archivo local está corrupto
  }
  return { dateEc: today, creditsUsed: 0, updatedAt: now.toISOString() };
}

function saveTavilyBudgetState(repoRoot: string, state: TavilyBudgetState): void {
  try {
    const path = getBudgetPath(repoRoot);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(state, null, 2) + '\n', 'utf-8');
  } catch {
    // No bloquear el pipeline por fallos de caché en disco
  }
}

export function canSpendTavilyCredits(repoRoot: string, cost = 1, now = new Date()): boolean {
  if (!isTavilyConfigured()) return false;
  const state = loadTavilyBudgetState(repoRoot, now);
  if (state.quotaExhausted) return false;
  return state.creditsUsed + cost <= getTavilyDailyBudgetLimit();
}

function recordTavilySpend(
  repoRoot: string,
  cost: number,
  options: { quotaExhausted?: boolean; now?: Date } = {}
): void {
  const now = options.now || new Date();
  const state = loadTavilyBudgetState(repoRoot, now);
  state.creditsUsed = Math.round((state.creditsUsed + Math.max(0, cost)) * 100) / 100;
  if (options.quotaExhausted) state.quotaExhausted = true;
  state.updatedAt = now.toISOString();
  saveTavilyBudgetState(repoRoot, state);
}

export function inferSourceNameFromUrl(urlStr: string): string {
  try {
    const host = new URL(urlStr).hostname.toLowerCase().replace(/^www\./, '');
    const known: Record<string, string> = {
      'unsion.tv': 'Unsión TV Cuenca',
      'telerama.ec': 'Telerama Digital',
      'teleamazonas.com': 'Teleamazonas',
      'ecuavisa.com': 'Ecuavisa',
      'elmercurio.com.ec': 'Diario El Mercurio (Cuenca)',
      'codigocuenca.com': 'Código Cuenca',
      'cuenca.gob.ec': 'Alcaldía de Cuenca',
      'azuay.gob.ec': 'Prefectura del Azuay',
      'etapa.net.ec': 'ETAPA EP Cuenca',
      'emov.gob.ec': 'EMOV EP Cuenca',
      'centrosur.gob.ec': 'Empresa Eléctrica Centrosur',
      'primicias.ec': 'Primicias Ecuador',
      'eluniverso.com': 'Diario El Universo',
      'elcomercio.com': 'Diario El Comercio',
      'gestionderiesgos.gob.ec': 'Secretaría de Gestión de Riesgos',
      'ecu911.gob.ec': 'ECU 911',
      'policia.gob.ec': 'Policía Nacional',
    };
    if (known[host]) return known[host];
    return host.split('.')[0].replace(/(^|\s)\w/g, (m) => m.toUpperCase());
  } catch {
    return 'Fuente Web Verificada';
  }
}

export function isOfficialEcuadorDomain(urlStr: string): boolean {
  try {
    const host = new URL(urlStr).hostname.toLowerCase();
    return host.endsWith('.gob.ec') || host.endsWith('.net.ec') || host.endsWith('.edu.ec');
  } catch {
    return false;
  }
}

function cleanTavilyMarkdown(raw: string, maxChars = 4200): string {
  const cleaned = String(raw || '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return sanitizeText(cleaned).slice(0, maxChars);
}

/**
 * Ejecuta búsqueda enfocada en Tavily REST API (depth=basic -> 1 crédito) respetando cuota diaria.
 */
export async function tavilySearchNews(
  repoRoot: string,
  options: {
    query: string;
    includeDomains?: readonly string[];
    maxResults?: number;
    timeRange?: 'day' | 'week' | 'month';
    topic?: 'news' | 'general';
  }
): Promise<TavilySearchHit[]> {
  const apiKey = getApiKey();
  const query = sanitizeText(options.query).slice(0, 380).trim();
  if (!apiKey || query.length < 4) return [];
  if (!canSpendTavilyCredits(repoRoot, 1)) return [];

  try {
    const body: Record<string, unknown> = {
      query,
      search_depth: 'basic',
      topic: options.topic || 'news',
      max_results: Math.min(10, Math.max(1, options.maxResults ?? 6)),
      include_answer: false,
      include_raw_content: false,
    };
    if (options.timeRange) body.time_range = options.timeRange;
    if (options.includeDomains && options.includeDomains.length > 0) {
      body.include_domains = [...options.includeDomains];
    }

    const res = await fetch(`${TAVILY_API_BASE}/search`, {
      method: 'POST',
      signal: AbortSignal.timeout(12000),
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
    });

    if (res.status === 429 || res.status === 432 || res.status === 401) {
      recordTavilySpend(repoRoot, 0, { quotaExhausted: true });
      console.warn(
        `[Tavily] API sin cupo/autorización (HTTP ${res.status}); usando respaldo gratuito por hoy.`
      );
      return [];
    }
    if (!res.ok) {
      console.warn(`[Tavily] Search HTTP ${res.status}; omitiendo sin bloquear pipeline.`);
      return [];
    }

    recordTavilySpend(repoRoot, 1);
    const data = (await res.json()) as {
      results?: Array<{
        title?: string;
        url?: string;
        content?: string;
        score?: number;
        published_date?: string;
      }>;
    };

    const hits: TavilySearchHit[] = [];
    for (const r of data.results || []) {
      const url = String(r.url || '').trim();
      const title = sanitizeText(String(r.title || ''))
        .replace(
          /\s*\|\s*(Unsi[oó]n TV|Telerama(?: Digital)?|Teleamazonas|Ecuavisa|El Mercurio|El Universo|El Comercio)\s*$/i,
          ''
        )
        .trim();
      const content = cleanTavilyMarkdown(String(r.content || ''), 1600);
      if (!url || !title || !content || HUB_OR_LIVE_URL_RE.test(url)) continue;
      hits.push({
        title,
        url,
        content,
        score: typeof r.score === 'number' ? r.score : 0,
        ...(r.published_date ? { publishedDate: r.published_date } : {}),
        sourceName: inferSourceNameFromUrl(url),
      });
    }
    return hits;
  } catch (err) {
    console.warn('[Tavily] Error en search:', (err as Error).message);
    return [];
  }
}

/**
 * Rescata el texto limpio de un artículo cuando `politeFetch` sufre WAF/403 (ej. Ecuavisa, Teleamazonas)
 * o devuelve HTML incompleto. Usa `extract_depth: "basic"` respetando presupuesto diario.
 */
export async function tavilyExtractArticle(
  repoRoot: string,
  url: string,
  focusQuery?: string
): Promise<string | null> {
  const apiKey = getApiKey();
  const cleanUrl = String(url || '').trim();
  if (!apiKey || !/^https?:\/\//i.test(cleanUrl)) return null;
  try {
    const host = new URL(cleanUrl).hostname;
    if (AGGREGATOR_HOSTS_RE.test(host)) return null;
  } catch {
    return null;
  }
  if (!canSpendTavilyCredits(repoRoot, 1)) return null;

  try {
    const body: Record<string, unknown> = {
      urls: [cleanUrl],
      extract_depth: 'basic',
      format: 'markdown',
    };
    if (focusQuery && focusQuery.trim().length >= 4) {
      body.query = sanitizeText(focusQuery).slice(0, 320);
      body.chunks_per_source = 4;
    }

    const res = await fetch(`${TAVILY_API_BASE}/extract`, {
      method: 'POST',
      signal: AbortSignal.timeout(15000),
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
    });

    if (res.status === 429 || res.status === 432 || res.status === 401) {
      recordTavilySpend(repoRoot, 0, { quotaExhausted: true });
      return null;
    }
    if (!res.ok) return null;

    recordTavilySpend(repoRoot, 1);
    const data = (await res.json()) as {
      results?: Array<{ url?: string; raw_content?: string }>;
    };
    const rawContent = data.results?.[0]?.raw_content;
    if (!rawContent) return null;
    const cleaned = cleanTavilyMarkdown(rawContent, 4500);
    return cleaned.length >= 200 ? cleaned : null;
  } catch (err) {
    console.warn('[Tavily] Error en extract:', (err as Error).message);
    return null;
  }
}

/**
 * Radar de descubrimiento prioritario de Cuenca/Azuay vía Tavily (máx. 1 consulta cada 3 horas,
 * caché en volumen persistente `apps/pipeline/out/tavily-discovery-cache.json`).
 */
export async function discoverCuencaNewsViaTavily(
  repoRoot: string,
  options: { ttlMs?: number; now?: Date } = {}
): Promise<RawNewsItem[]> {
  if (!isTavilyConfigured()) return [];

  const now = options.now || new Date();
  const ttlMs = options.ttlMs ?? DEFAULT_DISCOVERY_TTL_MS;
  const cachePath = getDiscoveryCachePath(repoRoot);

  if (existsSync(cachePath)) {
    try {
      const cached = JSON.parse(readFileSync(cachePath, 'utf-8')) as Partial<TavilyDiscoveryCache>;
      const fetchedMs = Date.parse(String(cached.fetchedAt || ''));
      if (
        Number.isFinite(fetchedMs) &&
        now.getTime() - fetchedMs < ttlMs &&
        Array.isArray(cached.items)
      ) {
        return cached.items;
      }
    } catch {
      // Ignorar caché corrupto
    }
  }

  const hits = await tavilySearchNews(repoRoot, {
    query: 'Cuenca Azuay noticias hoy municipio etapa vialidad',
    includeDomains: CUENCA_DISCOVERY_DOMAINS,
    maxResults: 8,
    timeRange: 'day',
    topic: 'news',
  });

  const items: RawNewsItem[] = [];
  for (const hit of hits) {
    const combined = `${hit.title} ${hit.content.slice(0, 450)}`;
    if (!CUENCA_AUSTRO_SIGNAL_RE.test(combined)) continue;

    const pubMs = hit.publishedDate ? Date.parse(hit.publishedDate) : Number.NaN;
    const publishedAt = Number.isFinite(pubMs) ? new Date(pubMs).toISOString() : now.toISOString();
    const isOfficial = isOfficialEcuadorDomain(hit.url);

    items.push({
      sourceId: 'tavily-cuenca-radar',
      sourceName: hit.sourceName,
      sourceType: isOfficial ? 'official' : 'verified-media',
      defaultCategory: 'actualidad',
      defaultZone: 'Cuenca',
      title: hit.title,
      link: hit.url,
      publishedAt,
      rawSummary: hit.content.slice(0, 1400),
      publisherLabel: `${hit.sourceName} (Radar Tavily Cuenca)`,
    });
  }

  try {
    mkdirSync(dirname(cachePath), { recursive: true });
    writeFileSync(
      cachePath,
      JSON.stringify({ fetchedAt: now.toISOString(), items } satisfies TavilyDiscoveryCache, null, 2) +
        '\n',
      'utf-8'
    );
  } catch {
    // Continuar sin caché
  }

  return items;
}
