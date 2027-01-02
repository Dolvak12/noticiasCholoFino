import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { CUENCA_TERRITORIES, locateCuencaTerritory } from '@cholofino/shared';

export const CUENCA_OSM_BBOX = {
  south: -2.99,
  west: -79.12,
  north: -2.82,
  east: -78.90,
} as const;

export const OVERPASS_ENDPOINTS: readonly string[] = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

const HIGHWAY_PRIORITY: Record<string, number> = {
  trunk: 6,
  trunk_link: 5,
  primary: 5,
  primary_link: 4,
  secondary: 4,
  secondary_link: 3,
  tertiary: 3,
  tertiary_link: 2,
  residential: 2,
  unclassified: 1,
  living_street: 1,
  pedestrian: 1,
};

export interface CuencaOsmStreetEntry {
  name: string;
  highway: string;
  lat: number;
  lon: number;
  parish: string;
  segments: number;
}

export interface CuencaOsmStreetsFile {
  schemaVersion: '1.0.0';
  license: 'ODbL — © OpenStreetMap contributors';
  source: 'OpenStreetMap Overpass API';
  bbox: typeof CUENCA_OSM_BBOX;
  updatedAt: string;
  totalStreets: number;
  streets: CuencaOsmStreetEntry[];
}

export interface OverpassWayElement {
  type?: string;
  id?: number;
  center?: { lat?: number; lon?: number };
  lat?: number;
  lon?: number;
  tags?: Record<string, string | undefined>;
}

function normalizeStreetName(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function inferNearestCuencaParish(name: string, lat: number, lon: number): string {
  const byName = locateCuencaTerritory(name);
  if (!byName.cantonal && byName.name) {
    return byName.name;
  }
  let bestName = 'Cuenca';
  let bestDist = Number.POSITIVE_INFINITY;
  for (const t of CUENCA_TERRITORIES) {
    if (t.kind === 'cantonal') continue;
    const dLat = lat - t.lat;
    const dLon = lon - t.lng;
    const distSq = dLat * dLat + dLon * dLon;
    if (distSq < bestDist) {
      bestDist = distSq;
      bestName = t.name;
    }
  }
  return bestName;
}

export function buildOverpassCuencaStreetsQuery(
  bbox: { south: number; west: number; north: number; east: number } = CUENCA_OSM_BBOX
): string {
  return `[out:json][timeout:25];way["highway"~"^(trunk|primary|secondary|tertiary|residential|unclassified|living_street|pedestrian)$"]["name"](${bbox.south},${bbox.west},${bbox.north},${bbox.east});out center tags;`;
}

/**
 * Deduplica vías OSM por nombre normalizado, prioriza la jerarquía vial más alta,
 * promedia el centroide y asigna la parroquia más cercana de Cuenca.
 */
export function parseOverpassCuencaStreets(
  elements: ReadonlyArray<OverpassWayElement>
): CuencaOsmStreetEntry[] {
  const byKey = new Map<
    string,
    {
      name: string;
      highway: string;
      priority: number;
      latSum: number;
      lonSum: number;
      count: number;
    }
  >();

  for (const el of elements) {
    const rawName = String(el?.tags?.name || '').replace(/\s+/g, ' ').trim();
    if (rawName.length < 3 || rawName.length > 140) continue;
    const key = normalizeStreetName(rawName);
    if (!key || key.length < 3) continue;

    const highway = String(el?.tags?.highway || 'residential').toLowerCase().trim();
    const priority = HIGHWAY_PRIORITY[highway] ?? 0;
    if (priority === 0) continue;

    const lat = Number(el?.center?.lat ?? el?.lat);
    const lon = Number(el?.center?.lon ?? el?.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    if (lat < -3.2 || lat > -2.65 || lon < -79.45 || lon > -78.75) continue;

    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, {
        name: rawName,
        highway,
        priority,
        latSum: lat,
        lonSum: lon,
        count: 1,
      });
    } else {
      prev.latSum += lat;
      prev.lonSum += lon;
      prev.count += 1;
      if (priority > prev.priority) {
        prev.priority = priority;
        prev.highway = highway;
        prev.name = rawName;
      }
    }
  }

  return [...byKey.values()]
    .map((v) => {
      const lat = Number((v.latSum / v.count).toFixed(5));
      const lon = Number((v.lonSum / v.count).toFixed(5));
      return {
        name: v.name,
        highway: v.highway,
        lat,
        lon,
        parish: inferNearestCuencaParish(v.name, lat, lon),
        segments: v.count,
      };
    })
    .sort(
      (a, b) =>
        (HIGHWAY_PRIORITY[b.highway] ?? 0) - (HIGHWAY_PRIORITY[a.highway] ?? 0) ||
        b.segments - a.segments ||
        a.name.localeCompare(b.name, 'es')
    );
}

export function getCuencaStreetsFilePath(repoRoot: string): string {
  return resolve(repoRoot, 'data/cuenca-streets-osm.json');
}

export function readCuencaStreetsFile(repoRoot: string): CuencaOsmStreetsFile | null {
  const filePath = getCuencaStreetsFilePath(repoRoot);
  if (!existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf-8')) as CuencaOsmStreetsFile;
    if (!parsed || !Array.isArray(parsed.streets)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function shouldRefreshCuencaStreets(
  repoRoot: string,
  maxAgeDays = 30,
  nowMs = Date.now()
): boolean {
  const existing = readCuencaStreetsFile(repoRoot);
  if (!existing || existing.streets.length === 0) return true;
  const updatedMs = Date.parse(existing.updatedAt || '');
  if (!Number.isFinite(updatedMs)) return true;
  return nowMs - updatedMs >= Math.max(1, maxAgeDays) * 86_400_000;
}

export interface SyncCuencaStreetsResult {
  ok: boolean;
  refreshed: boolean;
  skippedReason?: string;
  endpointUsed?: string;
  totalStreets: number;
  filePath: string;
  error?: string;
}

/**
 * Descarga el callejero completo de Cuenca desde OpenStreetMap Overpass (`out center tags;`,
 * licencia ODbL, `< 15 MB` RAM) y lo persiste atómicamente en `data/cuenca-streets-osm.json`.
 */
export async function syncCuencaStreetsOsm(options: {
  repoRoot: string;
  force?: boolean;
  dryRun?: boolean;
  maxAgeDays?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  endpoints?: readonly string[];
}): Promise<SyncCuencaStreetsResult> {
  const filePath = getCuencaStreetsFilePath(options.repoRoot);
  const existing = readCuencaStreetsFile(options.repoRoot);
  if (!options.force && !shouldRefreshCuencaStreets(options.repoRoot, options.maxAgeDays ?? 30)) {
    return {
      ok: true,
      refreshed: false,
      skippedReason: 'fresh_cache',
      totalStreets: existing?.totalStreets ?? 0,
      filePath,
    };
  }

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const endpoints = options.endpoints ?? OVERPASS_ENDPOINTS;
  const timeoutMs = Math.max(5_000, Math.min(35_000, options.timeoutMs ?? 25_000));
  const query = buildOverpassCuencaStreetsQuery();

  let lastError = 'no_endpoint_succeeded';
  for (const endpoint of endpoints) {
    try {
      const res = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          'User-Agent': 'CholofinoNoticiasBot/1.0 (+https://cholofino.com)',
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        lastError = `http_${res.status}`;
        continue;
      }
      const data = (await res.json()) as { elements?: OverpassWayElement[] };
      const elements = Array.isArray(data?.elements) ? data.elements : [];
      const streets = parseOverpassCuencaStreets(elements);
      if (streets.length === 0) {
        lastError = 'empty_streets_result';
        continue;
      }

      if (!options.dryRun) {
        const payload: CuencaOsmStreetsFile = {
          schemaVersion: '1.0.0',
          license: 'ODbL — © OpenStreetMap contributors',
          source: 'OpenStreetMap Overpass API',
          bbox: CUENCA_OSM_BBOX,
          updatedAt: new Date().toISOString(),
          totalStreets: streets.length,
          streets,
        };
        mkdirSync(dirname(filePath), { recursive: true });
        const tmp = `${filePath}.tmp`;
        writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, 'utf-8');
        renameSync(tmp, filePath);
      }

      return {
        ok: true,
        refreshed: true,
        endpointUsed: endpoint,
        totalStreets: streets.length,
        filePath,
      };
    } catch (err) {
      lastError = err instanceof Error ? err.name : 'network_error';
    }
  }

  return {
    ok: false,
    refreshed: false,
    totalStreets: existing?.totalStreets ?? 0,
    filePath,
    error: lastError,
  };
}

export function lookupCuencaStreet(
  query: string,
  repoRoot: string,
  limit = 10
): CuencaOsmStreetEntry[] {
  const data = readCuencaStreetsFile(repoRoot);
  if (!data) return [];
  const q = normalizeStreetName(query);
  if (!q) return [];
  const out: CuencaOsmStreetEntry[] = [];
  for (const s of data.streets) {
    if (normalizeStreetName(s.name).includes(q)) {
      out.push(s);
      if (out.length >= limit) break;
    }
  }
  return out;
}
