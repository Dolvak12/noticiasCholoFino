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
  capturedAt: string;
}

export interface CuencaOpenPhotosManifest {
  schemaVersion: '1.0.0';
  source: 'Wikimedia Commons API';
  updatedAt: string;
  lastQueryIndex: number;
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
  dryRun?: boolean;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  uploadImpl?: (buf: Buffer, objectKey: string, contentType: string) => Promise<string | null>;
}): Promise<HarvestCuencaOpenPhotosReport> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const uploadImpl = options.uploadImpl ?? uploadBufferToR2;
  const maxPhotos = Math.max(1, Math.min(20, options.maxPhotos ?? 8));
  const queries = options.queries ?? CUENCA_OPEN_PHOTO_QUERIES;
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

  for (let qi = 0; qi < maxQueriesThisRun && added < maxPhotos; qi += 1) {
    const queryIdx = (startIdx + qi) % queries.length;
    nextIdx = (queryIdx + 1) % queries.length;
    const query = queries[queryIdx]!;
    queriesUsed.push(query);

    const apiParams = new URLSearchParams({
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
    });

    let pages: WikimediaPage[] = [];
    try {
      const res = await fetchImpl(`${WIKIMEDIA_API_URL}?${apiParams.toString()}`, {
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
