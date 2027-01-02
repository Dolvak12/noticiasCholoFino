import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import sharp from 'sharp';
import { uploadBufferToR2 } from '../media/r2Storage.js';

export const CUENCA_OPEN_PHOTO_QUERIES: readonly string[] = [
  'Calle Larga Cuenca Ecuador',
  'Avenida Solano Cuenca Ecuador',
  'Tranvía de Cuenca Ecuador',
  'Río Tomebamba Cuenca Ecuador',
  'Parque Calderón Cuenca Ecuador',
  'Turi Cuenca Ecuador',
  'Baños Cuenca Ecuador',
  'Sayausí Cuenca Ecuador',
  'Ricaurte Cuenca Ecuador',
  'El Barranco Cuenca Ecuador',
  'Centro Histórico Cuenca Ecuador',
  'Monay Cuenca Ecuador',
];

const WIKIMEDIA_API_URL = 'https://commons.wikimedia.org/w/api.php';
const USER_AGENT = 'CholofinoNoticiasBot/1.0 (+https://cholofino.com)';
const MIN_WIDTH_PX = 1024;
const MIN_ASPECT_RATIO = 1.05;
const MAX_ASPECT_RATIO = 2.3;
const MAX_DOWNLOAD_BYTES = 8 * 1024 * 1024;
const DISALLOWED_TITLE_RE =
  /\b(?:mapa|map|escudo|coat\s+of\s+arms|bandera|flag|logo|icon|svg|diagrama|chart|screenshot|captura|plano|seal|sello|stamp)\b/i;

export const CUENCA_WIKIMEDIA_CATEGORIES: readonly string[] = [
  'Category:Streets_in_Cuenca,_Ecuador',
  'Category:Cuenca,_Ecuador',
];

export interface CuencaMapillarySector {
  name: string;
  /** west,south,east,north */
  bbox: string;
}

export const CUENCA_MAPILLARY_SECTORS: readonly CuencaMapillarySector[] = [
  { name: 'Centro Histórico', bbox: '-79.018,-2.908,-78.992,-2.888' },
  { name: 'Av. Solano / El Vergel', bbox: '-79.020,-2.922,-78.985,-2.904' },
  { name: 'Turi / Baños', bbox: '-79.075,-2.936,-79.005,-2.912' },
  { name: 'Ricaurte / Monay', bbox: '-78.985,-2.908,-78.938,-2.855' },
  { name: 'Sayausí / Ordóñez Lasso', bbox: '-79.092,-2.902,-79.018,-2.872' },
  { name: 'El Valle', bbox: '-78.995,-2.952,-78.948,-2.915' },
];

const MAPILLARY_GRAPH_IMAGES_URL = 'https://graph.mapillary.com/images';

export interface CuencaOpenPhotoEntry {
  id: string;
  title: string;
  query: string;
  license: string;
  author: string;
  sourceUrl: string;
  sha256: string;
  width: number;
  height: number;
  localFile: string;
  r2Url?: string;
  lat?: number;
  lon?: number;
  provider?: 'wikimedia' | 'mapillary';
  capturedAt: string;
}

export interface CuencaOpenPhotosManifest {
  schemaVersion: '1.0.0';
  source: 'Wikimedia Commons API';
  updatedAt: string;
  lastQueryIndex: number;
  lastMapillarySectorIndex?: number;
  totalPhotos: number;
  photos: CuencaOpenPhotoEntry[];
}

export interface HarvestCuencaOpenPhotosReport {
  ok: boolean;
  dryRun: boolean;
  queriesUsed: string[];
  candidatesSeen: number;
  added: number;
  skipped: number;
  uploadedToR2: number;
  totalPhotos: number;
  manifestPath: string;
  errors: string[];
}

function stripHtmlAndEmails(raw: string): string {
  return String(raw || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[autor]')
    .replace(/@/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Acepta exclusivamente licencias abiertas compatibles con atribución y reutilización editorial/IA.
 * Rechaza NC (no comercial), ND, copyright cerrado y licencias desconocidas.
 */
export function isOpenPhotoLicense(licenseShortName: string): boolean {
  const clean = String(licenseShortName || '').trim().toLowerCase();
  if (!clean) return false;
  if (/\b(?:nc|non-commercial|noncommercial|nd|no\s*derivs|copyrighted|all\s*rights\s*reserved|fair\s*use)\b/.test(clean)) {
    return false;
  }
  return /^(?:cc[- ]?by(?:[- ]?sa)?\b|cc0\b|public\s+domain\b|pd[- ]|pd$)/i.test(clean);
}

function getManifestPath(repoRoot: string): string {
  return resolve(repoRoot, 'data/cuenca-open-photos-manifest.json');
}

function getOpenBankDir(repoRoot: string): string {
  return resolve(repoRoot, 'apps/pipeline/out/cuenca-open-bank');
}

function loadManifest(repoRoot: string): CuencaOpenPhotosManifest {
  const path = getManifestPath(repoRoot);
  if (!existsSync(path)) {
    return {
      schemaVersion: '1.0.0',
      source: 'Wikimedia Commons API',
      updatedAt: new Date(0).toISOString(),
      lastQueryIndex: 0,
      totalPhotos: 0,
      photos: [],
    };
  }
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf-8')) as CuencaOpenPhotosManifest;
    if (!parsed || !Array.isArray(parsed.photos)) throw new Error('invalid');
    return parsed;
  } catch {
    return {
      schemaVersion: '1.0.0',
      source: 'Wikimedia Commons API',
      updatedAt: new Date(0).toISOString(),
      lastQueryIndex: 0,
      totalPhotos: 0,
      photos: [],
    };
  }
}

function saveManifest(repoRoot: string, manifest: CuencaOpenPhotosManifest): void {
  const path = getManifestPath(repoRoot);
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(manifest, null, 2)}\n`, 'utf-8');
  renameSync(tmp, path);
}

function loadExistingBankKeys(repoRoot: string): Set<string> {
  const keys = new Set<string>();
  const bankManifest = resolve(repoRoot, 'apps/web/public/images/cuenca-bank/manifest.json');
  if (!existsSync(bankManifest)) return keys;
  try {
    const rows = JSON.parse(readFileSync(bankManifest, 'utf-8')) as Array<{
      id?: string;
      sourceTitle?: string;
    }>;
    if (Array.isArray(rows)) {
      for (const r of rows) {
        if (r?.id) keys.add(String(r.id).toLowerCase());
        if (r?.sourceTitle) keys.add(String(r.sourceTitle).toLowerCase());
      }
    }
  } catch {
    // ignore
  }
  return keys;
}

function slugifyPhotoId(title: string, sha256: string): string {
  const base = title
    .replace(/^File:/i, '')
    .replace(/\.[a-z0-9]+$/i, '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return `${base || 'cuenca-foto'}-${sha256.slice(0, 8)}`;
}

interface WikimediaPage {
  title?: string;
  imageinfo?: Array<{
    url?: string;
    descriptionurl?: string;
    width?: number;
    height?: number;
    size?: number;
    mime?: string;
    extmetadata?: {
      LicenseShortName?: { value?: string };
      Artist?: { value?: string };
    };
  }>;
}

/**
 * Recolecta fotos abiertas (CC BY / CC BY-SA / CC0 / PD) de calles y parroquias de Cuenca
 * desde Wikimedia Commons (1 en 1 para bajo consumo RAM en Oracle 952 MiB).
 * Guarda .webp en el volumen persistente `apps/pipeline/out/cuenca-open-bank/`,
 * respalda en Cloudflare R2 cuando está configurado y persiste metadatos en Git.
 */
export async function harvestCuencaOpenPhotos(options: {
  repoRoot: string;
  maxPhotos?: number;
  queries?: readonly string[];
  categories?: readonly string[];
  dryRun?: boolean;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  uploadImpl?: (buf: Buffer, objectKey: string, contentType: string) => Promise<string | null>;
}): Promise<HarvestCuencaOpenPhotosReport> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const uploadImpl = options.uploadImpl ?? uploadBufferToR2;
  const maxPhotos = Math.max(1, Math.min(20, options.maxPhotos ?? 8));
  const queries = options.queries ?? CUENCA_OPEN_PHOTO_QUERIES;
  const categories = options.categories ?? CUENCA_WIKIMEDIA_CATEGORIES;
  const timeoutMs = Math.max(4_000, Math.min(20_000, options.timeoutMs ?? 12_000));
  const manifestPath = getManifestPath(options.repoRoot);
  const openBankDir = getOpenBankDir(options.repoRoot);

  const manifest = loadManifest(options.repoRoot);
  const seenSha = new Set(manifest.photos.map((p) => p.sha256));
  const seenTitle = new Set(manifest.photos.map((p) => p.title.toLowerCase()));
  const existingBankKeys = loadExistingBankKeys(options.repoRoot);

  const queriesUsed: string[] = [];
  const errors: string[] = [];
  let candidatesSeen = 0;
  let added = 0;
  let skipped = 0;
  let uploadedToR2 = 0;

  const maxQueriesThisRun = Math.min(queries.length, 4);
  const startIdx = queries.length > 0 ? manifest.lastQueryIndex % queries.length : 0;
  let nextIdx = startIdx;

  if (!options.dryRun) {
    mkdirSync(openBankDir, { recursive: true });
  }

  const sources: Array<{ label: string; params: URLSearchParams; isSearch: boolean }> = [];
  for (let qi = 0; qi < maxQueriesThisRun; qi += 1) {
    const queryIdx = (startIdx + qi) % queries.length;
    nextIdx = (queryIdx + 1) % queries.length;
    const query = queries[queryIdx]!;
    sources.push({
      label: query,
      isSearch: true,
      params: new URLSearchParams({
        action: 'query',
        format: 'json',
        generator: 'search',
        gsrnamespace: '6',
        gsrsearch: `${query} filetype:bitmap`,
        gsrlimit: '15',
        prop: 'imageinfo',
        iiprop: 'url|size|mime|extmetadata',
        iiextmetadatafilter: 'LicenseShortName|Artist',
        origin: '*',
      }),
    });
  }
  for (const cat of categories) {
    sources.push({
      label: cat,
      isSearch: false,
      params: new URLSearchParams({
        action: 'query',
        format: 'json',
        generator: 'categorymembers',
        gcmtitle: cat,
        gcmtype: 'file',
        gcmlimit: '20',
        prop: 'imageinfo',
        iiprop: 'url|size|mime|extmetadata',
        iiextmetadatafilter: 'LicenseShortName|Artist',
        origin: '*',
      }),
    });
  }

  for (const src of sources) {
    if (added >= maxPhotos) break;
    const query = src.label;
    queriesUsed.push(query);

    let pages: WikimediaPage[] = [];
    try {
      const res = await fetchImpl(`${WIKIMEDIA_API_URL}?${src.params.toString()}`, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        errors.push(`wikimedia_http_${res.status}`);
        continue;
      }
      const data = (await res.json()) as { query?: { pages?: Record<string, WikimediaPage> } };
      pages = Object.values(data?.query?.pages ?? {});
    } catch (err) {
      errors.push(`wikimedia_${err instanceof Error ? err.name : 'network_error'}`);
      continue;
    }

    for (const page of pages) {
      if (added >= maxPhotos) break;
      const title = stripHtmlAndEmails(page?.title || '');
      const info = page?.imageinfo?.[0];
      if (!title || !info?.url) {
        skipped += 1;
        continue;
      }
      candidatesSeen += 1;

      if (DISALLOWED_TITLE_RE.test(title)) {
        skipped += 1;
        continue;
      }
      if (seenTitle.has(title.toLowerCase()) || existingBankKeys.has(title.toLowerCase())) {
        skipped += 1;
        continue;
      }

      const mime = String(info.mime || '').toLowerCase();
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(mime)) {
        skipped += 1;
        continue;
      }

      const width = Number(info.width || 0);
      const height = Number(info.height || 0);
      const ratio = height > 0 ? width / height : 0;
      if (
        width < MIN_WIDTH_PX ||
        height <= 0 ||
        ratio < MIN_ASPECT_RATIO ||
        ratio > MAX_ASPECT_RATIO
      ) {
        skipped += 1;
        continue;
      }

      if (typeof info.size === 'number' && info.size > MAX_DOWNLOAD_BYTES) {
        skipped += 1;
        continue;
      }

      const license = stripHtmlAndEmails(info.extmetadata?.LicenseShortName?.value || '');
      if (!isOpenPhotoLicense(license)) {
        skipped += 1;
        continue;
      }

      const author = stripHtmlAndEmails(info.extmetadata?.Artist?.value || 'Wikimedia Commons').slice(0, 120) || 'Wikimedia Commons';
      const sourceUrl = String(info.descriptionurl || info.url).slice(0, 400);

      if (options.dryRun) {
        seenTitle.add(title.toLowerCase());
        added += 1;
        continue;
      }

      try {
        const imgRes = await fetchImpl(info.url, {
          headers: { 'User-Agent': USER_AGENT },
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!imgRes.ok) {
          skipped += 1;
          errors.push(`img_http_${imgRes.status}`);
          continue;
        }
        const rawBuf = Buffer.from(await imgRes.arrayBuffer());
        if (rawBuf.length < 4096 || rawBuf.length > MAX_DOWNLOAD_BYTES) {
          skipped += 1;
          continue;
        }

        const sha256 = createHash('sha256').update(rawBuf).digest('hex');
        if (seenSha.has(sha256)) {
          skipped += 1;
          continue;
        }

        // Procesar 1 a 1 con sharp para mantener RAM baja en Oracle 952 MiB
        const webpBuf = await sharp(rawBuf)
          .rotate()
          .resize({ width: 1280, height: 1280, fit: 'inside', withoutEnlargement: true })
          .webp({ quality: 80, effort: 4 })
          .toBuffer();
        const meta = await sharp(webpBuf).metadata();

        const id = slugifyPhotoId(title, sha256);
        const fileName = `${id}.webp`;
        const absFile = resolve(openBankDir, fileName);
        writeFileSync(absFile, webpBuf);

        let r2Url: string | undefined;
        try {
          const uploaded = await uploadImpl(webpBuf, `cuenca-open-bank/${fileName}`, 'image/webp');
          if (uploaded) {
            r2Url = uploaded;
            uploadedToR2 += 1;
          }
        } catch (err) {
          errors.push(`r2_${err instanceof Error ? err.name : 'error'}`);
        }

        manifest.photos.push({
          id,
          title,
          query,
          license,
          author,
          sourceUrl,
          sha256,
          width: meta.width ?? width,
          height: meta.height ?? height,
          localFile: `apps/pipeline/out/cuenca-open-bank/${fileName}`,
          ...(r2Url ? { r2Url } : {}),
          provider: 'wikimedia',
          capturedAt: new Date().toISOString(),
        });
        seenSha.add(sha256);
        seenTitle.add(title.toLowerCase());
        added += 1;
      } catch (err) {
        skipped += 1;
        errors.push(`img_${err instanceof Error ? err.name : 'error'}`);
      }
    }
  }

  if (!options.dryRun) {
    manifest.updatedAt = new Date().toISOString();
    manifest.lastQueryIndex = nextIdx;
    manifest.totalPhotos = manifest.photos.length;
    saveManifest(options.repoRoot, manifest);
  }

  return {
    ok: errors.filter((e) => e.startsWith('wikimedia_')).length < Math.max(1, queriesUsed.length),
    dryRun: Boolean(options.dryRun),
    queriesUsed,
    candidatesSeen,
    added,
    skipped,
    uploadedToR2,
    totalPhotos: options.dryRun ? manifest.photos.length : manifest.totalPhotos,
    manifestPath,
    errors,
  };
}

interface MapillaryImageItem {
  id?: string;
  thumb_1024_url?: string;
  thumb_2048_url?: string;
  computed_geometry?: { coordinates?: [number, number] };
  captured_at?: number;
  is_pano?: boolean;
  width?: number;
  height?: number;
}

export interface HarvestMapillaryCuencaReport {
  ok: boolean;
  dryRun: boolean;
  skippedReason?: string;
  sectorsUsed: string[];
  candidatesSeen: number;
  added: number;
  skipped: number;
  uploadedToR2: number;
  totalPhotos: number;
  manifestPath: string;
  errors: string[];
}

/**
 * Recolecta fotos callejeras reales (street-level) de Cuenca desde Mapillary (CC BY-SA 4.0).
 * Envía el token SOLO en el header `Authorization: OAuth ...` (jamás en query string, logs ni manifiesto).
 * Fail-open: si no existe `MAPILLARY_ACCESS_TOKEN`, hace 0 llamadas fetch.
 */
export async function harvestMapillaryCuencaPhotos(options: {
  repoRoot: string;
  token?: string;
  maxPhotos?: number;
  sectors?: readonly CuencaMapillarySector[];
  dryRun?: boolean;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  uploadImpl?: (buf: Buffer, objectKey: string, contentType: string) => Promise<string | null>;
}): Promise<HarvestMapillaryCuencaReport> {
  const manifestPath = getManifestPath(options.repoRoot);
  const token = (options.token ?? process.env.MAPILLARY_ACCESS_TOKEN ?? '').trim();
  const manifest = loadManifest(options.repoRoot);

  if (!token) {
    return {
      ok: true,
      dryRun: Boolean(options.dryRun),
      skippedReason: 'mapillary_token_missing',
      sectorsUsed: [],
      candidatesSeen: 0,
      added: 0,
      skipped: 0,
      uploadedToR2: 0,
      totalPhotos: manifest.photos.length,
      manifestPath,
      errors: [],
    };
  }

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const uploadImpl = options.uploadImpl ?? uploadBufferToR2;
  const maxPhotos = Math.max(1, Math.min(20, options.maxPhotos ?? 8));
  const sectors = options.sectors ?? CUENCA_MAPILLARY_SECTORS;
  const timeoutMs = Math.max(4_000, Math.min(20_000, options.timeoutMs ?? 12_000));
  const openBankDir = getOpenBankDir(options.repoRoot);

  const seenId = new Set(manifest.photos.map((p) => p.id));
  const seenSha = new Set(manifest.photos.map((p) => p.sha256));
  const sectorsUsed: string[] = [];
  const errors: string[] = [];
  let candidatesSeen = 0;
  let added = 0;
  let skipped = 0;
  let uploadedToR2 = 0;

  const maxSectors = Math.min(sectors.length, 2);
  const startIdx = sectors.length > 0 ? (manifest.lastMapillarySectorIndex ?? 0) % sectors.length : 0;
  let nextIdx = startIdx;

  if (!options.dryRun) {
    mkdirSync(openBankDir, { recursive: true });
  }

  for (let si = 0; si < maxSectors && added < maxPhotos; si += 1) {
    const sectorIdx = (startIdx + si) % sectors.length;
    nextIdx = (sectorIdx + 1) % sectors.length;
    const sector = sectors[sectorIdx]!;
    sectorsUsed.push(sector.name);

    const params = new URLSearchParams({
      fields: 'id,thumb_1024_url,thumb_2048_url,computed_geometry,captured_at,is_pano,width,height',
      bbox: sector.bbox,
      limit: '25',
    });

    let items: MapillaryImageItem[] = [];
    try {
      const res = await fetchImpl(`${MAPILLARY_GRAPH_IMAGES_URL}?${params.toString()}`, {
        headers: {
          Authorization: `OAuth ${token}`,
          Accept: 'application/json',
          'User-Agent': USER_AGENT,
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        errors.push(`mapillary_http_${res.status}`);
        continue;
      }
      const data = (await res.json()) as { data?: MapillaryImageItem[] };
      items = Array.isArray(data?.data) ? data.data : [];
    } catch (err) {
      errors.push(`mapillary_${err instanceof Error ? err.name : 'network_error'}`);
      continue;
    }

    for (const item of items) {
      if (added >= maxPhotos) break;
      const rawId = String(item?.id || '').trim();
      const imageUrl = String(item?.thumb_2048_url || item?.thumb_1024_url || '').trim();
      if (!rawId || !/^https:\/\//i.test(imageUrl)) {
        skipped += 1;
        continue;
      }
      candidatesSeen += 1;

      const photoId = `mapillary-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
      if (seenId.has(photoId) || item.is_pano === true) {
        skipped += 1;
        continue;
      }
      const width = Number(item.width || 0);
      const height = Number(item.height || 0);
      if (width > 0 && width < MIN_WIDTH_PX) {
        skipped += 1;
        continue;
      }

      const coords = item.computed_geometry?.coordinates;
      const lon = Array.isArray(coords) && Number.isFinite(Number(coords[0])) ? Number(coords[0]) : undefined;
      const lat = Array.isArray(coords) && Number.isFinite(Number(coords[1])) ? Number(coords[1]) : undefined;

      if (options.dryRun) {
        seenId.add(photoId);
        added += 1;
        continue;
      }

      try {
        const imgRes = await fetchImpl(imageUrl, {
          headers: { 'User-Agent': USER_AGENT },
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!imgRes.ok) {
          skipped += 1;
          errors.push(`mapillary_img_http_${imgRes.status}`);
          continue;
        }
        const rawBuf = Buffer.from(await imgRes.arrayBuffer());
        if (rawBuf.length < 4096 || rawBuf.length > MAX_DOWNLOAD_BYTES) {
          skipped += 1;
          continue;
        }

        const sha256 = createHash('sha256').update(rawBuf).digest('hex');
        if (seenSha.has(sha256)) {
          skipped += 1;
          continue;
        }

        const webpBuf = await sharp(rawBuf)
          .rotate()
          .resize({ width: 1280, height: 1280, fit: 'inside', withoutEnlargement: true })
          .webp({ quality: 80, effort: 4 })
          .toBuffer();
        const meta = await sharp(webpBuf).metadata();
        const outW = meta.width ?? width;
        const outH = meta.height ?? height;
        if (outW < MIN_WIDTH_PX) {
          skipped += 1;
          continue;
        }

        const fileName = `${photoId}.webp`;
        writeFileSync(resolve(openBankDir, fileName), webpBuf);

        let r2Url: string | undefined;
        try {
          const uploaded = await uploadImpl(webpBuf, `cuenca-open-bank/${fileName}`, 'image/webp');
          if (uploaded) {
            r2Url = uploaded;
            uploadedToR2 += 1;
          }
        } catch (err) {
          errors.push(`r2_${err instanceof Error ? err.name : 'error'}`);
        }

        const capturedIso =
          typeof item.captured_at === 'number' && Number.isFinite(item.captured_at)
            ? new Date(item.captured_at).toISOString()
            : new Date().toISOString();

        manifest.photos.push({
          id: photoId,
          title: `Mapillary Cuenca ${sector.name} ${rawId}`,
          query: `Mapillary: ${sector.name}`,
          license: 'CC BY-SA 4.0 (Mapillary)',
          author: 'Contribuidores de Mapillary',
          sourceUrl: `https://www.mapillary.com/app/?pKey=${encodeURIComponent(rawId)}`,
          sha256,
          width: outW,
          height: outH,
          localFile: `apps/pipeline/out/cuenca-open-bank/${fileName}`,
          ...(r2Url ? { r2Url } : {}),
          ...(lat !== undefined ? { lat } : {}),
          ...(lon !== undefined ? { lon } : {}),
          provider: 'mapillary',
          capturedAt: capturedIso,
        });
        seenId.add(photoId);
        seenSha.add(sha256);
        added += 1;
      } catch (err) {
        skipped += 1;
        errors.push(`mapillary_img_${err instanceof Error ? err.name : 'error'}`);
      }
    }
  }

  if (!options.dryRun) {
    manifest.updatedAt = new Date().toISOString();
    manifest.lastMapillarySectorIndex = nextIdx;
    manifest.totalPhotos = manifest.photos.length;
    saveManifest(options.repoRoot, manifest);
  }

  return {
    ok: errors.filter((e) => e.startsWith('mapillary_http_')).length < Math.max(1, sectorsUsed.length),
    dryRun: Boolean(options.dryRun),
    sectorsUsed,
    candidatesSeen,
    added,
    skipped,
    uploadedToR2,
    totalPhotos: options.dryRun ? manifest.photos.length : manifest.totalPhotos,
    manifestPath,
    errors,
  };
}
