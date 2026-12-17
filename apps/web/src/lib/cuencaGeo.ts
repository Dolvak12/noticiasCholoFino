export interface CuencaBounds {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
}

/**
 * Límites geográficos estrictos del cantón Cuenca (parroquias urbanas y rurales, Azuay, Ecuador).
 * Excluye explícitamente Guayaquil, Quito, El Oro y el océano.
 */
export const CUENCA_BOUNDS: CuencaBounds = {
  minLat: -3.12,
  maxLat: -2.68,
  minLng: -79.42,
  maxLng: -78.75,
};

export const CUENCA_CENTER: Readonly<{ lat: number; lng: number }> = {
  lat: -2.8974,
  lng: -79.0045,
};

export type ReportCategoryId =
  | 'robo_asalto'
  | 'seguridad_barrio'
  | 'transito_vias'
  | 'servicios_basicos'
  | 'emergencia_clima'
  | 'otro';

export interface ReportCategoryMeta {
  id: ReportCategoryId;
  label: string;
  shortLabel: string;
  color: string;
  description: string;
}

export const REPORT_CATEGORIES: ReadonlyArray<ReportCategoryMeta> = [
  {
    id: 'robo_asalto',
    label: 'Robo / Asalto',
    shortLabel: 'Robo',
    color: '#DC2626',
    description: 'Sustracciones, arranches o intentos de robo en vía pública.',
  },
  {
    id: 'seguridad_barrio',
    label: 'Alerta Barrial',
    shortLabel: 'Alerta',
    color: '#EA580C',
    description: 'Movimientos sospechosos, luminarias dañadas o falta de patrullaje.',
  },
  {
    id: 'transito_vias',
    label: 'Tránsito y Vías',
    shortLabel: 'Vías',
    color: '#D97706',
    description: 'Choques, huecos críticos, cierres viales o semáforos dañados.',
  },
  {
    id: 'servicios_basicos',
    label: 'Agua / Luz / Basura',
    shortLabel: 'Servicios',
    color: '#2563EB',
    description: 'Fugas de agua ETAPA, cortes Centrosur o acumulación de residuos.',
  },
  {
    id: 'emergencia_clima',
    label: 'Ríos y Clima',
    shortLabel: 'Clima',
    color: '#0D9488',
    description: 'Crecida de ríos, alcantarillas tapadas o deslizamientos locales.',
  },
  {
    id: 'otro',
    label: 'Otro Reporte',
    shortLabel: 'Otro',
    color: '#475569',
    description: 'Otra situación verificable dentro del cantón Cuenca.',
  },
];

export const VALID_REPORT_CATEGORY_IDS = new Set<string>(
  REPORT_CATEGORIES.map((c) => c.id)
);

export const CUENCA_SECTORS: ReadonlyArray<string> = [
  'Centro Histórico',
  'El Batán',
  'El Vergel',
  'Yanuncay',
  'Totoracocha',
  'Monay / Ciudadela del Chofer',
  'Barrial Blanco / Miraflores',
  'Parque Industrial / Ochoa León',
  'Ricaurte',
  'Baños',
  'Turi',
  'San Joaquín',
  'Sayausí / Vía a El Cajas',
  'Challuabamba',
  'El Valle',
  'Narancay / Tarqui',
  'Otro sector de Cuenca',
];

export const CUENCA_SECTOR_COORDS: Record<string, { lat: number; lng: number }> = {
  'Centro Histórico': { lat: -2.8974, lng: -79.0045 },
  'El Batán': { lat: -2.9052, lng: -79.0192 },
  'El Vergel': { lat: -2.9058, lng: -78.9978 },
  'Yanuncay': { lat: -2.9188, lng: -79.0205 },
  'Totoracocha': { lat: -2.8915, lng: -78.9838 },
  'Monay / Ciudadela del Chofer': { lat: -2.9068, lng: -78.9725 },
  'Barrial Blanco / Miraflores': { lat: -2.8835, lng: -78.99 },
  'Parque Industrial / Ochoa León': { lat: -2.8665, lng: -78.9712 },
  'Ricaurte': { lat: -2.8639, lng: -78.9632 },
  'Baños': { lat: -2.9206, lng: -79.0648 },
  'Turi': { lat: -2.9235, lng: -79.0052 },
  'San Joaquín': { lat: -2.8986, lng: -79.0472 },
  'Sayausí / Vía a El Cajas': { lat: -2.878, lng: -79.075 },
  'Challuabamba': { lat: -2.8258, lng: -78.9201 },
  'El Valle': { lat: -2.9362, lng: -78.9665 },
  'Narancay / Tarqui': { lat: -2.948, lng: -79.026 },
  'Otro sector de Cuenca': { lat: -2.8974, lng: -79.0045 },
};

const MOBILE_PHONE_RE = /(?:^|[^\d])(?:\+593[\s-]*|0)9\d[\s-]?\d{3}[\s-]?\d{4}(?!\d)/;
const LANDLINE_AZUAY_RE = /(?:^|[^\d])07[\s-]?\d{3}[\s-]?\d{4}(?!\d)/;
const CEDULA_RUC_RE = /(?:^|[^\d])\d{10}(?:001)?(?!\d)/;
const EMAIL_PII_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i;

/**
 * Detecta teléfonos, cédulas/RUC o correos electrónicos antes de publicar una denuncia
 * para cumplir LOPDP Ecuador y evitar señalamientos con datos personales.
 */
export function detectSensitivePii(text: string): { hasPii: boolean; reasons: string[] } {
  const clean = text || '';
  const reasons: string[] = [];
  const hasPhone = MOBILE_PHONE_RE.test(clean) || LANDLINE_AZUAY_RE.test(clean);
  if (hasPhone) {
    reasons.push('número telefónico');
  }
  const strippedPhones = clean
    .replace(/(?:\+593[\s-]*|0)9\d[\s-]?\d{3}[\s-]?\d{4}/g, ' ')
    .replace(/\b07[\s-]?\d{3}[\s-]?\d{4}\b/g, ' ');
  if (CEDULA_RUC_RE.test(strippedPhones)) {
    reasons.push('cédula o RUC');
  }
  if (EMAIL_PII_RE.test(clean)) {
    reasons.push('correo electrónico');
  }
  return { hasPii: reasons.length > 0, reasons };
}

/**
 * Busca denuncias aprobadas recientes de la misma categoría dentro de un radio (por defecto 250 m / 24h)
 * para sugerir confirmar (+1) en lugar de crear duplicados en el mismo punto.
 */
export function findNearbySimilarReports<
  T extends { id: string; category: string; lat: number; lng: number; created_at: string }
>(
  reports: readonly T[],
  candidate: { category: string; lat: number; lng: number },
  radiusMeters = 250,
  windowHours = 24,
  nowMs = Date.now()
): Array<T & { distanceMeters: number }> {
  if (!isPointInsideCuenca(candidate.lat, candidate.lng)) return [];
  const maxAgeMs = Math.max(1, windowHours) * 60 * 60 * 1000;
  const matches: Array<T & { distanceMeters: number }> = [];

  for (const r of reports) {
    if (r.category !== candidate.category) continue;
    const createdMs = Date.parse(r.created_at);
    if (!Number.isFinite(createdMs) || nowMs - createdMs > maxAgeMs || createdMs > nowMs + 60_000) {
      continue;
    }
    const dist = Math.round(haversineMeters({ lat: r.lat, lng: r.lng }, candidate));
    if (dist <= radiusMeters) {
      matches.push({ ...r, distanceMeters: dist });
    }
  }

  return matches.sort((a, b) => a.distanceMeters - b.distanceMeters);
}

export function isPointInsideCuenca(lat: number, lng: number): boolean {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  return (
    lat >= CUENCA_BOUNDS.minLat &&
    lat <= CUENCA_BOUNDS.maxLat &&
    lng >= CUENCA_BOUNDS.minLng &&
    lng <= CUENCA_BOUNDS.maxLng
  );
}

export function haversineMeters(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number }
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sin1 = Math.sin(dLat / 2);
  const sin2 = Math.sin(dLng / 2);
  const h =
    sin1 * sin1 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sin2 * sin2;
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
}

export interface ContextualDenunciaPrompt {
  categoryId: ReportCategoryId;
  href: string;
  badge: string;
  headline: string;
  description: string;
  ctaLabel: string;
}

function normalizePromptText(value: string): string {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function resolveContextualDenunciaPrompt(input: {
  title?: string;
  category?: string;
  tags?: readonly string[];
  zone?: string;
}): ContextualDenunciaPrompt {
  const text = normalizePromptText(
    `${input.title || ''} ${input.category || ''} ${(input.tags || []).join(' ')} ${input.zone || ''}`
  );

  if (
    /\b(transito|movilidad|emov|choque\w*|siniestro\w*|accidente\w*|cierre\s+vial|cierres?\s+de\s+via|molleturo|bus\w*|tranvia|semaforo\w*|hueco\w*|bache\w*|carretera|via\s+cuenca|ordonez\s+lasso|autopista)\b/.test(
      text
    )
  ) {
    return {
      categoryId: 'transito_vias',
      href: '/denuncias/?cat=transito_vias',
      badge: 'Tránsito y vías en Cuenca',
      headline: '¿Hay choque, cierre o bache crítico en esta ruta?',
      description:
        'Revisa alertas viales activas o avisa al instante sobre tráfico, vías dañadas y controles en Cuenca.',
      ctaLabel: 'Ver o reportar en Vías Cuenca',
    };
  }

  if (
    /\b(robo|robos|asalto\w*|arranch\w*|estafa\w*|delincuenc\w*|inseguridad|policia|sicariat\w*|detenid\w*|aprehendid\w*|operativo\w*|balacera|ladron\w*|extorsion\w*)\b/.test(
      text
    )
  ) {
    return {
      categoryId: 'robo_asalto',
      href: '/denuncias/?cat=robo_asalto',
      badge: 'Seguridad ciudadana · Cuenca',
      headline: '¿Pasó algo parecido en tu sector de Cuenca?',
      description:
        'Consulta reportes verificados de robos o alertas de seguridad y suma tu aviso ciudadano en el mapa.',
      ctaLabel: 'Ver alertas de Robo y Asalto',
    };
  }

  if (
    /\b(etapa|agua\s+potable|fuga\s+de\s+agua|centrosur|emac|basura|desechos|reciclaj\w*|planilla\w*|alcantarillado|apagon\w*|alumbrado|corte\s+(?:de\s+)?(?:agua|luz|energia|electric\w*))\b/.test(
      text
    )
  ) {
    return {
      categoryId: 'servicios_basicos',
      href: '/denuncias/?cat=servicios_basicos',
      badge: 'Agua, luz y basura · Cuenca',
      headline: '¿Te afecta un corte de agua, luz o falla de servicio?',
      description:
        'Comparte fugas de ETAPA, cortes de Centrosur, cobros en planillas o acumulación de basura en tu barrio.',
      ctaLabel: 'Reportar falla de Servicios',
    };
  }

  if (
    /\b(lluvia\w*|inundacion\w*|desbord\w*|crecida\w*|rio\s+tomebamba|tomebamba|yanuncay|machangara|deslizamiento\w*|derrumbe\w*|aluvion\w*|clima|emergencia\s+climatic\w*|alcantarilla\w*\s+tapada\w*)\b/.test(
      text
    )
  ) {
    return {
      categoryId: 'emergencia_clima',
      href: '/denuncias/?cat=emergencia_clima',
      badge: 'Ríos y clima en Cuenca',
      headline: '¿Subió el río o se tapó una alcantarilla en tu zona?',
      description:
        'Revisa puntos con lluvias fuertes, deslizamientos o crecidas en Cuenca y envía evidencia desde tu barrio.',
      ctaLabel: 'Ver alertas de Ríos y Clima',
    };
  }

  if (
    /\b(barrio\w*|luminaria\w*|ruido|patrullaje|parroquia\w*|vecinos?|vecinal\w*|quingeo|ricaurte|sayausi|sinincay|ba[ñn]os|turi|totoracocha|el\s+vergel)\b/.test(
      text
    )
  ) {
    return {
      categoryId: 'seguridad_barrio',
      href: '/denuncias/?cat=seguridad_barrio',
      badge: 'Alerta barrial · Cuenca',
      headline: '¿Pasa esto en tu barrio o parroquia?',
      description:
        'Reporta luminarias dañadas, ruido o situaciones vecinales y confirma los avisos de tu sector en Cuenca.',
      ctaLabel: 'Abrir Alerta Barrial Cuenca',
    };
  }

  return {
    categoryId: 'otro',
    href: '/denuncias/',
    badge: 'Alertas de Cuenca y Reportes Ciudadanos',
    headline: '¿Pasa esto en tu barrio? Mira o reporta en el Mapa de Alertas de Cuenca',
    description:
      'Aviso rápido de vías en Molleturo y Azuay, cortes de ETAPA o Centrosur, o envíanos un reporte desde tu barrio.',
    ctaLabel: 'Reportar en Denuncias Cuenca',
  };
}
