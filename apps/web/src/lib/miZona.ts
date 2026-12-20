/**
 * «Mi zona»: parte diario de lo que afecta a un barrio de Cuenca.
 *
 * Login progresivo («premio, no peaje»): las noticias de la zona se ven sin cuenta; los reportes
 * de vecinos, la zona guardada en la cuenta y los avisos son lo que se gana al entrar.
 *
 * La lista de zonas es la misma de Denuncias (CUENCA_SECTORS, guardada en citizen_profiles.neighborhood)
 * y aquí se traduce a los sectores del mapa de calor para cruzar las noticias.
 */
import { buildCuencaHeatmapDataset, type HeatmapCategory, type HeatmapSourceArticle } from './cuencaHeatmap.js';
import { CUENCA_SECTORS, CUENCA_SECTOR_COORDS, haversineMeters } from './cuencaGeo.js';

export const MI_ZONA_STORAGE_KEY = 'cholofino.mi-zona.v1';
export const AUTH_NEXT_STORAGE_KEY = 'cholofino.auth.next.v1';
/** Únicas rutas a las que /denuncias/ puede devolver tras iniciar sesión (evita redirecciones abiertas). */
export const AUTH_NEXT_ALLOWED: ReadonlyArray<string> = ['/mi-zona/'];
const AUTH_NEXT_MAX_AGE_MS = 30 * 60 * 1000;

export const MI_ZONA_OTHER = 'Otro sector de Cuenca';

/** Zona de Denuncias → sectores del mapa de calor (CUENCA_HEATMAP_SECTORS) que la cubren. */
export const ZONE_TO_HEAT_SECTORS: Readonly<Record<string, ReadonlyArray<string>>> = {
  'Centro Histórico': ['centro-historico'],
  'El Batán': ['el-batan'],
  'El Vergel': ['yanuncay-vergel'],
  Yanuncay: ['yanuncay-vergel'],
  Totoracocha: ['totoracocha'],
  'Monay / Ciudadela del Chofer': ['monay'],
  'Barrial Blanco / Miraflores': ['totoracocha', 'el-arenal'],
  'Parque Industrial / Ochoa León': ['ricaurte'],
  Ricaurte: ['ricaurte'],
  Baños: ['banos-cuenca'],
  Turi: ['turi'],
  'San Joaquín': ['sayausi'],
  'Sayausí / Vía a El Cajas': ['sayausi', 'via-molleturo'],
  Challuabamba: ['via-cuenca-azogues'],
  'El Valle': ['valle-quingeo'],
  'Narancay / Tarqui': ['valle-quingeo'],
  [MI_ZONA_OTHER]: [],
};

export interface MiZonaItem {
  slug: string;
  title: string;
  publishedAt: string;
  cat: HeatmapCategory;
  /** id del sector del mapa de calor; '' = noticia de toda la ciudad sin barrio. */
  sector: string;
}

export interface MiZonaPayload {
  generatedAt: string;
  items: MiZonaItem[];
}

/** Noticias de los últimos 7 días, ya ubicadas por sector (mismo criterio que el mapa de calor). */
export function buildMiZonaPayload(
  articles: ReadonlyArray<HeatmapSourceArticle>,
  nowMs = Date.now()
): MiZonaPayload {
  const ds = buildCuencaHeatmapDataset(articles, nowMs);
  const items: MiZonaItem[] = [];
  for (const p of ds.points) {
    if (p.ageHours > 168) continue;
    items.push({ slug: p.slug, title: p.title, publishedAt: p.publishedAt, cat: p.heatCategory, sector: p.sectorId });
  }
  for (const c of ds.citywide || []) {
    if (c.ageHours > 168) continue;
    items.push({ slug: c.slug, title: c.title, publishedAt: c.publishedAt, cat: c.heatCategory, sector: '' });
  }
  items.sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
  return { generatedAt: new Date(nowMs).toISOString(), items };
}

export function isValidZone(zone: string): boolean {
  return CUENCA_SECTORS.includes(zone);
}

/** Zona de Denuncias más cercana a una coordenada (la ubicación no se guarda, solo la zona elegida). */
export function nearestZone(lat: number, lng: number): string {
  let best = MI_ZONA_OTHER;
  let min = Infinity;
  for (const zone of CUENCA_SECTORS) {
    if (zone === MI_ZONA_OTHER) continue;
    const c = CUENCA_SECTOR_COORDS[zone];
    if (!c) continue;
    const d = haversineMeters({ lat, lng }, c);
    if (d < min) {
      min = d;
      best = zone;
    }
  }
  // Más de 6 km del sector más cercano: probablemente fuera de la ciudad.
  return min <= 6000 ? best : MI_ZONA_OTHER;
}

export interface ZoneBrief {
  /** Lo último de cada tema en las últimas 48 h dentro de la zona (null = sin novedades). */
  today: Record<'vias' | 'servicios' | 'seguridad', MiZonaItem | null>;
  /** Historias de la zona (7 días), más nuevas primero, máx. 5. */
  stories: MiZonaItem[];
  /** Relleno con noticias de toda la ciudad cuando la zona trae menos de 3. */
  cityFill: MiZonaItem[];
  /** Noticias de la zona publicadas después de la última visita. */
  newSinceLastVisit: number;
}

export function buildZoneBrief(
  items: ReadonlyArray<MiZonaItem>,
  zone: string,
  nowMs = Date.now(),
  lastVisitMs = 0
): ZoneBrief {
  const sectors = new Set(ZONE_TO_HEAT_SECTORS[zone] || []);
  const zoneItems = items
    .filter((i) => i.sector && sectors.has(i.sector))
    .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
  const within = (i: MiZonaItem, hours: number) => nowMs - Date.parse(i.publishedAt) <= hours * 3600000;
  const pick = (cat: HeatmapCategory) => zoneItems.find((i) => i.cat === cat && within(i, 48)) || null;
  const stories = zoneItems.filter((i) => within(i, 168)).slice(0, 5);
  const cityFill =
    stories.length >= 3
      ? []
      : items
          .filter((i) => !i.sector && within(i, 48))
          .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
          .slice(0, 3 - stories.length + 1);
  const newSinceLastVisit = lastVisitMs
    ? zoneItems.filter((i) => Date.parse(i.publishedAt) > lastVisitMs).length
    : 0;
  return {
    today: { vias: pick('vias'), servicios: pick('servicios'), seguridad: pick('seguridad') },
    stories,
    cityFill,
    newSinceLastVisit,
  };
}

/** Lee la ruta de regreso guardada antes de ir a iniciar sesión; solo rutas permitidas y recientes. */
export function readSafeAuthNext(raw: string | null, nowMs = Date.now()): string | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { path?: unknown; t?: unknown };
    const path = typeof parsed.path === 'string' ? parsed.path : '';
    const t = typeof parsed.t === 'number' ? parsed.t : 0;
    if (!AUTH_NEXT_ALLOWED.includes(path)) return null;
    if (!t || nowMs - t > AUTH_NEXT_MAX_AGE_MS || t > nowMs + 60000) return null;
    return path;
  } catch {
    return null;
  }
}
