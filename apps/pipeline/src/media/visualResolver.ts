import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { BOT_USER_AGENT } from '../config/sources.js';
import { generateCuencaOsmMap } from './osmMapGenerator.js';

export interface ResolvedVisuals {
  primaryPhotoPath: string;
  secondaryPhotoPath: string;
  imageCredit: string;
  mapImageRelativePath?: string;
  locationLabel?: string;
}

const KEYWORD_COVER_BANK: Array<{ match: RegExp; cover: string }> = [
  {
    match: /discapacidad|inclusion|social|cafeteria|ciudadania|atencion/i,
    cover: 'images/news/municipio-cuenca-refuerza-vigilancia-centro-historico-cover.webp',
  },
  {
    match: /agua|etapa|alcantarillado|lluvia|rio|riego/i,
    cover: 'images/news/etapa-anuncia-trabajos-red-agua-potable-norte-cuenca-cover.webp',
  },
  {
    match: /tranvia|bus|pasajero|estacion|transporte|movilidad|choque|transito|amazonas/i,
    cover: 'images/news/tranvia-cuenca-supera-50-mil-pasajeros-feriado-cover.webp',
  },
  {
    match: /via|vial|carretera|cierre|derrumbe|bacheo|giron|prefectura/i,
    cover: 'images/news/prefectura-azuay-habilita-mantenimiento-via-cuenca-giron-cover.webp',
  },
  {
    match: /seguridad|policia|guardia|ecu-?911|centro historico|patrullaje/i,
    cover: 'images/news/municipio-cuenca-refuerza-vigilancia-centro-historico-cover.webp',
  },
  {
    match: /energia|electric|centrosur|paute|mazar|luz|apagon/i,
    cover: 'images/news/ministerio-energia-reporta-mejora-caudales-complejo-paute-cover.webp',
  },
  {
    match: /sri|impuesto|empleo|bce|economia|empresa|ruc|negocio/i,
    cover: 'images/news/sri-recuerda-plazos-declaracion-y-facturacion-electronica-ecuador-cover.webp',
  },
  {
    match: /futbol|deportivo|liga|estadio|gol|seleccion/i,
    cover: 'images/news/deportivo-cuenca-ajusta-pretemporada-en-estadio-alejandro-serrano-cover.webp',
  },
  {
    match: /cultura|museo|feria|arte|festival|patrimonio/i,
    cover: 'images/news/agenda-cultural-cuenca-ferias-artesanales-museos-diciembre-cover.webp',
  },
];

function isOfficialUrl(urlStr?: string): boolean {
  if (!urlStr) return false;
  try {
    const h = new URL(urlStr).hostname.toLowerCase();
    return h.endsWith('.gob.ec') || h.endsWith('.net.ec');
  } catch {
    return false;
  }
}

async function downloadAndValidatePhoto(url: string, outPath: string): Promise<boolean> {
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(8000),
      headers: {
        'User-Agent': BOT_USER_AGENT,
        Accept: 'image/*',
      },
    });
    if (!res.ok) return false;
    const mime = res.headers.get('content-type')?.toLowerCase() || '';
    if (!mime.startsWith('image/') || mime.includes('svg')) return false;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength < 6000 || buf.byteLength > 8 * 1024 * 1024) return false;

    const meta = await sharp(buf).metadata();
    if (!meta.width || !meta.height || meta.width < 600 || meta.height < 350) return false;

    await sharp(buf)
      .resize(1200, 675, { fit: 'cover', position: 'attention' })
      .webp({ quality: 86 })
      .toFile(outPath);
    return true;
  } catch {
    return false;
  }
}

async function fetchPexelsPhoto(
  query: string
): Promise<{ url: string; author: string; creditLabel: string } | null> {
  const key = process.env.PEXELS_API_KEY?.trim();
  if (!key) return null;
  try {
    const res = await fetch(
      `https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&per_page=3&orientation=portrait`,
      {
        signal: AbortSignal.timeout(7000),
        headers: { Authorization: key },
      }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      photos?: Array<{ src?: { large2x?: string; large?: string }; photographer?: string }>;
    };
    const p = data.photos?.[0];
    const url = p?.src?.large2x || p?.src?.large;
    if (!url) return null;
    const author = p?.photographer || 'Pexels';
    return { url, author, creditLabel: `Fotografía ${author} (Pexels)` };
  } catch {
    return null;
  }
}

async function fetchOpenversePhoto(
  query: string
): Promise<{ url: string; author: string; creditLabel: string } | null> {
  try {
    const apiUrl =
      `https://api.openverse.org/v1/images/?q=${encodeURIComponent(query)}` +
      '&license_type=commercial&page_size=6';
    const res = await fetch(apiUrl, {
      signal: AbortSignal.timeout(8000),
      headers: {
        'User-Agent': BOT_USER_AGENT,
        Accept: 'application/json',
      },
    });
    if (!res.ok) return null;

    const data = (await res.json()) as {
      results?: Array<{
        url?: string;
        creator?: string;
        license?: string;
        width?: number;
        height?: number;
      }>;
    };

    const allowedLicenses = new Set(['cc0', 'pdm', 'by', 'by-sa']);
    for (const item of data.results || []) {
      const url = item.url?.trim() || '';
      const lic = (item.license || '').toLowerCase();
      if (
        !url.startsWith('https://') ||
        /\.(svg|gif)(\?|$)/i.test(url) ||
        !allowedLicenses.has(lic) ||
        (item.width ?? 0) < 900 ||
        (item.height ?? 0) < 500
      ) {
        continue;
      }
      const author = (item.creator || 'Colaborador').trim();
      return {
        url,
        author,
        creditLabel: `Foto: ${author} (CC ${lic.toUpperCase()} · Openverse)`,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function pickLocalPhotos(
  haystack: string,
  category: string,
  webPublicDir: string
): { primary: string; secondary: string } {
  const normalizedHaystack = haystack
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  const matches: string[] = [];
  for (const entry of KEYWORD_COVER_BANK) {
    if (entry.match.test(normalizedHaystack)) {
      const abs = resolve(webPublicDir, entry.cover);
      if (existsSync(abs) && !matches.includes(abs)) matches.push(abs);
    }
  }

  const fallbackCat = resolve(webPublicDir, `images/fallbacks/${category || 'actualidad'}.webp`);
  const defaultLocal = resolve(
    webPublicDir,
    'images/news/municipio-cuenca-refuerza-vigilancia-centro-historico-cover.webp'
  );
  const altLocal = resolve(
    webPublicDir,
    'images/news/tranvia-cuenca-supera-50-mil-pasajeros-feriado-cover.webp'
  );

  const primary = matches[0] || (existsSync(fallbackCat) ? fallbackCat : defaultLocal);
  const secondary =
    matches[1] ||
    (existsSync(fallbackCat) && fallbackCat !== primary
      ? fallbackCat
      : altLocal !== primary && existsSync(altLocal)
      ? altLocal
      : defaultLocal);

  return { primary, secondary };
}

/**
 * Resuelve apoyos visuales libres de copyright para notas y escenas de video:
 * 1) Fotografía institucional oficial (.gob.ec / .net.ec)
 * 2) Stock libre de Pexels si hay PEXELS_API_KEY configurada
 * 3) Banco fotográfico editorial local verificado de Cuenca y Ecuador
 */
export async function resolveVisualsForArticle(input: {
  slug: string;
  category: string;
  title: string;
  sourceName: string;
  tags: string[];
  officialImageUrl?: string;
  visualQueries?: string[];
  locationQuery?: string;
  webPublicDir: string;
  repoRoot: string;
}): Promise<ResolvedVisuals> {
  const outNewsDir = resolve(input.webPublicDir, 'images/news');
  const tempVisualDir = resolve(input.repoRoot, 'apps/pipeline/out/tmp-visuals');
  if (!existsSync(outNewsDir)) mkdirSync(outNewsDir, { recursive: true });
  if (!existsSync(tempVisualDir)) mkdirSync(tempVisualDir, { recursive: true });

  const localBank = pickLocalPhotos(
    `${input.title} ${input.tags.join(' ')} ${input.category}`,
    input.category,
    input.webPublicDir
  );

  const targetCover = resolve(outNewsDir, `${input.slug}-cover.webp`);
  let primaryPhotoPath = localBank.primary;
  let secondaryPhotoPath = localBank.secondary;
  let credit = `Gráfica editorial Cholofino · Fuente: ${input.sourceName}`;

  // 1. Foto institucional oficial si existe
  if (input.officialImageUrl && isOfficialUrl(input.officialImageUrl)) {
    const ok = await downloadAndValidatePhoto(input.officialImageUrl, targetCover);
    if (ok) {
      primaryPhotoPath = targetCover;
      credit = `Foto institucional: ${input.sourceName}`;
    }
  }

  // 2. Stock libre (Pexels si hay API key, o Openverse CC comercial sin API key)
  const query = input.visualQueries?.[0] || `${input.category} city ecuador`;
  const stock = (await fetchPexelsPhoto(query)) || (await fetchOpenversePhoto(query));

  if (stock) {
    const dest =
      primaryPhotoPath === targetCover
        ? resolve(tempVisualDir, `${input.slug}-sec.webp`)
        : targetCover;
    const ok = await downloadAndValidatePhoto(stock.url, dest);
    if (ok) {
      if (dest === targetCover) {
        primaryPhotoPath = targetCover;
        credit = `${stock.creditLabel} · Fuente informativa: ${input.sourceName}`;
      } else {
        secondaryPhotoPath = dest;
      }
    }
  }

  // 3. Mapa real OpenStreetMap del sector/avenida si la nota tiene ubicación específica
  let mapImageRelativePath: string | undefined;
  let locationLabel: string | undefined;
  if (input.locationQuery) {
    const mapRes = await generateCuencaOsmMap({
      locationQuery: input.locationQuery,
      slug: input.slug,
      webPublicDir: input.webPublicDir,
      repoRoot: input.repoRoot,
    });
    if (mapRes) {
      mapImageRelativePath = mapRes.webMapRelativePath;
      locationLabel = mapRes.resolvedLabel;
      secondaryPhotoPath = mapRes.videoMapAbsolutePath;
    }
  }

  return {
    primaryPhotoPath,
    secondaryPhotoPath,
    imageCredit: credit,
    mapImageRelativePath,
    locationLabel,
  };
}
