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

/**
 * Geocodes a Cuenca/Azuay/Ecuador location via Nominatim with in-memory memoization.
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

  const hasGeo = /cuenca|azuay|ecuador|quito|guayaquil/i.test(cleanQuery);
  const queryWithGeo = hasGeo ? cleanQuery : `${cleanQuery}, Cuenca, Azuay, Ecuador`;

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
      geocodeCache.set(cacheKey, null);
      return null;
    }

    const results = (await nomRes.json()) as Array<{
      lat?: string;
      lon?: string;
      display_name?: string;
    }>;
    const first = results[0];
    if (!first?.lat || !first?.lon) {
      geocodeCache.set(cacheKey, null);
      return null;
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
      geocodeCache.set(cacheKey, null);
      return null;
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
    return null;
  }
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
    /(molleturo|gualaceo|paute|sigsig|giron|santa isabel|nabon|ona|pucara|chordeleg|el pan|sevilla de oro|guachapala|camilo ponce|azuay|via cuenca)/i.test(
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
  const pillWidth = Math.min(width - 48, 220 + label.length * 14);
  const attrWidth = Math.max(212, 48 + attributionText.length * 10);
  const topBadgeXml = showTopBadge
    ? `<rect x="24" y="24" width="${pillWidth}" height="52" rx="12" fill="#0B1120" fill-opacity="0.90" stroke="#FBBF24" stroke-opacity="0.6" stroke-width="2"/>
      <text x="42" y="57" font-family="Arial, sans-serif" font-size="22" font-weight="bold" fill="#FBBF24">UBICACIÓN:</text>
      <text x="188" y="57" font-family="Arial, sans-serif" font-size="22" font-weight="bold" fill="#FFFFFF">${safeLabel}</text>`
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

    const baseGridBuf = await sharp({
      create: {
        width: gridSize,
        height: gridSize,
        channels: 4,
        background: { r: 11, g: 17, b: 32, alpha: 1 },
      },
    })
      .composite([...composites, { input: pinSvg, left: 0, top: 0 }])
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

    // 1. Web horizontal 1200x675 con badge y atribución íntegros
    const webResized = await sharp(baseGridBuf)
      .resize(1200, 675, { fit: 'cover', position: 'centre' })
      .toBuffer();
    await sharp(webResized)
      .composite([
        { input: buildFramedBadgeOverlay(1200, 675, shortLabel, 18, mapAttribution, true), left: 0, top: 0 },
      ])
      .webp({ quality: 88 })
      .toFile(webMapAbsolutePath);

    // 2. Video vertical 1240x2200 con atribución visible en zona limpia (sin píldora superior para no chocar con Reels)
    const videoResized = await sharp(baseGridBuf)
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
