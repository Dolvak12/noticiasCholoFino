export type CuencaVisualExpertId =
  | 'cuenca_base'
  | 'cuenca_transit'
  | 'cuenca_centro'
  | 'cuenca_rios'
  | 'cuenca_barrios';

export interface CuencaMoeExpertWeight {
  name: CuencaVisualExpertId;
  weight: number;
  role: 'shared' | 'routed';
}

export interface CuencaMoeRoutingResult {
  domain: Exclude<CuencaVisualExpertId, 'cuenca_base'>;
  trigger: string;
  experts: CuencaMoeExpertWeight[];
  promptMicroDirective: string;
  preferredStreetTopics: string[];
}

function normalizeRouterText(value: string): string {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const TRANSIT_EXPERT_RE =
  /\b(bus|buses|transporte|emov|tranvia|parada|pasajero|trafico|avenida|via|semaforo|choque|siniestro|vehicular|movilidad|ruta|frecuencia|terminal)\b/;
const RIOS_EXPERT_RE =
  /\b(rio|rios|tomebamba|yanuncay|machangara|tarqui|barranco|cajas|etapa|agua|potable|caudal|lluvia|inundacion|desbordamiento|parque nacional|parque lineal|parque el paraiso|bosque|quebrada|crecida)\b/;
const CENTRO_EXPERT_RE =
  /\b(centro historico|calderon|catedral|calle larga|san blas|san sebastian|patrimonio|colonial|iglesia|plaza|balcon|adoquin|cultura|museo|pumapungo|nino viajero)\b/;

/**
 * Routes a Cuenca story using DeepSeek-MoE / EfficientMoE sparse activation:
 * always activates 1 shared base expert (`cuenca_base`) plus the top-1 sparse domain expert
 * so LoRA inference and zero-cost FLUX.2 prompts never bleed unrelated motifs across domains.
 */
export function routeCuencaVisualExperts(input: {
  title: string;
  summary?: string;
  category: string;
  zone?: string;
  locationLabel?: string;
}): CuencaMoeRoutingResult {
  const norm = normalizeRouterText(
    `${input.title} ${input.summary || ''} ${input.category} ${input.zone || ''} ${input.locationLabel || ''}`
  );

  if (TRANSIT_EXPERT_RE.test(norm)) {
    const isTranvia = /\btranvia\b/.test(norm);
    return {
      domain: 'cuenca_transit',
      trigger: isTranvia ? 'cuencavibes, cuenca_transit, cuencatram' : 'cuencavibes, cuenca_transit, cuencabus',
      experts: [
        { name: 'cuenca_base', weight: 0.65, role: 'shared' },
        { name: 'cuenca_transit', weight: 0.85, role: 'routed' },
      ],
      promptMicroDirective: isTranvia
        ? 'Sparse MoE expert cuenca_transit (cuencatram): prioritize a clean modern crimson-red and metallic-silver Tranvia de Cuenca light-rail tram gliding on embedded boulevard tracks along worn Cuenca streets with yellow curbs (#E0B422) and concrete utility poles, strictly strip illegible decals and route scribbles'
        : 'Sparse MoE expert cuenca_transit (cuencabus): prioritize a clean three-quarter front-right crimson-red (#B81D24) Cuenca urban city bus with solid red front 70% and mid body (no horizontal mid-body white stripe), a sharp slanted grey diagonal band at the rear wheel separating a solid white rear 30% quarter section, open visible wheel arches, and three black-framed right-side passenger doors along worn Cuenca asphalt with yellow curbs (#E0B422) and concrete utility poles, zero tram roof-stripe bleed, strictly strip bus-side text and illegible route scribbles',
      preferredStreetTopics: ['bus rojo', 'bus urbano', 'tranvia', 'avenida', 'trafico vehicular', 'calle'],
    };
  }

  if (RIOS_EXPERT_RE.test(norm)) {
    return {
      domain: 'cuenca_rios',
      trigger: 'cuencavibes, cuenca_rios, cuencario',
      experts: [
        { name: 'cuenca_base', weight: 0.65, role: 'shared' },
        { name: 'cuenca_rios', weight: 0.85, role: 'routed' },
      ],
      promptMicroDirective:
        'Sparse MoE expert cuenca_rios (cuencario): wide open green grassy linear park riverbanks along the shallow boulder-strewn Tomebamba and Yanuncay rivers in Cuenca Ecuador, weeping willows and eucalyptus trees, paved riverside pedestrian path, bright whitewashed and cream colonial El Barranco buildings with terracotta roofs high above the green slope under bright overcast Andean highland clouds, strictly zero dark mossy tropical canyon or Southeast Asian canal look, keep shoreline candid without unrelated transit buses or retail shutters',
      preferredStreetTopics: ['rio', 'tomebamba', 'arboles', 'parque', 'cajas', 'lluvia', 'montanas'],
    };
  }

  if (CENTRO_EXPERT_RE.test(norm)) {
    return {
      domain: 'cuenca_centro',
      trigger: 'cuencavibes, cuenca_centro',
      experts: [
        { name: 'cuenca_base', weight: 0.7, role: 'shared' },
        { name: 'cuenca_centro', weight: 0.8, role: 'routed' },
      ],
      promptMicroDirective:
        'Sparse MoE expert cuenca_centro: highlight dark andesite cobblestone pavement, weathered whitewashed walls with subtle damp patina, aged terracotta roof tiles, wooden eaves, worn diamond-tile sidewalks and overhead power wires under flat overcast daylight',
      preferredStreetTopics: ['centro historico', 'arquitectura colonial', 'adoquin', 'plaza', 'calle', 'iglesia'],
    };
  }

  return {
    domain: 'cuenca_barrios',
    trigger: 'cuencavibes, cuenca_barrios',
    experts: [
      { name: 'cuenca_base', weight: 0.75, role: 'shared' },
      { name: 'cuenca_barrios', weight: 0.75, role: 'routed' },
    ],
    promptMicroDirective:
      'Sparse MoE expert cuenca_barrios: depict working Cuenca neighborhood streets with modest stucco and brick ground-floor storefronts, metal roll-up shutters, concrete utility poles, parked compact local cars, grey concrete sidewalks with yellow curbs (#E0B422) under flat highland clouds',
    preferredStreetTopics: ['calle', 'arquitectura urbana', 'comercio', 'acera', 'infraestructura urbana', 'avenida'],
  };
}
