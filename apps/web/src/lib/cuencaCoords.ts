export interface CuencaMapCoords {
  lat: number;
  lon: number;
  zoomDelta: number;
  label: string;
}

const KNOWN_MAP_COORDS: Array<[RegExp, CuencaMapCoords]> = [
  [/molleturo/i, { lat: -2.7785, lon: -79.3542, zoomDelta: 0.035, label: 'Vía Cuenca–Molleturo, Azuay' }],
  [/giron/i, { lat: -3.1125, lon: -79.1042, zoomDelta: 0.035, label: 'Vía Cuenca–Girón, Azuay' }],
  [/azogues|autopista/i, { lat: -2.8205, lon: -78.8961, zoomDelta: 0.03, label: 'Autopista Cuenca–Azogues' }],
  [/gualaceo/i, { lat: -2.8926, lon: -78.7781, zoomDelta: 0.025, label: 'Gualaceo, Azuay' }],
  [/paute/i, { lat: -2.7797, lon: -78.7606, zoomDelta: 0.025, label: 'Paute, Azuay' }],
  [/sigsig/i, { lat: -3.0497, lon: -78.795, zoomDelta: 0.025, label: 'Sígsig, Azuay' }],
  [/santa isabel/i, { lat: -3.2747, lon: -79.3161, zoomDelta: 0.025, label: 'Santa Isabel, Azuay' }],
  [/nabon/i, { lat: -3.3375, lon: -79.0664, zoomDelta: 0.025, label: 'Nabón, Azuay' }],
  [/camilo ponce|ponce enriquez/i, { lat: -3.0636, lon: -79.7406, zoomDelta: 0.025, label: 'Camilo Ponce Enríquez, Azuay' }],
  [/ord[oó]ñez lasso/i, { lat: -2.8919, lon: -79.0282, zoomDelta: 0.012, label: 'Av. Ordóñez Lasso, Cuenca' }],
  [/remigio crespo/i, { lat: -2.9061, lon: -79.0079, zoomDelta: 0.012, label: 'Av. Remigio Crespo, Cuenca' }],
  [/las am[eé]ricas/i, { lat: -2.8955, lon: -79.0185, zoomDelta: 0.014, label: 'Av. De las Américas, Cuenca' }],
  [/parque calder[oó]n|centro hist[oó]rico|catedral/i, { lat: -2.8974, lon: -79.0045, zoomDelta: 0.01, label: 'Centro Histórico, Cuenca' }],
  [/tomebamba|puente roto|barranco/i, { lat: -2.9016, lon: -79.0052, zoomDelta: 0.012, label: 'Río Tomebamba, Cuenca' }],
  [/feria libre|el arenal/i, { lat: -2.8965, lon: -79.0243, zoomDelta: 0.012, label: 'Feria Libre / El Arenal, Cuenca' }],
  [/terminal terrestre/i, { lat: -2.8919, lon: -78.9922, zoomDelta: 0.012, label: 'Terminal Terrestre, Cuenca' }],
  [/estadio/i, { lat: -2.9066, lon: -79.0061, zoomDelta: 0.012, label: 'Estadio Alejandro Serrano Aguilar, Cuenca' }],
  [/hospital vicente corral/i, { lat: -2.9144, lon: -79.0042, zoomDelta: 0.012, label: 'Hospital Vicente Corral Moscoso, Cuenca' }],
  [/sayaus[ií]/i, { lat: -2.8758, lon: -79.0692, zoomDelta: 0.02, label: 'Sayausí, Cuenca' }],
  [/ricaurte/i, { lat: -2.8628, lon: -78.9606, zoomDelta: 0.02, label: 'Ricaurte, Cuenca' }],
  [/ba[nñ]os/i, { lat: -2.9225, lon: -79.0672, zoomDelta: 0.02, label: 'Baños, Cuenca' }],
  [/turi/i, { lat: -2.9228, lon: -79.0119, zoomDelta: 0.018, label: 'Turi, Cuenca' }],
  [/tarqui/i, { lat: -3.0144, lon: -79.0442, zoomDelta: 0.025, label: 'Tarqui, Cuenca' }],
  [/cumbe/i, { lat: -3.0853, lon: -79.0072, zoomDelta: 0.025, label: 'Cumbe, Cuenca' }],
  [/miraflores/i, { lat: -2.8886, lon: -79.0092, zoomDelta: 0.014, label: 'Miraflores, Cuenca' }],
  [/totoracocha/i, { lat: -2.8947, lon: -78.9869, zoomDelta: 0.014, label: 'Totoracocha, Cuenca' }],
  [/el bat[aá]n/i, { lat: -2.9041, lon: -79.0182, zoomDelta: 0.014, label: 'El Batán, Cuenca' }],
  [/yanuncay/i, { lat: -2.9125, lon: -79.024, zoomDelta: 0.016, label: 'Yanuncay, Cuenca' }],
  [/monay/i, { lat: -2.9095, lon: -78.9825, zoomDelta: 0.016, label: 'Monay, Cuenca' }],
  [/challuabamba/i, { lat: -2.8477, lon: -78.9212, zoomDelta: 0.02, label: 'Challuabamba, Cuenca' }],
  [/narancay|control sur/i, { lat: -2.934, lon: -79.0335, zoomDelta: 0.016, label: 'Sector Sur, Cuenca' }],
  [/azogues/i, { lat: -2.7397, lon: -78.8486, zoomDelta: 0.022, label: 'Azogues, Cañar' }],
  [/ca[nñ]ar/i, { lat: -2.5597, lon: -78.9383, zoomDelta: 0.03, label: 'Cañar, Ecuador' }],
  [/cajas/i, { lat: -2.838, lon: -79.2225, zoomDelta: 0.04, label: 'Parque Nacional Cajas, Azuay' }],
  [/azuay/i, { lat: -2.9001, lon: -79.0059, zoomDelta: 0.045, label: 'Cuenca y Azuay' }],
  [/cuenca/i, { lat: -2.9001, lon: -79.0059, zoomDelta: 0.028, label: 'Cuenca, Azuay' }],
];

/**
 * Resolves verified Cuenca/Azuay coordinates at Astro build time for interactive OSM map embeds.
 * Rejects vague national labels ("Ecuador") so national stories never render mislocated maps.
 */
export function resolveArticleMapCoords(input: {
  mapLat?: number;
  mapLon?: number;
  locationLabel?: string;
  zone?: string;
}): CuencaMapCoords | null {
  if (
    typeof input.mapLat === 'number' &&
    Number.isFinite(input.mapLat) &&
    typeof input.mapLon === 'number' &&
    Number.isFinite(input.mapLon)
  ) {
    return {
      lat: input.mapLat,
      lon: input.mapLon,
      zoomDelta: 0.018,
      label: input.locationLabel || input.zone || 'Cuenca, Azuay',
    };
  }

  const haystack = `${input.locationLabel || ''} ${input.zone || ''}`.trim();
  if (!haystack || /^ecuador$/i.test(haystack)) return null;

  for (const [re, coords] of KNOWN_MAP_COORDS) {
    if (re.test(haystack)) {
      return {
        ...coords,
        label: input.locationLabel || coords.label,
      };
    }
  }
  return null;
}

export function buildOsmEmbedUrl(coords: CuencaMapCoords): string {
  const minLon = (coords.lon - coords.zoomDelta).toFixed(5);
  const minLat = (coords.lat - coords.zoomDelta * 0.72).toFixed(5);
  const maxLon = (coords.lon + coords.zoomDelta).toFixed(5);
  const maxLat = (coords.lat + coords.zoomDelta * 0.72).toFixed(5);
  return `https://www.openstreetmap.org/export/embed.html?bbox=${minLon}%2C${minLat}%2C${maxLon}%2C${maxLat}&layer=mapnik&marker=${coords.lat.toFixed(5)}%2C${coords.lon.toFixed(5)}`;
}

export function buildOsmPermalinkUrl(coords: CuencaMapCoords): string {
  return `https://www.openstreetmap.org/?mlat=${coords.lat.toFixed(5)}&mlon=${coords.lon.toFixed(5)}#map=15/${coords.lat.toFixed(5)}/${coords.lon.toFixed(5)}`;
}
