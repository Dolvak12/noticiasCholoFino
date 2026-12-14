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
