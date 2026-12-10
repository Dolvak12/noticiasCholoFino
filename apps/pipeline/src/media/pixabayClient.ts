import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { hasCloudflareVisionConfig, verifyImageRelevanceWithVision } from './visionQa.js';

export interface PixabayCandidate {
  url: string;
  creditLabel: string;
  dedupKey: string;
  tags: string;
}

export interface PixabayVideoCandidate {
  path: string;
  tags: string;
  duration: number;
  pageURL?: string;
  videoUrl?: string;
  dedupKey?: string;
}

interface PixabayCacheEntry {
  cachedAt: number;
  hits: PixabayCandidate[];
}

type PixabayCacheStore = Record<string, PixabayCacheEntry>;

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

const VALID_PIXABAY_CATEGORIES = new Set([
  'backgrounds',
  'fashion',
  'nature',
  'science',
  'education',
  'feelings',
  'health',
  'people',
  'religion',
  'places',
  'animals',
  'industry',
  'computer',
  'food',
  'sports',
  'transportation',
  'travel',
  'buildings',
  'business',
  'music',
]);

function mapArticleCategoryToPixabay(category?: string): string | undefined {
  const c = (category || '').toLowerCase().trim();
  if (c === 'negocios' || c === 'economia') return 'business';
  if (c === 'deportes') return 'sports';
  if (c === 'cultura') return 'buildings';
  if (VALID_PIXABAY_CATEGORIES.has(c)) return c;
  return undefined;
}

function clampPixabayQuery(raw: string): string {
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= 95) return cleaned;
  const words = cleaned.split(' ');
  let out = '';
  for (const w of words) {
    const candidate = out ? `${out} ${w}` : w;
    if (candidate.length > 95) break;
    out = candidate;
  }
  return out || cleaned.slice(0, 95);
}

function getCacheFilePath(repoRoot: string): string {
  return resolve(repoRoot, 'apps/pipeline/out/cache/pixabay-cache.json');
}

function readPixabayCache(cachePath: string): PixabayCacheStore {
  if (!existsSync(cachePath)) return {};
  try {
    const raw = JSON.parse(readFileSync(cachePath, 'utf-8'));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    return raw as PixabayCacheStore;
  } catch {
    return {};
  }
}

const OFF_TOPIC_STOCK_TAGS_RE =
  /\b(bird|hummingbird|colibri|parrot|eagle|owl|horse|stallion|pony|cow|cattle|dog|cat|puppy|kitten|animal|wildlife|insect|butterfly|spider|flower|rose|church|altar|crucifix|cemetery|skull|skeleton|antique|candlestick|museum|cartoon|illustration|vector|drawing|cloud|clouds|cumulus|skyscraper|highrise|manhattan|dubai|new york|paris|london|tokyo|europe|empty office|office desk|desk|chair|conference room|roundabout|aerial roundabout|alley|cafe|restaurant|black and white|monochrome|abstract|bokeh|particles|galaxy|space)\b/i;

const ARTICLE_ALLOWS_FAUNA_OR_RELIGION_RE =
  /(animal|mascota|perro|gato|caballo|ganado|ave|pajaro|colibri|fauna|biodivers|ecolog|zoo|veterin|iglesia|catedral|misa|cristo|virgen|nino viajero|semana santa|museo|reliquia|reino animal)/i;

/**
 * Rejects irrelevant wildlife, religious interiors, museum antiques, or cartoons
 * unless the article headline explicitly covers those topics.
 */
export function isOffTopicStockCandidate(tags: string, articleTitle = ''): boolean {
  if (!tags || !OFF_TOPIC_STOCK_TAGS_RE.test(tags)) return false;
  const titleNorm = articleTitle
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (titleNorm && ARTICLE_ALLOWS_FAUNA_OR_RELIGION_RE.test(titleNorm)) {
    return false;
  }
  return true;
}

function writePixabayCache(cachePath: string, store: PixabayCacheStore): void {
  const now = Date.now();
  const pruned: PixabayCacheStore = {};
  for (const [k, entry] of Object.entries(store)) {
    if (
      entry &&
      typeof entry.cachedAt === 'number' &&
      now - entry.cachedAt < CACHE_TTL_MS &&
      Array.isArray(entry.hits)
    ) {
      pruned[k] = entry;
    }
  }
  const dir = resolve(cachePath, '..');
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  writeFileSync(cachePath, JSON.stringify(pruned, null, 2) + '\n', 'utf-8');
}

/**
 * Fetches royalty-free horizontal photos from Pixabay API with mandatory 24-hour disk cache,
 * stable image IDs (`pixabay:<id>`), and required contributor attribution.
 */
export async function fetchPixabayPhotos(options: {
  query: string;
  lang?: 'es' | 'en';
  category?: string;
  page?: number;
  repoRoot?: string;
  articleTitle?: string;
}): Promise<PixabayCandidate[]> {
  const apiKey = process.env.PIXABAY_API_KEY?.trim();
  if (!apiKey) return [];

  const q = clampPixabayQuery(options.query);
  if (!q) return [];

  const lang = options.lang === 'es' ? 'es' : 'en';
  const page = Math.max(1, Math.min(25, Math.floor(options.page || 1)));
  const pixabayCategory = mapArticleCategoryToPixabay(options.category);
  const repoRoot = options.repoRoot || process.cwd();
  const cachePath = getCacheFilePath(repoRoot);
  const cacheKey = `${lang}|${pixabayCategory || ''}|${page}|${q.toLowerCase()}`;

  const cache = readPixabayCache(cachePath);
  const cached = cache[cacheKey];
  if (cached && Date.now() - cached.cachedAt < CACHE_TTL_MS && Array.isArray(cached.hits)) {
    return cached.hits.filter((h) => !isOffTopicStockCandidate(h.tags, options.articleTitle || ''));
  }

  try {
    const params = new URLSearchParams({
      key: apiKey,
      q,
      lang,
      image_type: 'photo',
      orientation: 'horizontal',
      min_width: '900',
      safesearch: 'true',
      order: 'popular',
      per_page: '20',
      page: String(page),
    });
    if (pixabayCategory) {
      params.set('category', pixabayCategory);
    }

    const res = await fetch(`https://pixabay.com/api/?${params.toString()}`, {
      signal: AbortSignal.timeout(8000),
      headers: {
        Accept: 'application/json',
      },
    });

    if (!res.ok) {
      if (res.status === 429) {
        console.warn('[Pixabay] Rate limit alcanzado (429), omitiendo consulta temporalmente.');
      }
      return [];
    }

    const data = (await res.json()) as {
      hits?: Array<{
        id?: number;
        largeImageURL?: string;
        webformatURL?: string;
        user?: string;
        tags?: string;
        imageWidth?: number;
        imageHeight?: number;
      }>;
    };

    const hits: PixabayCandidate[] = [];
    for (const hit of data.hits || []) {
      const url = (hit.largeImageURL || hit.webformatURL || '').trim();
      if (!url.startsWith('https://') || !hit.id) continue;
      if ((hit.imageWidth ?? 1200) < 900) continue;

      const user = (hit.user || 'Colaborador').trim().slice(0, 48);
      hits.push({
        url,
        creditLabel: `Foto: ${user} (Pixabay)`,
        dedupKey: `pixabay:${hit.id}`,
        tags: (hit.tags || '').trim(),
      });
    }

    cache[cacheKey] = {
      cachedAt: Date.now(),
      hits,
    };
    writePixabayCache(cachePath, cache);

    return hits.filter((h) => !isOffTopicStockCandidate(h.tags, options.articleTitle || ''));
  } catch {
    return [];
  }
}

async function verifyDownloadedBrollClip(options: {
  mp4Path: string;
  duration: number;
  articleTitle: string;
  tags: string;
  logLabel: string;
  skipVisionQa?: boolean;
}): Promise<boolean> {
  if ((!process.env.GEMINI_API_KEY?.trim() && !hasCloudflareVisionConfig()) || options.skipVisionQa === true) {
    return true;
  }
  try {
    const probeSec = Math.min(1.5, Math.max(0.2, options.duration / 3));
    const frameBuf = execFileSync(
      'ffmpeg',
      [
        '-y',
        '-ss',
        probeSec.toFixed(2),
        '-i',
        options.mp4Path,
        '-vframes',
        '1',
        '-f',
        'image2pipe',
        '-vcodec',
        'mjpeg',
        '-q:v',
        '5',
        'pipe:1',
      ],
      {
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 8000,
        maxBuffer: 5 * 1024 * 1024,
      }
    );
    if (frameBuf && frameBuf.byteLength > 2000) {
      const qa = await verifyImageRelevanceWithVision(frameBuf, {
        title: options.articleTitle,
        category: 'actualidad',
        mode: 'broll',
      });
      if (!qa.ok) {
        console.warn(`[${options.logLabel}] Clip rechazado por Vision QA (${qa.reason}): ${options.tags}`);
        try {
          unlinkSync(options.mp4Path);
        } catch {
          // ignorar error de borrado temporal
        }
        return false;
      }
    }
  } catch {
    // Si ffmpeg o la decodificación de prueba fallan en un entorno sin codec, continuar con tags ya filtrados
  }
  return true;
}

/**
 * Busca y descarga un clip MP4 corto libre de derechos en Pixabay Videos para usarlo como B-Roll real,
 * descartando etiquetas fuera de tema y manteniendo límite de tamaño apto para ARM VPS.
 */
export async function fetchPixabayVideoClip(options: {
  apiKey?: string;
  query: string;
  articleTitle: string;
  outMp4Path: string;
  minDurationSec?: number;
  maxSizeBytes?: number;
  skipVisionQa?: boolean;
  excludeUrls?: Set<string>;
  page?: number;
}): Promise<PixabayVideoCandidate | null> {
  const apiKey = (options.apiKey || process.env.PIXABAY_API_KEY || '').trim();
  const q = clampPixabayQuery(options.query);
  if (!apiKey || !q) return null;

  const minDur = options.minDurationSec ?? 4;
  const maxBytes = options.maxSizeBytes ?? 15 * 1024 * 1024;
  const requestedPage = options.page && options.page > 1 ? Math.floor(options.page) : 1;
  const pagesToTry = requestedPage > 1 ? [requestedPage, 1] : [1];

  try {
    for (const currentPage of pagesToTry) {
      const params = new URLSearchParams({
        key: apiKey,
        q,
        lang: 'en',
        video_type: 'film',
        safesearch: 'true',
        order: 'popular',
        per_page: '15',
      });
      if (currentPage > 1) {
        params.set('page', String(currentPage));
      }

      const res = await fetch(`https://pixabay.com/api/videos/?${params.toString()}`, {
        signal: AbortSignal.timeout(8000),
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) continue;

      const data = (await res.json()) as {
        hits?: Array<{
          id?: number;
          pageURL?: string;
          tags?: string;
          duration?: number;
          videos?: {
            small?: { url?: string; width?: number; height?: number; size?: number };
            medium?: { url?: string; width?: number; height?: number; size?: number };
          };
        }>;
      };

      for (const hit of data.hits || []) {
        const tags = (hit.tags || '').trim();
        const duration = Number(hit.duration || 0);
        const dedupKey = hit.id ? `pixabay-vid:${hit.id}` : undefined;
        if (duration < minDur) continue;
        if (isOffTopicStockCandidate(tags, options.articleTitle)) continue;
        if (options.excludeUrls && hit.pageURL && options.excludeUrls.has(hit.pageURL)) continue;
        if (options.excludeUrls && dedupKey && options.excludeUrls.has(dedupKey)) continue;

        const variants = [hit.videos?.small, hit.videos?.medium].filter(Boolean) as Array<{
          url?: string;
          size?: number;
        }>;
        const chosen = variants.find((v) => {
          const u = (v.url || '').trim();
          const s = Number(v.size || 0);
          if (!u.startsWith('https://')) return false;
          if (options.excludeUrls && options.excludeUrls.has(u)) return false;
          return s === 0 || s <= maxBytes;
        });
        if (!chosen?.url) continue;

        const dl = await fetch(chosen.url, { signal: AbortSignal.timeout(12000) });
        if (!dl.ok) continue;
        const buf = Buffer.from(await dl.arrayBuffer());
        if (buf.length < 40_000 || buf.length > maxBytes) continue;

        writeFileSync(options.outMp4Path, buf);
        if (!existsSync(options.outMp4Path) || statSync(options.outMp4Path).size < 40_000) {
          continue;
        }

        const verified = await verifyDownloadedBrollClip({
          mp4Path: options.outMp4Path,
          duration,
          articleTitle: options.articleTitle,
          tags,
          logLabel: 'Pixabay B-Roll',
          skipVisionQa: options.skipVisionQa,
        });
        if (!verified) continue;

        return {
          path: options.outMp4Path,
          tags,
          duration,
          pageURL: hit.pageURL,
          videoUrl: chosen.url.trim(),
          ...(dedupKey ? { dedupKey } : {}),
        };
      }
    }

    return null;
  } catch {
    return null;
  }
}

/**
 * Busca y descarga un clip MP4 de respaldo en Pexels Videos cuando `PEXELS_API_KEY` está configurado.
 */
export async function fetchPexelsVideoClip(options: {
  apiKey?: string;
  query: string;
  articleTitle: string;
  outMp4Path: string;
  minDurationSec?: number;
  maxSizeBytes?: number;
  skipVisionQa?: boolean;
  excludeUrls?: Set<string>;
  page?: number;
}): Promise<PixabayVideoCandidate | null> {
  const apiKey = (options.apiKey || process.env.PEXELS_API_KEY || '').trim();
  const q = clampPixabayQuery(options.query);
  if (!apiKey || !q) return null;

  const minDur = options.minDurationSec ?? 4;
  const maxBytes = options.maxSizeBytes ?? 15 * 1024 * 1024;
  const requestedPage = options.page && options.page > 1 ? Math.floor(options.page) : 1;
  const pagesToTry = requestedPage > 1 ? [requestedPage, 1] : [1];

  try {
    for (const currentPage of pagesToTry) {
      const params = new URLSearchParams({
        query: q,
        per_page: '12',
        orientation: 'portrait',
      });
      if (currentPage > 1) {
        params.set('page', String(currentPage));
      }

      const res = await fetch(`https://api.pexels.com/videos/search?${params.toString()}`, {
        signal: AbortSignal.timeout(8000),
        headers: {
          Authorization: apiKey,
          Accept: 'application/json',
        },
      });
      if (!res.ok) continue;

      const data = (await res.json()) as {
        videos?: Array<{
          id?: number;
          url?: string;
          duration?: number;
          video_files?: Array<{
            file_type?: string;
            quality?: string;
            width?: number;
            link?: string;
          }>;
        }>;
      };

      for (const vid of data.videos || []) {
        const duration = Number(vid.duration || 0);
        const dedupKey = vid.id ? `pexels-vid:${vid.id}` : undefined;
        if (duration < minDur) continue;

        const slugTags = String(vid.url || '')
          .replace(/^https?:\/\/[^/]+\/video\//i, '')
          .replace(/[-/_]+/g, ' ')
          .trim();
        const labelTags = slugTags || q;
        if (isOffTopicStockCandidate(labelTags, options.articleTitle)) continue;
        if (options.excludeUrls && vid.url && options.excludeUrls.has(vid.url)) continue;
        if (options.excludeUrls && dedupKey && options.excludeUrls.has(dedupKey)) continue;

        const mp4Files = (vid.video_files || []).filter(
          (vf) =>
            (vf.file_type || '').toLowerCase() === 'video/mp4' &&
            typeof vf.link === 'string' &&
            vf.link.startsWith('https://') &&
            !(options.excludeUrls && options.excludeUrls.has(vf.link))
        );
        if (mp4Files.length === 0) continue;

        const preferred =
          mp4Files.find((vf) => Number(vf.width || 0) >= 480 && Number(vf.width || 0) <= 1080) ||
          mp4Files.find((vf) => vf.quality === 'sd') ||
          mp4Files[0];
        const videoUrl = preferred?.link?.trim();
        if (!videoUrl) continue;

        const dl = await fetch(videoUrl, { signal: AbortSignal.timeout(12000) });
        if (!dl.ok) continue;
        const buf = Buffer.from(await dl.arrayBuffer());
        if (buf.length < 40_000 || buf.length > maxBytes) continue;

        writeFileSync(options.outMp4Path, buf);
        if (!existsSync(options.outMp4Path) || statSync(options.outMp4Path).size < 40_000) {
          continue;
        }

        const verified = await verifyDownloadedBrollClip({
          mp4Path: options.outMp4Path,
          duration,
          articleTitle: options.articleTitle,
          tags: labelTags,
          logLabel: 'Pexels B-Roll',
          skipVisionQa: options.skipVisionQa,
        });
        if (!verified) continue;

        return {
          path: options.outMp4Path,
          tags: labelTags,
          duration,
          pageURL: vid.url,
          videoUrl,
          ...(dedupKey ? { dedupKey } : {}),
        };
      }
    }

    return null;
  } catch {
    return null;
  }
}
