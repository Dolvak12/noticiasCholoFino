import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { BOT_USER_AGENT } from '../config/sources.js';
import { generateAiEditorialImage, isHardNewsSensitiveForAi } from './aiEditorialImageGenerator.js';
import { generateUniqueEditorialCover } from './editorialFallbackCover.js';
import { detectFeaturedPeople, fetchPersonCandidates } from './entityPortraitResolver.js';
import { computeImageDHash, isVisuallyDuplicate } from './imageDedup.js';
import { generateCuencaOsmMap, geocodeCuencaLocation } from './osmMapGenerator.js';
import { fetchPixabayPhotos } from './pixabayClient.js';

export interface ResolvedVisuals {
  primaryPhotoPath: string;
  secondaryPhotoPath: string;
  tertiaryPhotoPath: string;
  imageCredit: string;
  mapImageRelativePath?: string;
  locationLabel?: string;
  featuredPerson?: string;
}

interface UsedImageEntry {
  key: string;
  usedAt: string;
  dhash?: string;
}

interface CandidatePhoto {
  url: string;
  creditLabel: string;
  dedupKey?: string;
}

interface ExistingCoverIndex {
  md5s: Set<string>;
  dhashes: Set<string>;
}

const MAX_USED_IMAGES_HISTORY = 1000;

const UNWANTED_COMMONS_RE =
  /(logo|flag|coat_of_arms|escudo|bandera|map|mapa|icon|signature|firma|sello|chart|diagram|seal|emblem|embassy|ambassador|diplomat|handshake|portrait_of|award|ceremony|senate|congress)/i;

function buildSmartVisualQueries(input: {
  title: string;
  category: string;
  zone: string;
  visualQueries?: string[];
}): [string, string, string] {
  const titleNorm = input.title
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  const topicMap: Array<[RegExp, string]> = [
    [/puente|rio|socav|colaps|inund|lluvia|desbord/, 'flooded mountain river bridge andes'],
    [/via|carretera|asfalto|bacheo|derrumbe|autopista/, 'mountain highway road construction andes'],
    [/agua|etapa|alcantarillado|tuberia|potable/, 'water treatment pipes reservoir'],
    [/tranvia|bus|transito|movilidad|calle|avenida/, 'city light rail tram street'],
    [/energia|luz|hidroelectric|paute|mazar|centrosur/, 'hydroelectric dam reservoir'],
    [/salud|hospital|medicina|iess|vacuna/, 'modern hospital medical care'],
    [/escuela|colegio|universidad|educacion|infantil|ninos/, 'school classroom architecture'],
    [/seguridad|policia|ecu.?911|delito|extorsion|operativo/, 'police patrol city street'],
    [/futbol|estadio|deportivo|liga|gol/, 'football stadium match'],
    [/cultura|museo|arte|feria|navidad|nino viajero|iglesia/, 'historic colonial church plaza'],
  ];

  const topicMatched = topicMap.find(([re]) => re.test(titleNorm))?.[1];
  const categoryVisuals: Record<string, string> = {
    politica: 'government city hall architecture',
    actualidad: 'andean city street architecture',
    negocios: 'urban commerce business district',
    deportes: 'stadium football athletics',
    cultura: 'historic colonial city architecture',
  };

  const rawList = (input.visualQueries || [])
    .map((q) => q.replace(/\s+/g, ' ').trim())
    .filter((q) => q.length >= 4 && !/^(politica|actualidad|negocios|deportes|cultura|ecuador)$/i.test(q));

  const zoneClean = input.zone?.trim() || 'Cuenca';
  const pool = Array.from(
    new Set(
      [
        ...rawList,
        topicMatched,
        `${zoneClean} Ecuador`,
        categoryVisuals[input.category] || 'andean city street',
        'Cuenca Ecuador architecture',
      ].filter((q): q is string => Boolean(q && q.trim()))
    )
  );

  return [
    pool[0] || 'Cuenca Ecuador',
    pool[1] || `${zoneClean} Ecuador cityscape`,
    pool[2] || 'Cuenca Ecuador architecture',
  ];
}

function getUsedImagesPath(repoRoot: string): string {
  return resolve(repoRoot, 'data/used-images.json');
}

function loadUsedImages(repoRoot: string): UsedImageEntry[] {
  const path = getUsedImagesPath(repoRoot);
  if (!existsSync(path)) return [];
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf-8'));
    if (!Array.isArray(parsed)) return [];
    const out: UsedImageEntry[] = [];
    for (const item of parsed) {
      if (!item || typeof item.key !== 'string' || typeof item.usedAt !== 'string') continue;
      out.push({
        key: item.key,
        usedAt: item.usedAt,
        ...(typeof item.dhash === 'string' && item.dhash ? { dhash: item.dhash } : {}),
      });
    }
    return out;
  } catch {
    return [];
  }
}

function saveUsedImages(
  repoRoot: string,
  existing: UsedImageEntry[],
  newEntries: Array<{ key: string; dhash?: string }>
): void {
  const path = getUsedImagesPath(repoRoot);
  const now = new Date().toISOString();
  const newKeySet = new Set(newEntries.map((e) => e.key).filter(Boolean));
  const filtered = existing.filter((e) => !newKeySet.has(e.key));
  const appended: UsedImageEntry[] = newEntries
    .filter((e) => Boolean(e.key))
    .map((e) => ({
      key: e.key,
      usedAt: now,
      ...(e.dhash ? { dhash: e.dhash } : {}),
    }));
  const merged = [...filtered, ...appended].slice(-MAX_USED_IMAGES_HISTORY);
  const dir = resolve(repoRoot, 'data');
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  writeFileSync(path, JSON.stringify(merged, null, 2) + '\n', 'utf-8');
}

function isOfficialUrl(urlStr?: string): boolean {
  if (!urlStr) return false;
  try {
    const h = new URL(urlStr).hostname.toLowerCase();
    return h.endsWith('.gob.ec') || h.endsWith('.net.ec') || h.endsWith('.edu.ec');
  } catch {
    return false;
  }
}

async function isStockImageRelevantToArticle(
  imgBuf: Buffer,
  title: string,
  category: string
): Promise<boolean> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return true;

  try {
    const thumb = await sharp(imgBuf)
      .resize(512, 320, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 70 })
      .toBuffer();

    const model = (process.env.GEMINI_MODEL || 'gemini-2.5-flash-lite').trim();
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const prompt = `Responde SOLO SI o NO. ¿Esta foto es visualmente coherente y apropiada para ilustrar esta noticia de Cuenca/Ecuador sin parecer fuera de lugar ni engañosa? Titular: "${title}" (Categoría: ${category})`;

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(5500),
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              { text: prompt },
              {
                inlineData: {
                  mimeType: 'image/jpeg',
                  data: thumb.toString('base64'),
                },
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0,
          maxOutputTokens: 16,
        },
      }),
    });

    if (!res.ok) return true;
    const json = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const answer = (json.candidates?.[0]?.content?.parts?.[0]?.text || '')
      .trim()
      .toUpperCase();
    if (/^NO\b/.test(answer)) {
      console.log(`[VisualResolver] Stock descartado por coherencia Gemini Vision para: ${title}`);
      return false;
    }
    return true;
  } catch {
    return true;
  }
}

async function loadExistingCoverIndex(
  outNewsDir: string,
  usedEntries: UsedImageEntry[],
  excludePath?: string
): Promise<ExistingCoverIndex> {
  const md5s = new Set<string>();
  const dhashes = new Set<string>();

  for (const entry of usedEntries) {
    if (entry.dhash && /^[0-9a-f]{16}$/i.test(entry.dhash)) {
      dhashes.add(entry.dhash);
    }
  }

  if (!existsSync(outNewsDir)) return { md5s, dhashes };

  const files = readdirSync(outNewsDir).filter((f) => f.endsWith('-cover.webp'));
  for (const f of files) {
    const abs = resolve(outNewsDir, f);
    if (excludePath && abs === excludePath) continue;
    try {
      const buf = readFileSync(abs);
      md5s.add(createHash('md5').update(buf).digest('hex'));
      const dhash = await computeImageDHash(buf);
      dhashes.add(dhash);
    } catch {
      // ignorar lectura parcial
    }
  }

  return { md5s, dhashes };
}

async function downloadAndValidatePhoto(
  url: string,
  outPath: string,
  existingIndex?: ExistingCoverIndex,
  isPortrait = false,
  verifyRelevance?: { title: string; category: string }
): Promise<{ ok: boolean; dhash?: string }> {
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(9000),
      headers: {
        'User-Agent': BOT_USER_AGENT,
        Accept: 'image/*',
      },
    });
    if (!res.ok) return { ok: false };
    const mime = res.headers.get('content-type')?.toLowerCase() || '';
    if (!mime.startsWith('image/') || mime.includes('svg')) return { ok: false };
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength < 6000 || buf.byteLength > 8 * 1024 * 1024) return { ok: false };

    const meta = await sharp(buf).metadata();
    const minW = isPortrait ? 420 : 600;
    const minH = isPortrait ? 350 : 350;
    if (!meta.width || !meta.height || meta.width < minW || meta.height < minH) {
      return { ok: false };
    }

    const cropPosition = isPortrait && meta.height > meta.width ? 'north' : 'attention';
    const outBuf = await sharp(buf)
      .resize(1200, 675, { fit: 'cover', position: cropPosition })
      .webp({ quality: 86 })
      .toBuffer();

    const md5 = createHash('md5').update(outBuf).digest('hex');
    if (existingIndex?.md5s.has(md5)) {
      return { ok: false };
    }

    const dhash = await computeImageDHash(outBuf);
    if (existingIndex && isVisuallyDuplicate(dhash, existingIndex.dhashes, 8)) {
      console.log(`[VisualResolver] Imagen descartada por similitud perceptual (dHash ${dhash}): ${url}`);
      return { ok: false };
    }

    if (verifyRelevance) {
      const relevant = await isStockImageRelevantToArticle(
        buf,
        verifyRelevance.title,
        verifyRelevance.category
      );
      if (!relevant) return { ok: false };
    }

    writeFileSync(outPath, outBuf);
    existingIndex?.md5s.add(md5);
    existingIndex?.dhashes.add(dhash);
    return { ok: true, dhash };
  } catch {
    return { ok: false };
  }
}

async function fetchPexelsPhotos(query: string): Promise<CandidatePhoto[]> {
  const key = process.env.PEXELS_API_KEY?.trim();
  if (!key) return [];
  try {
    const res = await fetch(
      `https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&per_page=10`,
      {
        signal: AbortSignal.timeout(7000),
        headers: { Authorization: key },
      }
    );
    if (!res.ok) return [];
    const data = (await res.json()) as {
      photos?: Array<{ id?: number; src?: { large2x?: string; large?: string }; photographer?: string }>;
    };
    const out: CandidatePhoto[] = [];
    for (const p of data.photos || []) {
      const url = p?.src?.large2x || p?.src?.large;
      if (!url) continue;
      const author = p?.photographer || 'Pexels';
      out.push({
        url,
        creditLabel: `Fotografía: ${author} (Pexels)`,
        ...(p?.id ? { dedupKey: `pexels:${p.id}` } : {}),
      });
    }
    return out;
  } catch {
    return [];
  }
}

interface WikimediaPagesPayload {
  query?: {
    pages?: Record<
      string,
      {
        title?: string;
        imageinfo?: Array<{
          url?: string;
          thumburl?: string;
          mime?: string;
          width?: number;
          height?: number;
          extmetadata?: {
            Artist?: { value?: string };
            LicenseShortName?: { value?: string };
          };
        }>;
      }
    >;
  };
}

function extractWikimediaCandidates(data: WikimediaPagesPayload): CandidatePhoto[] {
  const pages = Object.values(data.query?.pages || {});
  const out: CandidatePhoto[] = [];
  for (const page of pages) {
    const title = page.title || '';
    if (UNWANTED_COMMONS_RE.test(title)) continue;
    const info = page.imageinfo?.[0];
    if (!info) continue;
    const mime = (info.mime || '').toLowerCase();
    if (mime !== 'image/jpeg' && mime !== 'image/png') continue;
    if ((info.width ?? 0) < 900 || (info.height ?? 0) < 500) continue;

    const url = (info.thumburl || info.url || '').trim();
    if (!url.startsWith('https://')) continue;

    const rawArtist = info.extmetadata?.Artist?.value || 'Wikimedia Commons';
    const artist =
      rawArtist.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim().slice(0, 48) || 'Colaborador';
    const lic = (info.extmetadata?.LicenseShortName?.value || 'CC').trim();
    out.push({
      url,
      dedupKey: title ? `commons:${title}` : url,
      creditLabel: `Foto: ${artist} (${lic} · Wikimedia Commons)`,
    });
  }
  return out;
}

async function fetchWikimediaCommonsQuery(apiUrl: string): Promise<CandidatePhoto[]> {
  try {
    const res = await fetch(apiUrl, {
      signal: AbortSignal.timeout(8500),
      headers: {
        'User-Agent': BOT_USER_AGENT,
        Accept: 'application/json',
      },
    });
    if (!res.ok) return [];
    const data = (await res.json()) as WikimediaPagesPayload;
    return extractWikimediaCandidates(data);
  } catch {
    return [];
  }
}

async function fetchWikimediaCommonsPhotos(query: string, gsroffset = 0): Promise<CandidatePhoto[]> {
  const offsetParam = gsroffset > 0 ? `&gsroffset=${gsroffset}` : '';
  const apiUrl =
    'https://commons.wikimedia.org/w/api.php?action=query&generator=search' +
    `&gsrsearch=${encodeURIComponent(query)}` +
    `&gsrnamespace=6&gsrlimit=12${offsetParam}&prop=imageinfo&iiprop=url|size|mime|extmetadata&iiurlwidth=1280&format=json`;
  return fetchWikimediaCommonsQuery(apiUrl);
}

/**
 * Queries Wikimedia Commons geotagged photographs near a Cuenca/Azuay location.
 */
export async function fetchWikimediaGeosearchPhotos(locationQuery: string): Promise<CandidatePhoto[]> {
  const geo = await geocodeCuencaLocation(locationQuery);
  if (!geo) return [];

  const apiUrl =
    'https://commons.wikimedia.org/w/api.php?action=query&generator=geosearch' +
    `&ggscoord=${encodeURIComponent(`${geo.lat}|${geo.lon}`)}` +
    '&ggsradius=10000&ggsnamespace=6&ggslimit=12&prop=imageinfo&iiprop=url|size|mime|extmetadata&iiurlwidth=1280&format=json';
  return fetchWikimediaCommonsQuery(apiUrl);
}

async function fetchOpenversePhotos(query: string): Promise<CandidatePhoto[]> {
  try {
    const apiUrl =
      `https://api.openverse.org/v1/images/?q=${encodeURIComponent(query)}` +
      '&license_type=commercial&page_size=15';
    const res = await fetch(apiUrl, {
      signal: AbortSignal.timeout(8000),
      headers: {
        'User-Agent': BOT_USER_AGENT,
        Accept: 'application/json',
      },
    });
    if (!res.ok) return [];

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
    const out: CandidatePhoto[] = [];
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
      out.push({
        url,
        dedupKey: url,
        creditLabel: `Foto: ${author} (CC ${lic.toUpperCase()} · Openverse)`,
      });
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Resuelve hasta 3 apoyos visuales distintos y sin repetición perceptual para web y video:
 * 1) Fotografía institucional oficial (.gob.ec / .net.ec / .edu.ec)
 * 1.5) Retrato verificado de persona protagonista
 * 2) Wikimedia Commons + Pixabay API (caché 24h) + Pexels + Openverse con filtro dHash + Gemini Vision
 * 3) Mapa real OpenStreetMap del sector/avenida
 * 4) Placa tipográfica editorial única Satori (cero reciclaje de 5 fallbacks genéricos)
 */
export async function resolveVisualsForArticle(input: {
  slug: string;
  category: string;
  zone?: string;
  title: string;
  sourceName: string;
  tags: string[];
  officialImageUrl?: string;
  visualQueries?: string[];
  locationQuery?: string;
  webPublicDir: string;
  repoRoot: string;
  dryRun?: boolean;
}): Promise<ResolvedVisuals> {
  const outNewsDir = resolve(input.webPublicDir, 'images/news');
  const tempVisualDir = resolve(input.repoRoot, 'apps/pipeline/out/tmp-visuals');
  if (!existsSync(outNewsDir)) mkdirSync(outNewsDir, { recursive: true });
  if (!existsSync(tempVisualDir)) mkdirSync(tempVisualDir, { recursive: true });

  const usedEntries = loadUsedImages(input.repoRoot);
  const usedSet = new Set(usedEntries.map((e) => e.key));
  const newlyUsedEntries: Array<{ key: string; dhash?: string }> = [];

  const targetCover = resolve(outNewsDir, `${input.slug}-cover.webp`);
  const secTempPath = resolve(tempVisualDir, `${input.slug}-sec.webp`);
  const tertTempPath = resolve(tempVisualDir, `${input.slug}-tert.webp`);
  const existingCoverIndex = await loadExistingCoverIndex(outNewsDir, usedEntries, targetCover);

  let primaryPhotoPath = targetCover;
  let secondaryPhotoPath = targetCover;
  let tertiaryPhotoPath = targetCover;
  let hasRealPrimary = false;
  let hasRealSecondary = false;
  let hasRealTertiary = false;
  let featuredPerson: string | undefined;
  let credit = `Gráfica editorial única Cholofino · Fuente: ${input.sourceName}`;

  // 1. Foto institucional oficial si existe y no fue usada recientemente
  if (input.officialImageUrl && isOfficialUrl(input.officialImageUrl) && !usedSet.has(input.officialImageUrl)) {
    const res = await downloadAndValidatePhoto(input.officialImageUrl, targetCover, existingCoverIndex);
    if (res.ok) {
      primaryPhotoPath = targetCover;
      hasRealPrimary = true;
      credit = `Foto institucional: ${input.sourceName}`;
      usedSet.add(input.officialImageUrl);
      newlyUsedEntries.push({ key: input.officialImageUrl, dhash: res.dhash });
    }
  }

  // 1.5 Retrato real de la persona o autoridad protagonista (desactivado en crimen/sucesos)
  const blockSensitivePortraits = isHardNewsSensitiveForAi(input.title, input.category);
  if (blockSensitivePortraits) {
    console.log(
      '[VisualResolver] Retratos automáticos desactivados por política editorial (sucesos/crimen)'
    );
  }
  const detectedPeople = blockSensitivePortraits
    ? []
    : detectFeaturedPeople(input.title, input.tags);
  if (detectedPeople.length > 0 && (!hasRealPrimary || !hasRealSecondary)) {
    for (const personName of detectedPeople.slice(0, 2)) {
      if (hasRealPrimary && hasRealSecondary) break;
      const personCandidates = await fetchPersonCandidates(personName);
      for (const cand of personCandidates) {
        if (hasRealPrimary && hasRealSecondary) break;
        if (usedSet.has(cand.url)) continue;

        if (!hasRealPrimary) {
          const res = await downloadAndValidatePhoto(cand.url, targetCover, existingCoverIndex, true);
          if (res.ok) {
            primaryPhotoPath = targetCover;
            hasRealPrimary = true;
            featuredPerson = cand.personName;
            credit = `${cand.creditLabel} · Fuente informativa: ${input.sourceName}`;
            usedSet.add(cand.url);
            newlyUsedEntries.push({ key: cand.url, dhash: res.dhash });
            continue;
          }
        }

        if (!hasRealSecondary) {
          const res = await downloadAndValidatePhoto(cand.url, secTempPath, existingCoverIndex, true);
          if (res.ok) {
            secondaryPhotoPath = secTempPath;
            hasRealSecondary = true;
            featuredPerson = featuredPerson || cand.personName;
            usedSet.add(cand.url);
            newlyUsedEntries.push({ key: cand.url, dhash: res.dhash });
          }
        }
      }
    }
  }

  // 2. Pool diverso: Wikimedia Commons (paginado) + Pixabay API (caché 24h) + Pexels + Openverse
  const [primaryQuery, secondaryQuery, tertiaryQuery] = buildSmartVisualQueries({
    title: input.title,
    category: input.category,
    zone: input.zone || 'Cuenca',
    visualQueries: input.visualQueries,
  });

  const slugHash = createHash('md5').update(input.slug).digest().readUInt32BE(0);
  const commonsOffset = (slugHash % 3) * 10;
  const pixabayAltPage = (slugHash % 3) + 1;
  const geoLocationQuery =
    input.locationQuery ||
    (input.zone && !/^ecuador$/i.test(input.zone.trim()) ? input.zone : undefined);

  const [
    geoCommons,
    commons1,
    commons2,
    commons3,
    pixabayEs1,
    pixabayEn1,
    pixabayAlt,
    pexels1,
    openverse1,
  ] = await Promise.all([
    geoLocationQuery ? fetchWikimediaGeosearchPhotos(geoLocationQuery) : Promise.resolve([]),
    fetchWikimediaCommonsPhotos(primaryQuery, 0),
    fetchWikimediaCommonsPhotos(secondaryQuery, commonsOffset),
    fetchWikimediaCommonsPhotos(tertiaryQuery, commonsOffset),
    fetchPixabayPhotos({
      query: primaryQuery,
      lang: 'es',
      category: input.category,
      page: 1,
      repoRoot: input.repoRoot,
    }),
    fetchPixabayPhotos({
      query: primaryQuery,
      lang: 'en',
      category: input.category,
      page: 1,
      repoRoot: input.repoRoot,
    }),
    fetchPixabayPhotos({
      query: secondaryQuery,
      lang: 'en',
      category: input.category,
      page: pixabayAltPage,
      repoRoot: input.repoRoot,
    }),
    fetchPexelsPhotos(primaryQuery),
    fetchOpenversePhotos(primaryQuery),
  ]);

  const openStockCandidates: CandidatePhoto[] = [
    ...geoCommons,
    ...commons1,
    ...pixabayEs1,
    ...pixabayEn1,
    ...commons2,
    ...pixabayAlt,
    ...pexels1,
    ...commons3,
    ...openverse1.filter((c) => !UNWANTED_COMMONS_RE.test(c.url)),
  ];

  // Si todas las fotos iniciales ya estaban usadas, pedir página 2 de Pixabay antes de caer a mapa/placa
  const unseenCount = openStockCandidates.filter(
    (c) => !usedSet.has(c.dedupKey || c.url)
  ).length;
  if (unseenCount < 3) {
    const pixabayPage2 = await fetchPixabayPhotos({
      query: primaryQuery,
      lang: 'en',
      category: input.category,
      page: 2,
      repoRoot: input.repoRoot,
    });
    openStockCandidates.push(...pixabayPage2);
  }

  const relevanceInput = { title: input.title, category: input.category };

  for (const cand of openStockCandidates) {
    if (hasRealPrimary && hasRealSecondary && hasRealTertiary) break;
    const dedupKey = cand.dedupKey || cand.url;
    if (usedSet.has(dedupKey) || usedSet.has(cand.url)) continue;

    if (!hasRealPrimary) {
      const res = await downloadAndValidatePhoto(
        cand.url,
        targetCover,
        existingCoverIndex,
        false,
        relevanceInput
      );
      if (res.ok) {
        primaryPhotoPath = targetCover;
        hasRealPrimary = true;
        credit = `${cand.creditLabel} · Fuente informativa: ${input.sourceName}`;
        usedSet.add(dedupKey);
        newlyUsedEntries.push({ key: dedupKey, dhash: res.dhash });
        continue;
      }
    }

    if (!hasRealSecondary) {
      const res = await downloadAndValidatePhoto(
        cand.url,
        secTempPath,
        existingCoverIndex,
        false,
        relevanceInput
      );
      if (res.ok) {
        secondaryPhotoPath = secTempPath;
        hasRealSecondary = true;
        usedSet.add(dedupKey);
        newlyUsedEntries.push({ key: dedupKey, dhash: res.dhash });
        continue;
      }
    }

    if (!hasRealTertiary) {
      const res = await downloadAndValidatePhoto(
        cand.url,
        tertTempPath,
        existingCoverIndex,
        false,
        relevanceInput
      );
      if (res.ok) {
        tertiaryPhotoPath = tertTempPath;
        hasRealTertiary = true;
        usedSet.add(dedupKey);
        newlyUsedEntries.push({ key: dedupKey, dhash: res.dhash });
      }
    }
  }

  // 3. Mapa sectorial (satelital Esri si aplica emergencia/vialidad/parroquia, OSM en caso contrario)
  const satHaystack = `${input.title} ${input.category} ${input.locationQuery || ''}`
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  const useSatelliteMap =
    /(via|carretera|derrumbe|inund|lluvia|rio|puente|cierre|choque|accidente|molleturo|desbord|incendio|deslizamiento|socav|corte de agua)/i.test(
      satHaystack
    );

  let mapImageRelativePath: string | undefined;
  let locationLabel: string | undefined;
  let generatedMapAbsPath: string | undefined;
  let mapWebAbsPath: string | undefined;
  let mapAttrLabel = 'OpenStreetMap';

  const effectiveLocationQuery = input.locationQuery || (!hasRealPrimary ? input.zone : undefined);
  if (effectiveLocationQuery) {
    const mapRes = await generateCuencaOsmMap({
      locationQuery: effectiveLocationQuery,
      slug: input.slug,
      webPublicDir: input.webPublicDir,
      repoRoot: input.repoRoot,
      style: useSatelliteMap ? 'satellite' : 'osm',
    });
    if (mapRes) {
      mapImageRelativePath = mapRes.webMapRelativePath;
      locationLabel = mapRes.resolvedLabel;
      generatedMapAbsPath = mapRes.videoMapAbsolutePath;
      mapWebAbsPath = mapRes.webMapAbsolutePath;
      mapAttrLabel = (mapRes.mapAttribution || 'OpenStreetMap').replace(/^©\s*/, '');
      if (!hasRealTertiary) {
        tertiaryPhotoPath = mapRes.videoMapAbsolutePath;
        hasRealTertiary = true;
      }
      const preferMapAsCover = isHardNewsSensitiveForAi(input.title, input.category) || useSatelliteMap;
      if (!hasRealPrimary && preferMapAsCover && existsSync(mapRes.webMapAbsolutePath)) {
        copyFileSync(mapRes.webMapAbsolutePath, targetCover);
        primaryPhotoPath = targetCover;
        hasRealPrimary = true;
        credit = `Mapa sectorial: ${mapRes.resolvedLabel} (${mapAttrLabel}) · Fuente: ${input.sourceName}`;
      }
    }
  }

  // 4. Ilustración editorial IA al momento (con guardrails éticos + Gemini Vision QA + dHash)
  if (!hasRealPrimary) {
    const aiRes = await generateAiEditorialImage({
      outPath: targetCover,
      slug: input.slug,
      title: input.title,
      category: input.category,
      zone: input.zone,
      sourceName: input.sourceName,
      existingDHashes: existingCoverIndex.dhashes,
    });
    if (aiRes.ok) {
      primaryPhotoPath = targetCover;
      hasRealPrimary = true;
      credit = aiRes.creditLabel || `Ilustración editorial IA (referencial) · Fuente informativa: ${input.sourceName}`;
      if (aiRes.dhash) existingCoverIndex.dhashes.add(aiRes.dhash);
      newlyUsedEntries.push({
        key: `ai:${input.slug}`,
        ...(aiRes.dhash ? { dhash: aiRes.dhash } : {}),
      });
    }
  }

  // 5. Respaldo final: mapa si existía o placa editorial tipográfica única Satori
  if (!hasRealPrimary && mapWebAbsPath && existsSync(mapWebAbsPath)) {
    copyFileSync(mapWebAbsPath, targetCover);
    primaryPhotoPath = targetCover;
    hasRealPrimary = true;
    credit = `Mapa sectorial: ${locationLabel || input.zone || 'Cuenca'} (${mapAttrLabel}) · Fuente: ${input.sourceName}`;
  }

  if (!hasRealPrimary) {
    await generateUniqueEditorialCover({
      outPath: targetCover,
      title: input.title,
      category: input.category,
      zone: input.zone,
      sourceName: input.sourceName,
    });
    primaryPhotoPath = targetCover;
    hasRealPrimary = true;
    credit = `Placa editorial Cholofino · Fuente informativa: ${input.sourceName}`;
  }

  if (!hasRealSecondary) {
    secondaryPhotoPath =
      generatedMapAbsPath && existsSync(generatedMapAbsPath)
        ? generatedMapAbsPath
        : primaryPhotoPath;
  }
  if (!hasRealTertiary) {
    tertiaryPhotoPath =
      generatedMapAbsPath && existsSync(generatedMapAbsPath)
        ? generatedMapAbsPath
        : secondaryPhotoPath;
  }

  if (!input.dryRun && newlyUsedEntries.length > 0) {
    saveUsedImages(input.repoRoot, usedEntries, newlyUsedEntries);
  }

  return {
    primaryPhotoPath,
    secondaryPhotoPath,
    tertiaryPhotoPath,
    imageCredit: credit,
    mapImageRelativePath,
    locationLabel,
    featuredPerson,
  };
}
