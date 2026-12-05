import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import sharp from 'sharp';
import { BOT_USER_AGENT } from '../config/sources.js';
import { detectFeaturedPeople, fetchPersonCandidates } from './entityPortraitResolver.js';
import { generateCuencaOsmMap } from './osmMapGenerator.js';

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
}

interface CandidatePhoto {
  url: string;
  creditLabel: string;
}

const KEYWORD_COVER_BANK: Array<{ match: RegExp; cover: string }> = [
  {
    match: /discapacidad|inclusion|social|cafeteria|ciudadania|atencion/i,
    cover: 'images/news/municipio-cuenca-refuerza-vigilancia-centro-historico-cover.webp',
  },
  {
    match: /etapa|agua potable|alcantarillado|tuberia|planilla/i,
    cover: 'images/news/etapa-anuncia-trabajos-red-agua-potable-norte-cuenca-cover.webp',
  },
  {
    match: /tranvia|bus|pasajero|estacion|transporte|movilidad|choque|transito|amazonas/i,
    cover: 'images/news/tranvia-cuenca-supera-50-mil-pasajeros-feriado-cover.webp',
  },
  {
    match:
      /via|vial|carretera|cierre|derrumbe|bacheo|giron|prefectura|molleturo|desbordamiento|inundacion|rio|puente|lluvia|deslizamiento/i,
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
    [/puente|rio|socav|colaps|inund|lluvia/, 'river bridge andes ecuador'],
    [/via|carretera|asfalto|bacheo|derrumbe|autopista/, 'mountain highway construction ecuador'],
    [/agua|etapa|alcantarillado|tuberia|potable/, 'water reservoir river cuenca ecuador'],
    [/tranvia|bus|transito|movilidad|calle|avenida/, 'Cuenca Ecuador street tram'],
    [/energia|luz|hidroelectric|paute|mazar|centrosur/, 'hydroelectric dam ecuador'],
    [/salud|hospital|medicina|iess|vacuna/, 'hospital clinic medical building'],
    [/escuela|colegio|universidad|educacion|infantil|ninos/, 'school classroom architecture'],
    [/seguridad|policia|ecu.?911|delito|extorsion|operativo/, 'Cuenca Ecuador police patrol city'],
    [/futbol|estadio|deportivo|liga|gol/, 'football stadium match'],
    [/cultura|museo|arte|feria|navidad|nino viajero|iglesia/, 'Cuenca Ecuador historic center cathedral'],
  ];

  const topicMatched = topicMap.find(([re]) => re.test(titleNorm))?.[1];
  const categoryVisuals: Record<string, string> = {
    politica: 'Cuenca Ecuador Parque Calderon architecture',
    actualidad: 'Cuenca Ecuador cityscape',
    negocios: 'Cuenca Ecuador downtown commerce',
    deportes: 'Estadio Alejandro Serrano Aguilar Cuenca',
    cultura: 'Cuenca Ecuador historic architecture',
  };

  const rawList = (input.visualQueries || []).filter(
    (q) => q && !/^(politica|actualidad|negocios|ecuador)$/i.test(q.trim())
  );

  const q1 = topicMatched || rawList[0] || categoryVisuals[input.category] || 'Cuenca Ecuador';
  const q2 = rawList[1] && !/politica/i.test(rawList[1]) ? rawList[1] : `${input.zone} Ecuador cityscape`;
  const q3 = 'Cuenca Ecuador architecture';
  return [q1, q2, q3];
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
    return parsed.filter(
      (item): item is UsedImageEntry =>
        Boolean(item && typeof item.key === 'string' && typeof item.usedAt === 'string')
    );
  } catch {
    return [];
  }
}

function saveUsedImages(repoRoot: string, existing: UsedImageEntry[], newKeys: string[]): void {
  const path = getUsedImagesPath(repoRoot);
  const now = new Date().toISOString();
  const filtered = existing.filter((e) => !newKeys.includes(e.key));
  const appended = newKeys.filter(Boolean).map((key) => ({ key, usedAt: now }));
  const merged = [...filtered, ...appended].slice(-30);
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

function loadExistingCoverHashes(outNewsDir: string, excludePath?: string): Set<string> {
  const hashes = new Set<string>();
  if (!existsSync(outNewsDir)) return hashes;
  const files = readdirSync(outNewsDir)
    .filter((f) => f.endsWith('-cover.webp'))
    .slice(-45);
  for (const f of files) {
    const abs = resolve(outNewsDir, f);
    if (excludePath && abs === excludePath) continue;
    try {
      const md5 = createHash('md5').update(readFileSync(abs)).digest('hex');
      hashes.add(md5);
    } catch {
      // ignorar lectura parcial
    }
  }
  return hashes;
}

async function downloadAndValidatePhoto(
  url: string,
  outPath: string,
  existingHashes?: Set<string>,
  isPortrait = false,
  verifyRelevance?: { title: string; category: string }
): Promise<boolean> {
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(9000),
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
    const minW = isPortrait ? 420 : 600;
    const minH = isPortrait ? 350 : 350;
    if (!meta.width || !meta.height || meta.width < minW || meta.height < minH) return false;

    const cropPosition =
      isPortrait && meta.height > meta.width ? 'north' : 'attention';
    const outBuf = await sharp(buf)
      .resize(1200, 675, { fit: 'cover', position: cropPosition })
      .webp({ quality: 86 })
      .toBuffer();

    const md5 = createHash('md5').update(outBuf).digest('hex');
    if (existingHashes?.has(md5)) {
      return false;
    }

    if (verifyRelevance) {
      const relevant = await isStockImageRelevantToArticle(
        buf,
        verifyRelevance.title,
        verifyRelevance.category
      );
      if (!relevant) return false;
    }

    writeFileSync(outPath, outBuf);
    existingHashes?.add(md5);
    return true;
  } catch {
    return false;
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
      photos?: Array<{ src?: { large2x?: string; large?: string }; photographer?: string }>;
    };
    const out: CandidatePhoto[] = [];
    for (const p of data.photos || []) {
      const url = p?.src?.large2x || p?.src?.large;
      if (!url) continue;
      const author = p?.photographer || 'Pexels';
      out.push({ url, creditLabel: `Fotografía: ${author} (Pexels)` });
    }
    return out;
  } catch {
    return [];
  }
}

async function fetchWikimediaCommonsPhotos(query: string): Promise<CandidatePhoto[]> {
  try {
    const apiUrl =
      'https://commons.wikimedia.org/w/api.php?action=query&generator=search' +
      `&gsrsearch=${encodeURIComponent(query)}` +
      '&gsrnamespace=6&gsrlimit=12&prop=imageinfo&iiprop=url|size|mime|extmetadata&iiurlwidth=1280&format=json';
    const res = await fetch(apiUrl, {
      signal: AbortSignal.timeout(8500),
      headers: {
        'User-Agent': BOT_USER_AGENT,
        Accept: 'application/json',
      },
    });
    if (!res.ok) return [];

    const data = (await res.json()) as {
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
    };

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
      const artist = rawArtist.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim().slice(0, 48) || 'Colaborador';
      const lic = (info.extmetadata?.LicenseShortName?.value || 'CC').trim();
      out.push({
        url,
        creditLabel: `Foto: ${artist} (${lic} · Wikimedia Commons)`,
      });
    }
    return out;
  } catch {
    return [];
  }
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
        creditLabel: `Foto: ${author} (CC ${lic.toUpperCase()} · Openverse)`,
      });
    }
    return out;
  } catch {
    return [];
  }
}

function pickLocalPhotos(
  haystack: string,
  category: string,
  webPublicDir: string,
  usedKeys: string[]
): { primary: string; secondary: string; tertiary: string } {
  const normalizedHaystack = haystack
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  const usedRank = new Map<string, number>();
  usedKeys.forEach((k, idx) => usedRank.set(k, idx + 1));

  const preferredPaths: string[] = [];
  for (const entry of KEYWORD_COVER_BANK) {
    if (entry.match.test(normalizedHaystack)) {
      const abs = resolve(webPublicDir, entry.cover);
      if (existsSync(abs) && !preferredPaths.includes(abs)) preferredPaths.push(abs);
    }
  }

  const fallbacksDir = resolve(webPublicDir, 'images/fallbacks');
  const fallbackPool: string[] = existsSync(fallbacksDir)
    ? readdirSync(fallbacksDir)
        .filter((f) => f.endsWith('.webp'))
        .map((f) => resolve(fallbacksDir, f))
    : [];

  const catFallback = resolve(webPublicDir, `images/fallbacks/${category || 'actualidad'}.webp`);
  const rawAll = Array.from(
    new Set([
      ...preferredPaths,
      ...(existsSync(catFallback) ? [catFallback] : []),
      ...fallbackPool,
    ])
  ).filter((p) => existsSync(p));

  // Priorizar imágenes NO usadas recientemente; dentro de usadas, las más antiguas primero
  const scored = rawAll.map((abs, origIdx) => {
    const relKey = `local:${basename(abs)}`;
    const rank = usedRank.get(relKey) ?? 0;
    const isKeywordMatch = preferredPaths.includes(abs) ? 1 : 0;
    return { abs, rank, isKeywordMatch, origIdx };
  });

  scored.sort((a, b) => {
    const aUnseen = a.rank === 0 ? 1 : 0;
    const bUnseen = b.rank === 0 ? 1 : 0;
    if (aUnseen !== bUnseen) return bUnseen - aUnseen;
    if (a.rank !== b.rank) return a.rank - b.rank;
    if (a.isKeywordMatch !== b.isKeywordMatch) return b.isKeywordMatch - a.isKeywordMatch;
    return a.origIdx - b.origIdx;
  });

  const primary = scored[0]?.abs || catFallback;
  const secondary = scored[1]?.abs || scored[0]?.abs || catFallback;
  const tertiary = scored[2]?.abs || scored[1]?.abs || scored[0]?.abs || catFallback;

  return { primary, secondary, tertiary };
}

/**
 * Resuelve hasta 3 apoyos visuales distintos y sin repetición reciente para web y video:
 * 1) Fotografía institucional oficial (.gob.ec / .net.ec)
 * 2) Wikimedia Commons (gratis, sin API key, fotos reales de Cuenca/Azuay/Ecuador)
 * 3) Stock libre de Pexels (si hay API key) u Openverse (sin API key)
 * 4) Mapa real OpenStreetMap del sector/avenida
 * 5) Banco fotográfico local rotativo anti-repetición (data/used-images.json)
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
  const newlyUsedKeys: string[] = [];

  const localBank = pickLocalPhotos(
    `${input.title} ${input.tags.join(' ')} ${input.category}`,
    input.category,
    input.webPublicDir,
    usedEntries.map((e) => e.key)
  );

  const targetCover = resolve(outNewsDir, `${input.slug}-cover.webp`);
  const secTempPath = resolve(tempVisualDir, `${input.slug}-sec.webp`);
  const tertTempPath = resolve(tempVisualDir, `${input.slug}-tert.webp`);
  const existingCoverHashes = loadExistingCoverHashes(outNewsDir, targetCover);

  let primaryPhotoPath = localBank.primary;
  let secondaryPhotoPath = localBank.secondary;
  let tertiaryPhotoPath = localBank.tertiary;
  let hasRealPrimary = false;
  let hasRealSecondary = false;
  let hasRealTertiary = false;
  let featuredPerson: string | undefined;
  let credit = `Gráfica editorial Cholofino · Fuente: ${input.sourceName}`;

  // 1. Foto institucional oficial si existe y no fue usada recientemente
  if (input.officialImageUrl && isOfficialUrl(input.officialImageUrl) && !usedSet.has(input.officialImageUrl)) {
    const ok = await downloadAndValidatePhoto(input.officialImageUrl, targetCover, existingCoverHashes);
    if (ok) {
      primaryPhotoPath = targetCover;
      hasRealPrimary = true;
      credit = `Foto institucional: ${input.sourceName}`;
      usedSet.add(input.officialImageUrl);
      newlyUsedKeys.push(input.officialImageUrl);
    }
  }

  // 1.5 Retrato real de la persona o autoridad protagonista cuando aplica
  const detectedPeople = detectFeaturedPeople(input.title, input.tags);
  if (detectedPeople.length > 0 && (!hasRealPrimary || !hasRealSecondary)) {
    for (const personName of detectedPeople.slice(0, 2)) {
      if (hasRealPrimary && hasRealSecondary) break;
      const personCandidates = await fetchPersonCandidates(personName);
      for (const cand of personCandidates) {
        if (hasRealPrimary && hasRealSecondary) break;
        if (usedSet.has(cand.url)) continue;

        if (!hasRealPrimary) {
          if (await downloadAndValidatePhoto(cand.url, targetCover, existingCoverHashes, true)) {
            primaryPhotoPath = targetCover;
            hasRealPrimary = true;
            featuredPerson = cand.personName;
            credit = `${cand.creditLabel} · Fuente informativa: ${input.sourceName}`;
            usedSet.add(cand.url);
            newlyUsedKeys.push(cand.url);
            continue;
          }
        }

        if (!hasRealSecondary) {
          if (await downloadAndValidatePhoto(cand.url, secTempPath, existingCoverHashes, true)) {
            secondaryPhotoPath = secTempPath;
            hasRealSecondary = true;
            featuredPerson = featuredPerson || cand.personName;
            usedSet.add(cand.url);
            newlyUsedKeys.push(cand.url);
          }
        }
      }
    }
  }

  // 2. Construir pool diverso desde Wikimedia Commons + Pexels + Openverse (evitando retratos/diplomáticos)
  const [primaryQuery, secondaryQuery, tertiaryQuery] = buildSmartVisualQueries({
    title: input.title,
    category: input.category,
    zone: input.zone || 'Cuenca',
    visualQueries: input.visualQueries,
  });

  const commonsBatch = await Promise.all([
    fetchWikimediaCommonsPhotos(primaryQuery),
    fetchWikimediaCommonsPhotos(secondaryQuery),
    fetchWikimediaCommonsPhotos(tertiaryQuery),
  ]);
  const openStockCandidates: CandidatePhoto[] = [];
  for (const list of commonsBatch) openStockCandidates.push(...list);

  const [pexels1, openverse1] = await Promise.all([
    fetchPexelsPhotos(primaryQuery),
    fetchOpenversePhotos(primaryQuery),
  ]);
  openStockCandidates.push(
    ...pexels1,
    ...openverse1.filter((c) => !UNWANTED_COMMONS_RE.test(c.url))
  );

  const relevanceInput = { title: input.title, category: input.category };

  for (const cand of openStockCandidates) {
    if (hasRealPrimary && hasRealSecondary && hasRealTertiary) break;
    if (usedSet.has(cand.url)) continue;

    if (!hasRealPrimary) {
      if (
        await downloadAndValidatePhoto(
          cand.url,
          targetCover,
          existingCoverHashes,
          false,
          relevanceInput
        )
      ) {
        primaryPhotoPath = targetCover;
        hasRealPrimary = true;
        credit = `${cand.creditLabel} · Fuente informativa: ${input.sourceName}`;
        usedSet.add(cand.url);
        newlyUsedKeys.push(cand.url);
        continue;
      }
    }

    if (!hasRealSecondary) {
      if (
        await downloadAndValidatePhoto(
          cand.url,
          secTempPath,
          existingCoverHashes,
          false,
          relevanceInput
        )
      ) {
        secondaryPhotoPath = secTempPath;
        hasRealSecondary = true;
        usedSet.add(cand.url);
        newlyUsedKeys.push(cand.url);
        continue;
      }
    }

    if (!hasRealTertiary) {
      if (
        await downloadAndValidatePhoto(
          cand.url,
          tertTempPath,
          existingCoverHashes,
          false,
          relevanceInput
        )
      ) {
        tertiaryPhotoPath = tertTempPath;
        hasRealTertiary = true;
        usedSet.add(cand.url);
        newlyUsedKeys.push(cand.url);
      }
    }
  }

  // Registrar también las rutas locales seleccionadas para rotarlas y no repetirlas
  if (!hasRealPrimary) newlyUsedKeys.push(`local:${basename(primaryPhotoPath)}`);
  if (!hasRealSecondary) newlyUsedKeys.push(`local:${basename(secondaryPhotoPath)}`);
  if (!hasRealTertiary) newlyUsedKeys.push(`local:${basename(tertiaryPhotoPath)}`);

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
      tertiaryPhotoPath = mapRes.videoMapAbsolutePath;
    }
  }

  if (!input.dryRun && newlyUsedKeys.length > 0) {
    saveUsedImages(input.repoRoot, usedEntries, newlyUsedKeys);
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
