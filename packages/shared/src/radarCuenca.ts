import { locateCuencaTerritory } from './cuencaGeo.js';

export type RadarTrackId =
  | 'via-molleturo'
  | 'via-giron-pasaje'
  | 'via-cuenca-azogues'
  | 'via-paute-gualaceo'
  | 'agua-etapa'
  | 'energia-centrosur'
  | 'movilidad-emov'
  | 'rios-clima';

export type RadarTrackGroup = 'corredor_vial' | 'servicio_esencial';
export type RadarStatus = 'alerta_activa' | 'aviso_reciente' | 'sin_alertas_recientes';
export type RadarSeverity = 'alta' | 'media' | 'baja';

export interface RadarSourceArticle {
  slug: string;
  title: string;
  summary?: string;
  category?: string;
  zone?: string;
  publishedAt: string;
  updatedAt?: string;
  locationLabel?: string;
  tags?: readonly string[];
  sourceName?: string;
  sourceUrl?: string;
}

export interface RadarTrackDef {
  id: RadarTrackId;
  group: RadarTrackGroup;
  label: string;
  shortLabel: string;
  entity: string;
  officialChannel: string;
  tel?: string;
  guideHref: string;
  pattern: RegExp;
}

export interface RadarBulletinRef {
  slug: string;
  title: string;
  publishedAt: string;
  ageHours: number;
  sourceName?: string;
  isDisruption: boolean;
  territoryId?: string;
  territoryName?: string;
}

export interface RadarTrackSummary {
  id: RadarTrackId;
  group: RadarTrackGroup;
  label: string;
  shortLabel: string;
  entity: string;
  officialChannel: string;
  tel?: string;
  guideHref: string;
  status: RadarStatus;
  statusLabel: string;
  count24h: number;
  count72h: number;
  disruptionCount24h: number;
  disruptionCount48h: number;
  latestBulletin: RadarBulletinRef | null;
  recentBulletins: RadarBulletinRef[];
}

export interface RadarTerritoryAlert {
  territoryId: string;
  territoryName: string;
  kind: 'parroquia_rural' | 'sector_urbano';
  lat: number;
  lng: number;
  count24h: number;
  count72h: number;
  count7d: number;
  disruptionCount48h: number;
  disruptionCount72h: number;
  severity: RadarSeverity;
  latestBulletin: RadarBulletinRef;
}

export interface RadarSpikeSignal {
  id: string;
  scope: 'track' | 'territory';
  refId: string;
  label: string;
  severity: Exclude<RadarSeverity, 'baja'>;
  autonomyLevel: 'A' | 'B';
  disruptionCount: number;
  windowHours: 24 | 48;
  reason: string;
  latestSlug: string;
}

export interface RadarCuencaSnapshot {
  version: 1;
  generatedAt: string;
  windowHours: {
    activeAlert: 24;
    recentNotice: 72;
    territory: 168;
    archiveContext: 720;
  };
  totals: {
    articlesScanned: number;
    localArticlesEvaluated: number;
    activeAlertTracks: number;
    recentNoticeTracks: number;
    quietTracks: number;
    activeTerritories72h: number;
    territories7d: number;
    spikesDetected: number;
  };
  tracks: RadarTrackSummary[];
  territories: RadarTerritoryAlert[];
  spikes: RadarSpikeSignal[];
}

export const RADAR_TRACK_DEFS: readonly RadarTrackDef[] = [
  {
    id: 'via-molleturo',
    group: 'corredor_vial',
    label: 'Vía Cuenca–Molleturo–El Empalme',
    shortLabel: 'Molleturo / El Cajas',
    entity: 'ECU 911 / MTOP',
    officialChannel: '911 · ecu911.gob.ec',
    tel: '911',
    guideHref: '/guias/rutas-cuenca-guayaquil/',
    pattern:
      /\b(cuenca[-\s]*molleturo|molleturo|el\s+empalme|parque\s+nacional\s+(?:el\s+)?cajas|via\s+(?:al|a\s+el)\s+cajas|\bel\s+cajas\b|tamarindo|marianza|llaviuco)\b/,
  },
  {
    id: 'via-giron-pasaje',
    group: 'corredor_vial',
    label: 'Vía Cuenca–Girón–Pasaje',
    shortLabel: 'Girón–Pasaje',
    entity: 'ECU 911 / MTOP',
    officialChannel: '911 · ecu911.gob.ec',
    tel: '911',
    guideHref: '/guias/rutas-cuenca-guayaquil/',
    pattern: /\b(cuenca[-\s]*giron|giron[-\s]*pasaje|via\s+a?\s*giron|giron|santa\s+isabel|lentag|sulupali|pasaje)\b/,
  },
  {
    id: 'via-cuenca-azogues',
    group: 'corredor_vial',
    label: 'Autopista Cuenca–Azogues',
    shortLabel: 'Cuenca–Azogues',
    entity: 'ECU 911 / MTOP',
    officialChannel: '911 · ecu911.gob.ec',
    tel: '911',
    guideHref: '/guias/rutas-cuenca-guayaquil/',
    pattern: /\b(cuenca[-\s]*azogues|autopista|challuabamba|guangarcucho|el\s+descanso|zhullin)\b/,
  },
  {
    id: 'via-paute-gualaceo',
    group: 'corredor_vial',
    label: 'Vía Paute–Gualaceo / Oriente Azuayo',
    shortLabel: 'Paute–Gualaceo',
    entity: 'Prefectura / ECU 911',
    officialChannel: '911 · ecu911.gob.ec',
    tel: '911',
    guideHref: '/guias/rutas-cuenca-guayaquil/',
    pattern: /\b(via\s+(?:a\s+)?(?:paute|gualaceo|chordeleg|sigsig|mendez)|paute|gualaceo|chordeleg|sigsig|guachapala|el\s+pan)\b/,
  },
  {
    id: 'agua-etapa',
    group: 'servicio_esencial',
    label: 'Agua potable y alcantarillado',
    shortLabel: 'Agua (ETAPA)',
    entity: 'ETAPA EP',
    officialChannel: '188 · etapa.net.ec',
    tel: '188',
    guideHref: '/guias/cortes-de-agua-cuenca/',
    pattern: /\b(etapa\s*ep|etapa|agua\s+potable|alcantarillado|fuga\s+de\s+agua|rotura\s+de\s+tuberia|corte\s+de\s+agua|suspension\s+de\s+agua)\b/,
  },
  {
    id: 'energia-centrosur',
    group: 'servicio_esencial',
    label: 'Energía eléctrica',
    shortLabel: 'Energía (Centrosur)',
    entity: 'CENTROSUR',
    officialChannel: '136 · centrosur.gob.ec',
    tel: '136',
    guideHref: '/guias/servicios-etapa-centrosur-cuenca/',
    pattern:
      /\b(centrosur|empresa\s+electrica|apagon\w*|corte\s+de\s+luz|cortes\s+de\s+luz|corte\s+electrico|mantenimiento\s+electrico|sin\s+energia|alimentador\w*|paute[-\s]*mazar|embalse\s+(?:de\s+)?mazar)\b/,
  },
  {
    id: 'movilidad-emov',
    group: 'servicio_esencial',
    label: 'Movilidad urbana y Tranvía',
    shortLabel: 'Tranvía / EMOV',
    entity: 'EMOV EP / Tranvía Cuenca',
    officialChannel: 'emov.gob.ec · tranvia.cuenca.gob.ec',
    guideHref: '/guias/tranvia-cuenca/',
    pattern: /\b(tranvia|emov\s*ep|emov|movilidad\s+urbana|contraflujo|cierres?\s+de\s+calle|desvio\s+vehicular|semaforo\w*)\b/,
  },
  {
    id: 'rios-clima',
    group: 'servicio_esencial',
    label: 'Ríos de Cuenca y clima',
    shortLabel: 'Ríos y clima',
    entity: 'ETAPA / INAMHI / COE Cantonal',
    officialChannel: '911 · etapa.net.ec',
    tel: '911',
    guideHref: '/cuenca-hoy/',
    pattern:
      /\b(rios?\s+(?:tomebamba|yanuncay|machangara|tarqui|cuenca)|crecida\w*|desbord\w*|inamhi|aluvion\w*|inundacion\w*|lluvias?\s+(?:intensas?|fuertes?|torrenciales?)|aguacero\w*|coe\s+cantonal|alerta\s+(?:amarilla|naranja|roja)|el\s+nino)\b/,
  },
];

const STATUS_LABELS: Readonly<Record<RadarStatus, string>> = {
  alerta_activa: 'Alerta activa (<24 h)',
  aviso_reciente: 'Aviso reciente (<72 h)',
  sin_alertas_recientes: 'Sin alertas recientes (72 h)',
};

const DISRUPTION_PATTERN =
  /\b(cierre\w*|cerrad\w*|derrumb\w*|deslizamient\w*|hundimient\w*|paso\s+(?:restringido|controlado|interrumpido|parcial)|incomunicad\w*|corte\w*|cortan|cortara\w*|suspension\w*|suspendid\w*|apagon\w*|fuga\w*|rotura\w*\s+de\s+tuberia|sin\s+(?:agua|luz|servicio|energia)|crecida\w*|desbord\w*|inundacion\w*|aluvion\w*|alerta\s+(?:naranja|roja)|choqu\w*|volcamient\w*|siniestr\w*|accident\w*\s+de\s+transito|contraflujo\w*|bloqueo\w*|bloquead\w*|socavon\w*)\b/;

const LOCAL_SCOPE_HINT_PATTERN =
  /\b(cuenca|azuay|canar|azogues|molleturo|giron|paute|gualaceo|chordeleg|sigsig|etapa|emov|centrosur|tranvia|sayausi|sinincay|ricaurte|turi|banos\s+de\s+cuenca|tarqui|cumbe|quingeo|llacao|nulti|paccha|sidcay|chaucha|checa|chiquintad|santa\s+ana|el\s+valle|victoria\s+del\s+portete|san\s+joaquin|el\s+cajas|totoracocha|monay|el\s+arenal|feria\s+libre|centro\s+historico)\b/;

const OUTSIDE_ZONE_PATTERN =
  /\b(quito|pichincha|guayaquil|guayas|manabi|manta|portoviejo|esmeraldas|machala|el\s+oro|loja|santo\s+domingo|ambato|tungurahua|ibarra|imbabura|riobamba|chimborazo|latacunga|cotopaxi|babahoyo|los\s+rios|pastaza|napo|zamora|sucumbios|orellana|santa\s+elena|galapagos|carchi|tulcan|bolivar|guaranda)\b/;

const HOUR_MS = 3_600_000;

function normalizeRadarText(value: string): string {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Elimina menciones ambiguas de medios/fechas antes de buscar ríos, vías o sectores:
 * - "La Voz del Tomebamba" / "radio Tomebamba" no es una crecida del río Tomebamba.
 * - "feriado del 1 de mayo" no es la Av. 1 de Mayo.
 * - "cajas navideñas" no es el Parque Nacional El Cajas.
 */
function stripAmbiguousMentions(normalizedText: string): string {
  return normalizedText
    .replace(/\b(?:la\s+voz\s+del|radio|diario|telerama|emisora)\s+tomebamba\b/g, ' ')
    .replace(/\b(?:feriado|dia)\s+del?\s+1\s+de\s+mayo\b/g, ' ')
    .replace(/\bcajas\s+(?:navidenas?|de\s+alimentos?|de\s+carton|chicas?|de\s+ahorro)\b/g, ' ')
    .replace(/\b(?:en|de|por|con)\s+cajas\b(?!\s+(?:nacionales|nacional))/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isLocalRadarArticle(article: RadarSourceArticle, cleanText: string): boolean {
  const normZone = normalizeRadarText(article.zone || '');
  if (LOCAL_SCOPE_HINT_PATTERN.test(normZone)) return true;
  if (OUTSIDE_ZONE_PATTERN.test(normZone) && !LOCAL_SCOPE_HINT_PATTERN.test(cleanText)) {
    return false;
  }
  if (LOCAL_SCOPE_HINT_PATTERN.test(cleanText)) return true;
  return !normZone || normZone === 'ecuador';
}

export function isDisruptionSignal(text: string): boolean {
  const clean = stripAmbiguousMentions(normalizeRadarText(text));
  return DISRUPTION_PATTERN.test(clean);
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * Construye el snapshot determinista de Radar Cuenca a partir de noticias verificadas.
 * Regla de honestidad: nunca declara una vía "Abierta" ni un servicio "Normal" por ausencia de noticias.
 */
export function buildRadarCuencaSnapshot(
  articles: readonly RadarSourceArticle[],
  nowMs = Date.now()
): RadarCuencaSnapshot {
  const trackBuckets = new Map<RadarTrackId, RadarBulletinRef[]>();
  for (const def of RADAR_TRACK_DEFS) {
    trackBuckets.set(def.id, []);
  }

  interface TerritoryAccum {
    territoryId: string;
    territoryName: string;
    kind: 'parroquia_rural' | 'sector_urbano';
    lat: number;
    lng: number;
    bulletins: RadarBulletinRef[];
  }
  const territoryBuckets = new Map<string, TerritoryAccum>();

  const seenSlugs = new Set<string>();
  let localArticlesEvaluated = 0;

  const sorted = [...articles].sort((a, b) => {
    const tA = Date.parse(a.updatedAt || a.publishedAt) || 0;
    const tB = Date.parse(b.updatedAt || b.publishedAt) || 0;
    return tB - tA;
  });

  for (const article of sorted) {
    if (!article?.slug || seenSlugs.has(article.slug)) continue;
    seenSlugs.add(article.slug);

    const refIso = article.updatedAt || article.publishedAt;
    const ts = Date.parse(refIso);
    if (!Number.isFinite(ts)) continue;
    const ageHours = Math.max(0, (nowMs - ts) / HOUR_MS);
    if (ageHours > 720) continue; // Contexto máximo: 30 días

    const rawText = [
      article.title,
      article.summary || '',
      article.locationLabel || '',
      (article.tags || []).join(' '),
    ].join(' ');
    const cleanText = stripAmbiguousMentions(normalizeRadarText(rawText));
    if (!isLocalRadarArticle(article, cleanText)) continue;

    localArticlesEvaluated += 1;

    const geo = locateCuencaTerritory(cleanText);
    const specificGeo =
      !geo.cantonal && (geo.kind === 'parroquia_rural' || geo.kind === 'sector_urbano')
        ? {
            id: geo.id,
            name: geo.name,
            kind: geo.kind as 'parroquia_rural' | 'sector_urbano',
            lat: geo.lat,
            lng: geo.lng,
          }
        : null;
    const isDisruption = DISRUPTION_PATTERN.test(cleanText);

    const ref: RadarBulletinRef = {
      slug: article.slug,
      title: article.title,
      publishedAt: refIso,
      ageHours: round1(ageHours),
      ...(article.sourceName ? { sourceName: article.sourceName } : {}),
      isDisruption,
      ...(specificGeo
        ? { territoryId: specificGeo.id, territoryName: specificGeo.name }
        : {}),
    };

    for (const def of RADAR_TRACK_DEFS) {
      if (def.pattern.test(cleanText)) {
        trackBuckets.get(def.id)!.push(ref);
      }
    }

    if (specificGeo && ageHours <= 168) {
      let acc = territoryBuckets.get(specificGeo.id);
      if (!acc) {
        const created: TerritoryAccum = {
          territoryId: specificGeo.id,
          territoryName: specificGeo.name,
          kind: specificGeo.kind,
          lat: specificGeo.lat,
          lng: specificGeo.lng,
          bulletins: [],
        };
        territoryBuckets.set(specificGeo.id, created);
        acc = created;
      }
      acc.bulletins.push(ref);
    }
  }

  const tracks: RadarTrackSummary[] = RADAR_TRACK_DEFS.map((def) => {
    const list = trackBuckets.get(def.id) ?? [];
    const in24 = list.filter((b) => b.ageHours <= 24);
    const in48 = list.filter((b) => b.ageHours <= 48);
    const in72 = list.filter((b) => b.ageHours <= 72);
    const disruptionCount24h = in24.filter((b) => b.isDisruption).length;
    const disruptionCount48h = in48.filter((b) => b.isDisruption).length;

    let status: RadarStatus = 'sin_alertas_recientes';
    if (disruptionCount24h >= 1 || in24.length >= 2) {
      status = 'alerta_activa';
    } else if (in72.length >= 1) {
      status = 'aviso_reciente';
    }

    return {
      id: def.id,
      group: def.group,
      label: def.label,
      shortLabel: def.shortLabel,
      entity: def.entity,
      officialChannel: def.officialChannel,
      ...(def.tel ? { tel: def.tel } : {}),
      guideHref: def.guideHref,
      status,
      statusLabel: STATUS_LABELS[status],
      count24h: in24.length,
      count72h: in72.length,
      disruptionCount24h,
      disruptionCount48h,
      latestBulletin: list[0] ?? null,
      recentBulletins: in72.slice(0, 3),
    };
  });

  const territories: RadarTerritoryAlert[] = [];
  for (const acc of territoryBuckets.values()) {
    const count24h = acc.bulletins.filter((b) => b.ageHours <= 24).length;
    const count72h = acc.bulletins.filter((b) => b.ageHours <= 72).length;
    const disruptionCount48h = acc.bulletins.filter(
      (b) => b.ageHours <= 48 && b.isDisruption
    ).length;
    const disruptionCount72h = acc.bulletins.filter(
      (b) => b.ageHours <= 72 && b.isDisruption
    ).length;

    let severity: RadarSeverity = 'baja';
    if (disruptionCount72h >= 2 || count24h >= 2) {
      severity = 'alta';
    } else if (disruptionCount72h >= 1 || count72h >= 2) {
      severity = 'media';
    }

    territories.push({
      territoryId: acc.territoryId,
      territoryName: acc.territoryName,
      kind: acc.kind,
      lat: acc.lat,
      lng: acc.lng,
      count24h,
      count72h,
      count7d: acc.bulletins.length,
      disruptionCount48h,
      disruptionCount72h,
      severity,
      latestBulletin: acc.bulletins[0]!,
    });
  }

  const sevRank: Record<RadarSeverity, number> = { alta: 3, media: 2, baja: 1 };
  territories.sort(
    (a, b) =>
      sevRank[b.severity] - sevRank[a.severity] ||
      b.disruptionCount72h - a.disruptionCount72h ||
      b.count72h - a.count72h ||
      b.count7d - a.count7d
  );

  const spikes: RadarSpikeSignal[] = [];
  for (const t of tracks) {
    if (t.disruptionCount48h >= 2 && t.latestBulletin) {
      spikes.push({
        id: `spike-track-${t.id}`,
        scope: 'track',
        refId: t.id,
        label: t.label,
        severity: 'alta',
        autonomyLevel: 'B',
        disruptionCount: t.disruptionCount48h,
        windowHours: 48,
        reason: `${t.disruptionCount48h} avisos de afectación en 48 h en ${t.shortLabel}.`,
        latestSlug: t.latestBulletin.slug,
      });
    } else if (t.disruptionCount24h >= 1 && t.latestBulletin) {
      spikes.push({
        id: `spike-track-${t.id}`,
        scope: 'track',
        refId: t.id,
        label: t.label,
        severity: 'media',
        autonomyLevel: 'A',
        disruptionCount: t.disruptionCount24h,
        windowHours: 24,
        reason: `${t.disruptionCount24h} aviso de afectación en las últimas 24 h en ${t.shortLabel}.`,
        latestSlug: t.latestBulletin.slug,
      });
    }
  }

  for (const ter of territories) {
    if (ter.disruptionCount48h >= 2) {
      spikes.push({
        id: `spike-ter-${ter.territoryId}`,
        scope: 'territory',
        refId: ter.territoryId,
        label: ter.territoryName,
        severity: 'alta',
        autonomyLevel: 'B',
        disruptionCount: ter.disruptionCount48h,
        windowHours: 48,
        reason: `${ter.disruptionCount48h} incidentes reportados en 48 h en ${ter.territoryName}.`,
        latestSlug: ter.latestBulletin.slug,
      });
    }
  }

  spikes.sort((a, b) => sevRank[b.severity] - sevRank[a.severity] || b.disruptionCount - a.disruptionCount);

  const activeAlertTracks = tracks.filter((t) => t.status === 'alerta_activa').length;
  const recentNoticeTracks = tracks.filter((t) => t.status === 'aviso_reciente').length;
  const quietTracks = tracks.length - activeAlertTracks - recentNoticeTracks;

  return {
    version: 1,
    generatedAt: new Date(nowMs).toISOString(),
    windowHours: {
      activeAlert: 24,
      recentNotice: 72,
      territory: 168,
      archiveContext: 720,
    },
    totals: {
      articlesScanned: seenSlugs.size,
      localArticlesEvaluated,
      activeAlertTracks,
      recentNoticeTracks,
      quietTracks,
      activeTerritories72h: territories.filter((t) => t.count72h > 0).length,
      territories7d: territories.length,
      spikesDetected: spikes.length,
    },
    tracks,
    territories,
    spikes,
  };
}
