import { normalizarVuelco } from '../editorial/vuelcos.js';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { BOT_USER_AGENT } from '../config/sources.js';
import {
  generateAiEditorialImage,
  hasConfiguredAiImageProvider,
  isHardNewsSensitiveForAi,
} from './aiEditorialImageGenerator.js';
import {
  generateCleanEditorialBackdrop,
  generateUniqueEditorialCover,
} from './editorialFallbackCover.js';
import {
  detectFeaturedPeople,
  detectVerifiedPublicOfficials,
  fetchPersonCandidates,
} from './entityPortraitResolver.js';
import { computeImageDHash, isVisuallyDuplicate } from './imageDedup.js';
import { analyzeImagePixelsLocally } from './imageQuality.js';
import { esCasoReservado } from '../editorial/sensibles.js';
import { hablaDeOtroPais, leerLugar, ubicarLugar } from './lugarDelHecho.js';
import { generateCuencaOsmMap, geocodeCuencaLocation } from './osmMapGenerator.js';
import {
  pickCuencaBankReferencePhotos,
  selectCuencaBankPhotos,
  selectHighConfidenceRealCuencaCover,
} from './cuencaPhotoBank.js';
import { fetchPixabayPhotos } from './pixabayClient.js';
import { verifyImageRelevanceWithVision } from './visionQa.js';

export interface ResolvedVisuals {
  primaryPhotoPath: string;
  secondaryPhotoPath: string;
  tertiaryPhotoPath: string;
  extraPhotoPaths?: string[];
  videoPrimaryPhotoPath?: string;
  primaryIsTextPlate?: boolean;
  allowThematicBroll?: boolean;
  imageCredit: string;
  mapImageRelativePath?: string;
  mapAttribution?: string;
  mapLat?: number;
  mapLon?: number;
  locationLabel?: string;
  featuredPerson?: string;
}

const SPECIFIC_ECUADOR_LOCATIONS: Array<[RegExp, string]> = [
  [/\bcanar\b/, 'Cañar, Ecuador'],
  [/\bazogues\b/, 'Azogues, Cañar, Ecuador'],
  [/\bbiblian\b/, 'Biblián, Cañar, Ecuador'],
  [/\bla troncal\b/, 'La Troncal, Cañar, Ecuador'],
  [/\bel tambo\b/, 'El Tambo, Cañar, Ecuador'],
  [/\bdeleg\b/, 'Déleg, Cañar, Ecuador'],
  [/\bsuscal\b/, 'Suscal, Cañar, Ecuador'],
  [/\bmolleturo\b/, 'Molleturo, Azuay, Ecuador'],
  [/\bgualaceo\b/, 'Gualaceo, Azuay, Ecuador'],
  [/\bpaute\b/, 'Paute, Azuay, Ecuador'],
  [/\bsigsig\b/, 'Sígsig, Azuay, Ecuador'],
  [/\bgiron\b/, 'Girón, Azuay, Ecuador'],
  [/\bsanta isabel\b/, 'Santa Isabel, Azuay, Ecuador'],
  [/\bnabon\b/, 'Nabón, Azuay, Ecuador'],
  [/\bona\b/, 'Oña, Azuay, Ecuador'],
  [/\bpucara\b/, 'Pucará, Azuay, Ecuador'],
  [/\bchordeleg\b/, 'Chordeleg, Azuay, Ecuador'],
  [/\bguachapala\b/, 'Guachapala, Azuay, Ecuador'],
  [/\bsevilla de oro\b/, 'Sevilla de Oro, Azuay, Ecuador'],
  [/\bel pan\b/, 'El Pan, Azuay, Ecuador'],
  [/\bcamilo ponce enriquez\b/, 'Camilo Ponce Enríquez, Azuay, Ecuador'],
  [/\bsayausi\b/, 'Sayausí, Cuenca, Ecuador'],
  [/\bricaurte\b/, 'Ricaurte, Cuenca, Ecuador'],
  [/\bbanos\b/, 'Baños, Cuenca, Ecuador'],
  [/\bturi\b/, 'Turi, Cuenca, Ecuador'],
  [/\btarqui\b/, 'Tarqui, Cuenca, Ecuador'],
  [/\bcumbe\b/, 'Cumbe, Cuenca, Ecuador'],
  [/\bloja\b/, 'Loja, Ecuador'],
  [/\bmachala\b/, 'Machala, El Oro, Ecuador'],
  [/\bmacas\b/, 'Macas, Morona Santiago, Ecuador'],
  [/\b(?:zamora chinchipe|provincia de zamora|ciudad de zamora|canton zamora|en zamora|via\s+[^,.]*zamora)\b/, 'Zamora, Ecuador'],
];

/**
 * Extracts a specific Ecuadorian canton, parish, or city mentioned in news text
 * so safe-incident and spatial maps pinpoint the actual locality instead of a vague province.
 */
export function extractSpecificEcuadorLocation(text: string): string | undefined {
  const norm = String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(?:cristian|alcalde(?:\s+de\s+cuenca)?|exalcalde|doctor|dr\.?)\s+zamora\b/g, ' persona_omitida ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!norm) return undefined;
  for (const [re, label] of SPECIFIC_ECUADOR_LOCATIONS) {
    if (re.test(norm)) return label;
  }
  return undefined;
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
  /(logo|flag|coat_of_arms|escudo|bandera|map|mapa|icon|signature|firma|sello|chart|diagram|seal|emblem|embassy|ambassador|diplomat|handshake|portrait_of|award|ceremony|senate|congress|altar|crucifix|jesus|church_interior|cathedral_interior|nave|statue|candlestick|chalice|museum|artifact|coin|stamp|bird|hummingbird|horse|insect|butterfly|flower)/i;

const GEOSEARCH_INFRA_RE =
  /(via|carretera|derrumbe|deslizamiento|socav|puente|rio|inund|desbord|parque|plaza|calle|avenida|tranvia|sector|parroquia|estadio|hospital|represa|embalse)/i;

function isSpecificGeoLocation(locationQuery?: string): boolean {
  const q = (locationQuery || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (q.length < 4) return false;
  return !/^(cuenca|azuay|ecuador|cuenca,? ecuador|cuenca,? azuay)$/.test(q);
}

export function buildSmartVisualQueries(input: {
  title: string;
  category: string;
  zone: string;
  visualQueries?: string[];
}): {
  stockQueries: [string, string, string];
  commonsQueries: [string, string, string];
} {
  const titleNorm = input.title
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  const topicMap: Array<[RegExp, string, string]> = [
    [
      /combustible|gasolin|diesel|gasolinera|estacion de servicio|petroleo|desabastecimiento|ecopais/,
      'gas station fuel pump cars waiting',
      'fuel dispenser petrol station urban',
    ],
    [
      /aplicacion|app\b|tecnolog|software|digital|smartphone|celular|plataforma/,
      'smartphone mobile app city street',
      'person using smartphone modern city',
    ],
    [
      /siniestro|choque|colision|volcamiento|atropell|vehiculo pesado|perdio pista|accidente de transito/,
      'city street traffic road evening',
      'urban avenue intersection asphalt',
    ],
    [
      /migrant|aeropuerto|vuelo|viajer|retorno|maleta|avion|pasajer|aduana|terminal aerea/,
      'airport terminal passengers luggage arrival',
      'airplane airport travel family reunion',
    ],
    [
      /matcha|reposteria|champagne|receta|gastronomia|pastel|panaderia|comida|restaurante/,
      'artisan pastry dessert table',
      'pastry bakery cafe kitchen',
    ],
    [
      /neumonia|respirator|cardiac|salud|hospital|medicina|iess|vacuna|clinica|medicament/,
      'modern hospital medical clinic doctor',
      'medical stethoscope hospital care',
    ],
    [
      /eleccion|electoral|voto|cne|contrapeso|asamblea|gobierno|ministerio/,
      'election ballot voting civic building',
      'government city hall architecture',
    ],
    [
      /deslizamiento|derrumbe|cierre vial|via|carretera|asfalto|bacheo|autopista|molleturo/,
      'mountain highway landslide road rain',
      'wet mountain asphalt road',
    ],
    [
      /puente|rio|socav|colaps|inund|lluvia|desbord/,
      'flooded mountain river bridge rain',
      'mountain river valley mist',
    ],
    [
      /agua|etapa|alcantarillado|tuberia|potable|reservorio/,
      'water treatment pipes reservoir',
      'clean water reservoir plant',
    ],
    [
      /tranvia|bus|transito|movilidad|calle|avenida/,
      'city light rail tram street',
      'modern urban public transit street',
    ],
    [
      /energia|luz|hidroelectric|paute|mazar|centrosur|electric/,
      'hydroelectric dam reservoir power',
      'electrical power grid mountains',
    ],
    [
      /escuela|colegio|universidad|educacion|infantil|ninos|beca/,
      'university campus students classroom',
      'school library study desk',
    ],
    [
      /bombero|cuerpo de bomberos|camion de bomberos/,
      /(fiscalia|peculado|contralor|allana|corrupcion|cohecho|audiencia|juez)/.test(titleNorm)
        ? 'firefighter helmet uniform portrait dark'
        : 'firefighter fire hose rescue helmet',
      /(fiscalia|peculado|contralor|allana|corrupcion|cohecho|audiencia|juez)/.test(titleNorm)
        ? 'justice gavel legal documents office'
        : 'firefighter protective gear rescue',
    ],
    [
      /fiscalia|peculado|contraloria|juez|juzgado|tribunal|corrupcion|cohecho|allanamiento/,
      'justice gavel legal documents office',
      'courthouse justice architecture',
    ],
    [
      /seguridad|policia|ecu.?911|delito|extorsion|operativo/,
      'police patrol city street night',
      'emergency response urban patrol',
    ],
    [
      /futbol|estadio|deportivo|liga|gol|seleccion|tricolor/,
      'football stadium match pitch',
      'soccer stadium floodlights seats',
    ],
    [
      /cultura|museo|arte|feria|navidad|nino viajero|festival|teatro/,
      'artisan market outdoor cultural festival',
      'traditional crafts ceramic exhibition',
    ],
    [
      /sri|impuesto|econom|negocio|comercio|empresa|empleo|industria/,
      'small business storefront commerce desk',
      'modern commercial office workspace',
    ],
  ];

  const topicMatch = topicMap.find(([re]) => re.test(titleNorm));
  const categoryVisuals: Record<string, string> = {
    politica: 'civic government building architecture',
    actualidad: 'urban city street daylight',
    negocios: 'urban commerce business district',
    deportes: 'stadium football athletics',
    cultura: 'artisan cultural exhibition plaza',
  };

  const cleanThemeQueries = (input.visualQueries || [])
    .map((q) => q.replace(/\s+/g, ' ').trim())
    .filter(
      (q) =>
        q.length >= 4 &&
        !/^(politica|actualidad|negocios|deportes|cultura|ecuador|cuenca|azuay)$/i.test(q) &&
        !/\b(cuenca|azuay|ecuador)\b/i.test(q)
    );

  const stockPool = Array.from(
    new Set(
      [
        topicMatch?.[1],
        topicMatch?.[2],
        ...cleanThemeQueries,
        categoryVisuals[input.category] || 'urban city street daylight',
        'civic architecture cityscape',
      ].filter((q): q is string => Boolean(q && q.trim()))
    )
  );

  const zoneClean = input.zone?.trim() || 'Cuenca';
  const commonsPool = Array.from(
    new Set(
      [
        topicMatch?.[1],
        ...cleanThemeQueries,
        `${zoneClean} Ecuador architecture`,
        categoryVisuals[input.category] || 'andean city street',
        'Cuenca Ecuador street',
      ].filter((q): q is string => Boolean(q && q.trim()))
    )
  );

  return {
    stockQueries: [
      stockPool[0] || 'urban city street daylight',
      stockPool[1] || 'civic building architecture',
      stockPool[2] || 'cityscape infrastructure',
    ],
    commonsQueries: [
      commonsPool[0] || 'Cuenca Ecuador architecture',
      commonsPool[1] || `${zoneClean} Ecuador cityscape`,
      commonsPool[2] || 'Cuenca Ecuador street',
    ],
  };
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

/**
 * Determines whether the resolver should rotate toward a verified real Cuenca archive cover
 * before generating another AI illustration, preventing back-to-back AI streaks while never
 * placing two cuenca-bank primary covers consecutively.
 */
export function shouldRotateRealCuencaCover(
  usedEntries: ReadonlyArray<{ key: string; usedAt?: string }>
): boolean {
  const primaryStream = usedEntries.filter(
    (entry) => !entry.key.endsWith(':sec') && !entry.key.endsWith(':tert')
  );
  if (primaryStream.length < 2) return false;

  const recent = primaryStream.slice(-4);
  const lastKey = recent[recent.length - 1]?.key || '';
  if (lastKey.startsWith('cuenca-bank:')) {
    return false;
  }

  const aiRecentCount = recent.slice(-3).filter((entry) => entry.key.startsWith('ai:')).length;
  return aiRecentCount >= 2;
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

/**
 * Formatea una portada editorial 1200x675 WebP preservando íntegramente rostros y cabezas
 * en retratos verticales o cuadrados mediante encuadre de estudio centrado, y regla de tercios superior en horizontales.
 */
export async function formatEditorialCoverBuffer(
  buf: Buffer,
  isPortrait: boolean
): Promise<Buffer> {
  const meta = await sharp(buf).metadata();
  if (isPortrait && meta.width && meta.height) {
    const aspect = meta.width / meta.height;
    if (aspect < 1.35) {
      const backdrop = await sharp(buf)
        .resize(1200, 675, { fit: 'cover', position: 'centre' })
        .blur(26)
        .modulate({ brightness: 0.34, saturation: 0.82 })
        .png()
        .toBuffer();
      const fg = await sharp(buf)
        .resize({ width: 920, height: 675, fit: 'inside', withoutEnlargement: false })
        .png()
        .toBuffer();
      return sharp(backdrop)
        .composite([{ input: fg, gravity: 'centre' }])
        .webp({ quality: 80, effort: 5 })
        .toBuffer();
    }

    const scaledH = Math.round((1200 * meta.height) / meta.width);
    if (scaledH > 675) {
      const top = Math.round((scaledH - 675) * 0.22);
      return sharp(buf)
        .resize({ width: 1200 })
        .extract({ left: 0, top, width: 1200, height: 675 })
        .webp({ quality: 78, effort: 5 })
        .toBuffer();
    }

    return sharp(buf)
      .resize(1200, 675, { fit: 'cover', position: 'centre' })
      .webp({ quality: 78, effort: 5 })
      .toBuffer();
  }

  return sharp(buf)
    .resize(1200, 675, { fit: 'cover', position: 'attention' })
    .webp({ quality: 76, effort: 5 })
    .toBuffer();
}

async function downloadAndValidatePhoto(
  url: string,
  outPath: string,
  existingIndex?: ExistingCoverIndex,
  isPortrait = false,
  verifyRelevance?: {
    title: string;
    category: string;
    mode?: 'stock' | 'official' | 'portrait';
    subjectName?: string;
  }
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

    const pxQuality = await analyzeImagePixelsLocally(buf, { isPortrait });
    if (!pxQuality.ok) {
      console.log(
        `[VisualResolver] Imagen descartada por análisis local de píxeles (${pxQuality.reason}): ${url}`
      );
      return { ok: false };
    }

    const outBuf = await formatEditorialCoverBuffer(buf, isPortrait);

    const md5 = createHash('md5').update(outBuf).digest('hex');
    if (existingIndex?.md5s.has(md5)) {
      return { ok: false };
    }

    const dhash = await computeImageDHash(outBuf);
    if (existingIndex && isVisuallyDuplicate(dhash, existingIndex.dhashes, 10)) {
      console.log(`[VisualResolver] Imagen descartada por similitud perceptual (dHash ${dhash}): ${url}`);
      return { ok: false };
    }

    if (verifyRelevance) {
      const qa = await verifyImageRelevanceWithVision(outBuf, {
        title: verifyRelevance.title,
        category: verifyRelevance.category,
        mode: verifyRelevance.mode || 'stock',
        subjectName: verifyRelevance.subjectName,
      });
      if (!qa.ok) return { ok: false };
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

const SAFE_INCIDENT_MAP_ONLY_RE =
  /\b(choque[s]?|colision|volcamiento|siniestro[s]?|accidente[s]?\s+de\s+transito|atropell|asalto[s]?|robo[s]?|robaron|balacera|detenid|aprehend|operativo policial|femicid|homicid|secuestr|extorsion|violac)\b/i;

const ELECTORAL_POLITICAL_SANCTION_RE =
  /\b(tce|tribunal\s+contencioso\s+electoral|violencia\s+politica(?:\s+de\s+genero)?|sancion\s+electoral|cne|concejo\s+cantonal)\b/i;

const NON_INCIDENT_TOOL_OR_CAMPAIGN_RE =
  /\b(aplicacion\s+(?:movil|gratuita)|app\s+para\s+reportar|herramienta\s+tecnologica|plataforma\s+digital|campana\s+de\s+prevencion|taller\s+de\s+seguridad)\b/i;

const HARD_VIOLENT_OR_CRIMINAL_RE =
  /\b(choque[s]?|colision|volcamiento|siniestro[s]?|accidente[s]?\s+de\s+transito|atropell|asalto[s]?|robo[s]?|robaron|balacera|detenid|aprehend|prision\s+preventiva|operativo\s+policial|femicid|homicid|asesin|sicariat|fallec|muert|cadaver|secuestr|extorsion|violac|allanamiento|narcotraf|arma[sd]?)\b/i;

/**
 * Returns true when an incident/crime/accident story must use map-only & editorial alert
 * graphics without faces, suspect photos, crash photos, stock, or AI illustrations.
 */
export function isSafeIncidentMapOnlyStory(
  title: string,
  category: string,
  summary = ''
): boolean {
  const normTitle = normalizarVuelco(
    title
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  );
  const normalized = normalizarVuelco(
    `${title} ${summary}`
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  );
  if (
    NON_INCIDENT_TOOL_OR_CAMPAIGN_RE.test(normalized) &&
    !/\b(robaron|asaltaron|asesin\w*|homicid\w*|fallecid\w*|muerte\s+violenta|cadaver|choque\s+fatal|atropell\w*|balacer\w*|tiroteo|secuestr\w*|allanamiento)\b/i.test(
      normTitle
    )
  ) {
    return false;
  }
  if (ELECTORAL_POLITICAL_SANCTION_RE.test(normalized) && !HARD_VIOLENT_OR_CRIMINAL_RE.test(normalized)) {
    return false;
  }
  if (isHardNewsSensitiveForAi(title, category, summary)) {
    return true;
  }
  return SAFE_INCIDENT_MAP_ONLY_RE.test(normalized);
}

const SPATIAL_MAP_WORTHY_RE =
  /\b(via|vias|carretera|derrumbe|inund\w*|lluvia\w*|rio|rios|puente|cierre|choque\w*|accidente\w*|molleturo|desbord\w*|incendio\w*|deslizamiento\w*|socav\w*|corte de agua|corte de luz|apagon\w*|obra vial|repaviment\w*|bacheo|tranvia|desvio\w*|trafico|congestion|subestaci[oó]n\w*|mantenimiento\s+(?:el[eé]ctric\w*|vial|hidr\w*|de\s+redes)|red\s+el[eé]ctrica|intercambiador)\b/i;

/**
 * Returns true only for stories with concrete spatial/infrastructure context
 * where a sector map adds real citizen utility (roads, outages, incidents, rivers).
 */
export function isSpatialMapWorthyStory(
  title: string,
  category: string,
  summary = '',
  locationQuery = ''
): boolean {
  if (isSafeIncidentMapOnlyStory(title, category, summary)) {
    return true;
  }
  const normalized = `${title} ${category} ${summary} ${locationQuery}`
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return SPATIAL_MAP_WORTHY_RE.test(normalized);
}

const WEATHER_OR_INFRA_EMERGENCY_RE =
  /\b(lluvia\w*|inundac\w*|deslizamiento\w*|derrumbe\w*|emergencia vial|declara en emergencia|socav\w*|crecient\w*|cierre vial|corte de agua|apagon\w*|desbord\w*)\b/i;

/**
 * Returns true when the story covers a weather/road/utility emergency where
 * territorial/field/satellite visuals belong on screen rather than politician portraits.
 */
export function isWeatherOrInfraEmergency(title: string, summary = ''): boolean {
  const norm = `${title} ${summary}`
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return WEATHER_OR_INFRA_EMERGENCY_RE.test(norm);
}

const VIOLENT_OR_STREET_INCIDENT_RE =
  /\b(homicid\w*|asesin\w*|sicariat\w*|femicid\w*|violac\w*|cadaver\w*|fallec\w*|muert\w*|herid\w*|balacer\w*|secuestr\w*|extorsion\w*|asalt\w*|robo[s]?|robaron|choque[s]?|colision\w*|volcamiento\w*|atropell\w*|accidente[s]?\s+de\s+transito|siniestro[s]?\s+vial\w*|narcotraf\w*|arma[sd]?)\b/i;

const VIOLENT_CRIME_STRICT_RE =
  /\b(homicid\w*|asesin\w*|sicariat\w*|femicid\w*|violac\w*|cadaver\w*|balacer\w*|secuestr\w*|extorsion\w*|asalt\w*|robo[s]?|robaron|narcotraf\w*|arma[sd]?|aprehend\w*|detenid\w*|captur\w*|prision preventiva)\b/i;

const TRAFFIC_INCIDENT_RE =
  /\b(siniestro[s]?\s+vial\w*|choque[s]?|colision\w*|volcamiento\w*|atropell\w*|accidente[s]?\s+de\s+transito|vehiculo\s+pesado|perdio\s+pista)\b/i;

const INSTITUTIONAL_JUDICIAL_RE =
  /\b(peculado|contralori\w*|contratacion publica|corrupcion|cohecho|concusion|malversac\w*|enriquecimiento ilicito|auditoria|juicio politico|irregularidades|cuerpo de bomberos|consejo de la judicatura|fiscalia\b.*\b(allana|peculado|contralor|bomberos|municipio|prefectura|alcaldia|contrato|irregularidad))\b/i;

/**
 * Allows clean, Vision-QA-verified urban road/traffic visuals and B-Roll on traffic incidents
 * when there is no violent crime/robbery/arrest context, while blocking portraits and synthetic AI.
 */
export function isTrafficOrRoadIncidentStory(title: string, summary = ''): boolean {
  const norm = normalizarVuelco(
    `${title} ${summary}`
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  );
  if (VIOLENT_CRIME_STRICT_RE.test(norm)) {
    return false;
  }
  return TRAFFIC_INCIDENT_RE.test(norm);
}

/**
 * Two-tier safe mode classifier:
 * institutional/public-accountability investigations (peculado, Contraloría, Bomberos audits)
 * keep suspect portraits and synthetic AI blocked, while allowing Vision-QA-verified
 * thematic architecture/institution photography and B-Roll alongside the sector map.
 */
export function isInstitutionalJudicialStory(title: string, summary = ''): boolean {
  const norm = `${title} ${summary}`
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (VIOLENT_OR_STREET_INCIDENT_RE.test(norm)) {
    return false;
  }
  return INSTITUTIONAL_JUDICIAL_RE.test(norm);
}

/**
 * Resuelve hasta 3 apoyos visuales distintos y sin repetición perceptual para web y video:
 * 1) Fotografía institucional oficial (.gob.ec / .net.ec / .edu.ec)
 * 1.5) Retrato verificado de persona protagonista (desactivado en crimen/sucesos)
 * 2) Mapa satelital Esri / OSM prioritario en vialidad, cierres o emergencias sin foto oficial
 * 3) Pool temático Pixabay + Pexels + Wikimedia Commons con filtro tags + dHash + Gemini Vision QA fail-closed
 * 4) Ilustración editorial IA (Cloudflare Workers AI flux-1-schnell + Vision QA)
 * 5) Mapa sectorial o placa tipográfica editorial única Satori
 */
export async function resolveVisualsForArticle(input: {
  slug: string;
  category: string;
  zone?: string;
  title: string;
  summary?: string;
  sourceName: string;
  tags: string[];
  featuredPeople?: string[];
  officialImageUrl?: string;
  officialImageUrls?: string[];
  visualQueries?: string[];
  locationQuery?: string;
  /** Para marcar en el mapa la esquina que dice la nota. */
  datosDelLugar?: { keyPoints?: readonly string[]; factBox?: ReadonlyArray<{ label: string; value: string }> };
  webPublicDir: string;
  repoRoot: string;
  dryRun?: boolean;
  needMultiSceneImages?: boolean;
  isBreaking?: boolean;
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
  const extraPhotoPaths: string[] = [];
  const MAX_EXTRA_PHOTOS = 3;
  let videoPrimaryPhotoPath: string | undefined;
  let primaryIsTextPlate = false;
  let hasRealPrimary = false;
  let hasRealSecondary = false;
  let hasRealTertiary = false;
  let featuredPerson: string | undefined;
  let credit = `Gráfica editorial única Cholofino · Fuente: ${input.sourceName}`;

  const safeIncidentMode = isSafeIncidentMapOnlyStory(
    input.title,
    input.category,
    input.summary || ''
  );
  const institutionalJudicial =
    safeIncidentMode && isInstitutionalJudicialStory(input.title, input.summary || '');
  const trafficIncident =
    safeIncidentMode &&
    !institutionalJudicial &&
    isTrafficOrRoadIncidentStory(input.title, input.summary || '');
  const thematicSafeIncident = institutionalJudicial || trafficIncident;
  const strictMapOnlySafeMode = safeIncidentMode && !thematicSafeIncident;
  if (strictMapOnlySafeMode) {
    console.log(
      '[VisualResolver] Modo seguro estricto (sucesos/choques/seguridad): solo mapa sectorial y placa preventiva sin rostros ni stock.'
    );
  } else if (institutionalJudicial) {
    console.log(
      '[VisualResolver] Modo judicial institucional: sin rostros/IA, con fotos temáticas verificadas y mapa sectorial.'
    );
  } else if (trafficIncident) {
    console.log(
      '[VisualResolver] Modo vial temático: sin rostros/IA, priorizando escenas viales limpias y B-Roll sobre un mapa sectorial único.'
    );
  }

  // 1. Galería institucional oficial si existe y no fue usada recientemente (sin policia.gob.ec en incidentes/judiciales)
  const officialPool = strictMapOnlySafeMode
    ? []
    : Array.from(
        new Set(
          [input.officialImageUrl, ...(input.officialImageUrls || [])].filter(
            (u): u is string =>
              Boolean(
                u &&
                  isOfficialUrl(u) &&
                  !usedSet.has(u) &&
                  (!safeIncidentMode || !/(?:policia|guardiaciudadanacuenca)\.gob\.ec/i.test(u))
              )
          )
        )
      );
  const officialRelevance = {
    title: input.title,
    category: input.category,
    mode: 'official' as const,
  };
  for (const offUrl of officialPool) {
    if (
      hasRealPrimary &&
      hasRealSecondary &&
      hasRealTertiary &&
      extraPhotoPaths.length >= MAX_EXTRA_PHOTOS
    ) {
      break;
    }
    if (!hasRealPrimary) {
      const res = await downloadAndValidatePhoto(
        offUrl,
        targetCover,
        existingCoverIndex,
        false,
        officialRelevance
      );
      if (res.ok) {
        primaryPhotoPath = targetCover;
        hasRealPrimary = true;
        credit = `Foto institucional: ${input.sourceName}`;
        usedSet.add(offUrl);
        newlyUsedEntries.push({ key: offUrl, dhash: res.dhash });
        continue;
      }
    }
    if (!hasRealSecondary) {
      const res = await downloadAndValidatePhoto(
        offUrl,
        secTempPath,
        existingCoverIndex,
        false,
        officialRelevance
      );
      if (res.ok) {
        secondaryPhotoPath = secTempPath;
        hasRealSecondary = true;
        usedSet.add(offUrl);
        newlyUsedEntries.push({ key: offUrl, dhash: res.dhash });
        continue;
      }
    }
    if (!hasRealTertiary) {
      const res = await downloadAndValidatePhoto(
        offUrl,
        tertTempPath,
        existingCoverIndex,
        false,
        officialRelevance
      );
      if (res.ok) {
        tertiaryPhotoPath = tertTempPath;
        hasRealTertiary = true;
        usedSet.add(offUrl);
        newlyUsedEntries.push({ key: offUrl, dhash: res.dhash });
        continue;
      }
    }
    if (extraPhotoPaths.length < MAX_EXTRA_PHOTOS) {
      const extraPath = resolve(
        tempVisualDir,
        `${input.slug}-extra-${extraPhotoPaths.length + 1}.webp`
      );
      const res = await downloadAndValidatePhoto(
        offUrl,
        extraPath,
        existingCoverIndex,
        false,
        officialRelevance
      );
      if (res.ok) {
        extraPhotoPaths.push(extraPath);
        usedSet.add(offUrl);
        newlyUsedEntries.push({ key: offUrl, dhash: res.dhash });
      }
    }
  }

  // 1.5 Retrato real de la persona o autoridad protagonista (en crimen/sucesos SOLO figuras públicas o autoridades verificadas)
  const isWeatherEmergency = isWeatherOrInfraEmergency(input.title, input.summary || '');
  const onlyVerifiedPublicOfficials =
    safeIncidentMode || isHardNewsSensitiveForAi(input.title, input.category, input.summary || '');
  const detectedPeople = isWeatherEmergency
    ? []
    : onlyVerifiedPublicOfficials
      ? detectVerifiedPublicOfficials(
          input.title,
          input.tags,
          input.summary || '',
          input.featuredPeople || []
        )
      : detectFeaturedPeople(
          input.title,
          input.tags,
          input.summary || '',
          input.featuredPeople || []
        );
  if (onlyVerifiedPublicOfficials && !isWeatherEmergency) {
    if (detectedPeople.length > 0) {
      console.log(
        `[VisualResolver] Autoridad/figura pública verificada habilitada en nota judicial/grave: ${detectedPeople.join(', ')}`
      );
    } else if (!safeIncidentMode) {
      console.log(
        '[VisualResolver] Retrato omitido en suceso sensible (sin autoridad/figura pública verificada)'
      );
    }
  }
  if (detectedPeople.length > 0 && (!hasRealPrimary || !hasRealSecondary)) {
    const usedPortraitUrlsInRun = new Set<string>();
    // Verified public-figure portraits (Cristian Zamora, Marisol Peñaloza, etc.) are evergreen
    // institutional visual identities and must remain available across distinct daily articles.
    const portraitDedupeIndex: ExistingCoverIndex = {
      md5s: new Set<string>(),
      dhashes: new Set<string>(),
    };
    for (const personName of detectedPeople.slice(0, 2)) {
      if (hasRealPrimary && hasRealSecondary) break;
      const personCandidates = await fetchPersonCandidates(personName);
      for (const cand of personCandidates) {
        if (hasRealPrimary && hasRealSecondary) break;
        if (usedPortraitUrlsInRun.has(cand.url)) continue;

        const portraitQa = {
          title: input.title,
          category: input.category,
          mode: 'portrait' as const,
          subjectName: cand.personName,
        };

        if (!hasRealPrimary) {
          const res = await downloadAndValidatePhoto(
            cand.url,
            targetCover,
            portraitDedupeIndex,
            true,
            portraitQa
          );
          if (res.ok) {
            primaryPhotoPath = targetCover;
            hasRealPrimary = true;
            featuredPerson = cand.personName;
            credit = `${cand.creditLabel} · Fuente informativa: ${input.sourceName}`;
            usedPortraitUrlsInRun.add(cand.url);
            continue;
          }
        }

        if (!hasRealSecondary) {
          const res = await downloadAndValidatePhoto(
            cand.url,
            secTempPath,
            portraitDedupeIndex,
            true,
            portraitQa
          );
          if (res.ok) {
            secondaryPhotoPath = secTempPath;
            hasRealSecondary = true;
            featuredPerson = featuredPerson || cand.personName;
            usedPortraitUrlsInRun.add(cand.url);
          }
        }
      }
    }
  }

  // 2. Mapa sectorial (solo en vialidad, servicios, emergencias o sucesos con utilidad espacial real)
  const satHaystack = `${input.title} ${input.category} ${input.locationQuery || ''}`
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  const allowMapVisual =
    safeIncidentMode ||
    isSpatialMapWorthyStory(
      input.title,
      input.category,
      input.summary || '',
      input.locationQuery || ''
    );
  const useSatelliteMap =
    allowMapVisual &&
    /\b(via|vias|carretera|derrumbe|inund\w*|lluvia\w*|rio|rios|puente|cierre|choque\w*|accidente\w*|molleturo|desbord\w*|incendio\w*|deslizamiento\w*|socav\w*|corte de agua|subestacion\w*|electric\w*|mantenimiento|intercambiador|ordonez lasso)\b/i.test(
      satHaystack
    );

  let mapImageRelativePath: string | undefined;
  let mapLat: number | undefined;
  let mapLon: number | undefined;
  let locationLabel: string | undefined;
  let generatedMapAbsPath: string | undefined;
  let mapWebAbsPath: string | undefined;
  let mapAttrLabel = 'OpenStreetMap';

  const specificFromText = extractSpecificEcuadorLocation(`${input.title} ${input.summary || ''}`);
  const isGenericCountryQuery = (q?: string) =>
    /^(?:ecuador|el\s+pais|pais|nacional|todo\s+el\s+pais)$/i.test(
      String(q || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim()
    );
  const effectiveLocationQueryRaw =
    input.locationQuery && isSpecificGeoLocation(input.locationQuery)
      ? input.locationQuery
      : specificFromText ||
        input.locationQuery ||
        (safeIncidentMode
          ? input.zone || 'Cuenca, Azuay'
          : !hasRealPrimary || useSatelliteMap
            ? input.zone
            : undefined);
  const effectiveLocationQuery =
    effectiveLocationQueryRaw && !isGenericCountryQuery(effectiveLocationQueryRaw)
      ? effectiveLocationQueryRaw
      : undefined;
  const textoDeLaNota = [input.title, input.summary, ...(input.datosDelLugar?.keyPoints ?? []), ...(input.datosDelLugar?.factBox ?? []).map((f) => f.value)].join('. ');
  const leido = allowMapVisual && input.datosDelLugar && !esCasoReservado(textoDeLaNota) ? leerLugar({ title: input.title, summary: input.summary, ...input.datosDelLugar }) : null;
  // El mismo punto en la nota y en el video. De una avenida entera no hay punto que marcar.
  const ubicado = leido ? await ubicarLugar(leido, input.repoRoot).catch(() => null) : null;
  const exacto = ubicado?.general ? null : ubicado;
  // Una noticia de Colombia o de Ecatepec no va en un mapa de Cuenca aunque aquí haya una calle con ese nombre.
  const esDeOtroPais = Boolean(input.datosDelLugar) && !exacto && hablaDeOtroPais(textoDeLaNota);
  if (esDeOtroPais) console.log('[VisualResolver] La nota ocurre fuera del Ecuador: sin mapa local.');
  if (allowMapVisual && !esDeOtroPais && (exacto || effectiveLocationQuery)) {
    const lugarDelMapa = exacto?.nombre ?? effectiveLocationQuery!;
    const punto = exacto ? { lat: exacto.lat, lon: exacto.lon, labelOverride: exacto.nombre } : {};
    if (exacto) console.log(`[VisualResolver] Punto exacto: ${exacto.nombre} (${exacto.lat.toFixed(5)}, ${exacto.lon.toFixed(5)})`);
    const mapRes = await generateCuencaOsmMap({
      ...punto,
      locationQuery: lugarDelMapa,
      slug: input.slug,
      webPublicDir: input.webPublicDir,
      repoRoot: input.repoRoot,
      style: safeIncidentMode || useSatelliteMap ? 'satellite' : 'osm',
    });
    if (mapRes) {
      mapImageRelativePath = mapRes.webMapRelativePath;
      mapLat = mapRes.lat;
      mapLon = mapRes.lon;
      locationLabel = mapRes.resolvedLabel;
      generatedMapAbsPath = mapRes.videoMapAbsolutePath;
      mapWebAbsPath = mapRes.webMapAbsolutePath;
      mapAttrLabel = (mapRes.mapAttribution || 'OpenStreetMap').replace(/^©\s*/, '');
      if (!strictMapOnlySafeMode && !hasRealTertiary && existsSync(mapRes.videoMapAbsolutePath)) {
        tertiaryPhotoPath = mapRes.videoMapAbsolutePath;
        hasRealTertiary = true;
      }
      const preferMapAsCover = strictMapOnlySafeMode;
      if (!hasRealPrimary && preferMapAsCover && existsSync(mapRes.webMapAbsolutePath)) {
        copyFileSync(mapRes.webMapAbsolutePath, targetCover);
        primaryPhotoPath = targetCover;
        hasRealPrimary = true;
        if (existsSync(mapRes.videoMapAbsolutePath)) {
          videoPrimaryPhotoPath = mapRes.videoMapAbsolutePath;
        }
        credit = safeIncidentMode
          ? `Mapa sectorial: ${mapRes.resolvedLabel} (${mapAttrLabel}) · Cobertura preventiva sin imágenes sensibles · Fuente: ${input.sourceName}`
          : `Mapa sectorial: ${mapRes.resolvedLabel} (${mapAttrLabel}) · Fuente: ${input.sourceName}`;
      }
    }

    if (strictMapOnlySafeMode) {
      if (!hasRealSecondary) {
        const osmRes = await generateCuencaOsmMap({
          ...punto,
          locationQuery: lugarDelMapa,
          slug: `${input.slug}-osm`,
          webPublicDir: input.webPublicDir,
          repoRoot: input.repoRoot,
          style: 'osm',
        });
        if (osmRes && existsSync(osmRes.videoMapAbsolutePath)) {
          copyFileSync(osmRes.videoMapAbsolutePath, secTempPath);
          secondaryPhotoPath = secTempPath;
          hasRealSecondary = true;
          try {
            if (existsSync(osmRes.webMapAbsolutePath)) unlinkSync(osmRes.webMapAbsolutePath);
            if (existsSync(osmRes.videoMapAbsolutePath)) unlinkSync(osmRes.videoMapAbsolutePath);
          } catch {
            // ignorar limpieza temporal
          }
        }
      }

      if (!hasRealTertiary) {
        await generateCleanEditorialBackdrop({
          outPath: tertTempPath,
          category: input.category,
          width: 1080,
          height: 1920,
          variant: 'radar',
        });
        if (existsSync(tertTempPath)) {
          tertiaryPhotoPath = tertTempPath;
          hasRealTertiary = true;
        }
      }
    }
  }

  let cuencaRef: ReturnType<typeof pickCuencaBankReferencePhotos>[number] | null = null;
  let cuencaRefPaths: string[] = [];

  if (!strictMapOnlySafeMode) {
  // 2.4 Rotación editorial hacia foto real verificada de cuenca-bank tras portadas IA consecutivas
  if (!safeIncidentMode && !hasRealPrimary && shouldRotateRealCuencaCover(usedEntries)) {
    const rotatedBankCover = selectHighConfidenceRealCuencaCover({
      title: input.title,
      summary: input.summary,
      category: input.category,
      zone: input.zone,
      slug: input.slug,
      webPublicDir: input.webPublicDir,
      excludeKeys: usedSet,
      articleLat: mapLat,
      articleLon: mapLon,
    });
    if (rotatedBankCover) {
      const rawBankBuf = readFileSync(rotatedBankCover.filePath);
      const bankBuf = await formatEditorialCoverBuffer(rawBankBuf, false);
      const dhash = await computeImageDHash(bankBuf);
      if (!isVisuallyDuplicate(dhash, existingCoverIndex.dhashes, 10)) {
        writeFileSync(targetCover, bankBuf);
        primaryPhotoPath = targetCover;
        hasRealPrimary = true;
        credit = `${rotatedBankCover.creditLabel} · Cholofino Noticias`;
        const bankKey = `cuenca-bank:${rotatedBankCover.id}`;
        usedSet.add(bankKey);
        existingCoverIndex.dhashes.add(dhash);
        newlyUsedEntries.push({ key: bankKey, dhash });
      }
    }
  }

  const cuencaRefs = !safeIncidentMode
    ? pickCuencaBankReferencePhotos({
        title: input.title,
        summary: input.summary,
        category: input.category,
        zone: input.zone,
        slug: input.slug,
        webPublicDir: input.webPublicDir,
        excludeKeys: usedSet,
        articleLat: mapLat,
        articleLon: mapLon,
        maxRefs: 2,
      })
    : [];
  cuencaRef = cuencaRefs[0] ?? null;
  cuencaRefPaths = cuencaRefs.map((r) => r.filePath);
  const featuredTier: 'standard' | 'featured' =
    input.isBreaking || /\b(cuenca|azuay)\b/i.test(input.zone || '') ? 'featured' : 'standard';

  // 2.5 Ilustración editorial IA a medida para portada principal (prioritaria antes que fotos estáticas de relleno en banco local)
  if (!safeIncidentMode && !hasRealPrimary) {
    const aiRes = await generateAiEditorialImage({
      outPath: targetCover,
      slug: input.slug,
      title: input.title,
      summary: input.summary,
      category: input.category,
      zone: input.zone,
      locationLabel,
      sourceName: input.sourceName,
      repoRoot: input.repoRoot,
      existingDHashes: existingCoverIndex.dhashes,
      variantAngle: 'primary',
      referenceImagePath: cuencaRef?.filePath,
      referenceImagePaths: cuencaRefPaths,
      referenceVisualCue: cuencaRef?.visualCue,
      relightToDaytime: cuencaRef?.relightToDaytime,
      gpsGrounded: Boolean(cuencaRef?.gpsMatched),
      referenceEsDelTema: Boolean(cuencaRef?.gpsMatched || cuencaRef?.role === 'subject'),
      tier: featuredTier,
    });
    if (aiRes.ok) {
      primaryPhotoPath = targetCover;
      hasRealPrimary = true;
      credit = aiRes.creditLabel || `Ilustración editorial Cholofino (${input.zone || 'Cuenca'})`;
      if (aiRes.dhash) existingCoverIndex.dhashes.add(aiRes.dhash);
      newlyUsedEntries.push({
        key: `ai:${input.slug}`,
        ...(aiRes.dhash ? { dhash: aiRes.dhash } : {}),
      });
    }
  }

  // 2.5b Reintento obligatorio de portada IA (QA relajado con dedup dHash estricto) antes de caer al banco local reciclado
  if (!safeIncidentMode && !hasRealPrimary && hasConfiguredAiImageProvider()) {
    const aiPrimaryRetry = await generateAiEditorialImage({
      outPath: targetCover,
      slug: input.slug,
      title: input.title,
      summary: input.summary,
      category: input.category,
      zone: input.zone,
      locationLabel,
      sourceName: input.sourceName,
      repoRoot: input.repoRoot,
      existingDHashes: existingCoverIndex.dhashes,
      variantAngle: 'secondary',
      relaxedQa: true,
      referenceImagePath: cuencaRef?.filePath,
      referenceImagePaths: cuencaRefPaths,
      referenceVisualCue: cuencaRef?.visualCue,
      relightToDaytime: cuencaRef?.relightToDaytime,
      gpsGrounded: Boolean(cuencaRef?.gpsMatched),
      referenceEsDelTema: Boolean(cuencaRef?.gpsMatched || cuencaRef?.role === 'subject'),
      tier: 'standard',
    });
    if (aiPrimaryRetry.ok) {
      primaryPhotoPath = targetCover;
      hasRealPrimary = true;
      credit = aiPrimaryRetry.creditLabel || `Ilustración editorial Cholofino (${input.zone || 'Cuenca'})`;
      if (aiPrimaryRetry.dhash) existingCoverIndex.dhashes.add(aiPrimaryRetry.dhash);
      newlyUsedEntries.push({
        key: `ai:${input.slug}:primary-retry`,
        ...(aiPrimaryRetry.dhash ? { dhash: aiPrimaryRetry.dhash } : {}),
      });
    }
  }

  // 2.6 Banco fotográfico local inteligente de Cuenca/Azuay para completar escenas restantes (coincidencia real de tema/GPS + dedup dHash/21 días)
  const cuencaBankHits = selectCuencaBankPhotos({
    title: input.title,
    summary: input.summary,
    category: input.category,
    zone: input.zone,
    slug: input.slug,
    webPublicDir: input.webPublicDir,
    count: 2,
    excludeKeys: usedSet,
    articleLat: mapLat,
    articleLon: mapLon,
  });
  for (const bankPhoto of cuencaBankHits) {
    if (hasRealPrimary && hasRealSecondary && hasRealTertiary) break;
    const rawBankBuf = readFileSync(bankPhoto.filePath);
    const bankKey = `cuenca-bank:${bankPhoto.id}`;
    if (!hasRealPrimary) {
      const buf = await formatEditorialCoverBuffer(rawBankBuf, false);
      const dhash = await computeImageDHash(buf);
      if (isVisuallyDuplicate(dhash, existingCoverIndex.dhashes, 10)) continue;
      writeFileSync(targetCover, buf);
      primaryPhotoPath = targetCover;
      hasRealPrimary = true;
      credit = `${bankPhoto.creditLabel} · Cholofino Noticias`;
      usedSet.add(bankKey);
      existingCoverIndex.dhashes.add(dhash);
      newlyUsedEntries.push({ key: bankKey, dhash });
      continue;
    }
    if (!hasRealSecondary) {
      const buf = await formatEditorialCoverBuffer(rawBankBuf, false);
      const dhash = await computeImageDHash(buf);
      if (isVisuallyDuplicate(dhash, existingCoverIndex.dhashes, 10)) continue;
      writeFileSync(secTempPath, buf);
      secondaryPhotoPath = secTempPath;
      hasRealSecondary = true;
      usedSet.add(bankKey);
      existingCoverIndex.dhashes.add(dhash);
      newlyUsedEntries.push({ key: bankKey, dhash });
      continue;
    }
    if (!hasRealTertiary) {
      const buf = await formatEditorialCoverBuffer(rawBankBuf, false);
      const dhash = await computeImageDHash(buf);
      if (isVisuallyDuplicate(dhash, existingCoverIndex.dhashes, 10)) continue;
      writeFileSync(tertTempPath, buf);
      tertiaryPhotoPath = tertTempPath;
      hasRealTertiary = true;
      usedSet.add(bankKey);
      existingCoverIndex.dhashes.add(dhash);
      newlyUsedEntries.push({ key: bankKey, dhash });
    }
  }

  // 3. Ilustración editorial IA a medida para tomas secundarias/terciarias (solo cuando se genera video o carrusel)
  if (!safeIncidentMode && input.needMultiSceneImages !== false) {
  if (!hasRealSecondary) {
    const aiSec = await generateAiEditorialImage({
      outPath: secTempPath,
      slug: input.slug,
      title: input.title,
      summary: input.summary,
      category: input.category,
      zone: input.zone,
      locationLabel,
      sourceName: input.sourceName,
      repoRoot: input.repoRoot,
      existingDHashes: existingCoverIndex.dhashes,
      variantAngle: 'secondary',
      aspectRatio: '9:16',
      referenceImagePath: cuencaRef?.filePath,
      referenceImagePaths: cuencaRefPaths,
      referenceVisualCue: cuencaRef?.visualCue,
      relightToDaytime: cuencaRef?.relightToDaytime,
      gpsGrounded: Boolean(cuencaRef?.gpsMatched),
      referenceEsDelTema: Boolean(cuencaRef?.gpsMatched || cuencaRef?.role === 'subject'),
      tier: 'standard',
    });
    if (aiSec.ok) {
      secondaryPhotoPath = secTempPath;
      hasRealSecondary = true;
      if (aiSec.dhash) existingCoverIndex.dhashes.add(aiSec.dhash);
      newlyUsedEntries.push({
        key: `ai:${input.slug}:sec`,
        ...(aiSec.dhash ? { dhash: aiSec.dhash } : {}),
      });
    }
  }

  if (!hasRealTertiary) {
    const aiTert = await generateAiEditorialImage({
      outPath: tertTempPath,
      slug: input.slug,
      title: input.title,
      summary: input.summary,
      category: input.category,
      zone: input.zone,
      locationLabel,
      sourceName: input.sourceName,
      repoRoot: input.repoRoot,
      existingDHashes: existingCoverIndex.dhashes,
      variantAngle: 'tertiary',
      aspectRatio: '9:16',
      referenceImagePath: cuencaRef?.filePath,
      referenceImagePaths: cuencaRefPaths,
      referenceVisualCue: cuencaRef?.visualCue,
      relightToDaytime: cuencaRef?.relightToDaytime,
      gpsGrounded: Boolean(cuencaRef?.gpsMatched),
      referenceEsDelTema: Boolean(cuencaRef?.gpsMatched || cuencaRef?.role === 'subject'),
      tier: 'standard',
    });
    if (aiTert.ok) {
      tertiaryPhotoPath = tertTempPath;
      hasRealTertiary = true;
      if (aiTert.dhash) existingCoverIndex.dhashes.add(aiTert.dhash);
      newlyUsedEntries.push({
        key: `ai:${input.slug}:tert`,
        ...(aiTert.dhash ? { dhash: aiTert.dhash } : {}),
      });
    }
  }
  }

  // 4. Respaldo temático de stock (solo si aún faltan escenas después de fuente, banco local e IA)
  if (!hasRealPrimary || !hasRealSecondary || !hasRealTertiary) {
  const { stockQueries, commonsQueries } = buildSmartVisualQueries({
    title: input.title,
    category: input.category,
    zone: input.zone || 'Cuenca',
    visualQueries: input.visualQueries,
  });

  const slugHash = createHash('md5').update(input.slug).digest().readUInt32BE(0);
  const commonsOffset = (slugHash % 3) * 10;
  const pixabayAltPage = (slugHash % 3) + 1;
  const allowGeosearch =
    isSpecificGeoLocation(input.locationQuery) && GEOSEARCH_INFRA_RE.test(satHaystack);

  const [
    geoCommons,
    pixabayEn1,
    pixabayEn2,
    pixabayAlt,
    pexels1,
    commons1,
    commons2,
  ] = await Promise.all([
    allowGeosearch && input.locationQuery
      ? fetchWikimediaGeosearchPhotos(input.locationQuery)
      : Promise.resolve([]),
    fetchPixabayPhotos({
      query: stockQueries[0],
      lang: 'en',
      category: input.category,
      page: 1,
      repoRoot: input.repoRoot,
      articleTitle: input.title,
    }),
    fetchPixabayPhotos({
      query: stockQueries[1],
      lang: 'en',
      category: input.category,
      page: 1,
      repoRoot: input.repoRoot,
      articleTitle: input.title,
    }),
    fetchPixabayPhotos({
      query: stockQueries[2],
      lang: 'en',
      category: input.category,
      page: pixabayAltPage,
      repoRoot: input.repoRoot,
      articleTitle: input.title,
    }),
    fetchPexelsPhotos(stockQueries[0]),
    fetchWikimediaCommonsPhotos(commonsQueries[0], 0),
    fetchWikimediaCommonsPhotos(commonsQueries[1], commonsOffset),
  ]);

  const openStockCandidates: CandidatePhoto[] = [
    ...geoCommons.slice(0, 5),
    ...commons1.slice(0, 4),
    ...commons2.slice(0, 4),
    ...pixabayEn1.slice(0, 6),
    ...pixabayEn2.slice(0, 6),
    ...pexels1.slice(0, 4),
    ...pixabayAlt.slice(0, 3),
  ];

  // Si todas las fotos iniciales ya estaban usadas, pedir página 2 de Pixabay antes de caer a IA/placa
  const unseenCount = openStockCandidates.filter(
    (c) => !usedSet.has(c.dedupKey || c.url)
  ).length;
  if (unseenCount < 3) {
    const pixabayPage2 = await fetchPixabayPhotos({
      query: stockQueries[0],
      lang: 'en',
      category: input.category,
      page: 2,
      repoRoot: input.repoRoot,
      articleTitle: input.title,
    });
    openStockCandidates.push(...pixabayPage2.slice(0, 6));
  }

  const relevanceInput = { title: input.title, category: input.category };
  const MAX_STOCK_VISION_CANDIDATES = hasRealPrimary ? 5 : 18;
  let checkedStockCount = 0;

  for (const cand of openStockCandidates) {
    if (
      hasRealPrimary &&
      hasRealSecondary &&
      hasRealTertiary
    ) {
      break;
    }
    if (checkedStockCount >= MAX_STOCK_VISION_CANDIDATES) break;
    const dedupKey = cand.dedupKey || cand.url;
    if (usedSet.has(dedupKey) || usedSet.has(cand.url)) continue;
    checkedStockCount += 1;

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
        credit = `${cand.creditLabel} · Archivo visual Cholofino`;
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
        continue;
      }
    }

    if (extraPhotoPaths.length < MAX_EXTRA_PHOTOS) {
      const extraPath = resolve(
        tempVisualDir,
        `${input.slug}-extra-${extraPhotoPaths.length + 1}.webp`
      );
      const res = await downloadAndValidatePhoto(
        cand.url,
        extraPath,
        existingCoverIndex,
        false,
        relevanceInput
      );
      if (res.ok) {
        extraPhotoPaths.push(extraPath);
        usedSet.add(dedupKey);
        newlyUsedEntries.push({ key: dedupKey, dhash: res.dhash });
      }
    }
  }
  }
  }

  // 5a. Promover escena secundaria o terciaria real/IA válida antes de caer a placa sin imagen
  if (!hasRealPrimary && !strictMapOnlySafeMode) {
    const promotableCandidates = [
      hasRealSecondary ? secondaryPhotoPath : '',
      hasRealTertiary ? tertiaryPhotoPath : '',
    ].filter(
      (cand) =>
        Boolean(cand) &&
        existsSync(cand) &&
        !/-vid-primary\.|clean-backdrop/i.test(cand) &&
        cand !== generatedMapAbsPath
    );
    for (const cand of promotableCandidates) {
      try {
        const promotedBuf = await formatEditorialCoverBuffer(readFileSync(cand), false);
        writeFileSync(targetCover, promotedBuf);
        primaryPhotoPath = targetCover;
        hasRealPrimary = true;
        credit = credit || `Ilustración editorial Cholofino · Archivo referencial`;
        break;
      } catch {
        // continuar con siguiente candidato
      }
    }
  }

  // 5b. Rescate final con IA (QA relajado con dedup dHash estricto) para evitar tarjetas sin contexto
  if (!hasRealPrimary && !safeIncidentMode && hasConfiguredAiImageProvider()) {
    const aiRescue = await generateAiEditorialImage({
      outPath: targetCover,
      slug: input.slug,
      title: input.title,
      summary: input.summary,
      category: input.category,
      zone: input.zone,
      locationLabel,
      sourceName: input.sourceName,
      repoRoot: input.repoRoot,
      existingDHashes: existingCoverIndex.dhashes,
      variantAngle: 'secondary',
      relaxedQa: true,
      referenceImagePath: cuencaRef?.filePath,
      referenceImagePaths: cuencaRefPaths,
      referenceVisualCue: cuencaRef?.visualCue,
      relightToDaytime: cuencaRef?.relightToDaytime,
      gpsGrounded: Boolean(cuencaRef?.gpsMatched),
      referenceEsDelTema: Boolean(cuencaRef?.gpsMatched || cuencaRef?.role === 'subject'),
      tier: 'standard',
    });
    if (aiRescue.ok) {
      primaryPhotoPath = targetCover;
      hasRealPrimary = true;
      credit = aiRescue.creditLabel || `Ilustración editorial Cholofino (${input.zone || 'Cuenca'})`;
      if (aiRescue.dhash) existingCoverIndex.dhashes.add(aiRescue.dhash);
      newlyUsedEntries.push({
        key: `ai:${input.slug}:rescue`,
        ...(aiRescue.dhash ? { dhash: aiRescue.dhash } : {}),
      });
    }
  }

  // 5c. Respaldo final: mapa solo si tiene utilidad espacial, o placa editorial web + fondos limpios sin texto para video/tarjetas
  if (!hasRealPrimary && allowMapVisual && mapWebAbsPath && existsSync(mapWebAbsPath)) {
    copyFileSync(mapWebAbsPath, targetCover);
    primaryPhotoPath = targetCover;
    hasRealPrimary = true;
    if (generatedMapAbsPath && existsSync(generatedMapAbsPath)) {
      videoPrimaryPhotoPath = generatedMapAbsPath;
      if (tertiaryPhotoPath === generatedMapAbsPath) {
        tertiaryPhotoPath = tertTempPath;
        hasRealTertiary = false;
      }
    }
    credit = safeIncidentMode
      ? `Mapa sectorial: ${locationLabel || input.zone || 'Cuenca'} (${mapAttrLabel}) · Cobertura preventiva sin imágenes sensibles · Fuente: ${input.sourceName}`
      : `Mapa sectorial: ${locationLabel || input.zone || 'Cuenca'} (${mapAttrLabel}) · Fuente: ${input.sourceName}`;
  }

  // 5c-pre. Antes de generar placa azul marina sin fotografía, reutilizar banco fotográfico local verificado de Cuenca si existe en disco
  if (!hasRealPrimary && !safeIncidentMode) {
    const bankDir = resolve(input.webPublicDir, 'images/cuenca-bank');
    if (existsSync(bankDir)) {
      const bankFiles = readdirSync(bankDir)
        .filter((f) => /\.(jpe?g|png|webp)$/i.test(f))
        .sort();
      if (bankFiles.length > 0) {
        const startIdx =
          createHash('sha1').update(input.slug || input.title).digest().readUInt32BE(0) %
          bankFiles.length;
        let chosenPath: string | null = null;
        let chosenFile: string | null = null;
        let chosenHash: string | undefined;

        for (let offset = 0; offset < bankFiles.length; offset++) {
          const fname = bankFiles[(startIdx + offset) % bankFiles.length];
          const bankKey = `cuenca-bank:${fname.replace(/\.[^.]+$/, '')}`;
          if (usedSet.has(fname) || usedSet.has(bankKey)) continue;
          const full = resolve(bankDir, fname);
          const formatted = await formatEditorialCoverBuffer(readFileSync(full), false);
          const dhash = await computeImageDHash(formatted);
          if (!isVisuallyDuplicate(dhash, existingCoverIndex.dhashes, 10)) {
            writeFileSync(targetCover, formatted);
            chosenPath = full;
            chosenFile = fname;
            chosenHash = dhash;
            break;
          }
        }

        if (!chosenPath) {
          const fname = bankFiles[startIdx];
          const full = resolve(bankDir, fname);
          const formatted = await formatEditorialCoverBuffer(readFileSync(full), false);
          writeFileSync(targetCover, formatted);
          chosenPath = full;
          chosenFile = fname;
        }

        primaryPhotoPath = targetCover;
        hasRealPrimary = true;
        primaryIsTextPlate = false;
        credit = `Cuenca y Azuay · Archivo fotográfico Cholofino · Fuente: ${input.sourceName}`;
        if (chosenFile) {
          const key = `cuenca-bank:${chosenFile.replace(/\.[^.]+$/, '')}`;
          usedSet.add(key);
          if (chosenHash) existingCoverIndex.dhashes.add(chosenHash);
          newlyUsedEntries.push({ key, ...(chosenHash ? { dhash: chosenHash } : {}) });
        }
      }
    }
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
    primaryIsTextPlate = true;

    const vidPrimaryTempPath = resolve(tempVisualDir, `${input.slug}-vid-primary.jpg`);
    await generateCleanEditorialBackdrop({
      outPath: vidPrimaryTempPath,
      category: input.category,
      width: 1080,
      height: 1920,
      variant: 'studio',
    });
    if (existsSync(vidPrimaryTempPath)) {
      videoPrimaryPhotoPath = vidPrimaryTempPath;
    }

    if (!hasRealSecondary) {
      await generateCleanEditorialBackdrop({
        outPath: secTempPath,
        category: input.category,
        width: 1080,
        height: 1920,
        variant: 'radar',
      });
      if (existsSync(secTempPath)) {
        secondaryPhotoPath = secTempPath;
        hasRealSecondary = true;
      }
    }

    if (!hasRealTertiary) {
      await generateCleanEditorialBackdrop({
        outPath: tertTempPath,
        category: input.category,
        width: 1080,
        height: 1920,
        variant: 'grid',
      });
      if (existsSync(tertTempPath)) {
        tertiaryPhotoPath = tertTempPath;
        hasRealTertiary = true;
      }
    }

    credit = safeIncidentMode
      ? `Placa de alerta ciudadana Cholofino · Fuente: ${input.sourceName}`
      : `Placa editorial Cholofino · Fuente informativa: ${input.sourceName}`;
  }

  if (!hasRealSecondary) {
    const mapAlreadyUsedInPrimaryOrTert = Boolean(
      generatedMapAbsPath &&
        (tertiaryPhotoPath === generatedMapAbsPath ||
          videoPrimaryPhotoPath === generatedMapAbsPath)
    );
    if (!mapAlreadyUsedInPrimaryOrTert && generatedMapAbsPath && existsSync(generatedMapAbsPath)) {
      secondaryPhotoPath = generatedMapAbsPath;
    } else if (safeIncidentMode) {
      await generateCleanEditorialBackdrop({
        outPath: secTempPath,
        category: input.category,
        width: 1080,
        height: 1920,
        variant: 'radar',
      });
      secondaryPhotoPath = existsSync(secTempPath) ? secTempPath : primaryPhotoPath;
    } else {
      secondaryPhotoPath =
        videoPrimaryPhotoPath && existsSync(videoPrimaryPhotoPath)
          ? videoPrimaryPhotoPath
          : primaryPhotoPath;
    }
  }
  if (!hasRealTertiary) {
    if (safeIncidentMode) {
      await generateCleanEditorialBackdrop({
        outPath: tertTempPath,
        category: input.category,
        width: 1080,
        height: 1920,
        variant: 'grid',
      });
      if (existsSync(tertTempPath)) {
        tertiaryPhotoPath = tertTempPath;
        hasRealTertiary = true;
      }
    }
    if (!hasRealTertiary) {
      tertiaryPhotoPath =
        generatedMapAbsPath &&
        existsSync(generatedMapAbsPath) &&
        videoPrimaryPhotoPath !== generatedMapAbsPath
          ? generatedMapAbsPath
          : secondaryPhotoPath;
    }
  }

  if (!input.dryRun && newlyUsedEntries.length > 0) {
    saveUsedImages(input.repoRoot, usedEntries, newlyUsedEntries);
  }

  return {
    primaryPhotoPath,
    secondaryPhotoPath,
    tertiaryPhotoPath,
    ...(extraPhotoPaths.length > 0 ? { extraPhotoPaths } : {}),
    ...(videoPrimaryPhotoPath ? { videoPrimaryPhotoPath } : {}),
    ...(primaryIsTextPlate ? { primaryIsTextPlate: true } : {}),
    ...(!strictMapOnlySafeMode ? { allowThematicBroll: true } : {}),
    imageCredit: credit,
    mapImageRelativePath,
    ...(mapImageRelativePath ? { mapAttribution: mapAttrLabel } : {}),
    ...(typeof mapLat === 'number' && typeof mapLon === 'number' ? { mapLat, mapLon } : {}),
    locationLabel,
    featuredPerson,
  };
}
