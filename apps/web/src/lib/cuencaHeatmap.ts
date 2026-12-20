import {
  haversineMeters,
  isPointInsideCuenca,
  resolveContextualDenunciaPrompt,
} from './cuencaGeo.js';

export type HeatmapCategory = 'vias' | 'seguridad' | 'servicios' | 'clima' | 'ciudad';
export type HeatLevel = 'alto' | 'moderado' | 'bajo';

export interface CuencaHeatmapSectorDef {
  id: string;
  name: string;
  lat: number;
  lng: number;
  radiusMeters: number;
  patterns: RegExp[];
}

export const CUENCA_HEATMAP_SECTORS: ReadonlyArray<CuencaHeatmapSectorDef> = [
  {
    id: 'centro-historico',
    name: 'Centro Histórico / Calderón',
    lat: -2.8974,
    lng: -79.0045,
    radiusMeters: 950,
    patterns: [
      /\b(centro historico|parque calderon|calle larga|calle bolivar|catedral|casco colonial|puente republicano)\b/,
    ],
  },
  {
    id: 'el-arenal',
    name: 'El Arenal / Feria Libre',
    lat: -2.9059,
    lng: -79.0268,
    radiusMeters: 950,
    patterns: [/\b(el arenal|arenal|feria libre|mercado 10 de agosto|av\.?\s*de las americas|ordonez lasso)\b/],
  },
  {
    id: 'totoracocha',
    name: 'Totoracocha / Gapal',
    lat: -2.8915,
    lng: -78.9838,
    radiusMeters: 1050,
    patterns: [/\b(totoracocha|gapal|huayna capac|terminal terrestre)\b/],
  },
  {
    id: 'yanuncay-vergel',
    name: 'Yanuncay / El Vergel',
    lat: -2.9125,
    lng: -79.0085,
    radiusMeters: 1100,
    patterns: [/\b(yanuncay|el vergel|paucarbamba|pumapungo|solano|estadio alejandro serrano)\b/],
  },
  {
    id: 'el-batan',
    name: 'El Batán / Remigio Crespo',
    lat: -2.9052,
    lng: -79.0192,
    radiusMeters: 950,
    patterns: [/\b(el batan|batan|remigio crespo|av\.?\s*loja|av(?:enida|\.)?\s*(?:primero|1) de mayo)\b/],
  },
  {
    id: 'monay',
    name: 'Monay / Cdla. del Chofer',
    lat: -2.9068,
    lng: -78.9725,
    radiusMeters: 1200,
    patterns: [/\b(monay|ciudadela del chofer|cdla\.?\s*del chofer|el vecino)\b/],
  },
  {
    id: 'ricaurte',
    name: 'Ricaurte',
    lat: -2.8639,
    lng: -78.9632,
    radiusMeters: 1400,
    patterns: [/\b(ricaurte|parque industrial|ochoa leon|huizhil)\b/],
  },
  {
    id: 'banos-cuenca',
    name: 'Baños de Cuenca',
    lat: -2.9206,
    lng: -79.0648,
    radiusMeters: 1500,
    patterns: [/\b(ba[ñn]os\s+de\s+cuenca|parroquia\s+ba[ñn]os|sustag|el salado|misicata)\b/],
  },
  {
    id: 'sayausi',
    name: 'Sayausí',
    lat: -2.878,
    lng: -79.075,
    radiusMeters: 1500,
    patterns: [/\b(sayausi|san joaquin)\b/],
  },
  {
    id: 'sinincay',
    name: 'Sinincay / Chiquintad',
    lat: -2.842,
    lng: -79.018,
    radiusMeters: 1600,
    patterns: [/\b(sinincay|chiquintad|checa)\b/],
  },
  {
    id: 'turi',
    name: 'Turi / Mirador',
    lat: -2.9235,
    lng: -79.0052,
    radiusMeters: 1250,
    patterns: [/\b(turi|cruz blanca|iguana)\b/],
  },
  {
    id: 'valle-quingeo',
    name: 'El Valle / Quingeo',
    lat: -2.948,
    lng: -78.958,
    radiusMeters: 2200,
    patterns: [/\b(el valle|parroquia valle|quingeo|santa ana|cumbe|tarqui|narancay)\b/],
  },
  {
    id: 'via-molleturo',
    name: 'Vía Cuenca–Molleturo / Cajas',
    lat: -2.815,
    lng: -79.225,
    radiusMeters: 2800,
    patterns: [/\b(molleturo|el cajas|parque nacional cajas|via al cajas|tamarindo|marianza|llaviuco)\b/],
  },
  {
    id: 'via-giron-pasaje',
    name: 'Vía Cuenca–Girón–Pasaje',
    lat: -3.025,
    lng: -79.095,
    radiusMeters: 2600,
    patterns: [/\b(cuenca[-\s]*giron|giron[-\s]*pasaje|giron|santa isabel|san fernando|lentag)\b/],
  },
  {
    id: 'via-cuenca-azogues',
    name: 'Autopista Cuenca–Azogues',
    lat: -2.838,
    lng: -78.918,
    radiusMeters: 2000,
    patterns: [/\b(cuenca[-\s]*azogues|autopista|challuabamba|guangarcucho|el descanso|zhullin)\b/],
  },
  {
    id: 'paute-gualaceo',
    name: 'Paute / Gualaceo (Azuay)',
    lat: -2.832,
    lng: -78.778,
    radiusMeters: 2500,
    patterns: [/\b(paute|gualaceo|chordeleg|sigsig|mazar|guachapala)\b/],
  },
];

export interface HeatmapSourceArticle {
  slug: string;
  title: string;
  summary?: string;
  category: string;
  zone?: string;
  publishedAt: string;
  locationLabel?: string;
  mapLat?: number;
  mapLon?: number;
  tags?: string[];
  denunciaHref?: string;
}

export interface CuencaHeatmapPoint {
  slug: string;
  title: string;
  categoryLabel: string;
  heatCategory: HeatmapCategory;
  sectorId: string;
  sectorName: string;
  lat: number;
  lng: number;
  publishedAt: string;
  ageHours: number;
  weight: number;
  denunciaHref: string;
}

export interface CuencaHeatmapSectorSummary {
  id: string;
  name: string;
  lat: number;
  lng: number;
  radiusMeters: number;
  totalCount: number;
  heatScore: number;
  heatLevel: HeatLevel;
  countsByCategory: Record<HeatmapCategory, number>;
  topDenunciaHref: string;
  latestArticles: Array<{
    slug: string;
    title: string;
    heatCategory: HeatmapCategory;
    publishedAt: string;
    ageHours: number;
  }>;
}

/**
 * Noticias de Cuenca/Azuay que no nombran un barrio o vía concreta (p. ej. "Municipio de Cuenca
 * aprueba…"). Antes se sumaban al Centro Histórico e inflaban su "calor"; ahora se listan aparte
 * como "Toda la ciudad" y NO pintan ningún círculo en el mapa.
 */
export interface CuencaHeatmapCitywideItem {
  slug: string;
  title: string;
  heatCategory: HeatmapCategory;
  publishedAt: string;
  ageHours: number;
}

export interface CuencaHeatmapDataset {
  generatedAt: string;
  totalPoints: number;
  sectors: CuencaHeatmapSectorSummary[];
  points: CuencaHeatmapPoint[];
  citywide: CuencaHeatmapCitywideItem[];
}

/** Coordenada genérica que devuelven los geocodificadores para "Cuenca" a secas (centro de la ciudad). */
export const CUENCA_GENERIC_CENTROID = { lat: -2.8974072, lng: -79.0041726 } as const;

/**
 * Sector concreto para el mapa de calor: solo si el texto nombra el barrio/vía o si hay coordenadas
 * reales (no el centroide genérico de "Cuenca"). Sin eso devuelve null y la nota va a "Toda la ciudad".
 */
export function resolveSpecificCuencaSector(
  text: string,
  lat?: number,
  lng?: number
): CuencaHeatmapSectorDef | null {
  const norm = normalizeText(text);
  for (const sector of CUENCA_HEATMAP_SECTORS) {
    if (sector.patterns.some((re) => re.test(norm))) return sector;
  }
  if (typeof lat === 'number' && typeof lng === 'number' && isPointInsideCuenca(lat, lng)) {
    if (haversineMeters({ lat, lng }, CUENCA_GENERIC_CENTROID) <= 150) return null;
    let best: CuencaHeatmapSectorDef | null = null;
    let minMeters = Infinity;
    for (const sector of CUENCA_HEATMAP_SECTORS) {
      const dist = haversineMeters({ lat, lng }, { lat: sector.lat, lng: sector.lng });
      if (dist < minMeters) {
        minMeters = dist;
        best = sector;
      }
    }
    return best;
  }
  return null;
}

function normalizeText(value: string): string {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function classifyCuencaHeatmapCategory(text: string): HeatmapCategory {
  const norm = normalizeText(text);
  if (
    /\b(transito|movilidad|emov|choque\w*|siniestro\w*|accidente\w*|cierre\s+vial|cierres?\s+de\s+via|molleturo|bus\w*|tranvia|carretera|via\s+cuenca|autopista|derrumbe|deslizamiento|contraflujo)\b/.test(
      norm
    )
  ) {
    return 'vias';
  }
  if (
    /\b(robo|robos|asalto\w*|detenid\w*|aprehendid\w*|policia|sicariat\w*|homicidio|arma\w*|delincuenc\w*|inseguridad|estafa\w*|operativo\w*|retenid\w*|billett\w*)\b/.test(
      norm
    )
  ) {
    return 'seguridad';
  }
  if (
    /\b(etapa|agua\s+potable|centrosur|emac|basura|planilla\w*|alcantarillado|apagon\w*|energia|electric\w*|mazar|fuga\s+de\s+agua|corte\s+(?:de\s+)?(?:agua|luz|energia))\b/.test(
      norm
    )
  ) {
    return 'servicios';
  }
  if (
    /\b(lluvia\w*|inundacion\w*|desbord\w*|crecida\w*|rio\s+tomebamba|el\s+nino|fenomeno\s+del?\s+el\s+nino|clima|inamhi|aluvion\w*|coe\s+cantonal)\b/.test(
      norm
    )
  ) {
    return 'clima';
  }
  return 'ciudad';
}

export function classifyCuencaSector(
  text: string,
  lat?: number,
  lng?: number
): CuencaHeatmapSectorDef | null {
  const norm = normalizeText(text);
  for (const sector of CUENCA_HEATMAP_SECTORS) {
    if (sector.patterns.some((re) => re.test(norm))) {
      return sector;
    }
  }

  if (typeof lat === 'number' && typeof lng === 'number' && isPointInsideCuenca(lat, lng)) {
    let best: CuencaHeatmapSectorDef | null = null;
    let minMeters = Infinity;
    for (const sector of CUENCA_HEATMAP_SECTORS) {
      const dist = haversineMeters({ lat, lng }, { lat: sector.lat, lng: sector.lng });
      if (dist < minMeters) {
        minMeters = dist;
        best = sector;
      }
    }
    return best;
  }

  if (/\b(cuenca|azuay|etapa|emov|tranvia|centrosur|tomebamba|yanuncay|cajas)\b/.test(norm)) {
    return CUENCA_HEATMAP_SECTORS[0]!;
  }
  return null;
}

function stableJitterOffset(slug: string, radiusMeters: number): { dLat: number; dLng: number } {
  let h = 2166136261;
  for (let i = 0; i < slug.length; i++) {
    h ^= slug.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const angle = ((h >>> 0) % 360) * (Math.PI / 180);
  const frac = (((h >>> 8) & 0xff) / 255) * 0.45 + 0.1;
  const distM = Math.min(480, radiusMeters * frac);
  const dLat = (distM * Math.cos(angle)) / 111111;
  const dLng = (distM * Math.sin(angle)) / 111000;
  return { dLat, dLng };
}

export function computeRecencyWeight(ageHours: number): number {
  if (ageHours <= 48) return 3;
  if (ageHours <= 168) return 2;
  return 1;
}

export function computeHeatLevel(score: number): HeatLevel {
  if (score >= 8) return 'alto';
  if (score >= 4) return 'moderado';
  return 'bajo';
}

export function buildCuencaHeatmapDataset(
  articles: ReadonlyArray<HeatmapSourceArticle>,
  nowMs = Date.now()
): CuencaHeatmapDataset {
  const bucketMap = new Map<string, CuencaHeatmapPoint[]>();
  const points: CuencaHeatmapPoint[] = [];
  const citywide: CuencaHeatmapCitywideItem[] = [];

  for (const article of articles) {
    const combinedText = `${article.title} ${article.summary || ''} ${article.locationLabel || ''} ${(article.tags || []).join(' ')} ${article.zone || ''}`;
    const isLocalZone = /\b(cuenca|azuay)\b/i.test(article.zone || '');
    const sector = classifyCuencaSector(combinedText, article.mapLat, article.mapLon);
    if (!sector && !isLocalZone) continue;

    const pubMs = Date.parse(article.publishedAt);
    const ageHours = Number.isFinite(pubMs)
      ? Math.max(0.1, Number(((nowMs - pubMs) / 3600000).toFixed(1)))
      : 72;
    if (ageHours > 720 && points.length >= 24) continue;

    const heatCategory = classifyCuencaHeatmapCategory(combinedText);
    const specificSector = resolveSpecificCuencaSector(combinedText, article.mapLat, article.mapLon);
    if (!specificSector) {
      if (ageHours <= 720) {
        citywide.push({
          slug: article.slug,
          title: article.title,
          heatCategory,
          publishedAt: article.publishedAt,
          ageHours,
        });
      }
      continue;
    }
    const resolvedSector = specificSector;
    const hasExactCoords =
      typeof article.mapLat === 'number' &&
      typeof article.mapLon === 'number' &&
      isPointInsideCuenca(article.mapLat, article.mapLon) &&
      haversineMeters({ lat: article.mapLat, lng: article.mapLon }, CUENCA_GENERIC_CENTROID) > 150;

    const { dLat, dLng } = hasExactCoords
      ? { dLat: 0, dLng: 0 }
      : stableJitterOffset(article.slug, resolvedSector.radiusMeters);

    const denuncia = resolveContextualDenunciaPrompt({
      title: article.title,
      category: article.category,
      tags: article.tags,
      zone: article.zone,
    });

    const point: CuencaHeatmapPoint = {
      slug: article.slug,
      title: article.title,
      categoryLabel: article.category,
      heatCategory,
      sectorId: resolvedSector.id,
      sectorName: resolvedSector.name,
      lat: Number(((hasExactCoords ? article.mapLat! : resolvedSector.lat) + dLat).toFixed(5)),
      lng: Number(((hasExactCoords ? article.mapLon! : resolvedSector.lng) + dLng).toFixed(5)),
      publishedAt: article.publishedAt,
      ageHours,
      weight: computeRecencyWeight(ageHours),
      denunciaHref: article.denunciaHref || denuncia.href,
    };
    points.push(point);

    const list = bucketMap.get(resolvedSector.id) || [];
    list.push(point);
    bucketMap.set(resolvedSector.id, list);
  }

  const sectors: CuencaHeatmapSectorSummary[] = [];
  for (const sectorDef of CUENCA_HEATMAP_SECTORS) {
    const sectorPoints = bucketMap.get(sectorDef.id) || [];
    if (sectorPoints.length === 0) continue;

    const countsByCategory: Record<HeatmapCategory, number> = {
      vias: 0,
      seguridad: 0,
      servicios: 0,
      clima: 0,
      ciudad: 0,
    };
    let heatScore = 0;
    for (const p of sectorPoints) {
      countsByCategory[p.heatCategory] += 1;
      heatScore += p.weight;
    }

    const sortedPoints = [...sectorPoints].sort((a, b) => a.ageHours - b.ageHours);
    sectors.push({
      id: sectorDef.id,
      name: sectorDef.name,
      lat: sectorDef.lat,
      lng: sectorDef.lng,
      radiusMeters: sectorDef.radiusMeters,
      totalCount: sortedPoints.length,
      heatScore,
      heatLevel: computeHeatLevel(heatScore),
      countsByCategory,
      topDenunciaHref: sortedPoints[0]?.denunciaHref || '/denuncias/',
      latestArticles: sortedPoints.slice(0, 6).map((p) => ({
        slug: p.slug,
        title: p.title,
        heatCategory: p.heatCategory,
        publishedAt: p.publishedAt,
        ageHours: p.ageHours,
      })),
    });
  }

  sectors.sort((a, b) => b.heatScore - a.heatScore || b.totalCount - a.totalCount);

  return {
    generatedAt: new Date(nowMs).toISOString(),
    totalPoints: points.length,
    sectors,
    points: points.slice(0, 120),
    citywide: citywide.sort((a, b) => a.ageHours - b.ageHours).slice(0, 60),
  };
}
