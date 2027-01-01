import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { BOT_USER_AGENT } from '../config/sources.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO_ROOT = resolve(__dirname, '../../../..');
const TILE_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export function getOsmTileCacheDir(repoRoot = DEFAULT_REPO_ROOT): string {
  return resolve(repoRoot, 'apps/pipeline/out/cache/osm-tiles');
}

export interface GeneratedOsmMap {
  webMapRelativePath: string;
  webMapAbsolutePath: string;
  videoMapAbsolutePath: string;
  resolvedLabel: string;
  lat: number;
  lon: number;
  mapAttribution?: string;
}

export interface GeocodedCuencaLocation {
  lat: number;
  lon: number;
  shortLabel: string;
}

const geocodeCache = new Map<string, GeocodedCuencaLocation | null>();

export interface KnownEcuadorCoord {
  lat: number;
  lon: number;
  shortLabel: string;
}

export /** Revisada punto por punto contra OpenStreetMap el 25 de diciembre de 2026: varias estaban a uno o más kilómetros. */
const ECUADOR_KNOWN_COORDS: Record<string, KnownEcuadorCoord> = {
  cuenca: { lat: -2.9001, lon: -79.0059, shortLabel: 'Cuenca, Azuay' },
  azuay: { lat: -3.0524, lon: -79.2395, shortLabel: 'Provincia del Azuay, Ecuador' },
  canar: { lat: -2.5597, lon: -78.9383, shortLabel: 'Cañar, Ecuador' },
  azogues: { lat: -2.7397, lon: -78.8486, shortLabel: 'Azogues, Cañar' },
  biblian: { lat: -2.7117, lon: -78.8906, shortLabel: 'Biblián, Cañar' },
  'la troncal': { lat: -2.4235, lon: -79.3397, shortLabel: 'La Troncal, Cañar' },
  'el tambo': { lat: -2.5117, lon: -78.9267, shortLabel: 'El Tambo, Cañar' },
  deleg: { lat: -2.7717, lon: -78.9189, shortLabel: 'Déleg, Cañar' },
  suscal: { lat: -2.4375, lon: -79.0511, shortLabel: 'Suscal, Cañar' },
  gualaceo: { lat: -2.8898, lon: -78.779, shortLabel: 'Gualaceo, Azuay' },
  paute: { lat: -2.7797, lon: -78.7606, shortLabel: 'Paute, Azuay' },
  sigsig: { lat: -3.0526, lon: -78.7936, shortLabel: 'Sígsig, Azuay' },
  giron: { lat: -3.1603, lon: -79.1467, shortLabel: 'Girón, Azuay' },
  'santa isabel': { lat: -3.2747, lon: -79.3161, shortLabel: 'Santa Isabel, Azuay' },
  nabon: { lat: -3.3375, lon: -79.0664, shortLabel: 'Nabón, Azuay' },
  ona: { lat: -3.4658, lon: -79.1525, shortLabel: 'Oña, Azuay' },
  pucara: { lat: -3.2184, lon: -79.4684, shortLabel: 'Pucará, Azuay' },
  chordeleg: { lat: -2.9223, lon: -78.7761, shortLabel: 'Chordeleg, Azuay' },
  guachapala: { lat: -2.7726, lon: -78.7131, shortLabel: 'Guachapala, Azuay' },
  'sevilla de oro': { lat: -2.7994, lon: -78.6558, shortLabel: 'Sevilla de Oro, Azuay' },
  'el pan': { lat: -2.7942, lon: -78.6708, shortLabel: 'El Pan, Azuay' },
  'camilo ponce enriquez': { lat: -3.0619, lon: -79.7462, shortLabel: 'Camilo Ponce Enríquez, Azuay' },
  molleturo: { lat: -2.7662, lon: -79.3969, shortLabel: 'Molleturo, Azuay' },
  sayausi: { lat: -2.8732, lon: -79.0731, shortLabel: 'Sayausí, Cuenca' },
  ricaurte: { lat: -2.8628, lon: -78.9649, shortLabel: 'Ricaurte, Cuenca' },
  banos: { lat: -2.9225, lon: -79.0672, shortLabel: 'Baños, Cuenca' },
  turi: { lat: -2.9228, lon: -79.0119, shortLabel: 'Turi, Cuenca' },
  tarqui: { lat: -3.0137, lon: -79.0343, shortLabel: 'Tarqui, Cuenca' },
  cumbe: { lat: -3.0871, lon: -79.0111, shortLabel: 'Cumbe, Cuenca' },
  nulti: { lat: -2.8666, lon: -78.93, shortLabel: 'Nulti, Cuenca' },
  llacao: { lat: -2.8373, lon: -78.9418, shortLabel: 'Llacao, Cuenca' },
  sinincay: { lat: -2.8508, lon: -79.0148, shortLabel: 'Sinincay, Cuenca' },
  paccha: { lat: -2.8998, lon: -78.9347, shortLabel: 'Paccha, Cuenca' },
  sidcay: { lat: -2.8177, lon: -78.965, shortLabel: 'Sidcay, Cuenca' },
  'el valle': { lat: -2.9361, lon: -78.9669, shortLabel: 'El Valle, Cuenca' },
  'san joaquin': { lat: -2.8953, lon: -79.0517, shortLabel: 'San Joaquín, Cuenca' },
  'victoria del portete': { lat: -3.0598, lon: -79.0641, shortLabel: 'Victoria del Portete, Cuenca' },
  quingeo: { lat: -3.031, lon: -78.9321, shortLabel: 'Quingeo, Cuenca' },
  'santa ana': { lat: -2.9365, lon: -78.9201, shortLabel: 'Santa Ana, Cuenca' },
  checa: { lat: -2.805, lon: -78.9928, shortLabel: 'Checa (Jidcay), Cuenca' },
  chiquintad: { lat: -2.813, lon: -79.0022, shortLabel: 'Chiquintad, Cuenca' },
  'octavio cordero': { lat: -2.7879, lon: -78.9621, shortLabel: 'Octavio Cordero Palacios, Cuenca' },
  chaucha: { lat: -2.9134, lon: -79.4332, shortLabel: 'Chaucha, Cuenca' },
  'via cuenca molleturo': { lat: -2.7785, lon: -79.3542, shortLabel: 'Vía Cuenca–Molleturo, Azuay' },
  'cuenca-molleturo': { lat: -2.7785, lon: -79.3542, shortLabel: 'Vía Cuenca–Molleturo, Azuay' },
  'via cuenca giron': { lat: -3.1125, lon: -79.1042, shortLabel: 'Vía Cuenca–Girón, Azuay' },
  'cuenca-giron': { lat: -3.1125, lon: -79.1042, shortLabel: 'Vía Cuenca–Girón, Azuay' },
  'via cuenca azogues': { lat: -2.8282, lon: -78.8821, shortLabel: 'Autopista Cuenca–Azogues' },
  'autopista cuenca azogues': { lat: -2.8282, lon: -78.8821, shortLabel: 'Autopista Cuenca–Azogues' },
  'circunvalacion sur': { lat: -2.9211, lon: -79.0195, shortLabel: 'Av. Circunvalación Sur, Cuenca' },
  'parque de la madre': { lat: -2.9044, lon: -79.0035, shortLabel: 'Parque de la Madre, Cuenca' },
  'el ejido': { lat: -2.9056, lon: -79.0085, shortLabel: 'Sector El Ejido, Cuenca' },
  miraflores: { lat: -2.8886, lon: -79.0092, shortLabel: 'Miraflores, Cuenca' },
  misicata: { lat: -2.9059, lon: -79.0484, shortLabel: 'Misicata, Cuenca' },
  'el arenal': { lat: -2.8974, lon: -79.0276, shortLabel: 'El Arenal / Feria Libre, Cuenca' },
  'control sur': { lat: -2.9318, lon: -79.0352, shortLabel: 'Control Sur, Cuenca' },
  'puente del vado': { lat: -2.9012, lon: -79.0111, shortLabel: 'Puente del Vado, Cuenca' },
  'calle larga': { lat: -2.9016, lon: -79.0045, shortLabel: 'Calle Larga, Cuenca' },
  'paseo 3 de noviembre': { lat: -2.9011, lon: -79.007, shortLabel: 'Paseo 3 de Noviembre, Cuenca' },
  'parque calderon': { lat: -2.8974, lon: -79.0045, shortLabel: 'Parque Calderón, Cuenca' },
  'catedral nueva': { lat: -2.8975, lon: -79.0048, shortLabel: 'Catedral Nueva, Cuenca' },
  'centro historico': { lat: -2.8974, lon: -79.005, shortLabel: 'Centro Histórico, Cuenca' },
  'rio tomebamba': { lat: -2.9016, lon: -79.0052, shortLabel: 'Río Tomebamba, Cuenca' },
  'puente roto': { lat: -2.9042, lon: -79.0013, shortLabel: 'Puente Roto, Cuenca' },
  'ordonez lasso': { lat: -2.8905, lon: -79.028, shortLabel: 'Av. Ordóñez Lasso, Cuenca' },
  'av. ordonez lasso': { lat: -2.8905, lon: -79.028, shortLabel: 'Av. Ordóñez Lasso, Cuenca' },
  'remigio crespo': { lat: -2.9068, lon: -79.0081, shortLabel: 'Av. Remigio Crespo, Cuenca' },
  'av. remigio crespo': { lat: -2.9068, lon: -79.0081, shortLabel: 'Av. Remigio Crespo, Cuenca' },
  'las americas': { lat: -2.8952, lon: -79.0249, shortLabel: 'Av. De las Américas, Cuenca' },
  'av. de las americas': { lat: -2.8952, lon: -79.0249, shortLabel: 'Av. De las Américas, Cuenca' },
  'av. loja': { lat: -2.9029, lon: -79.0203, shortLabel: 'Av. Loja, Cuenca' },
  'av. espana': { lat: -2.8926, lon: -78.9924, shortLabel: 'Av. España, Cuenca' },
  'av. huayna capac': { lat: -2.8998, lon: -78.9968, shortLabel: 'Av. Huayna Cápac, Cuenca' },
  'av. 12 de abril': { lat: -2.9013, lon: -79.0076, shortLabel: 'Av. 12 de Abril, Cuenca' },
  'av. solano': { lat: -2.9062, lon: -79.0071, shortLabel: 'Av. Fray Vicente Solano, Cuenca' },
  'feria libre': { lat: -2.8974, lon: -79.0276, shortLabel: 'Feria Libre / El Arenal, Cuenca' },
  'mercado 9 de octubre': { lat: -2.8954, lon: -79.0012, shortLabel: 'Mercado 9 de Octubre, Cuenca' },
  'mercado 10 de agosto': { lat: -2.8992, lon: -79.0076, shortLabel: 'Mercado 10 de Agosto, Cuenca' },
  'terminal terrestre': { lat: -2.8919, lon: -78.9922, shortLabel: 'Terminal Terrestre, Cuenca' },
  'aeropuerto mariscal lamar': { lat: -2.8895, lon: -78.9844, shortLabel: 'Aeropuerto Mariscal Lamar, Cuenca' },
  gapal: { lat: -2.9221, lon: -78.9794, shortLabel: 'Sector Gapal, Cuenca' },
  'el batan': { lat: -2.8968, lon: -79.024, shortLabel: 'El Batán, Cuenca' },
  totoracocha: { lat: -2.8947, lon: -78.9869, shortLabel: 'Totoracocha, Cuenca' },
  'el vecino': { lat: -2.892, lon: -79.001, shortLabel: 'El Vecino, Cuenca' },
  'el vergel': { lat: -2.911, lon: -78.9962, shortLabel: 'El Vergel, Cuenca' },
  'san sebastian': { lat: -2.8968, lon: -79.0114, shortLabel: 'San Sebastián, Cuenca' },
  'san blas': { lat: -2.898, lon: -78.9985, shortLabel: 'San Blas, Cuenca' },
  yanuncay: { lat: -2.9125, lon: -79.024, shortLabel: 'Yanuncay, Cuenca' },
  monay: { lat: -2.9095, lon: -78.9825, shortLabel: 'Monay, Cuenca' },
  challuabamba: { lat: -2.8533, lon: -78.9103, shortLabel: 'Challuabamba, Cuenca' },
  narancay: { lat: -2.9361, lon: -79.0455, shortLabel: 'Narancay, Cuenca' },
  'estadio alejandro serrano aguilar': { lat: -2.9066, lon: -79.0061, shortLabel: 'Estadio Alejandro Serrano Aguilar, Cuenca' },
  'hospital vicente corral moscoso': { lat: -2.9113, lon: -78.9927, shortLabel: 'Hospital Vicente Corral Moscoso, Cuenca' },
  'hospital jose carrasco arteaga': { lat: -2.8987, lon: -78.9701, shortLabel: 'Hospital IESS José Carrasco Arteaga, Cuenca' },
  'parque nacional cajas': { lat: -2.838, lon: -79.2225, shortLabel: 'Parque Nacional Cajas, Azuay' },
  loja: { lat: -3.9931, lon: -79.2042, shortLabel: 'Loja, Ecuador' },
  machala: { lat: -3.2581, lon: -79.9554, shortLabel: 'Machala, El Oro' },
  'el oro': { lat: -3.45, lon: -79.95, shortLabel: 'El Oro, Ecuador' },
  macas: { lat: -2.3087, lon: -78.1114, shortLabel: 'Macas, Morona Santiago' },
  'morona santiago': { lat: -2.3, lon: -78.1, shortLabel: 'Morona Santiago, Ecuador' },
  zamora: { lat: -4.0669, lon: -78.9549, shortLabel: 'Zamora, Zamora Chinchipe' },
  quito: { lat: -0.1807, lon: -78.4678, shortLabel: 'Quito, Pichincha' },
  guayaquil: { lat: -2.171, lon: -79.9224, shortLabel: 'Guayaquil, Guayas' },
  ambato: { lat: -1.2491, lon: -78.6167, shortLabel: 'Ambato, Tungurahua' },
  riobamba: { lat: -1.6635, lon: -78.6546, shortLabel: 'Riobamba, Chimborazo' },
  manta: { lat: -0.9677, lon: -80.7089, shortLabel: 'Manta, Manabí' },
  portoviejo: { lat: -1.0546, lon: -80.4544, shortLabel: 'Portoviejo, Manabí' },
  esmeraldas: { lat: 0.9592, lon: -79.654, shortLabel: 'Esmeraldas, Ecuador' },
  ibarra: { lat: 0.3517, lon: -78.1223, shortLabel: 'Ibarra, Imbabura' },
  latacunga: { lat: -0.9346, lon: -78.6155, shortLabel: 'Latacunga, Cotopaxi' },
  'santo domingo': { lat: -0.2531, lon: -79.1754, shortLabel: 'Santo Domingo, Ecuador' },
};

const ECUADOR_EXPLICIT_GEO_RE =
  /\b(ecuador|cuenca|azuay|quito|guayaquil|canar|azogues|biblian|la troncal|el tambo|deleg|suscal|loja|machala|el oro|macas|morona santiago|zamora|ambato|riobamba|latacunga|manta|portoviejo|esmeraldas|ibarra|santo domingo|manabi|pichincha|guayas|cotopaxi|tungurahua|chimborazo|imbabura|carchi|bolivar|los rios|santa elena|sucumbios|orellana|napo|pastaza|galapagos|gualaceo|paute|sigsig|giron|santa isabel|nabon|ona|pucara|chordeleg|guachapala|sevilla de oro|el pan|camilo ponce enriquez|molleturo)\b/i;

const OUTSIDE_ECUADOR_PROVINCE_RE =
  /\b(canar|azogues|biblian|la troncal|el tambo|deleg|suscal|quito|guayaquil|pichincha|guayas|manabi|manta|portoviejo|loja|machala|el oro|macas|morona santiago|zamora|ambato|riobamba|latacunga|esmeraldas|ibarra|santo domingo|babahoyo|quevedo|galapagos|imbabura|carchi|cotopaxi|tungurahua|chimborazo|sucumbios|orellana|napo|pastaza)\b/i;

const HIGH_PRECISION_CUENCA_CORRIDORS: ReadonlySet<string> = new Set([
  'via cuenca molleturo',
  'cuenca-molleturo',
  'via cuenca giron',
  'cuenca-giron',
  'via cuenca azogues',
  'autopista cuenca azogues',
  'circunvalacion sur',
  'ordonez lasso',
  'av. ordonez lasso',
  'remigio crespo',
  'av. remigio crespo',
  'las americas',
  'av. de las americas',
  'parque calderon',
  'catedral nueva',
  'centro historico',
  'feria libre',
  'el arenal',
  'puente roto',
  'rio tomebamba',
]);

const GENERIC_COUNTRY_ONLY_RE =
  /^(?:ecuador|el\s+pais|pais|nacional|todo\s+el\s+pais|republica\s+del\s+ecuador|a\s+escala\s+nacional)$/i;

const POI_INSTITUTION_PREFIX_RE =
  /^(?:cuerpo de bomberos|estacion de bomberos|municipio|alcaldia|prefectura|hospital|clinica|escuela|colegio|universidad|estacion|cuartel|fiscalia|corte|mercado|terminal|oficinas|instalaciones|sector|parroquia|canton|provincia|via)\s+(?:de(?:l|\s+la|\s+los|\s+las)?\s+)?/i;

function normalizeGeoText(str: string): string {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildGeocodeQueryCandidates(locationQuery: string): string[] {
  const cleanQuery = locationQuery.replace(/\s+/g, ' ').trim();
  if (cleanQuery.length < 3) return [];

  const norm = normalizeGeoText(cleanQuery);
  const candidates: string[] = [];
  const pushUnique = (q: string) => {
    const trimmed = q.replace(/^[,\s]+|[,\s]+$/g, '').replace(/\s+/g, ' ').trim();
    if (trimmed.length >= 3 && !candidates.includes(trimmed)) {
      candidates.push(trimmed);
    }
  };

  if (/\becuador\b/.test(norm)) {
    pushUnique(cleanQuery);
  } else if (ECUADOR_EXPLICIT_GEO_RE.test(norm)) {
    pushUnique(`${cleanQuery}, Ecuador`);
  } else {
    pushUnique(`${cleanQuery}, Cuenca, Azuay, Ecuador`);
  }

  // Fallback stripping institutional prefixes (e.g. "Cuerpo de Bomberos de Cañar" -> "Cañar, Ecuador")
  const normNoPrefix = norm.replace(POI_INSTITUTION_PREFIX_RE, '').trim();
  const strippedRaw =
    normNoPrefix.length >= 3 && normNoPrefix.length < norm.length
      ? cleanQuery.slice(cleanQuery.length - normNoPrefix.length).trim()
      : '';
  const commaParts = cleanQuery
    .split(',')
    .map((p) => p.trim())
    .filter((p) => p.length >= 3);
  const lastCommaToken = commaParts.length > 1 ? commaParts[commaParts.length - 1] : '';

  for (const alt of [strippedRaw, lastCommaToken].filter(Boolean)) {
    const altNorm = normalizeGeoText(alt);
    if (/\becuador\b/.test(altNorm)) {
      pushUnique(alt);
    } else if (ECUADOR_EXPLICIT_GEO_RE.test(altNorm)) {
      pushUnique(`${alt}, Ecuador`);
    } else {
      pushUnique(`${alt}, Azuay, Ecuador`);
    }
  }

  return candidates;
}

/** El lugar conocido que se llama exactamente así. "Hospital Vicente Corral Moscoso", no "cerca del hospital…". */
export function lugarConocido(nombre: string): GeocodedCuencaLocation | null {
  const n = normalizeGeoText(nombre).replace(/^(?:sector|parroquia|barrio)\s+(?:de\s+)?/, '').trim();
  return Object.hasOwn(ECUADOR_KNOWN_COORDS, n) ? { ...ECUADOR_KNOWN_COORDS[n]! } : null;
}

export function lookupOfflineEcuadorCoord(
  locationQuery: string,
  onlyHighPrecisionCorridors = false
): GeocodedCuencaLocation | null {
  const norm = normalizeGeoText(locationQuery).replace(
    /\b(?:cristian|alcalde(?:\s+de\s+cuenca)?|exalcalde|doctor|dr\.?)\s+zamora\b/g,
    ' persona_omitida '
  );
  if (!norm) return null;
  const normSpaced = norm.replace(/[-–—]+/g, ' ').replace(/\s+/g, ' ').trim();

  const keys = Object.keys(ECUADOR_KNOWN_COORDS).sort((a, b) => b.length - a.length);
  for (const key of keys) {
    if (onlyHighPrecisionCorridors && !HIGH_PRECISION_CUENCA_CORRIDORS.has(key)) {
      continue;
    }
    if (
      key === 'zamora' &&
      !/\b(?:zamora chinchipe|provincia de zamora|ciudad de zamora|canton zamora|en zamora)\b/.test(norm)
    ) {
      continue;
    }
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i');
    if (re.test(norm) || re.test(normSpaced)) {
      const hit = ECUADOR_KNOWN_COORDS[key];
      return { lat: hit.lat, lon: hit.lon, shortLabel: hit.shortLabel };
    }
  }
  return null;
}

/**
 * Geocodes a Cuenca/Azuay/Ecuador location prioritizing exact offline Cuenca/Azuay roads & barrios,
 * bounded Nominatim queries inside Azuay/Ecuador, and rejecting ambiguous country-only strings.
 */
export async function geocodeCuencaLocation(
  locationQuery: string
): Promise<GeocodedCuencaLocation | null> {
  const cleanQuery = locationQuery.trim();
  if (cleanQuery.length < 3) return null;

  const normQuery = normalizeGeoText(cleanQuery);
  if (GENERIC_COUNTRY_ONLY_RE.test(normQuery)) {
    return null;
  }

  const cacheKey = cleanQuery.toLowerCase();
  if (geocodeCache.has(cacheKey)) {
    return geocodeCache.get(cacheKey) || null;
  }

  // Exact Cuenca/Azuay highway corridors & avenues win immediately so multi-canton routes
  // like "Vía Cuenca - Molleturo - Puerto Inca, Jesús María" never drift toward Guayas.
  const corridorOffline = lookupOfflineEcuadorCoord(cleanQuery, true);
  if (corridorOffline) {
    geocodeCache.set(cacheKey, corridorOffline);
    return corridorOffline;
  }

  const candidates = buildGeocodeQueryCandidates(cleanQuery);
  const keepBoundedToCuencaAzuay = !OUTSIDE_ECUADOR_PROVINCE_RE.test(normQuery);
  let sawNetworkError = false;

  for (const queryWithGeo of candidates) {
    try {
      const viewboxParam = keepBoundedToCuencaAzuay
        ? '&viewbox=-79.55,-2.55,-78.55,-3.45&bounded=1'
        : '';
      const nomRes = await fetch(
        `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(
          queryWithGeo
        )}&format=json&limit=1&countrycodes=ec${viewboxParam}`,
        {
          signal: AbortSignal.timeout(7000),
          headers: {
            'User-Agent': BOT_USER_AGENT,
            Accept: 'application/json',
          },
        }
      );
      if (!nomRes.ok) {
        sawNetworkError = true;
        continue;
      }

      const results = (await nomRes.json()) as Array<{
        lat?: string;
        lon?: string;
        display_name?: string;
      }>;
      const first = results[0];
      if (!first?.lat || !first?.lon) {
        continue;
      }

      const lat = Number.parseFloat(first.lat);
      const lon = Number.parseFloat(first.lon);
      if (
        !Number.isFinite(lat) ||
        !Number.isFinite(lon) ||
        lat < -5.2 ||
        lat > 1.6 ||
        lon < -81.2 ||
        lon > -75.0
      ) {
        continue;
      }

      const shortLabel = (first.display_name || cleanQuery)
        .split(',')
        .slice(0, 2)
        .map((s) => s.trim())
        .filter(Boolean)
        .join(', ')
        .slice(0, 52);

      const resolved: GeocodedCuencaLocation = { lat, lon, shortLabel };
      geocodeCache.set(cacheKey, resolved);
      return resolved;
    } catch {
      sawNetworkError = true;
    }
  }

  const offline = lookupOfflineEcuadorCoord(cleanQuery);
  if (offline) {
    geocodeCache.set(cacheKey, offline);
    return offline;
  }

  if (!sawNetworkError) {
    geocodeCache.set(cacheKey, null);
  }
  return null;
}

function latLonToTileFloat(lat: number, lon: number, zoom: number): { x: number; y: number } {
  const latRad = (lat * Math.PI) / 180;
  const n = 2 ** zoom;
  const x = ((lon + 180) / 360) * n;
  const y = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  return { x, y };
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function readCachedTile(cacheDir: string, key: string): Buffer | null {
  try {
    const filePath = resolve(cacheDir, `${key}.img`);
    if (!existsSync(filePath)) return null;
    const st = statSync(filePath);
    if (Date.now() - st.mtimeMs > TILE_CACHE_TTL_MS) return null;
    const buf = readFileSync(filePath);
    return buf.byteLength > 200 ? buf : null;
  } catch {
    return null;
  }
}

function writeCachedTile(cacheDir: string, key: string, buf: Buffer): void {
  try {
    if (!existsSync(cacheDir)) mkdirSync(cacheDir, { recursive: true });
    writeFileSync(resolve(cacheDir, `${key}.img`), buf);
  } catch {
    // Cache en disco es best-effort; nunca falla generación de mapa
  }
}

async function fetchOsmTile(
  zoom: number,
  x: number,
  y: number,
  cacheDir = getOsmTileCacheDir()
): Promise<Buffer | null> {
  const cacheKey = `osm_${zoom}_${x}_${y}`;
  const cached = readCachedTile(cacheDir, cacheKey);
  if (cached) return cached;

  try {
    const res = await fetch(`https://tile.openstreetmap.org/${zoom}/${x}/${y}.png`, {
      signal: AbortSignal.timeout(7000),
      headers: {
        'User-Agent': BOT_USER_AGENT,
        Accept: 'image/png',
      },
    });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength <= 200) return null;
    writeCachedTile(cacheDir, cacheKey, buf);
    return buf;
  } catch {
    return null;
  }
}

async function fetchEsriSatelliteTile(
  zoom: number,
  x: number,
  y: number,
  cacheDir = getOsmTileCacheDir()
): Promise<Buffer | null> {
  const cacheKey = `esri_${zoom}_${x}_${y}`;
  const cached = readCachedTile(cacheDir, cacheKey);
  if (cached) return cached;

  try {
    // ArcGIS World_Imagery usa orden /tile/{z}/{y}/{x}
    const res = await fetch(
      `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${zoom}/${y}/${x}`,
      {
        signal: AbortSignal.timeout(7000),
        headers: {
          'User-Agent': BOT_USER_AGENT,
          Accept: 'image/jpeg,image/png',
        },
      }
    );
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength <= 200) return null;
    writeCachedTile(cacheDir, cacheKey, buf);
    return buf;
  } catch {
    return null;
  }
}

async function fetchSatelliteLabelOverlayTile(
  source: 'esri_roads' | 'esri_places',
  zoom: number,
  x: number,
  y: number,
  cacheDir = getOsmTileCacheDir()
): Promise<Buffer | null> {
  const cacheKey = `${source}_${zoom}_${x}_${y}`;
  const cached = readCachedTile(cacheDir, cacheKey);
  if (cached) return cached;

  const url =
    source === 'esri_roads'
      ? `https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/${zoom}/${y}/${x}`
      : `https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/${zoom}/${y}/${x}`;

  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(5500),
      headers: {
        'User-Agent': BOT_USER_AGENT,
        Accept: 'image/png',
      },
    });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength <= 200) return null;
    writeCachedTile(cacheDir, cacheKey, buf);
    return buf;
  } catch {
    return null;
  }
}

function resolveSmartMapZoom(cleanQuery: string): number {
  const norm = cleanQuery
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (
    /(av\.|avenida|calle|parque|estadio|redondel|terminal|hospital|centro historico|totoracocha|el batan|ricaurte|banos|sayausi|ordonez lasso|remigio crespo|las americas|huayna capac|12 de abril|solano|feria libre|mercado|gapal|el vecino|el vergel|san sebastian|san blas|yanuncay|monay|challuabamba|narancay|puente roto|catedral nueva)/i.test(
      norm
    )
  ) {
    return 15;
  }
  if (
    /(molleturo|gualaceo|paute|sigsig|giron|santa isabel|nabon|ona|pucara|chordeleg|el pan|sevilla de oro|guachapala|camilo ponce|azuay|via cuenca|canar|azogues|biblian|la troncal|el tambo|deleg|suscal|loja|machala|el oro)/i.test(
      norm
    )
  ) {
    return 13;
  }
  return 14;
}

function buildFramedBadgeOverlay(
  width: number,
  height: number,
  label: string,
  bottomMargin: number,
  attributionText = '© OpenStreetMap',
  showTopBadge = true
): Buffer {
  const safeLabel = escapeXml(label);
  const safeAttr = escapeXml(attributionText);
  const pillWidth = Math.min(width - 48, 232 + label.length * 14);
  const attrWidth = Math.max(212, 48 + attributionText.length * 10);
  const topBadgeXml = showTopBadge
    ? `<rect x="24" y="24" width="${pillWidth}" height="52" rx="12" fill="#0B1120" fill-opacity="0.90" stroke="#FBBF24" stroke-opacity="0.6" stroke-width="2"/>
      <text x="42" y="57" font-family="Arial, sans-serif" font-size="22" font-weight="bold" fill="#FBBF24">UBICACIÓN:</text>
      <text x="198" y="57" font-family="Arial, sans-serif" font-size="22" font-weight="bold" fill="#FFFFFF">${safeLabel}</text>`
    : '';
  return Buffer.from(
    `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <radialGradient id="vignette" cx="50%" cy="50%" r="72%">
          <stop offset="48%" stop-color="#0B1120" stop-opacity="0.04"/>
          <stop offset="100%" stop-color="#0B1120" stop-opacity="0.46"/>
        </radialGradient>
      </defs>
      <rect width="${width}" height="${height}" fill="url(#vignette)"/>
      ${topBadgeXml}
      <rect x="${width - attrWidth - 24}" y="${height - bottomMargin - 36}" width="${attrWidth}" height="30" rx="8" fill="#0B1120" fill-opacity="0.86"/>
      <text x="${width - attrWidth - 8}" y="${height - bottomMargin - 16}" font-family="Arial, sans-serif" font-size="16" fill="#E2E8F0">${safeAttr}</text>
    </svg>`
  );
}

const TILE_PX = 256;
const HD_GRID_HALF_X = 2; // 5 cols = 1280px
const HD_GRID_TOP_TILES = 3; // 3 filas arriba + centro + 5 filas abajo = 9 filas (2304px)
const HD_GRID_BOTTOM_TILES = 5;
const HD_GRID_W = (HD_GRID_HALF_X * 2 + 1) * TILE_PX; // 1280
const HD_GRID_H = (HD_GRID_TOP_TILES + 1 + HD_GRID_BOTTOM_TILES) * TILE_PX; // 2304

export interface HdMapCropBox {
  left: number;
  top: number;
  pinInCropX: number;
  pinInCropY: number;
}

/**
 * Computes a clamped pixel crop box inside the HD tile mosaic keeping the pin centered (with optional vertical framing offset).
 */
export function computeHdMapCropBox(
  gridW: number,
  gridH: number,
  pinX: number,
  pinY: number,
  cropW: number,
  cropH: number,
  pinOffsetY = 0
): HdMapCropBox {
  const safeW = Math.min(cropW, gridW);
  const safeH = Math.min(cropH, gridH);
  const left = Math.max(0, Math.min(gridW - safeW, Math.round(pinX - safeW / 2)));
  const top = Math.max(0, Math.min(gridH - safeH, Math.round(pinY - safeH / 2 - pinOffsetY)));
  return {
    left,
    top,
    pinInCropX: Math.round(pinX - left),
    pinInCropY: Math.round(pinY - top),
  };
}

/**
 * Builds a razor-sharp vector marker pin SVG directly at final canvas resolution so strokes
 * and concentric radar rings never get blurred or pixelated during image compositing.
 */
export function buildSharpPinSvg(
  width: number,
  height: number,
  pinX: number,
  pinY: number,
  scale = 1,
  pinLabel?: string
): Buffer {
  const outerR = Math.round(62 * scale);
  const midR = Math.round(35 * scale);
  const dotR = Math.round(13 * scale);
  const strokeOuter = Math.max(2, Math.round(3 * scale));
  const strokeDot = Math.max(3, Math.round(4 * scale));
  const crossInner = Math.round(20 * scale);
  const crossOuter = Math.round(52 * scale);

  const cleanLabel = pinLabel ? pinLabel.replace(/\s+/g, ' ').trim().slice(0, 42) : '';
  let labelOverlayXml = '';
  if (cleanLabel) {
    const pillW = Math.min(width - 80, Math.max(240, cleanLabel.length * 16 + 52));
    const pillX = Math.max(40, Math.min(width - pillW - 40, Math.round(pinX - pillW / 2)));
    const pillY = Math.min(height - 96, pinY + outerR + 16);
    const pillCenterX = pillX + Math.round(pillW / 2);
    labelOverlayXml =
      `<rect x="${pillX}" y="${pillY}" width="${pillW}" height="48" rx="12" fill="#0B1120" fill-opacity="0.92" stroke="#F87171" stroke-width="2.5"/>` +
      `<text x="${pillCenterX}" y="${pillY + 32}" text-anchor="middle" font-family="Arial, sans-serif" font-size="24" font-weight="bold" fill="#FFFFFF">${escapeXml(cleanLabel)}</text>`;
  }

  return Buffer.from(
    `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
      <circle cx="${pinX}" cy="${pinY}" r="${outerR}" fill="#DC2626" fill-opacity="0.16" stroke="#DC2626" stroke-width="${strokeOuter}" stroke-opacity="0.65"/>
      <circle cx="${pinX}" cy="${pinY}" r="${midR}" fill="#DC2626" fill-opacity="0.14" stroke="#FFFFFF" stroke-width="2" stroke-opacity="0.45"/>
      <line x1="${pinX - crossOuter}" y1="${pinY}" x2="${pinX - crossInner}" y2="${pinY}" stroke="#FFFFFF" stroke-width="2" stroke-opacity="0.72"/>
      <line x1="${pinX + crossInner}" y1="${pinY}" x2="${pinX + crossOuter}" y2="${pinY}" stroke="#FFFFFF" stroke-width="2" stroke-opacity="0.72"/>
      <line x1="${pinX}" y1="${pinY - crossOuter}" x2="${pinX}" y2="${pinY - crossInner}" stroke="#FFFFFF" stroke-width="2" stroke-opacity="0.72"/>
      <line x1="${pinX}" y1="${pinY + crossInner}" x2="${pinX}" y2="${pinY + crossOuter}" stroke="#FFFFFF" stroke-width="2" stroke-opacity="0.72"/>
      <circle cx="${pinX}" cy="${pinY}" r="${dotR}" fill="#DC2626" stroke="#FFFFFF" stroke-width="${strokeDot}"/>
      ${labelOverlayXml}
    </svg>`
  );
}

/**
 * Genera mapas editoriales reales HD (Web 16:9 1200x675 y Video 9:16 1240x2200) de Cuenca y Ecuador
 * usando grilla 5x9 (1280x2304 px nativos) a alta resolución con marcador vectorial sin pixelado.
 */
export async function generateCuencaOsmMap(input: {
  locationQuery: string;
  slug: string;
  webPublicDir: string;
  repoRoot: string;
  style?: 'osm' | 'satellite';
  lat?: number;
  lon?: number;
  labelOverride?: string;
  videoOnly?: boolean;
}): Promise<GeneratedOsmMap | null> {
  const cleanQuery = input.locationQuery.trim();
  const hasExplicitCoords =
    typeof input.lat === 'number' &&
    Number.isFinite(input.lat) &&
    typeof input.lon === 'number' &&
    Number.isFinite(input.lon);
  if (!hasExplicitCoords && cleanQuery.length < 3) return null;

  try {
    let lat: number;
    let lon: number;
    let shortLabel: string;
    if (hasExplicitCoords) {
      lat = input.lat!;
      lon = input.lon!;
      shortLabel = (input.labelOverride || cleanQuery || 'Cuenca').replace(/\s+/g, ' ').trim().slice(0, 64);
    } else {
      const geo = await geocodeCuencaLocation(cleanQuery);
      if (!geo) return null;
      lat = geo.lat;
      lon = geo.lon;
      shortLabel = (input.labelOverride || geo.shortLabel).replace(/\s+/g, ' ').trim().slice(0, 64);
    }

    const baseZoom = resolveSmartMapZoom(cleanQuery || shortLabel);
    const zoomCandidates = Array.from(new Set([Math.min(16, baseZoom + 1), baseZoom]));

    let chosenZoom = baseZoom;
    let usedSatellite = input.style === 'satellite';
    let tileBuffers: Array<Buffer | null> = [];
    let tileCoords: Array<{ dx: number; dy: number; x: number; y: number }> = [];
    let xFloat = 0;
    let yFloat = 0;
    let centerTileX = 0;
    let centerTileY = 0;

    const loadMosaicAt = async (z: number, satellite: boolean) => {
      const xf = latLonToTileFloat(lat, lon, z);
      const cx = Math.floor(xf.x);
      const cy = Math.floor(xf.y);
      const coords: Array<{ dx: number; dy: number; x: number; y: number }> = [];
      for (let dy = -HD_GRID_TOP_TILES; dy <= HD_GRID_BOTTOM_TILES; dy++) {
        for (let dx = -HD_GRID_HALF_X; dx <= HD_GRID_HALF_X; dx++) {
          coords.push({ dx, dy, x: cx + dx, y: cy + dy });
        }
      }
      const tileCacheDir = getOsmTileCacheDir(input.repoRoot);
      const bufs = await Promise.all(
        coords.map((c) =>
          satellite
            ? fetchEsriSatelliteTile(z, c.x, c.y, tileCacheDir)
            : fetchOsmTile(z, c.x, c.y, tileCacheDir)
        )
      );
      return { coords, bufs, xFloat: xf.x, yFloat: xf.y, cx, cy };
    };

    for (const z of zoomCandidates) {
      const attempt = await loadMosaicAt(z, usedSatellite);
      if (attempt.bufs.every(Boolean)) {
        chosenZoom = z;
        tileCoords = attempt.coords;
        tileBuffers = attempt.bufs;
        xFloat = attempt.xFloat;
        yFloat = attempt.yFloat;
        centerTileX = attempt.cx;
        centerTileY = attempt.cy;
        break;
      }
    }

    if (tileBuffers.length === 0 && usedSatellite) {
      usedSatellite = false;
      const osmAttempt = await loadMosaicAt(baseZoom, false);
      if (osmAttempt.bufs.every(Boolean)) {
        chosenZoom = baseZoom;
        tileCoords = osmAttempt.coords;
        tileBuffers = osmAttempt.bufs;
        xFloat = osmAttempt.xFloat;
        yFloat = osmAttempt.yFloat;
        centerTileX = osmAttempt.cx;
        centerTileY = osmAttempt.cy;
      }
    }

    if (tileBuffers.length === 0 || tileBuffers.some((b) => !b)) return null;

    const tileCacheDir = getOsmTileCacheDir(input.repoRoot);
    let labelComposites: Array<{ input: Buffer; left: number; top: number }> = [];
    if (usedSatellite) {
      const roadAndLabelLayers = await Promise.all(
        tileCoords.map(async (c) => {
          const left = (c.dx + HD_GRID_HALF_X) * TILE_PX;
          const top = (c.dy + HD_GRID_TOP_TILES) * TILE_PX;
          const [roads, places] = await Promise.all([
            fetchSatelliteLabelOverlayTile('esri_roads', chosenZoom, c.x, c.y, tileCacheDir),
            fetchSatelliteLabelOverlayTile('esri_places', chosenZoom, c.x, c.y, tileCacheDir),
          ]);
          const items: Array<{ input: Buffer; left: number; top: number }> = [];
          if (roads) items.push({ input: roads, left, top });
          if (places) items.push({ input: places, left, top });
          return items;
        })
      );
      labelComposites = roadAndLabelLayers.flat();
    }

    const mapAttribution = usedSatellite
      ? labelComposites.length > 0
        ? '© Esri · World Imagery · Hybrid'
        : '© Esri · World Imagery'
      : '© OpenStreetMap';
    const composites = tileCoords.map((c, idx) => ({
      input: tileBuffers[idx] as Buffer,
      left: (c.dx + HD_GRID_HALF_X) * TILE_PX,
      top: (c.dy + HD_GRID_TOP_TILES) * TILE_PX,
    }));

    const pinX = Math.round((xFloat - (centerTileX - HD_GRID_HALF_X)) * TILE_PX);
    const pinY = Math.round((yFloat - (centerTileY - HD_GRID_TOP_TILES)) * TILE_PX);

    const baseMosaicBuf = await sharp({
      create: {
        width: HD_GRID_W,
        height: HD_GRID_H,
        channels: 4,
        background: { r: 11, g: 17, b: 32, alpha: 1 },
      },
    })
      .composite(composites)
      .modulate({ brightness: 0.9, saturation: 0.95 })
      .png()
      .toBuffer();

    const compositedMosaicBuf =
      labelComposites.length > 0
        ? await sharp(baseMosaicBuf).composite(labelComposites).png().toBuffer()
        : baseMosaicBuf;

    const outNewsDir = resolve(input.webPublicDir, 'images/news');
    const tempVisualDir = resolve(input.repoRoot, 'apps/pipeline/out/tmp-visuals');
    if (!existsSync(outNewsDir)) mkdirSync(outNewsDir, { recursive: true });
    if (!existsSync(tempVisualDir)) mkdirSync(tempVisualDir, { recursive: true });

    const webMapRelativePath = `/images/news/${input.slug}-map.webp`;
    const webMapAbsolutePath = resolve(outNewsDir, `${input.slug}-map.webp`);
    const videoMapAbsolutePath = resolve(tempVisualDir, `${input.slug}-map-9x16.jpg`);

    // 1. Web horizontal 1200x675 (recorte nativo 1:1 sin reescalado) + pin vectorial en resolución final
    if (!input.videoOnly) {
      const webCrop = computeHdMapCropBox(HD_GRID_W, HD_GRID_H, pinX, pinY, 1200, 675);
      const webBase = await sharp(compositedMosaicBuf)
        .extract({ left: webCrop.left, top: webCrop.top, width: 1200, height: 675 })
        .sharpen({ sigma: 0.7 })
        .toBuffer();
      await sharp(webBase)
        .composite([
          { input: buildSharpPinSvg(1200, 675, webCrop.pinInCropX, webCrop.pinInCropY, 1), left: 0, top: 0 },
          { input: buildFramedBadgeOverlay(1200, 675, shortLabel, 18, mapAttribution, true), left: 0, top: 0 },
        ])
        .webp({ quality: 92 })
        .toFile(webMapAbsolutePath);
    }

    // 2. Video vertical 1240x2200 (recorte nativo 1:1 sin pixelado) + pin vectorial HD encuadrado en zona segura superior-media
    const vidCrop = computeHdMapCropBox(HD_GRID_W, HD_GRID_H, pinX, pinY, 1240, 2200, -220);
    const vidBase = await sharp(compositedMosaicBuf)
      .extract({ left: vidCrop.left, top: vidCrop.top, width: 1240, height: 2200 })
      .sharpen({ sigma: 0.8 })
      .toBuffer();
    await sharp(vidBase)
      .composite([
        {
          input: buildSharpPinSvg(1240, 2200, vidCrop.pinInCropX, vidCrop.pinInCropY, 1.35, shortLabel),
          left: 0,
          top: 0,
        },
        { input: buildFramedBadgeOverlay(1240, 2200, shortLabel, 100, mapAttribution, false), left: 0, top: 0 },
      ])
      .jpeg({ quality: 92, chromaSubsampling: '4:4:4' })
      .toFile(videoMapAbsolutePath);

    return {
      webMapRelativePath,
      webMapAbsolutePath,
      videoMapAbsolutePath,
      resolvedLabel: shortLabel,
      lat,
      lon,
      mapAttribution,
    };
  } catch {
    return null;
  }
}
