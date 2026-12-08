import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { BOT_USER_AGENT } from '../config/sources.js';

export interface GeneratedOsmMap {
  webMapRelativePath: string;
  webMapAbsolutePath: string;
  videoMapAbsolutePath: string;
  resolvedLabel: string;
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

export const ECUADOR_KNOWN_COORDS: Record<string, KnownEcuadorCoord> = {
  cuenca: { lat: -2.9001, lon: -79.0059, shortLabel: 'Cuenca, Azuay' },
  azuay: { lat: -3.0524, lon: -79.2395, shortLabel: 'Provincia del Azuay, Ecuador' },
  canar: { lat: -2.5597, lon: -78.9383, shortLabel: 'Cañar, Ecuador' },
  azogues: { lat: -2.7397, lon: -78.8486, shortLabel: 'Azogues, Cañar' },
  biblian: { lat: -2.7117, lon: -78.8906, shortLabel: 'Biblián, Cañar' },
  'la troncal': { lat: -2.4235, lon: -79.3397, shortLabel: 'La Troncal, Cañar' },
  'el tambo': { lat: -2.5117, lon: -78.9267, shortLabel: 'El Tambo, Cañar' },
  deleg: { lat: -2.7717, lon: -78.9189, shortLabel: 'Déleg, Cañar' },
  suscal: { lat: -2.4375, lon: -79.0511, shortLabel: 'Suscal, Cañar' },
  gualaceo: { lat: -2.8926, lon: -78.7781, shortLabel: 'Gualaceo, Azuay' },
  paute: { lat: -2.7797, lon: -78.7606, shortLabel: 'Paute, Azuay' },
  sigsig: { lat: -3.0497, lon: -78.795, shortLabel: 'Sígsig, Azuay' },
  giron: { lat: -3.1603, lon: -79.1467, shortLabel: 'Girón, Azuay' },
  'santa isabel': { lat: -3.2747, lon: -79.3161, shortLabel: 'Santa Isabel, Azuay' },
  nabon: { lat: -3.3375, lon: -79.0664, shortLabel: 'Nabón, Azuay' },
  ona: { lat: -3.4658, lon: -79.1525, shortLabel: 'Oña, Azuay' },
  pucara: { lat: -3.2144, lon: -79.4686, shortLabel: 'Pucará, Azuay' },
  chordeleg: { lat: -2.9197, lon: -78.7775, shortLabel: 'Chordeleg, Azuay' },
  guachapala: { lat: -2.7731, lon: -78.7167, shortLabel: 'Guachapala, Azuay' },
  'sevilla de oro': { lat: -2.7994, lon: -78.6558, shortLabel: 'Sevilla de Oro, Azuay' },
  'el pan': { lat: -2.7942, lon: -78.6708, shortLabel: 'El Pan, Azuay' },
  'camilo ponce enriquez': { lat: -3.0636, lon: -79.7406, shortLabel: 'Camilo Ponce Enríquez, Azuay' },
  molleturo: { lat: -2.7747, lon: -79.4339, shortLabel: 'Molleturo, Azuay' },
  sayausi: { lat: -2.8758, lon: -79.0692, shortLabel: 'Sayausí, Cuenca' },
  ricaurte: { lat: -2.8628, lon: -78.9606, shortLabel: 'Ricaurte, Cuenca' },
  banos: { lat: -2.9225, lon: -79.0672, shortLabel: 'Baños, Cuenca' },
  turi: { lat: -2.9228, lon: -79.0119, shortLabel: 'Turi, Cuenca' },
  tarqui: { lat: -3.0144, lon: -79.0442, shortLabel: 'Tarqui, Cuenca' },
  cumbe: { lat: -3.0853, lon: -79.0072, shortLabel: 'Cumbe, Cuenca' },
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

export function lookupOfflineEcuadorCoord(locationQuery: string): GeocodedCuencaLocation | null {
  const norm = normalizeGeoText(locationQuery).replace(
    /\b(?:cristian|alcalde(?:\s+de\s+cuenca)?|exalcalde|doctor|dr\.?)\s+zamora\b/g,
    ' persona_omitida '
  );
  if (!norm) return null;

  const keys = Object.keys(ECUADOR_KNOWN_COORDS).sort((a, b) => b.length - a.length);
  for (const key of keys) {
    if (
      key === 'zamora' &&
      !/\b(?:zamora chinchipe|provincia de zamora|ciudad de zamora|canton zamora|en zamora)\b/.test(norm)
    ) {
      continue;
    }
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i');
    if (re.test(norm)) {
      const hit = ECUADOR_KNOWN_COORDS[key];
      return { lat: hit.lat, lon: hit.lon, shortLabel: hit.shortLabel };
    }
  }
  return null;
}

/**
 * Geocodes a Cuenca/Azuay/Ecuador location via Nominatim with institutional prefix stripping,
 * nationwide Ecuador support, and deterministic offline fallback coordinates.
 */
export async function geocodeCuencaLocation(
  locationQuery: string
): Promise<GeocodedCuencaLocation | null> {
  const cleanQuery = locationQuery.trim();
  if (cleanQuery.length < 3) return null;

  const cacheKey = cleanQuery.toLowerCase();
  if (geocodeCache.has(cacheKey)) {
    return geocodeCache.get(cacheKey) || null;
  }

  const candidates = buildGeocodeQueryCandidates(cleanQuery);
  let sawNetworkError = false;

  for (const queryWithGeo of candidates) {
    try {
      const nomRes = await fetch(
        `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(
          queryWithGeo
        )}&format=json&limit=1`,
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

async function fetchOsmTile(zoom: number, x: number, y: number): Promise<Buffer | null> {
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
    return buf.byteLength > 200 ? buf : null;
  } catch {
    return null;
  }
}

async function fetchEsriSatelliteTile(zoom: number, x: number, y: number): Promise<Buffer | null> {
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
    return buf.byteLength > 200 ? buf : null;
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
    /(av\.|avenida|calle|parque|estadio|redondel|terminal|hospital|centro historico|totoracocha|el batan|ricaurte|banos|sayausi)/i.test(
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

/**
 * Genera mapas editoriales reales (Web 16:9 y Video 9:16) de sectores/calles de Cuenca y Ecuador
 * usando OpenStreetMap Nominatim + grilla 3x3 de tiles OSM o Esri World Imagery satelital.
 */
export async function generateCuencaOsmMap(input: {
  locationQuery: string;
  slug: string;
  webPublicDir: string;
  repoRoot: string;
  style?: 'osm' | 'satellite';
}): Promise<GeneratedOsmMap | null> {
  const cleanQuery = input.locationQuery.trim();
  if (cleanQuery.length < 3) return null;

  try {
    const geo = await geocodeCuencaLocation(cleanQuery);
    if (!geo) return null;

    const { lat, lon, shortLabel } = geo;
    const zoom = resolveSmartMapZoom(cleanQuery);
    const { x: xFloat, y: yFloat } = latLonToTileFloat(lat, lon, zoom);
    const centerTileX = Math.floor(xFloat);
    const centerTileY = Math.floor(yFloat);

    const tileCoords: Array<{ dx: number; dy: number; x: number; y: number }> = [];
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        tileCoords.push({ dx, dy, x: centerTileX + dx, y: centerTileY + dy });
      }
    }

    let usedSatellite = input.style === 'satellite';
    let tileBuffers = await Promise.all(
      tileCoords.map((c) =>
        usedSatellite ? fetchEsriSatelliteTile(zoom, c.x, c.y) : fetchOsmTile(zoom, c.x, c.y)
      )
    );
    if (usedSatellite && tileBuffers.some((b) => !b)) {
      usedSatellite = false;
      tileBuffers = await Promise.all(tileCoords.map((c) => fetchOsmTile(zoom, c.x, c.y)));
    }
    if (tileBuffers.some((b) => !b)) return null;

    const mapAttribution = usedSatellite ? '© Esri · World Imagery' : '© OpenStreetMap';

    const gridSize = 768;
    const composites = tileCoords.map((c, idx) => ({
      input: tileBuffers[idx] as Buffer,
      left: (c.dx + 1) * 256,
      top: (c.dy + 1) * 256,
    }));

    const pinX = Math.round((xFloat - (centerTileX - 1)) * 256);
    const pinY = Math.round((yFloat - (centerTileY - 1)) * 256);

    const pinSvg = Buffer.from(
      `<svg width="${gridSize}" height="${gridSize}" xmlns="http://www.w3.org/2000/svg">
        <circle cx="${pinX}" cy="${pinY}" r="42" fill="#DC2626" fill-opacity="0.24" stroke="#DC2626" stroke-width="3" stroke-opacity="0.72"/>
        <circle cx="${pinX}" cy="${pinY}" r="14" fill="#DC2626" stroke="#FFFFFF" stroke-width="4"/>
      </svg>`
    );

    const cropLeft = Math.max(0, Math.min(gridSize - 512, pinX - 256));
    const cropTop = Math.max(0, Math.min(gridSize - 512, pinY - 256));

    const compositedGridBuf = await sharp({
      create: {
        width: gridSize,
        height: gridSize,
        channels: 4,
        background: { r: 11, g: 17, b: 32, alpha: 1 },
      },
    })
      .composite([...composites, { input: pinSvg, left: 0, top: 0 }])
      .png()
      .toBuffer();

    const centeredGridBuf = await sharp(compositedGridBuf)
      .extract({ left: cropLeft, top: cropTop, width: 512, height: 512 })
      .modulate({ brightness: 0.9, saturation: 0.95 })
      .png()
      .toBuffer();

    const outNewsDir = resolve(input.webPublicDir, 'images/news');
    const tempVisualDir = resolve(input.repoRoot, 'apps/pipeline/out/tmp-visuals');
    if (!existsSync(outNewsDir)) mkdirSync(outNewsDir, { recursive: true });
    if (!existsSync(tempVisualDir)) mkdirSync(tempVisualDir, { recursive: true });

    const webMapRelativePath = `/images/news/${input.slug}-map.webp`;
    const webMapAbsolutePath = resolve(outNewsDir, `${input.slug}-map.webp`);
    const videoMapAbsolutePath = resolve(tempVisualDir, `${input.slug}-map-9x16.jpg`);

    // 1. Web horizontal 1200x675 con pin centrado, badge y atribución íntegros
    const webResized = await sharp(centeredGridBuf)
      .resize(1200, 675, { fit: 'cover', position: 'centre' })
      .toBuffer();
    await sharp(webResized)
      .composite([
        { input: buildFramedBadgeOverlay(1200, 675, shortLabel, 18, mapAttribution, true), left: 0, top: 0 },
      ])
      .webp({ quality: 88 })
      .toFile(webMapAbsolutePath);

    // 2. Video vertical 1240x2200 con pin centrado y atribución visible en zona limpia
    const videoResized = await sharp(centeredGridBuf)
      .resize(1240, 2200, { fit: 'cover', position: 'centre' })
      .toBuffer();
    await sharp(videoResized)
      .composite([
        { input: buildFramedBadgeOverlay(1240, 2200, shortLabel, 100, mapAttribution, false), left: 0, top: 0 },
      ])
      .jpeg({ quality: 88 })
      .toFile(videoMapAbsolutePath);

    return {
      webMapRelativePath,
      webMapAbsolutePath,
      videoMapAbsolutePath,
      resolvedLabel: shortLabel,
      mapAttribution,
    };
  } catch {
    return null;
  }
}
