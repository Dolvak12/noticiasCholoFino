import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import satori from 'satori';
import sharp from 'sharp';
import { isCrimeOrPoliceNews } from '@cholofino/shared';
import { BOT_USER_AGENT } from '../config/sources.js';
import { applyCuencaLabColorCalibration } from './cuencaColorCalibration.js';
import { routeCuencaVisualExperts, type CuencaMoeRoutingResult } from './cuencaMoeVisualRouter.js';
import { computeImageDHash, isVisuallyDuplicate } from './imageDedup.js';
import { isCustomLoraEnabledInProduction } from './imageAiGovernance.js';
import {
  selectIncidentDioramaArtStyle,
  type IncidentDiagramArchetype,
  type IncidentDioramaArtStyle,
} from './incidentDiagramGenerator.js';
import type { LoadedFonts } from './videoGenerator.js';
import { verifyImageRelevanceWithVision } from './visionQa.js';
import {
  MINIMO_PAPEL_CREMA,
  construirPromptTinta,
  encargoEscenaTinta,
  escenaSirveParaTinta,
  promptTintaDesdeBanco,
  proporcionPapelCrema,
} from './estiloTinta.js';

export interface AiEditorialImageResult {
  ok: boolean;
  dhash?: string;
  provider?: string;
  creditLabel?: string;
}

const imageProviderCooldownUntil = new Map<string, number>();

export function getImageProviderCooldownState(): Record<string, number> {
  const now = Date.now();
  const active: Record<string, number> = {};
  for (const [provider, until] of imageProviderCooldownUntil.entries()) {
    if (until > now) active[provider] = until;
  }
  return active;
}

export function resetImageProviderCooldownsForTest(): void {
  imageProviderCooldownUntil.clear();
}

function isImageProviderCooled(name: string): boolean {
  const until = imageProviderCooldownUntil.get(name) ?? 0;
  if (until <= Date.now()) {
    if (until > 0) imageProviderCooldownUntil.delete(name);
    return false;
  }
  return true;
}

function markImageProviderCooldown(name: string, ms: number, reason: string): void {
  imageProviderCooldownUntil.set(name, Date.now() + ms);
  console.warn(`[AiImage] Cooldown ${Math.round(ms / 1000)}s para ${name}: ${reason}`);
}

function normalizeText(value: string): string {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const EDITORIAL_CATEGORY_ACCENT: Record<string, string> = {
  Actualidad: '#dc2626',
  Política: '#1d4ed8',
  Negocios: '#0f766e',
  Deportes: '#15803d',
  Cultura: '#b45309',
};

function resolveEditorialAccent(badge: string, isUrgent?: boolean): string {
  if (isUrgent) return '#dc2626';
  const clean = normalizeText(badge);
  for (const [k, hex] of Object.entries(EDITORIAL_CATEGORY_ACCENT)) {
    if (clean.includes(normalizeText(k))) return hex;
  }
  if (/transito|vial|movilidad|emov/.test(clean)) return '#d97706';
  if (/energia|agua|etapa|servicios/.test(clean)) return '#0f766e';
  return '#b45309';
}

/**
 * Truncates editorial text cleanly on whole word boundaries so headlines never cut mid-word.
 */
export function truncateAtWordBoundary(value: string, maxChars: number): string {
  const clean = String(value || '')
    .replace(/[→➔➜]/g, '>>')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean || clean.length <= maxChars) return clean;
  const sliced = clean.slice(0, Math.max(1, maxChars - 1)).trimEnd();
  const lastSpace = sliced.lastIndexOf(' ');
  const base = lastSpace >= Math.floor(maxChars * 0.55) ? sliced.slice(0, lastSpace) : sliced;
  return `${base.replace(/[,;:\-–—]+$/u, '').trimEnd()}…`;
}

/**
 * Formats key-point bullets for editorial facts cards without trailing ellipses (`…` / `...`).
 * Prefers full sentences or clean word breaks within `maxChars`.
 */
export function cleanKeyPointNoEllipsis(value: string, maxChars = 130): string {
  const clean = String(value || '')
    .replace(/[→➔➜]/g, '>>')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F]/gu, '')
    .replace(/\.{3,}$|…+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return '';
  if (clean.length <= maxChars) return clean;
  const window = clean.slice(0, maxChars).trimEnd();
  const lastSentenceEnd = Math.max(window.lastIndexOf('. '), window.lastIndexOf('; '));
  if (lastSentenceEnd >= 45) {
    return `${window.slice(0, lastSentenceEnd).trimEnd()}.`;
  }
  const lastSpace = window.lastIndexOf(' ');
  const base = lastSpace >= Math.floor(maxChars * 0.55) ? window.slice(0, lastSpace) : window;
  return base.replace(/[,;:\-–—]+$/u, '').trimEnd();
}

export async function loadBackdropDataUri(photoPath?: string): Promise<string | null> {
  if (!photoPath || !existsSync(photoPath)) return null;
  try {
    const rawBuf = readFileSync(photoPath);
    const buf = await sharp(rawBuf)
      .resize(1080, 1920, { fit: 'cover', position: 'centre' })
      .jpeg({ quality: 86 })
      .toBuffer();
    return `data:image/jpeg;base64,${buf.toString('base64')}`;
  } catch {
    return null;
  }
}

async function loadLogoDataUri(logoPath?: string): Promise<string | null> {
  if (!logoPath || !existsSync(logoPath)) return null;
  try {
    const rawBuf = readFileSync(logoPath);
    const buf = await sharp(rawBuf)
      .resize(44, 44, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png()
      .toBuffer();
    return `data:image/png;base64,${buf.toString('base64')}`;
  } catch {
    return null;
  }
}

/**
 * Blocks synthetic AI imagery on violent, fatal, judicial, or police hard-news stories
 * to preserve journalistic accuracy and avoid fabricated crime/accident scenes.
 */
export function isHardNewsSensitiveForAi(title: string, _category: string, summary = ''): boolean {
  return isCrimeOrPoliceNews(title, summary);
}

/**
 * Returns true when at least one authenticated watermark-free AI image provider is configured.
 */
export function hasConfiguredAiImageProvider(): boolean {
  const hasCloudflare =
    Boolean(process.env.CLOUDFLARE_ACCOUNT_ID?.trim()) &&
    Boolean(process.env.CLOUDFLARE_API_TOKEN?.trim());
  const hasHf = Boolean(process.env.HF_TOKEN?.trim());
  const hasPollinationsKey = Boolean(process.env.POLLINATIONS_API_KEY?.trim());
  const hasGeminiImage =
    process.env.ENABLE_GEMINI_IMAGE === 'true' && Boolean(process.env.GEMINI_API_KEY?.trim());
  // Bloque 2.1: La IA propia (LoRA/MoE) permanece desconectada de producción salvo opt-in explícito.
  const hasCustomLoraApi = isCustomLoraEnabledInProduction();
  return hasCloudflare || hasHf || hasPollinationsKey || hasGeminiImage || hasCustomLoraApi;
}

export type AiVariantAngle = 'primary' | 'secondary' | 'tertiary';
export type AiAspectRatio = '16:9' | '9:16';

export type EditorialVisualGenre =
  | 'conceptual_press'
  | 'ink_watercolor_editorial'
  | 'andean_documentary'
  | 'cultural_heritage'
  | 'civic_data_focus';

const GENRE_STYLE_DIRECTIVE: Record<EditorialVisualGenre, string> = {
  conceptual_press:
    'Editorial press conceptual illustration in the style of The Economist and El Pais, warm cream paper and terracotta palette with charcoal ink and muted crimson accent, clean minimalist visual metaphor, zero faces or awkward hands',
  ink_watercolor_editorial:
    'Minimalist hand-drawn pen-and-ink and flat gouache watercolor editorial illustration in the style of The New Yorker and modern literary essays on a clean warm cream paper background (#FAF3E0), crisp fine charcoal-black ink outlines, muted terracotta red, warm ochre, sage green and slate-blue color accents, simple centered symbolic architecture or everyday objects resting on a clean horizon line with abundant uncluttered cream negative space, calm timeless magazine aesthetic, strictly zero text, zero letters, zero words on books or signs, zero faces, zero photorealism, zero 3D gloss',
  andean_documentary:
    'Unpolished everyday Andean city photojournalism in Cuenca Ecuador under crisp overcast highland daylight, cool-neutral natural color balance under cloudy sky, zero tourist-postcard polish, zero orange or Tuscan sunset filter, dark cobblestone or worn asphalt streets with yellow curbs (#E0B422), realistic depth of field',
  cultural_heritage:
    'Unpolished everyday Andean city photojournalism of Cuenca Ecuador under natural overcast highland daylight, weathered whitewashed and stucco facades, local storefronts with blank unlettered facades, wooden eaves, aged terracotta tile roofs and worn diamond-tile sidewalks, zero tourist-postcard polish, authentic documentary framing',
  civic_data_focus:
    'Clean unpolished everyday Andean city photojournalism with balanced negative space and neutral overcast highland daylight, zero tourist-postcard polish, authentic newspaper magazine aesthetic highlighting Cuenca civic infrastructure and economic scale',
};

function stableGenreHash(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Classifies an editorial story into one of 5 distinct visual art directions
 * (including minimalist hand-drawn ink & watercolor editorial illustration)
 * so Cholofino covers maintain rich variety across categories.
 */
export function resolveEditorialVisualGenre(input: {
  title: string;
  summary?: string;
  category: string;
}): EditorialVisualGenre {
  const norm = normalizeText(`${input.title} ${input.summary || ''}`);
  const cat = normalizeText(input.category);

  const isInkWatercolorTopic =
    /\b(justicia|tribunal|juzgado|corte|constitucion\w*|abogad\w*|arbitraje|olimpiada\w*|ley\s+organica|ordenanza|concejo|asamblea|biblioteca|libro\w*|lectura|universidad|colegio|escuela|beca\w*|educaci\w*|academia|literatura|investigaci\w*|explicador|analisis|editorial|cronica\s+historica|patrimonio\s+documental|derechos\s+humanos|legislativ\w*|defensoria|contraloria|salud|medic[oa]s?|medicamento\w*|digestiv\w*|gastro\w*|nutricion\w*|alimentacion|enfermedad\w*|vacuna\w*|sintoma\w*|ansiedad|psicolog\w*|consultas?\s+(?:medicas?|por))\b/.test(
      norm
    );

  const isCultural =
    cat === 'cultura' ||
    cat === 'deportes' ||
    /\b(cultura|musica|sinfonica|teatro|pumapungo|museo|feria|festival|patrimonio|navidad|naviden\w*|villancico\w*|pase\s+del\s+nino|pesebre|gastronomia|reposteria|educacion|universidad|escuela|colegio|futbol|deporte\w*|estadio|medalla\w*)\b/.test(
      norm
    );

  const hasQuantitativeCivicFocus =
    /(?:\b(?:usd|\$)\s*\d|\b\d+(?:[.,]\d+)?\s*(?:%|millones|mil\s+dolares|anos\s+de\s+servicio)\b|\b(?:deficit|presupuesto|tarifa|cifras|estadisticas|recaudacion)\b)/.test(
      norm
    );

  const isExplicitTaxWorkflow =
    /\b(sri|tributari\w*|impuesto\w*|declaracion\w*|formulario\s+104)\b/.test(norm);

  if (hasQuantitativeCivicFocus && !isCultural) {
    return 'civic_data_focus';
  }
  if (isInkWatercolorTopic && !isExplicitTaxWorkflow) {
    return 'ink_watercolor_editorial';
  }
  if (
    cat === 'politica' ||
    cat === 'negocios' ||
    /\b(impuesto\w*|tributari\w*|sri|ordenanza|concejo|asamblea|ley|decreto|eleccion\w*|cne|banco|comercio|empleo|tramite\w*|aplicacion|app|software|tecnologia|plataforma\s+digital|politica|alcaldia|prefectura|juicio\w*|audiencia\w*)\b/.test(
      norm
    )
  ) {
    if (!isExplicitTaxWorkflow && stableGenreHash(norm) % 2 === 1) {
      return 'ink_watercolor_editorial';
    }
    return 'conceptual_press';
  }
  if (isCultural) {
    return 'cultural_heritage';
  }
  if (
    /\b(ambiente|ecologia|bosque|flora|fauna|radio|periodismo|comunicacion|historia|aniversario|memoria)\b/.test(
      norm
    )
  ) {
    return 'ink_watercolor_editorial';
  }
  return 'andean_documentary';
}

export const CUENCA_VISUAL_DNA =
  'authentic Cuenca Ecuador everyday working Andean streetscape under natural overcast highland daylight with wide green grassy linear park riverbanks and weeping willow riverside trees along the shallow rocky Tomebamba and Yanuncay rivers, green Andean mountains on the horizon, dark-grey andesite cobblestone streets or worn grey asphalt avenues with yellow-painted curbs (#E0B422) and worn terracotta diamond-tile sidewalks, weathered whitewashed and stucco Cuenca buildings with ground-floor local storefronts with blank unlettered facades, metal roll-up shutters, concrete utility poles, subtle overhead electrical wires, wooden eaves, wrought-iron balconies and aged red terracotta tile roofs, occasional yellow compact taxis and local parked cars, and modern red urban city buses (buses urbanos rojos de Cuenca) with solid crimson-red (#B81D24) front 70% and mid body (no horizontal stripe along the red midsection), a slanted grey-and-white lateral stripe diagonal cut at the rear wheel separating a solid white rear panel covering the back 30% quarter and rear roof edge, open visible wheel arches, panoramic curved windshield, black-framed side windows, and front plus two rear right-side passenger doors (never vintage boxy buses), everyday working Andean city grit, zero tourist-postcard polish, zero European fairy-tale restoration, strictly NO yellow, NO orange, NO cyan, NO blue, NO green or multicolor buses, zero skyscrapers, zero coastal palm trees, zero orange Tuscan sunset tint';

export const CUENCA_RIOS_VISUAL_DNA =
  'authentic Cuenca Ecuador Tomebamba and Yanuncay river linear park under natural overcast highland daylight, wide open green grassy riverbanks, weeping willow and eucalyptus trees, shallow boulder-strewn riverbed, paved riverside pedestrian walkway, bright whitewashed and cream El Barranco colonial houses with red terracotta tile roofs perched high above the green slope, misty green Andean mountains on the horizon, candid documentary photojournalism';

export const CUENCA_URBAN_VISUAL_DNA =
  'authentic Cuenca Ecuador everyday working Andean streetscape under natural overcast highland daylight, green Andean mountains on the horizon, dark-grey andesite cobblestone streets or worn grey asphalt avenues with yellow-painted curbs (#E0B422) and worn terracotta diamond-tile sidewalks, weathered whitewashed and stucco Cuenca buildings with ground-floor local storefronts with blank unlettered facades, concrete utility poles, subtle overhead electrical wires, wooden eaves, wrought-iron balconies and aged red terracotta tile roofs, everyday working Andean city grit, zero tourist-postcard polish';

export function buildEditorialPrompt(input: {
  title: string;
  category: string;
  zone?: string;
  variantAngle?: AiVariantAngle;
  aspectRatio?: AiAspectRatio;
  referenceVisualCue?: string;
}): string {
  const norm = normalizeText(input.title);
  const zoneClean = normalizeText(input.zone || 'cuenca');
  const genre = resolveEditorialVisualGenre({
    title: input.title,
    category: input.category,
  });

  let scene = 'Andean colonial plazas, tiled roofs, and Tomebamba riverbanks in Cuenca Ecuador';
  if (/(donacion|solidaridad|accion social|ayuda humanitaria|viveres|albergue|damnificad|defensa civil)/.test(norm)) {
    scene = 'Community volunteers organizing boxed humanitarian relief supplies, food parcels, and warm blankets inside a civic solidarity collection center in an Andean city, warm documentary editorial photography style';
  } else if (/(reciclador|reciclaje|desechos|basura|\bemac\b)/.test(norm)) {
    scene = 'Organized municipal recycling sorting center with bundled cardboard and clean reusable materials in a sunlit Andean city facility';
  } else if (/(inundacion|desbordamiento|crecida|\brio\b|lluvias\s+fuertes|aluvion)/.test(norm)) {
    scene = /(cuenca|tomebamba|yanuncay|machangara|tarqui|barranco|parque lineal)/.test(norm)
      ? 'Wide open Cuenca Ecuador river corridor along the shallow boulder-strewn Tomebamba river with broad green grassy linear park riverbanks, weeping willow and eucalyptus trees, paved riverside pedestrian walkways, and bright whitewashed terracotta-roofed El Barranco buildings perched high above the green slope under natural overcast Andean daylight'
      : 'Swollen misty Andean river beside wide green grassy riverbanks and mountain slopes under natural overcast daylight in southern Ecuador';
  } else if (/(tributari|declaracion|impuesto|\bsri\b|obligaciones\s+fiscales)/.test(norm)) {
    scene = 'Symbolic editorial press illustration of balanced ledger papers, clean geometric calendar blocks, and terracotta architectural arches on a warm cream desk representing fiscal compliance';
  } else if (/(ruido|ordenanza|concejo|reforma|sesion\s+cantonal)/.test(norm)) {
    scene = 'Symbolic neoclassical municipal council chamber facade with acoustic wave architectural motif and warm limestone balconies in Cuenca Ecuador';
  } else if (/(resumen|jornada informativa|noticiero|emision informativa|boletin)/.test(norm)) {
    scene = 'Editorial journalism newsroom desk overlooking a misty Andean morning skyline in Cuenca Ecuador, broadcast microphone and warm daylight';
  } else if (/(combustible|gasolin|diesel|gasolinera|estacion de servicio|desabastecimiento|petroleo|glp|tanque|ecopais|extra|super)/.test(norm)) {
    scene = 'Service gas station fuel dispensers and waiting vehicles along an Andean city avenue in Cuenca Ecuador under overcast daylight, clean editorial documentary illustration';
  } else if (/(aplicacion|app\b|smartphone|celular|plataforma digital|software|visor)/.test(norm)) {
    scene = 'Close-up editorial illustration of a hand holding a modern smartphone glowing softly over an evening Andean city silhouette in Cuenca Ecuador, clean modern journalism visual metaphor';
  } else if (/(navidad|naviden|arbol de navidad|iluminacion|luces|pesebre|pase del nino)/.test(norm)) {
    scene = 'Warm festive Andean colonial plaza at dusk with illuminated tree lights and terracotta rooftops in Cuenca Ecuador';
  } else if (/(bus|transporte|estacion|pasajero)/.test(norm)) {
    scene = 'Three-quarter right-side street view of a modern crimson-red (#B81D24) urban city bus of Cuenca Ecuador (bus urbano rojo de Cuenca) standing on four rubber tires inside open visible wheel arches on a real everyday Cuenca dark andesite cobblestone street, with a solid crimson-red front 70% and mid body (no horizontal white stripe across the red midsection), a sharp slanted grey-silver and white diagonal lateral stripe at the rear wheel dividing a solid white rear body panel covering the back 30% quarter, panoramic curved windshield, black-framed windows, front door and two rear right-side passenger doors along yellow curbs (#E0B422), worn terracotta diamond-tile sidewalks, ground-floor local storefronts with blank unlettered facades, concrete utility poles, subtle overhead wires, lush Andean trees, and misty mountain hills under flat overcast daylight (zero tourist-postcard polish, never vintage boxy buses, strictly no yellow, orange, cyan, blue or multicolor buses)';
  } else if (/(centro historico|casco colonial|habitantes|vivienda|urbanismo|despoblamiento)/.test(norm)) {
    scene = 'Quiet cobblestone colonial street with historic balconies and warm evening lamps in Cuenca Ecuador, architectural editorial illustration';
  } else if (/(agua|etapa|alcantarillado|tuberia|reservorio|planta|caudal)/.test(norm)) {
    scene = 'Clean municipal water treatment reservoir and clear mountain river in the Ecuadorian Andes';
  } else if (/(reposteria|matcha|champagne|gastronomia|receta|pastel|comida|restaurante|panaderia|mercado gastron)/.test(norm)) {
    scene = 'Artisanal Ecuadorian pastry dessert table and warm bakery cafe counter without text or logos';
  } else if (/(hospital|salud|iess|medicina|clinica|vacuna|neumonia|respirator|cardiac|enfermedad)/.test(norm)) {
    scene = 'Modern bright public health clinic exterior and medical consultation corridor in the Andes';
  } else if (/(eleccion|electoral|voto|cne|contrapeso|asamblea|democracia)/.test(norm)) {
    scene = 'Symbolic editorial press illustration of a clean ballot box with folded paper ballots beside an abstract regional map of Ecuador on a wooden civic table, warm documentary daylight';
  } else if (/(via|carretera|puente|asfalto|bacheo|movilidad|obra|infraestructura|deslizamiento|derrumbe|cierre vial|molleturo)/.test(norm)) {
    scene = 'Andean mountain highway winding along steep forested slopes with misty clouds in southern Ecuador';
  } else if (/(energia|electric|centrosur|paute|mazar|hidroelectric|luz)/.test(norm)) {
    scene = 'Hydroelectric dam and misty mountain canyon generating clean energy in the Andes';
  } else if (/(tranvia)/.test(norm)) {
    scene = 'Modern red-accented light rail tram (Tranvía de Cuenca) gliding along a stone-paved boulevard with colonial terracotta roofs in Cuenca Ecuador';
  } else if (/(impuesto|sri|economia|negocio|comercio|empleo|banco|mercado|empresa)/.test(norm)) {
    scene = 'Vibrant daytime commercial street, historic balconies, and small businesses in an Andean city center';
  } else if (/(escuela|colegio|universidad|educacion|estudiante|beca)/.test(norm)) {
    scene = 'Warm sunlit university courtyard with brick arches and students walking in the Andes';
  } else if (/(futbol|deporte|estadio|atletismo|torneo|equipo|medalla)/.test(norm)) {
    scene = 'Sunlit Andean municipal sports stadium surrounded by green hills and track lanes';
  } else if (/(cultura|museo|arte|feria|musica|teatro|patrimonio|festival)/.test(norm)) {
    scene = 'Artisan cultural exhibition courtyard with warm terracotta walls and handmade crafts in Cuenca Ecuador';
  } else if (/politica|municipio|alcaldia|prefectura|ordenanza|concejo/.test(norm)) {
    scene = `Symmetric neoclassical civic architecture overlooking a peaceful central square in ${zoneClean}, Ecuador`;
  }

  const angleCue =
    input.variantAngle === 'secondary'
      ? ' Different secondary camera angle: close-up documentary detail shot at street level with crisp overcast Andean daylight documentary contrast, distinct composition from the establishing shot.'
      : input.variantAngle === 'tertiary'
        ? ' Different third camera angle: wide panoramic architectural or landscape perspective showing broader context of the city and region, distinct composition.'
        : '';

  const framingCue =
    input.aspectRatio === '9:16'
      ? 'vertical 9:16 editorial composition with main subject centered in the upper-middle safe zone and uncluttered top/bottom margins'
      : 'wide 16:9 composition';

  const isIllustratedGenre =
    genre === 'conceptual_press' || genre === 'ink_watercolor_editorial';

  if (genre === 'ink_watercolor_editorial') {
    if (/(justicia|tribunal|juzgado|corte|arbitraje|ley|decreto|ordenanza|concejo|asamblea|legislativ|educacion|universidad|colegio|escuela|beca|libro|biblioteca|academia)/.test(norm)) {
      scene = 'Centered minimalist terracotta neoclassical civic facade with two crisp ivory columns and stone steps flanked by small sage-green botanical stems and neat stacks of blank closed and open hardcover books resting on a clean horizon line';
    } else if (/(agua|rio|etapa|ambiente|lluvia|bosque|ecologia|energia|mazar)/.test(norm)) {
      scene = 'Centered minimalist arched stone bridge spanning a calm muted slate-blue river with terracotta embankment accents and delicate sage-green riverside reeds resting on a clean horizon line';
    } else if (/(impuesto|sri|economia|negocio|banco|comercio|empleo|presupuesto|decimo|tarifa)/.test(norm)) {
      scene = 'Centered minimalist brass balance scale resting beside neatly stacked blank ledgers, coins, and a terracotta folder on a clean flat horizon line';
    } else if (/(salud|hospital|clinica|iess|medicina|vacuna)/.test(norm)) {
      scene = 'Centered minimalist cream-and-terracotta community clinic facade with arched doorway flanked by calm sage-green botanical leaves on a clean horizon line';
    } else if (/(tranvia|bus|via|carretera|movilidad|transito)/.test(norm)) {
      scene = 'Centered minimalist vintage streetlamp, neat arched stone curb, and simple terracotta-accented civic tram silhouette resting on a clean flat horizon line';
    } else if (/(radio|programa|periodismo|comunicacion|musica|teatro|cultura|patrimonio|historia)/.test(norm)) {
      scene = 'Centered minimalist terracotta colonial doorway with wooden shutters, warm ochre lantern, and a vintage tabletop radio or acoustic instrument resting beside small potted plants on a clean horizon line';
    } else {
      scene = 'Centered minimalist terracotta-roofed colonial facade with crisp white columns and small botanical stems resting on a clean horizon line';
    }
  }

  if (genre === 'ink_watercolor_editorial') {
    return construirPromptTinta(scene, input.aspectRatio === '9:16');
  }

  const isCuencaContext =
    /\b(cuenca|azuay|tomebamba|yanuncay|machangara|etapa|emov|tranvia|ricaurte|banos|turi|sayausi|sinincay|molleturo|el arenal|feria libre|el vergel)\b/i.test(
      `${norm} ${zoneClean}`
    );
  const moeRoute =
    isCuencaContext && !isIllustratedGenre
      ? routeCuencaVisualExperts({ title: input.title, category: input.category, zone: input.zone })
      : null;
  const selectedDna = !moeRoute
    ? ''
    : moeRoute.domain === 'cuenca_rios'
      ? CUENCA_RIOS_VISUAL_DNA
      : moeRoute.domain === 'cuenca_transit' && !/\btranvia\b/.test(norm)
        ? CUENCA_VISUAL_DNA
        : CUENCA_URBAN_VISUAL_DNA;
  const cuencaDnaCue = selectedDna ? ` Local setting: ${selectedDna}.` : '';
  const moeCue = moeRoute ? ` ${moeRoute.promptMicroDirective}.` : '';

  const refCue =
    input.referenceVisualCue?.trim() && !isIllustratedGenre
      ? ` Grounded in Cuenca local architectural context (${input.referenceVisualCue.trim()}).`
      : '';

  const finishCue = !isIllustratedGenre
    ? ', natural 35mm documentary press texture, matte authentic materials, zero glossy plastic 3D rendering'
    : '';

  return `${scene}.${cuencaDnaCue}${moeCue}${refCue}${angleCue} ${GENRE_STYLE_DIRECTIVE[genre]}${finishCue}, natural lighting, no dark blue or teal-petrol color cast, ${framingCue}, strictly no text, no letters, no numbers, no logos, no watermarks, no recognizable political faces.`;
}

async function handleCloudflareImageError(
  cooldownKeys: string[],
  status: number,
  errBody: string,
  attempt: number
): Promise<'retry' | 'abort'> {
  if (status === 401 || status === 402 || status === 403) {
    for (const key of cooldownKeys) {
      markImageProviderCooldown(key, 60 * 60 * 1000, `http-${status}`);
    }
    return 'abort';
  }
  if (status === 429 && /10,?000 neurons|daily free allocation|quota/i.test(errBody)) {
    for (const key of cooldownKeys) {
      markImageProviderCooldown(key, 30 * 60 * 1000, 'daily-neurons-429');
    }
    return 'abort';
  }
  if (status === 400 || status === 404 || status === 422) {
    markImageProviderCooldown(cooldownKeys[0]!, 60 * 60 * 1000, `http-${status}`);
    return 'abort';
  }
  if ((status === 429 || status >= 500) && attempt < 2) {
    await new Promise((r) => setTimeout(r, 1500));
    return 'retry';
  }
  return 'abort';
}

async function extractCloudflareImageBuffer(res: Response): Promise<Buffer | null> {
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (contentType.startsWith('image/')) {
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.byteLength > 0 ? buf : null;
  }
  const json = (await res.json()) as { success?: boolean; result?: { image?: string } };
  const b64 = json.result?.image;
  return b64 ? Buffer.from(b64, 'base64') : null;
}

export type CloudflareFlux2Model =
  | '@cf/black-forest-labs/flux-2-klein-9b'
  | '@cf/black-forest-labs/flux-2-klein-4b';

const DEFAULT_CF_FLUX2_9B_DAILY_MAX = 3;

function toEcuadorDateStr(date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Guayaquil',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

export function getFlux29bDailyMax(): number {
  const raw = process.env.CF_FLUX2_9B_DAILY_MAX?.trim();
  if (!raw) return DEFAULT_CF_FLUX2_9B_DAILY_MAX;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return DEFAULT_CF_FLUX2_9B_DAILY_MAX;
  return Math.max(0, Math.min(10, parsed));
}

export function resolveCloudflareFlux2Model(input: {
  tier?: 'standard' | 'featured';
  variantAngle?: AiVariantAngle;
  usedToday: number;
  dailyMax: number;
}): CloudflareFlux2Model {
  if (
    input.tier === 'featured' &&
    (input.variantAngle ?? 'primary') === 'primary' &&
    input.usedToday < input.dailyMax
  ) {
    return '@cf/black-forest-labs/flux-2-klein-9b';
  }
  return '@cf/black-forest-labs/flux-2-klein-4b';
}

function getFlux29bBudgetPath(repoRoot?: string): string {
  return resolve(repoRoot || process.cwd(), 'apps/pipeline/out/cache/cf-flux9b-budget.json');
}

export function loadFlux29bUsedToday(
  repoRoot?: string,
  dateStr = toEcuadorDateStr()
): number {
  try {
    const budgetPath = getFlux29bBudgetPath(repoRoot);
    if (!existsSync(budgetPath)) return 0;
    const parsed = JSON.parse(readFileSync(budgetPath, 'utf-8')) as Record<string, unknown>;
    const count = parsed?.[dateStr];
    return typeof count === 'number' && Number.isFinite(count) ? Math.max(0, count) : 0;
  } catch {
    return 0;
  }
}

export function recordFlux29bUse(
  repoRoot?: string,
  dateStr = toEcuadorDateStr()
): number {
  const budgetPath = getFlux29bBudgetPath(repoRoot);
  const nextCount = loadFlux29bUsedToday(repoRoot, dateStr) + 1;
  try {
    const dir = dirname(budgetPath);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    writeFileSync(budgetPath, JSON.stringify({ [dateStr]: nextCount }, null, 2), 'utf-8');
  } catch {
    // Non-fatal cache write failure
  }
  return nextCount;
}

export async function tryCustomCloudLoraApi(
  prompt: string,
  aspectRatio: AiAspectRatio = '16:9',
  isCuencaContext = true,
  moeRoute?: CuencaMoeRoutingResult
): Promise<Buffer | null> {
  const apiUrl = process.env.CUSTOM_LORA_API_URL?.trim();
  if (!apiUrl || isImageProviderCooled('custom-cloud-lora')) return null;

  const apiKey = process.env.CUSTOM_LORA_API_KEY?.trim();
  const trigger = process.env.CUSTOM_LORA_TRIGGER?.trim() || moeRoute?.trigger || 'cuencavibes';
  const width = aspectRatio === '9:16' ? 576 : 1024;
  const height = aspectRatio === '9:16' ? 1024 : 576;

  let finalPrompt = String(prompt || '').trim();
  if (isCuencaContext && trigger && !finalPrompt.toLowerCase().includes(trigger.toLowerCase())) {
    finalPrompt = `${trigger}, ${finalPrompt}`;
  }

  try {
    const res = await fetch(apiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({
        prompt: finalPrompt.slice(0, 1150),
        width,
        height,
        steps: 4,
        guidance_scale: 1.0,
        ...(moeRoute
          ? {
              routing_domain: moeRoute.domain,
              experts: moeRoute.experts,
            }
          : {}),
      }),
      signal: AbortSignal.timeout(45000),
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      console.warn(`[AiImage] Custom Cloud LoRA HTTP ${res.status}: ${errBody.slice(0, 180)}`);
      if (res.status === 401 || res.status === 402 || res.status === 403) {
        markImageProviderCooldown('custom-cloud-lora', 3600 * 1000, `http-${res.status}`);
      } else if (res.status === 429 || res.status >= 500) {
        markImageProviderCooldown('custom-cloud-lora', 600 * 1000, `http-${res.status}`);
      }
      return null;
    }

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (contentType.startsWith('image/')) {
      return Buffer.from(await res.arrayBuffer());
    }

    const json = (await res.json().catch(() => null)) as {
      image_base64?: string;
      image?: string;
      data?: string;
    } | null;
    const rawB64 = json?.image_base64 || json?.image || json?.data;
    if (!rawB64 || typeof rawB64 !== 'string') return null;
    const stripped = rawB64.replace(/^data:image\/[a-z0-9.+-]+;base64,/i, '').trim();
    return stripped ? Buffer.from(stripped, 'base64') : null;
  } catch (err) {
    console.warn(`[AiImage] Custom Cloud LoRA error: ${err instanceof Error ? err.message : String(err)}`);
    markImageProviderCooldown('custom-cloud-lora', 300 * 1000, 'network-error');
    return null;
  }
}

async function tryCloudflareFlux2Reference(
  prompt: string,
  referenceImagePaths: string | string[],
  aspectRatio: AiAspectRatio = '16:9',
  relightToDaytime = false,
  model: CloudflareFlux2Model = '@cf/black-forest-labs/flux-2-klein-4b',
  gpsGrounded = false,
  tinta = false
): Promise<Buffer | null> {
  const is9b = model === '@cf/black-forest-labs/flux-2-klein-9b';
  const cooldownKeys = is9b
    ? ['cloudflare-flux-2-9b']
    : ['cloudflare-flux-2', 'cloudflare-flux'];
  if (isImageProviderCooled(cooldownKeys[0]!)) return null;

  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
  const apiToken = process.env.CLOUDFLARE_API_TOKEN?.trim();
  const rawPaths = Array.isArray(referenceImagePaths)
    ? referenceImagePaths
    : [referenceImagePaths];
  const validPaths = Array.from(
    new Set(rawPaths.map((p) => String(p || '').trim()).filter((p) => p && existsSync(p)))
  ).slice(0, tinta ? 1 : 2);
  if (!accountId || !apiToken || validPaths.length === 0) return null;

  const refJpegs: Buffer[] = [];
  const refWidth = aspectRatio === '9:16' ? 288 : 512;
  const refHeight = aspectRatio === '9:16' ? 512 : 288;
  for (const refPath of validPaths) {
    try {
      const rawRef = readFileSync(refPath);
      // Keep each input_image within a single 512px tile while preserving aspect framing
      const buf = await sharp(rawRef)
        .resize(refWidth, refHeight, { fit: 'cover', position: 'centre' })
        .jpeg({ quality: 84 })
        .toBuffer();
      refJpegs.push(buf);
    } catch {
      // Skip unreadable ref and continue if another ref exists
    }
  }
  if (refJpegs.length === 0) return null;

  const outWidth = aspectRatio === '9:16' ? 576 : 1024;
  const outHeight = aspectRatio === '9:16' ? 1024 : 576;
  let refPrompt: string;
  if (tinta) {
    refPrompt = promptTintaDesdeBanco(prompt);
  } else if (refJpegs.length >= 2) {
    refPrompt = relightToDaytime
      ? `Using the bright natural overcast Andean daylight, everyday Cuenca Ecuador street textures, and unpolished urban setting of image 2, relight and adapt the Cuenca scene from image 1 into full daytime — completely remove night darkness while keeping real Cuenca street grit: ${prompt}`.slice(
          0,
          1150
        )
      : gpsGrounded
        ? `Preserve approximately 85% of the exact real-world Cuenca Ecuador street layout, weathered buildings, sidewalks, yellow curbs (#E0B422), utility poles, and overcast highland sky from image 1 (plus matching urban palette from image 2 if present), editing only the focal journalistic action cleanly while stripping any logos or garbled bus-side text: ${prompt}`.slice(
            0,
            1150
          )
        : `Using the real everyday Cuenca Ecuador street architecture, weathered storefronts with blank unlettered facades, pavement, yellow curbs (#E0B422), utility poles, overcast flat highland daylight, and natural color palette of image 2, place the authentic subject and vehicle details from image 1 (preserving its solid crimson-red #B81D24 front 70% body, slanted grey diagonal cut at the rear wheel, and solid white rear 30% quarter panel livery (no horizontal mid-body stripe) if transit appears, while strictly stripping all text, logos, route numbers, and decals from image 1 and shooting from a fresh three-quarter front-right camera angle without copying image 1's rear pose) into an unpolished street-level documentary press photograph (do not copy either frame verbatim): ${prompt}`.slice(
            0,
            1150
          );
  } else {
    refPrompt = relightToDaytime
      ? `Using the Cuenca street layout and architectural geometry of image 1, transform the scene into bright natural daytime midday sunlight and overcast Andean daylight under a cloudy highland sky — completely remove night darkness while keeping unpolished everyday Cuenca textures (${CUENCA_VISUAL_DNA}): ${prompt}`.slice(
          0,
          1150
        )
      : gpsGrounded
        ? `Preserve approximately 85% of the exact real-world Cuenca Ecuador street layout, weathered buildings, sidewalks, yellow curbs (#E0B422), and overcast highland sky from image 1, modifying only the news subject cleanly while stripping any logos or text: ${prompt}`.slice(
            0,
            1150
          )
        : `Using the real everyday Cuenca Ecuador streetscape, authentic local textures, overcast highland daylight, and architectural proportions of image 1 (without copying its frame verbatim), create an unpolished street-level documentary press photograph: ${prompt}`.slice(
            0,
            1150
          );
  }

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const form = new FormData();
      form.append('prompt', refPrompt);
      form.append('width', String(outWidth));
      form.append('height', String(outHeight));
      refJpegs.forEach((jpegBuf, idx) => {
        form.append(
          `input_image_${idx}`,
          new Blob([new Uint8Array(jpegBuf)], { type: 'image/jpeg' }),
          `cuenca-ref-${idx}.jpg`
        );
      });

      const res = await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(
          accountId
        )}/ai/run/${model}`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiToken}`,
          },
          signal: AbortSignal.timeout(45000),
          body: form,
        }
      );

      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        console.warn(
          `[AiImage] Cloudflare ${is9b ? 'FLUX.2 9B' : 'FLUX.2 4B'} ref error ${res.status} (intento ${attempt}): ${errBody.slice(0, 180)}`
        );
        const decision = await handleCloudflareImageError(
          cooldownKeys,
          res.status,
          errBody,
          attempt
        );
        if (decision === 'retry') continue;
        return null;
      }

      const buf = await extractCloudflareImageBuffer(res);
      if (buf) return buf;
      return null;
    } catch {
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 1500));
        continue;
      }
      return null;
    }
  }
  return null;
}

async function tryCloudflareFlux(
  prompt: string,
  _aspectRatio: AiAspectRatio = '16:9'
): Promise<Buffer | null> {
  if (isImageProviderCooled('cloudflare-flux')) return null;
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
  const apiToken = process.env.CLOUDFLARE_API_TOKEN?.trim();
  if (!accountId || !apiToken) return null;

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const res = await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(
          accountId
        )}/ai/run/@cf/black-forest-labs/flux-1-schnell`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiToken}`,
            'Content-Type': 'application/json',
          },
          signal: AbortSignal.timeout(24000),
          body: JSON.stringify({
            prompt: compactPromptForFastDiffusion(prompt).slice(0, 1950).trim(),
            steps: 4,
          }),
        }
      );
      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        console.warn(`[AiImage] Cloudflare error ${res.status} (intento ${attempt}): ${errBody.slice(0, 180)}`);
        const decision = await handleCloudflareImageError(
          ['cloudflare-flux'],
          res.status,
          errBody,
          attempt
        );
        if (decision === 'retry') continue;
        return null;
      }
      const buf = await extractCloudflareImageBuffer(res);
      if (buf) return buf;
      return null;
    } catch {
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 1500));
        continue;
      }
      return null;
    }
  }
  return null;
}

/**
 * Compacts long multi-directive prompts into concise positive-only phrasing for 4-step fast
 * diffusion models (`flux/schnell`, `z-image/turbo`) that hallucinate garbled text or objects
 * when fed verbose duplicated DNA clauses and negative triggers (`no text`, `no horizontal...`).
 */
export function compactPromptForFastDiffusion(prompt: string): string {
  let cleaned = prompt
    .replace(/\s*strictly no text[\s\S]*$/i, '')
    .replace(/\(\s*#[0-9a-f]{3,8}\s*\)/gi, '')
    .replace(/#[0-9a-f]{3,8}\b/gi, '')
    .replace(/\b\d{1,3}%\s*/g, '')
    .replace(/Sparse MoE expert cuenca_\w+(?:\s*\([^)]*\))?:\s*/gi, '')
    .replace(/\bLocal setting:\s*/gi, '')
    .replace(/\bArchitectural setting note:\s*/gi, '')
    .replace(/\(\s*no horizontal[^)]*\)/gi, '')
    .replace(/\(\s*zero tourist-postcard polish[^)]*\)/gi, '')
    .replace(/,?\s*strictly no dark blue[^,.]*/gi, '')
    .replace(/,?\s*strictly no yellow[^,.()]*/gi, '')
    .replace(/,?\s*no dark blue or teal-petrol (?:color )?cast/gi, '')
    .replace(/,?\s*no orange sunset tint/gi, '')
    .replace(/,?\s*no horizontal[^,.]*/gi, '')
    .replace(/,?\s*never vintage boxy buses/gi, '')
    .replace(/,?\s*zero glossy plastic 3D rendering/gi, '')
    .replace(/,?\s*zero tourist-postcard polish/gi, '')
    .replace(/,?\s*zero European fairy-tale restoration/gi, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+,/g, ',')
    .replace(/,\s*,+/g, ',')
    .trim();

  const rawSentences = cleaned
    .split(/[.!?]+\s+/)
    .map((s) => s.trim().replace(/[.,;:]+$/, ''))
    .filter((s) => s.length >= 12);

  const kept: string[] = [];
  const seenPrefixes = new Set<string>();
  let totalLen = 0;
  for (const s of rawSentences) {
    const key = s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').slice(0, 36);
    if (seenPrefixes.has(key)) continue;
    if (kept.length > 0 && totalLen + s.length + 2 > 460) break;
    kept.push(s);
    seenPrefixes.add(key);
    totalLen += s.length + 2;
  }

  let out = kept.join('. ').trim();
  if (!out) out = cleaned.slice(0, 440).trim();
  if (out.length > 460) out = out.slice(0, 460).replace(/\s+\S*$/, '').trim();
  if (!/pen-and-ink/i.test(out) && /\b(?:bus|buses|tram|tranvia|vehicle)\b/i.test(out) && !/\bblank\b/i.test(out)) {
    out = `${out}, blank clean painted surfaces, crisp documentary photojournalism`;
  }
  return out;
}

async function tryHuggingFaceFlux(
  prompt: string,
  aspectRatio: AiAspectRatio = '16:9'
): Promise<Buffer | null> {
  if (isImageProviderCooled('huggingface-flux')) return null;
  const token = process.env.HF_TOKEN?.trim();
  if (!token) return null;

  const compactPrompt = compactPromptForFastDiffusion(prompt);
  const hfImageSize = aspectRatio === '9:16' ? 'portrait_16_9' : 'landscape_16_9';
  const endpoints = [
    {
      name: 'fal-ai/flux/schnell',
      url: 'https://router.huggingface.co/fal-ai/fal-ai/flux/schnell',
      body: { prompt: compactPrompt, image_size: hfImageSize, num_inference_steps: 4 },
    },
    {
      name: 'fal-ai/z-image/turbo',
      url: 'https://router.huggingface.co/fal-ai/fal-ai/z-image/turbo',
      body: { prompt: compactPrompt, image_size: hfImageSize },
    },
  ] as const;

  for (const endpoint of endpoints) {
    try {
      const res = await fetch(endpoint.url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json, image/png, image/jpeg',
        },
        signal: AbortSignal.timeout(25000),
        body: JSON.stringify(endpoint.body),
      });
      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        console.warn(
          `[AiImage] HF Router (${endpoint.name}) error ${res.status}: ${errBody.slice(0, 160)}`
        );
        if (res.status === 401 || res.status === 402) {
          markImageProviderCooldown('huggingface-flux', 60 * 60 * 1000, `http-${res.status}`);
          return null;
        }
        if (res.status === 429) {
          markImageProviderCooldown('huggingface-flux', 10 * 60 * 1000, 'rate-limit-429');
          return null;
        }
        continue;
      }

      const mime = res.headers.get('content-type')?.toLowerCase() || '';
      if (mime.startsWith('image/') && !mime.includes('svg')) {
        return Buffer.from(await res.arrayBuffer());
      }
      const data = (await res.json()) as { images?: Array<{ url?: string }> };
      const imageUrl = data.images?.[0]?.url;
      if (typeof imageUrl === 'string' && imageUrl.startsWith('http')) {
        const imgRes = await fetch(imageUrl, { signal: AbortSignal.timeout(20000) });
        if (!imgRes.ok) {
          console.warn(
            `[AiImage] HF Router (${endpoint.name}) descarga imagen error ${imgRes.status}`
          );
          continue;
        }
        const imgMime = imgRes.headers.get('content-type')?.toLowerCase() || '';
        if (imgMime.startsWith('image/') && !imgMime.includes('svg')) {
          return Buffer.from(await imgRes.arrayBuffer());
        }
      }
    } catch (err) {
      console.warn(
        `[AiImage] HF Router (${endpoint.name}) fallo: ${(err as Error).message || String(err)}`
      );
    }
  }

  return null;
}

async function tryPollinationsAuthenticated(
  prompt: string,
  slug: string,
  variantAngle: AiVariantAngle = 'primary',
  aspectRatio: AiAspectRatio = '16:9'
): Promise<Buffer | null> {
  const key = process.env.POLLINATIONS_API_KEY?.trim();
  if (!key) return null;

  const seed = createHash('md5').update(`${slug}:${variantAngle}`).digest().readUInt32BE(0) % 1000000;
  const dims = aspectRatio === '9:16' ? 'width=768&height=1344' : 'width=1200&height=675';
  const url =
    `https://gen.pollinations.ai/image/${encodeURIComponent(prompt)}` +
    `?${dims}&model=flux&nologo=true&seed=${seed}`;

  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(24000),
      headers: {
        Authorization: `Bearer ${key}`,
        'User-Agent': BOT_USER_AGENT,
        Accept: 'image/*',
      },
    });
    if (!res.ok) return null;
    const mime = res.headers.get('content-type')?.toLowerCase() || '';
    if (!mime.startsWith('image/') || mime.includes('svg')) return null;
    return Buffer.from(await res.arrayBuffer());
  } catch {
    return null;
  }
}

async function tryGeminiImageGeneration(prompt: string): Promise<Buffer | null> {
  if (process.env.ENABLE_GEMINI_IMAGE !== 'true') return null;
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;

  const model = (process.env.GEMINI_IMAGE_MODEL || 'gemini-2.5-flash-image').trim();
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(22000),
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { responseModalities: ['IMAGE'] },
      }),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      candidates?: Array<{
        content?: { parts?: Array<{ inlineData?: { mimeType?: string; data?: string } }> };
      }>;
    };
    const imgPart = json.candidates?.[0]?.content?.parts?.find((p) => Boolean(p.inlineData?.data));
    if (!imgPart?.inlineData?.data) return null;
    return Buffer.from(imgPart.inlineData.data, 'base64');
  } catch {
    return null;
  }
}

export async function generateShortEditorialPromptText(
  userMsg: string,
  temperature: number,
  maxTokens = 160
): Promise<string | null> {
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  if (geminiKey) {
    const geminiModels = Array.from(
      new Set([(process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim(), 'gemini-3.1-flash-lite'])
    );
    for (const model of geminiModels) {
      try {
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
            model
          )}:generateContent?key=${encodeURIComponent(geminiKey)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: AbortSignal.timeout(6500),
            body: JSON.stringify({
              contents: [{ role: 'user', parts: [{ text: userMsg }] }],
              generationConfig: { temperature, maxOutputTokens: maxTokens },
            }),
          }
        );
        if (res.ok) {
          const json = (await res.json()) as {
            candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
          };
          const text = json.candidates?.[0]?.content?.parts?.[0]?.text
            ?.replace(/^\s*<think>[\s\S]*?<\/think>\s*/i, '')
            .replace(/\s+/g, ' ')
            .trim();
          if (text && text.length >= 25) return text;
        } else if (res.status === 404) {
          continue;
        }
      } catch {
        // Continuar al siguiente modelo o respaldo
      }
    }
  }

  const openAiFallbacks: Array<{
    url: string;
    key: string;
    model: string;
    extraHeaders?: Record<string, string>;
  }> = [];
  if (process.env.GROQ_API_KEY?.trim()) {
    const groqKey = process.env.GROQ_API_KEY.trim();
    const groqModels = Array.from(
      new Set([process.env.GROQ_MODEL?.trim() || 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b'])
    );
    for (const model of groqModels) {
      openAiFallbacks.push({
        url: 'https://api.groq.com/openai/v1/chat/completions',
        key: groqKey,
        model,
      });
    }
  }
  if (process.env.NVIDIA_API_KEY?.trim()) {
    openAiFallbacks.push({
      url: 'https://integrate.api.nvidia.com/v1/chat/completions',
      key: process.env.NVIDIA_API_KEY.trim(),
      model: process.env.NVIDIA_MODEL?.trim() || 'qwen/qwen4-35b-a3b',
    });
  }
  if (process.env.OPENROUTER_API_KEY?.trim()) {
    openAiFallbacks.push({
      url: 'https://openrouter.ai/api/v1/chat/completions',
      key: process.env.OPENROUTER_API_KEY.trim(),
      model: process.env.OPENROUTER_MODEL?.trim() || 'openrouter/free',
      extraHeaders: {
        'HTTP-Referer': process.env.SITE_URL || 'https://cholofino.com',
        'X-Title': 'Cholofino Noticias',
      },
    });
  }
  if (process.env.CEREBRAS_API_KEY?.trim()) {
    openAiFallbacks.push({
      url: 'https://api.cerebras.ai/v1/chat/completions',
      key: process.env.CEREBRAS_API_KEY.trim(),
      model: process.env.CEREBRAS_MODEL?.trim() || 'qwen-3.8-27b',
    });
  }
  if (process.env.MISTRAL_API_KEY?.trim()) {
    openAiFallbacks.push({
      url: 'https://api.mistral.ai/v1/chat/completions',
      key: process.env.MISTRAL_API_KEY.trim(),
      model: process.env.MISTRAL_MODEL?.trim() || 'mistral-small-latest',
    });
  }
  if (process.env.DEEPSEEK_API_KEY?.trim()) {
    const base = (process.env.DEEPSEEK_BASE_URL?.trim() || 'https://api.deepseek.com/v1').replace(
      /\/$/,
      ''
    );
    openAiFallbacks.push({
      url: `${base}/chat/completions`,
      key: process.env.DEEPSEEK_API_KEY.trim(),
      model: process.env.DEEPSEEK_MODEL?.trim() || 'deepseek-flash',
    });
  }
  if (process.env.HF_TOKEN?.trim()) {
    openAiFallbacks.push({
      url: 'https://router.huggingface.co/v1/chat/completions',
      key: process.env.HF_TOKEN.trim(),
      model: process.env.HF_LLM_MODEL?.trim() || 'Qwen/Qwen2.5-72B-Instruct',
    });
  }

  for (const fb of openAiFallbacks) {
    try {
      const res = await fetch(fb.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${fb.key}`,
          ...fb.extraHeaders,
        },
        signal: AbortSignal.timeout(6500),
        body: JSON.stringify({
          model: fb.model,
          messages: [{ role: 'user', content: userMsg }],
          temperature,
          max_tokens: maxTokens,
        }),
      });
      if (res.ok) {
        const json = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const text = json.choices?.[0]?.message?.content
          ?.replace(/^\s*<think>[\s\S]*?<\/think>\s*/i, '')
          .replace(/\s+/g, ' ')
          .trim();
        if (text && text.length >= 25) return text;
      }
    } catch {
      // Continuar al siguiente respaldo
    }
  }

  return null;
}

async function buildDynamicEditorialPrompt(input: {
  title: string;
  summary?: string;
  category: string;
  zone?: string;
  locationLabel?: string;
  variantAngle?: AiVariantAngle;
  aspectRatio?: AiAspectRatio;
  referenceVisualCue?: string;
}): Promise<string> {
  const genre = resolveEditorialVisualGenre({
    title: input.title,
    summary: input.summary,
    category: input.category,
  });
  if (genre === 'ink_watercolor_editorial') {
    const escena = await generateShortEditorialPromptText(
      encargoEscenaTinta({
        title: input.title,
        summary: input.summary,
        zone: input.locationLabel || input.zone,
        variante: input.variantAngle,
        banco: input.referenceVisualCue,
      }),
      0.6
    );
    return escena && escenaSirveParaTinta(escena)
      ? construirPromptTinta(escena, input.aspectRatio === '9:16')
      : buildEditorialPrompt(input);
  }

  const framingNote =
    input.aspectRatio === '9:16'
      ? 'Vertical 9:16 mobile editorial framing, subject centered in the upper-middle band, keeping top 15% and bottom 38% calm and uncluttered for headlines and captions.'
      : 'Strong balanced editorial 16:9 establishing composition.';
  const angleCue =
    input.variantAngle === 'secondary'
      ? `Close-up documentary detail composition from street level, distinct from wide shot. ${framingNote}`
      : input.variantAngle === 'tertiary'
        ? `Wide atmospheric landscape architectural perspective showing surrounding Cuenca/Andean hills. ${framingNote}`
        : framingNote;

  const normCtx = normalizeText(`${input.title} ${input.summary || ''} ${input.locationLabel || ''} ${input.zone || ''}`);
  const isCuencaContext =
    /\b(cuenca|azuay|tomebamba|yanuncay|machangara|etapa|emov|tranvia|ricaurte|banos|turi|sayausi|sinincay|molleturo|el arenal|feria libre|el vergel)\b/.test(
      normCtx
    );
  const moeRoute =
    isCuencaContext && genre !== 'conceptual_press'
      ? routeCuencaVisualExperts({
          title: input.title,
          summary: input.summary,
          category: input.category,
          zone: input.zone,
          locationLabel: input.locationLabel,
        })
      : null;
  const isCuencaBusStory = Boolean(moeRoute?.trigger.includes('cuencabus'));
  const isCuencaRioStory = moeRoute?.domain === 'cuenca_rios';
  const domainDna = isCuencaRioStory
    ? CUENCA_RIOS_VISUAL_DNA
    : isCuencaBusStory
      ? CUENCA_VISUAL_DNA
      : CUENCA_URBAN_VISUAL_DNA;
  const refCueLine =
    input.referenceVisualCue?.trim() && genre !== 'conceptual_press'
      ? `\nLocal Cuenca visual reference: ${input.referenceVisualCue.trim()}`
      : '';
  const dnaRuleLine =
    isCuencaContext && genre !== 'conceptual_press'
      ? `\nLocal Cuenca Street DNA (preserve strictly, zero Tuscan orange/gold glow): ${domainDna}`
      : '';

  const userMsg = `Headline: ${input.title}
Summary: ${(input.summary || '').slice(0, 260)}
Sector/Zone: ${input.locationLabel || input.zone || 'Cuenca, Azuay, Ecuador'}
Category: ${input.category}
Visual genre: ${genre}
Art direction: ${GENRE_STYLE_DIRECTIVE[genre]}
Camera framing: ${angleCue}${refCueLine}${dnaRuleLine}

Write a 40-60 word English image generation prompt matching that art direction (${
    isCuencaRioStory
      ? 'wide open green grassy linear park riverbanks along the shallow boulder-strewn Tomebamba and Yanuncay rivers, weeping willows and eucalyptus trees, paved riverside pedestrian path, bright whitewashed terracotta-roofed El Barranco buildings high above the green slope under overcast Andean daylight'
      : isCuencaBusStory
        ? 'three-quarter right-side view of a crimson-red #B81D24 Cuenca urban city bus standing on four rubber tires inside open visible wheel arches, solid red front 70% body, sharp slanted grey diagonal cut at the rear wheel, solid white rear 30% quarter panel, three black-framed right-side passenger doors along yellow curbs #E0B422 and utility poles under overcast Andean daylight'
        : 'unpolished everyday Cuenca street realism with weathered storefronts with blank unlettered facades, utility poles, subtle overhead wires, overcast Andean daylight, zero tourist-postcard polish, no dark blue or teal-petrol cast, no orange sunset tint'
  }) that specifically represents this news topic without generic European/US streets. Output ONLY the prompt text.`;

  const dynamicText = await generateShortEditorialPromptText(userMsg, 0.45);
  if (dynamicText) {
    const inlineCue =
      input.referenceVisualCue?.trim() && genre !== 'conceptual_press'
        ? ` Architectural setting note: ${input.referenceVisualCue.trim()}.`
        : '';
    const inlineDna =
      isCuencaContext && genre !== 'conceptual_press'
        ? isCuencaRioStory
          ? ' Natural overcast Andean daylight under cloudy highland sky, wide open green grassy Tomebamba linear park riverbanks, weeping willow and eucalyptus trees, shallow boulder-strewn riverbed, paved pedestrian path, whitewashed El Barranco colonial houses high above the slope.'
          : isCuencaBusStory
            ? ' Natural overcast Andean daylight under cloudy highland sky, unpolished everyday working Cuenca street with concrete utility poles, dark andesite cobblestone or worn asphalt with yellow curbs (#E0B422), crimson-red (#B81D24) urban bus standing on four rubber tires inside open visible wheel arches with solid red front 70%, sharp slanted grey diagonal cut at rear wheel, solid white rear 30% quarter panel, and three black-framed right-side passenger doors.'
            : ' Natural overcast Andean daylight under cloudy highland sky, unpolished everyday working Cuenca street with ground-floor storefronts with blank unlettered facades, concrete utility poles, subtle overhead wires, dark andesite cobblestone or worn asphalt with yellow curbs (#E0B422) and terracotta sidewalks.'
        : '';
    const moeDirective = moeRoute ? ` ${moeRoute.promptMicroDirective}.` : '';
    return `${dynamicText.slice(0, 320)}.${inlineCue}${inlineDna}${moeDirective} ${GENRE_STYLE_DIRECTIVE[genre]}, natural 35mm documentary press texture, matte authentic materials, zero glossy plastic 3D rendering, strictly no dark blue or teal-petrol tint, no orange sunset tint, strictly no text, no letters, no numbers, no signs, no logos, no watermarks, no recognizable faces.`;
  }

  return buildEditorialPrompt(input);
}

/**
 * Generates an on-demand 1200x675 WebP editorial AI illustration using configured
 * watermark-free providers, protected by hard-news guardrails, dHash dedup, and Gemini Vision QA.
 */
export async function generateAiEditorialImage(input: {
  outPath: string;
  slug: string;
  title: string;
  summary?: string;
  category: string;
  zone?: string;
  locationLabel?: string;
  sourceName: string;
  repoRoot?: string;
  existingDHashes?: Iterable<string>;
  variantAngle?: AiVariantAngle;
  aspectRatio?: AiAspectRatio;
  relaxedQa?: boolean;
  referenceImagePath?: string;
  referenceImagePaths?: string[];
  referenceVisualCue?: string;
  relightToDaytime?: boolean;
  gpsGrounded?: boolean;
  /** La foto del banco muestra el lugar o el tema de la nota (no una calle cualquiera). */
  referenceEsDelTema?: boolean;
  tier?: 'standard' | 'featured';
}): Promise<AiEditorialImageResult> {
  if (isHardNewsSensitiveForAi(input.title, input.category, input.summary || '')) {
    console.log('[AiImage] Omitiendo generación IA por política editorial (noticia sensible)');
    return { ok: false };
  }

  if (!hasConfiguredAiImageProvider()) {
    return { ok: false };
  }

  const genre = resolveEditorialVisualGenre({
    title: input.title,
    summary: input.summary,
    category: input.category,
  });
  const refPathCandidates = Array.from(
    new Set(
      [...(input.referenceImagePaths || []), input.referenceImagePath]
        .map((p) => String(p || '').trim())
        .filter((p) => p && existsSync(p))
    )
  ).slice(0, 2);
  const esTinta = genre === 'ink_watercolor_editorial';
  // En tinta, la foto del banco solo sirve si muestra el lugar o el tema de la nota.
  const canUseFlux2Ref =
    refPathCandidates.length > 0 &&
    genre !== 'conceptual_press' &&
    (!esTinta || Boolean(input.referenceEsDelTema));
  const normZoneTitle = normalizeText(`${input.title} ${input.summary || ''} ${input.locationLabel || ''} ${input.zone || ''}`);
  const isCuencaStory =
    /\b(cuenca|azuay|tomebamba|yanuncay|machangara|etapa|emov|tranvia|ricaurte|banos|turi|sayausi|sinincay|molleturo|el arenal|feria libre|el vergel)\b/.test(
      normZoneTitle
    );
  // Bloque 2.1: desconectada de producción por defecto; solo se activa con ENABLE_CUSTOM_LORA_PROD=true.
  const canUseCustomLora =
    isCustomLoraEnabledInProduction() &&
    isCuencaStory &&
    genre !== 'conceptual_press' &&
    !esTinta;
  const moeRoute =
    isCuencaStory && genre !== 'conceptual_press' && !esTinta
      ? routeCuencaVisualExperts({
          title: input.title,
          summary: input.summary,
          category: input.category,
          zone: input.zone,
          locationLabel: input.locationLabel,
        })
      : undefined;

  const aspectRatio: AiAspectRatio = input.aspectRatio || '16:9';
  const baseDynamicPrompt = await buildDynamicEditorialPrompt({
    title: input.title,
    summary: input.summary,
    category: input.category,
    zone: input.zone,
    locationLabel: input.locationLabel,
    variantAngle: input.variantAngle,
    aspectRatio,
    referenceVisualCue: canUseFlux2Ref || !esTinta ? input.referenceVisualCue : undefined,
  });

  const retryPrompt = `${buildEditorialPrompt({
    title: input.title,
    category: input.category,
    zone: input.zone,
    variantAngle: input.variantAngle === 'primary' ? 'secondary' : 'tertiary',
    aspectRatio,
    referenceVisualCue: input.referenceVisualCue,
  })}${esTinta ? '' : ' Strictly zero text, zero signs, zero price boards, zero numbers, zero letters.'}`;

  const promptPasses = input.relaxedQa ? [baseDynamicPrompt] : [baseDynamicPrompt, retryPrompt];
  let skipFlux2OnRetry = false;

  for (let passIdx = 0; passIdx < promptPasses.length; passIdx += 1) {
    const prompt = promptPasses[passIdx]!;
    const angleSeed =
      passIdx === 0
        ? input.variantAngle
        : ((input.variantAngle === 'primary' ? 'secondary' : 'tertiary') as AiVariantAngle);

    const flux2Model = canUseFlux2Ref
      ? resolveCloudflareFlux2Model({
          tier: input.tier,
          variantAngle: angleSeed,
          usedToday: loadFlux29bUsedToday(input.repoRoot),
          dailyMax: getFlux29bDailyMax(),
        })
      : '@cf/black-forest-labs/flux-2-klein-4b';
    const try9bFirst =
      canUseFlux2Ref && !skipFlux2OnRetry && flux2Model === '@cf/black-forest-labs/flux-2-klein-9b';

    const attempts: Array<{ name: string; run: () => Promise<Buffer | null> }> = [
      ...(canUseCustomLora
        ? [
            {
              name: 'custom-cloud-lora',
              run: () => tryCustomCloudLoraApi(prompt, aspectRatio, isCuencaStory, moeRoute),
            },
          ]
        : []),
      ...(try9bFirst
        ? [
            {
              name: 'cloudflare-flux-2-9b-ref',
              run: () =>
                tryCloudflareFlux2Reference(
                  prompt,
                  refPathCandidates,
                  aspectRatio,
                  Boolean(input.relightToDaytime),
                  '@cf/black-forest-labs/flux-2-klein-9b',
                  Boolean(input.gpsGrounded),
                  esTinta
                ),
            },
          ]
        : []),
      ...(canUseFlux2Ref && !skipFlux2OnRetry
        ? [
            {
              name: 'cloudflare-flux-2-ref',
              run: () =>
                tryCloudflareFlux2Reference(
                  prompt,
                  refPathCandidates,
                  aspectRatio,
                  Boolean(input.relightToDaytime),
                  '@cf/black-forest-labs/flux-2-klein-4b',
                  Boolean(input.gpsGrounded),
                  esTinta
                ),
            },
          ]
        : []),
      { name: 'cloudflare-flux', run: () => tryCloudflareFlux(prompt, aspectRatio) },
      { name: 'huggingface-flux', run: () => tryHuggingFaceFlux(prompt, aspectRatio) },
      {
        name: 'pollinations-auth',
        run: () => tryPollinationsAuthenticated(prompt, input.slug, angleSeed, aspectRatio),
      },
      { name: 'gemini-image', run: () => tryGeminiImageGeneration(prompt) },
    ];

    let provider = '';
    let rawBuf: Buffer | null = null;
    for (const attempt of attempts) {
      rawBuf = await attempt.run();
      if (rawBuf && rawBuf.byteLength >= 12000 && rawBuf.byteLength <= 8 * 1024 * 1024) {
        provider = attempt.name;
        break;
      }
      rawBuf = null;
    }
    if (!rawBuf) continue;

    try {
      const meta = await sharp(rawBuf).metadata();
      if (!meta.width || !meta.height || meta.width < 512 || meta.height < 512) {
        if (provider === 'cloudflare-flux-2-ref' || provider === 'cloudflare-flux-2-9b-ref') {
          skipFlux2OnRetry = true;
        }
        continue;
      }

      const targetWidth = aspectRatio === '9:16' ? 1080 : 1200;
      const targetHeight = aspectRatio === '9:16' ? 1920 : 675;
      let outBuf: Buffer = await sharp(rawBuf)
        .resize(targetWidth, targetHeight, { fit: 'cover', position: 'centre' })
        .webp({ quality: 76, effort: 5 })
        .toBuffer();

      const isNightHeadline = /\b(noche|nocturn\w*|madrugada|anoche|oscuro|oscura)\b/.test(
        normZoneTitle
      );
      if (isCuencaStory && genre !== 'conceptual_press' && !esTinta && !isNightHeadline) {
        try {
          outBuf = await applyCuencaLabColorCalibration(outBuf, 0.28);
        } catch {
          // Non-fatal Lab calibration error; retain original WebP buffer
        }
      }

      const dhash = await computeImageDHash(outBuf);
      if (input.existingDHashes && isVisuallyDuplicate(dhash, input.existingDHashes, 10)) {
        console.log(`[AiImage] Ilustración descartada por similitud dHash (${dhash})`);
        if (provider === 'cloudflare-flux-2-ref' || provider === 'cloudflare-flux-2-9b-ref') {
          skipFlux2OnRetry = true;
        }
        continue;
      }

      if (esTinta) {
        const papel = await proporcionPapelCrema(outBuf);
        if (papel < MINIMO_PAPEL_CREMA) {
          console.warn(
            `[AiImage] No salió en tinta sobre papel crema (${Math.round(papel * 100)} % de fondo); se intenta otra vez`
          );
          if (provider === 'cloudflare-flux-2-ref' || provider === 'cloudflare-flux-2-9b-ref') {
            skipFlux2OnRetry = true;
          }
          continue;
        }
      }

      if (!input.relaxedQa) {
        const qa = await verifyImageRelevanceWithVision(outBuf, {
          title: input.title,
          category: input.category,
          mode: 'ai',
          tinta: esTinta,
        });
        if (!qa.ok) {
          console.warn(`[AiImage] Vision QA rechazó intento ${passIdx + 1}: ${qa.reason || 'sin detalle'}`);
          if (provider === 'cloudflare-flux-2-ref' || provider === 'cloudflare-flux-2-9b-ref') {
            skipFlux2OnRetry = true;
          }
          continue;
        }
      }

      const dir = dirname(input.outPath);
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
      writeFileSync(input.outPath, outBuf);
      if (provider === 'cloudflare-flux-2-9b-ref') {
        recordFlux29bUse(input.repoRoot);
      }

      return {
        ok: true,
        dhash,
        provider,
        creditLabel: `Ilustración editorial Cholofino · Archivo referencial (${provider})`,
      };
    } catch {
      continue;
    }
  }

  return { ok: false };
}

const ARCHETYPE_AI_PROMPT: Record<
  IncidentDiagramArchetype,
  { badge: string; accent: string; promptScene: string }
> = {
  community_lynching: {
    badge: 'RECONSTRUCCIÓN EDITORIAL · ALERTA RURAL',
    accent: '#dc2626',
    promptScene:
      'Crisp flat vector press infographic diorama of an Andean rural parish square and winding mountain road surrounded by green terraced hills of Azuay at golden dusk, warm terracotta rooftops, cautionary perimeter cones and emergency patrol beacon silhouette arriving along the road',
  },
  moto_robbery: {
    badge: 'RECONSTRUCCIÓN EDITORIAL · ALERTA',
    accent: '#ef4444',
    promptScene:
      'Bright crisp flat vector press infographic diorama of a daytime cobblestone Andean city street intersection in Cuenca with warm terracotta rooftops and stone facades, glowing amber motion vector arrow showing a dark motorcycle silhouette passing a minimalist pedestrian silhouette, clear contrast like Vox explanatory journalism',
  },
  homicide_investigation: {
    badge: 'RECONSTRUCCIÓN EDITORIAL · PERITAJE',
    accent: '#ef4444',
    promptScene:
      'Bright crisp flat vector press infographic diorama of an illuminated Andean colonial stone plaza perimeter at dusk with warm limestone facades, bold yellow caution tape, white evidence cones and two high-contrast silhouetted forensic figures inspecting the zone',
  },
  traffic_crash: {
    badge: 'RECONSTRUCCIÓN EDITORIAL · TRÁNSITO',
    accent: '#f59e0b',
    promptScene:
      'Bright crisp flat vector press infographic diorama of a multi-lane urban asphalt avenue intersection with warm concrete curbs in clear daylight, two stylized car silhouettes at an accident point highlighted by an amber triangle marker and traffic detour arrows',
  },
  police_operation: {
    badge: 'RECONSTRUCCIÓN EDITORIAL · OPERATIVO',
    accent: '#dc2626',
    promptScene:
      'Bright crisp flat vector press infographic diorama of stylized patrol vehicles with red-amber signal accents along an illuminated cobblestone Andean boulevard with terracotta colonial roofs, minimalist neutral charcoal schematic street grid background',
  },
  fire_rescue: {
    badge: 'RECONSTRUCCIÓN EDITORIAL · BOMBEROS',
    accent: '#d97706',
    promptScene:
      'Crisp flat vector press infographic diorama of a stylized red rescue fire truck beside an Andean tiled-roof building perimeter with safety cones and warm amber beacon glow, clean charcoal and terracotta palette',
  },
  road_blockade_landslide: {
    badge: 'RECONSTRUCCIÓN EDITORIAL · CIERRE VIAL',
    accent: '#f59e0b',
    promptScene:
      'Crisp flat vector press infographic diorama of a winding Andean mountain highway blocked by rocky hillside debris with warm amber warning barricades and detour arrows in Azuay Ecuador',
  },
  jail_riot_turi: {
    badge: 'RECONSTRUCCIÓN EDITORIAL · SEGURIDAD',
    accent: '#dc2626',
    promptScene:
      'Crisp flat vector press infographic diorama of an Andean hillside perimeter complex surrounded by illuminated red-amber response beacons and outer security ring along mountain ridges, clean charcoal editorial style',
  },
  fraud_scam_commerce: {
    badge: 'RECONSTRUCCIÓN EDITORIAL · PREVENCIÓN',
    accent: '#d97706',
    promptScene:
      'Crisp flat vector press infographic diorama of a traditional Andean commercial shopfront corridor in Cuenca with warm terracotta facades and geometric warning alert symbol highlighting consumer caution',
  },
  citizen_denuncia: {
    badge: 'RECONSTRUCCIÓN EDITORIAL · REPORTE VECINAL',
    accent: '#dc2626',
    promptScene:
      'Crisp flat vector press infographic diorama of an Andean neighborhood street corner in Cuenca with warm terracotta houses, caution barrier cone, and civic alert pin marker in warm morning light',
  },
};

const DIORAMA_ART_DIRECTIVES: Record<
  IncidentDioramaArtStyle,
  { label: string; stylePrompt: string }
> = {
  'vox-isometric': {
    label: 'INFOGRAFÍA EDITORIAL',
    stylePrompt:
      'Crisp Vox and NYT isometric flat vector press infographic diorama, clean geometric daylight architecture, subtle paper grain texture, bold terracotta and amber focal vectors',
  },
  'woodcut-noir': {
    label: 'CRÓNICA ILUSTRADA',
    stylePrompt:
      'Editorial print journalism ink and warm gouache illustration in New Yorker graphic style, warm ivory highlights, charcoal ink contours, terracotta and crimson accents',
  },
  'architectural-cutaway': {
    label: 'ESCENA DEL SECTOR',
    stylePrompt:
      'Clean daylight scale-model architectural cutaway of Cuenca Andean streetscape with terracotta tile roofs, cobblestone intersection, warm limestone facades and amber directional cue',
  },
};

async function buildDynamicIncidentPrompt(input: {
  archetype: IncidentDiagramArchetype;
  dioramaStyle: IncidentDioramaArtStyle;
  title: string;
  locationLabel?: string;
}): Promise<string> {
  const spec = ARCHETYPE_AI_PROMPT[input.archetype];
  const art = DIORAMA_ART_DIRECTIVES[input.dioramaStyle];
  const basePrompt =
    `${art.stylePrompt}. ${spec.promptScene}, ${CUENCA_VISUAL_DNA}, warm charcoal obsidian, terracotta, stone ivory, and crimson-amber editorial press palette, high-contrast simplified shapes, strictly no dark blue, no navy, no teal-petrol tint, ` +
    `strictly no blood, no weapons in close-up, no injuries, no recognizable faces, no text, no letters, no words on vehicle doors or shopfronts, no numbers, no logos, clean horizontal 16:9 diorama.`;

  const userMsg = `Archetype: ${input.archetype}
Art Direction: ${art.stylePrompt}
Headline: ${input.title}
Location: ${input.locationLabel || 'Cuenca, Ecuador'}
Local Visual DNA: ${CUENCA_VISUAL_DNA}

Adapt this editorial diorama concept to match the specific sector scenery and real action of the headline (bus stop with red Cuenca bus, leafy riverbank bridge, avenue intersection, market corridor, or Andean rural parish square/mountain roadway when a rural parish like Quingeo/Santa Ana/Tarqui is specified), keeping crisp press illustration in warm terracotta, foliage green, charcoal, amber, ivory, and crimson tones:
Base: ${spec.promptScene}
Constraints: strictly no dark blue, no navy, no teal-petrol tint, zero blood, zero weapons in close-up, zero fire flames in close-up, zero recognizable faces, strictly zero text, zero "POLICE" or painted lettering on vehicles or doors, zero store signs, zero painted words on facades, zero numbers/logos.
Output ONLY a concise 35-50 word English prompt.`;

  const dynamicText = await generateShortEditorialPromptText(userMsg, 0.35);
  if (dynamicText) {
    return `${art.stylePrompt}. ${dynamicText.slice(0, 260)}. ${CUENCA_VISUAL_DNA}, warm charcoal and terracotta editorial palette, strictly no dark blue, no teal-petrol tint, no blood, no weapons in close-up, no injuries, no recognizable faces, zero text, zero vehicle lettering, zero shopfront lettering, no numbers, no logos.`;
  }

  return basePrompt;
}

/**
 * Generates a stylized 1080x1920 non-gore editorial graphic illustration for incident reels
 * (kept strictly in its own scene separate from the HD sector map and with y > 975 clean for captions).
 */
export async function generateIncidentEditorialIllustration(input: {
  outPath: string;
  slug: string;
  archetype: IncidentDiagramArchetype;
  title: string;
  locationLabel?: string;
  dioramaStyle?: IncidentDioramaArtStyle;
  summaryLine?: string;
  logoPath?: string;
  fonts: LoadedFonts;
}): Promise<boolean> {
  if (!hasConfiguredAiImageProvider()) return false;
  const spec = ARCHETYPE_AI_PROMPT[input.archetype];
  const dioramaStyle = input.dioramaStyle ?? selectIncidentDioramaArtStyle(input.slug, input.archetype);
  const art = DIORAMA_ART_DIRECTIVES[dioramaStyle];
  const prompt = await buildDynamicIncidentPrompt({
    archetype: input.archetype,
    dioramaStyle,
    title: input.title,
    locationLabel: input.locationLabel,
  });

  const aiAttempts: Array<{ name: string; run: () => Promise<Buffer | null> }> = [
    { name: 'cloudflare-flux', run: () => tryCloudflareFlux(prompt) },
    { name: 'huggingface-flux', run: () => tryHuggingFaceFlux(prompt) },
    { name: 'pollinations-auth', run: () => tryPollinationsAuthenticated(prompt, input.slug, 'primary') },
    { name: 'gemini-image', run: () => tryGeminiImageGeneration(prompt) },
  ];

  let rawBuf: Buffer | null = null;
  let qaRejections = 0;
  for (const attempt of aiAttempts) {
    const candidate = await attempt.run();
    if (!candidate || candidate.byteLength < 1000 || candidate.byteLength > 8 * 1024 * 1024) continue;
    const qa = await verifyImageRelevanceWithVision(candidate, {
      title: input.title,
      category: 'Actualidad',
      mode: 'ai',
    });
    if (!qa.ok) {
      qaRejections += 1;
      console.warn(`[AiImage Diorama] VisionQA rechazó ${attempt.name}: ${qa.reason || 'sin detalle'}`);
      if (qaRejections <= 1) continue;
    }
    rawBuf = candidate;
    break;
  }
  if (!rawBuf) return false;

  try {
    const meta = await sharp(rawBuf).metadata();
    if (!meta.width || !meta.height || meta.width < 480 || meta.height < 480) return false;

    const [blurredBackdropBuf, sceneJpg, logoUri] = await Promise.all([
      sharp(rawBuf)
        .resize(1080, 1920, { fit: 'cover', position: 'centre' })
        .blur(18)
        .modulate({ brightness: 0.44 })
        .jpeg({ quality: 80 })
        .toBuffer(),
      sharp(rawBuf)
        .resize(936, 444, { fit: 'cover', position: 'centre' })
        .jpeg({ quality: 90 })
        .toBuffer(),
      loadLogoDataUri(input.logoPath),
    ]);
    const backdropUri = `data:image/jpeg;base64,${blurredBackdropBuf.toString('base64')}`;
    const sceneUri = `data:image/jpeg;base64,${sceneJpg.toString('base64')}`;

    const sectorLabel = truncateAtWordBoundary(input.locationLabel || 'Cuenca, Azuay', 42);
    const headlineShort = truncateAtWordBoundary(input.title, 90);
    const takeaway = input.summaryLine ? truncateAtWordBoundary(input.summaryLine, 92) : '';

    const frameSvg = await satori(
      {
        type: 'div',
        props: {
          style: {
            width: '1080px',
            height: '1920px',
            display: 'flex',
            flexDirection: 'column',
            position: 'relative',
            overflow: 'hidden',
            backgroundColor: '#141210',
            color: '#f5f5f4',
            fontFamily: 'Outfit',
            padding: '284px 44px 0',
            boxSizing: 'border-box',
          },
          children: [
            {
              type: 'img',
              props: {
                src: backdropUri,
                width: 1080,
                height: 1920,
                style: {
                  position: 'absolute',
                  top: '0',
                  left: '0',
                  width: '1080px',
                  height: '1920px',
                  objectFit: 'cover',
                },
              },
            },
            {
              type: 'div',
              props: {
                style: {
                  position: 'absolute',
                  top: '0',
                  left: '0',
                  width: '1080px',
                  height: '320px',
                  background:
                    'linear-gradient(180deg, rgba(12, 10, 9, 0.90) 0%, rgba(12, 10, 9, 0.68) 65%, rgba(12, 10, 9, 0) 100%)',
                },
              },
            },
            {
              type: 'div',
              props: {
                style: {
                  position: 'absolute',
                  bottom: '0',
                  left: '0',
                  width: '1080px',
                  height: '960px',
                  background:
                    'linear-gradient(180deg, rgba(12, 10, 9, 0) 0%, rgba(12, 10, 9, 0.56) 24%, rgba(12, 10, 9, 0.86) 62%, rgba(12, 10, 9, 0.96) 100%)',
                },
              },
            },
            {
              type: 'div',
              props: {
                style: {
                  position: 'relative',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '12px',
                  backgroundColor: 'rgba(20, 18, 16, 0.95)',
                  border: '1px solid rgba(255, 255, 255, 0.14)',
                  borderTop: `6px solid ${spec.accent}`,
                  borderRadius: '8px',
                  padding: '20px 26px 20px',
                  boxShadow: '0 24px 56px rgba(0, 0, 0, 0.55)',
                },
                children: [
                  {
                    type: 'div',
                    props: {
                      style: {
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                      },
                      children: [
                        {
                          type: 'div',
                          props: {
                            style: {
                              display: 'flex',
                              alignItems: 'center',
                              gap: '10px',
                            },
                            children: [
                              {
                                type: 'div',
                                props: {
                                  style: {
                                    width: '4px',
                                    height: '20px',
                                    backgroundColor: spec.accent,
                                  },
                                },
                              },
                              {
                                type: 'div',
                                props: {
                                  style: {
                                    fontSize: '17px',
                                    fontWeight: 900,
                                    letterSpacing: '0.10em',
                                    color: spec.accent,
                                    textTransform: 'uppercase',
                                  },
                                  children: `${spec.badge} · ${sectorLabel}`,
                                },
                              },
                            ],
                          },
                        },
                        {
                          type: 'div',
                          props: {
                            style: {
                              display: 'flex',
                              alignItems: 'center',
                              gap: '8px',
                            },
                            children: [
                              ...(logoUri
                                ? [
                                    {
                                      type: 'img',
                                      props: {
                                        src: logoUri,
                                        width: 26,
                                        height: 26,
                                        style: { width: '26px', height: '26px', borderRadius: '6px' },
                                      },
                                    },
                                  ]
                                : []),
                              {
                                type: 'div',
                                props: {
                                  style: {
                                    fontFamily: 'Playfair Display',
                                    fontSize: '20px',
                                    fontWeight: 700,
                                    letterSpacing: '0.10em',
                                    color: '#f5f5f4',
                                  },
                                  children: 'CHOLOFINO',
                                },
                              },
                            ],
                          },
                        },
                      ],
                    },
                  },
                  {
                    type: 'div',
                    props: {
                      style: {
                        fontFamily: 'Playfair Display',
                        fontSize: headlineShort.length > 68 ? '28px' : '31px',
                        fontWeight: 700,
                        lineHeight: 1.14,
                        letterSpacing: '-0.01em',
                        color: '#ffffff',
                      },
                      children: headlineShort,
                    },
                  },
                  {
                    type: 'img',
                    props: {
                      src: sceneUri,
                      width: 936,
                      height: 444,
                      style: {
                        width: '936px',
                        height: '444px',
                        borderRadius: '6px',
                        objectFit: 'cover',
                        border: '1px solid rgba(255, 255, 255, 0.14)',
                      },
                    },
                  },
                  ...(takeaway
                    ? [
                        {
                          type: 'div',
                          props: {
                            style: {
                              display: 'flex',
                              alignItems: 'center',
                              padding: '8px 14px',
                              borderLeft: `4px solid ${spec.accent}`,
                              backgroundColor: 'rgba(38, 34, 31, 0.90)',
                              borderRadius: '4px',
                              fontSize: '19px',
                              fontWeight: 700,
                              lineHeight: 1.24,
                              color: '#f5f5f4',
                            },
                            children: takeaway,
                          },
                        },
                      ]
                    : []),
                  {
                    type: 'div',
                    props: {
                      style: {
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        width: '100%',
                        fontSize: '14px',
                        fontWeight: 700,
                        letterSpacing: '0.10em',
                        color: '#a8a29e',
                      },
                      children: [
                        { type: 'span', props: { children: `RECREACIÓN EDITORIAL · ${art.label}` } },
                        { type: 'span', props: { children: 'CONTEXTO VISUAL REFERENCIAL' } },
                      ],
                    },
                  },
                ],
              },
            },
          ],
        },
      },
      {
        width: 1080,
        height: 1920,
        fonts: [
          ...(input.fonts.serifBold
            ? [{ name: 'Playfair Display', data: input.fonts.serifBold, weight: 700 as const, style: 'normal' as const }]
            : []),
          { name: 'Outfit', data: input.fonts.sansRegular, weight: 400, style: 'normal' },
          { name: 'Outfit', data: input.fonts.sansBold, weight: 700, style: 'normal' },
          { name: 'Outfit', data: input.fonts.sansBlack, weight: 900, style: 'normal' },
        ],
      }
    );

    const pngBuf = new Resvg(frameSvg, { fitTo: { mode: 'width', value: 1080 } }).render().asPng();
    const dir = dirname(input.outPath);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    await sharp(pngBuf).jpeg({ quality: 90 }).toFile(input.outPath);
    return existsSync(input.outPath);
  } catch {
    return false;
  }
}

export type EditorialFactsVariant = 'editorial-light' | 'impact-bicolor' | 'tactical-dossier';

export function selectEditorialFactsVariant(input: {
  slug?: string;
  isUrgent?: boolean;
}): EditorialFactsVariant {
  const pool: readonly EditorialFactsVariant[] = input.isUrgent
    ? ['tactical-dossier', 'impact-bicolor']
    : ['tactical-dossier', 'impact-bicolor', 'editorial-light'];
  const raw = String(input.slug || (input.isUrgent ? 'urgent' : 'editorial'));
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b);
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0xc2b2ae35);
  hash ^= hash >>> 16;
  return pool[(hash >>> 0) % pool.length]!;
}

/**
 * Renders a 1080x1920 editorial key-points plate modeled after Cholofino's static card variants
 * (`editorial-light` ivory newspaper plate, `impact-bicolor` urgent plate, or `tactical-dossier`)
 * over full-bleed Cuenca photography, keeping all structured text strictly above y = 975px so
 * subtitles at y >= 1025px sit cleanly over the darkened photograph without a dead black void.
 */
export async function renderEditorialFactsInfogramScene(input: {
  outPath: string;
  badge: string;
  title: string;
  locationLabel?: string;
  keyPoints: readonly string[];
  isUrgent?: boolean;
  backgroundPhotoPath?: string;
  logoPath?: string;
  variant?: EditorialFactsVariant;
  fonts: LoadedFonts;
}): Promise<boolean> {
  const cleanPoints = input.keyPoints
    .map((p) => cleanKeyPointNoEllipsis(p, 130))
    .filter((p) => p.length >= 10)
    .slice(0, 3);
  if (cleanPoints.length < 2) return false;

  const variant = input.variant ?? (input.isUrgent ? 'impact-bicolor' : 'editorial-light');
  const accent = resolveEditorialAccent(input.badge, input.isUrgent);
  const badgeText = input.isUrgent ? 'CLAVES DEL CASO' : truncateAtWordBoundary(input.badge || 'CUENCA', 24).toUpperCase();
  const sectorLabel = truncateAtWordBoundary(input.locationLabel || 'Cuenca, Azuay', 42).toUpperCase();
  const titleClean = truncateAtWordBoundary(input.title, 100);

  const [backdropUri, logoUri] = await Promise.all([
    loadBackdropDataUri(input.backgroundPhotoPath),
    loadLogoDataUri(input.logoPath),
  ]);

  const titleWords = titleClean.split(/\s+/).filter(Boolean);
  const bicolorSplit = titleWords.length > 3 ? Math.ceil(titleWords.length * 0.55) : titleWords.length;
  const titleLead = titleWords.slice(0, bicolorSplit).join(' ');
  const titleAccent = titleWords.slice(bicolorSplit).join(' ');
  const bicolorHighlight = input.isUrgent ? '#f87171' : '#fbbf24';

  const plateContent =
    variant === 'tactical-dossier'
      ? {
          type: 'div',
          props: {
            style: {
              position: 'relative',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
              backgroundColor: 'rgba(18, 16, 14, 0.96)',
              color: '#f5f5f4',
              border: '1px solid rgba(255, 255, 255, 0.14)',
              borderTop: `6px solid ${accent}`,
              borderRadius: '8px',
              padding: '22px 30px 24px',
              boxShadow: '0 24px 56px rgba(0, 0, 0, 0.58)',
            },
            children: [
              {
                type: 'div',
                props: {
                  style: {
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '12px',
                  },
                  children: [
                    {
                      type: 'div',
                      props: {
                        style: {
                          display: 'flex',
                          alignItems: 'center',
                          gap: '10px',
                        },
                        children: [
                          {
                            type: 'div',
                            props: {
                              style: {
                                backgroundColor: accent,
                                color: '#ffffff',
                                fontSize: '14px',
                                fontWeight: 900,
                                letterSpacing: '0.10em',
                                padding: '4px 10px',
                                borderRadius: '4px',
                              },
                              children: `DOSSIER · ${badgeText}`,
                            },
                          },
                          {
                            type: 'div',
                            props: {
                              style: {
                                fontSize: '16px',
                                fontWeight: 700,
                                letterSpacing: '0.07em',
                                color: '#d6d3d1',
                              },
                              children: sectorLabel,
                            },
                          },
                        ],
                      },
                    },
                    {
                      type: 'div',
                      props: {
                        style: {
                          display: 'flex',
                          alignItems: 'center',
                          gap: '8px',
                        },
                        children: [
                          ...(logoUri
                            ? [
                                {
                                  type: 'img',
                                  props: {
                                    src: logoUri,
                                    width: 26,
                                    height: 26,
                                    style: { width: '26px', height: '26px', borderRadius: '6px' },
                                  },
                                },
                              ]
                            : []),
                          {
                            type: 'div',
                            props: {
                              style: {
                                fontFamily: 'Playfair Display',
                                fontSize: '20px',
                                fontWeight: 700,
                                letterSpacing: '0.10em',
                                color: '#f5f5f4',
                              },
                              children: 'CHOLOFINO',
                            },
                          },
                        ],
                      },
                    },
                  ],
                },
              },
              {
                type: 'div',
                props: {
                  style: {
                    fontFamily: 'Playfair Display',
                    fontSize: titleClean.length > 74 ? '30px' : '34px',
                    fontWeight: 700,
                    lineHeight: 1.14,
                    letterSpacing: '-0.015em',
                    color: '#ffffff',
                  },
                  children: titleClean,
                },
              },
              {
                type: 'div',
                props: {
                  style: {
                    width: '100%',
                    height: '1px',
                    backgroundColor: 'rgba(255, 255, 255, 0.14)',
                  },
                },
              },
              {
                type: 'div',
                props: {
                  style: {
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '8px',
                  },
                  children: cleanPoints.map((pt, i) => ({
                    type: 'div',
                    props: {
                      style: {
                        display: 'flex',
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: '14px',
                        backgroundColor: 'rgba(36, 32, 29, 0.92)',
                        borderLeft: `4px solid ${accent}`,
                        borderRadius: '6px',
                        padding: '10px 16px',
                      },
                      children: [
                        {
                          type: 'div',
                          props: {
                            style: {
                              fontSize: '20px',
                              fontWeight: 900,
                              letterSpacing: '0.06em',
                              color: bicolorHighlight,
                              flexShrink: 0,
                              width: '32px',
                            },
                            children: `0${i + 1}`,
                          },
                        },
                        {
                          type: 'div',
                          props: {
                            style: {
                              fontFamily: 'Outfit',
                              fontSize: cleanPoints.length >= 3 ? '20px' : '22px',
                              fontWeight: 700,
                              lineHeight: 1.24,
                              color: '#f5f5f4',
                            },
                            children: pt,
                          },
                        },
                      ],
                    },
                  })),
                },
              },
              {
                type: 'div',
                props: {
                  style: {
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    width: '100%',
                    paddingTop: '4px',
                    fontSize: '13px',
                    fontWeight: 700,
                    letterSpacing: '0.10em',
                    color: '#a8a29e',
                  },
                  children: [
                    { type: 'span', props: { children: 'CLAVES VERIFICADAS · CUENCA' } },
                    { type: 'span', props: { children: 'CHOLOFINO NOTICIAS' } },
                  ],
                },
              },
            ],
          },
        }
      : variant === 'editorial-light'
      ? {
          type: 'div',
          props: {
            style: {
              position: 'relative',
              display: 'flex',
              flexDirection: 'column',
              gap: '14px',
              backgroundColor: '#f7f6f2',
              color: '#141210',
              borderTop: `6px solid ${accent}`,
              borderRadius: '6px',
              padding: '26px 36px 28px',
              boxShadow: '0 24px 56px rgba(0, 0, 0, 0.45)',
            },
            children: [
              {
                type: 'div',
                props: {
                  style: {
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '12px',
                  },
                  children: [
                    {
                      type: 'div',
                      props: {
                        style: {
                          display: 'flex',
                          alignItems: 'center',
                          gap: '10px',
                        },
                        children: [
                          {
                            type: 'div',
                            props: {
                              style: {
                                width: '4px',
                                height: '20px',
                                backgroundColor: accent,
                              },
                            },
                          },
                          {
                            type: 'div',
                            props: {
                              style: {
                                fontSize: '18px',
                                fontWeight: 700,
                                letterSpacing: '0.08em',
                                color: '#57534e',
                              },
                              children: sectorLabel,
                            },
                          },
                        ],
                      },
                    },
                    {
                      type: 'div',
                      props: {
                        style: {
                          display: 'flex',
                          alignItems: 'center',
                          gap: '8px',
                        },
                        children: [
                          ...(logoUri
                            ? [
                                {
                                  type: 'img',
                                  props: {
                                    src: logoUri,
                                    width: 28,
                                    height: 28,
                                    style: { width: '28px', height: '28px', borderRadius: '6px' },
                                  },
                                },
                              ]
                            : []),
                          {
                            type: 'div',
                            props: {
                              style: {
                                fontFamily: 'Playfair Display',
                                fontSize: '21px',
                                fontWeight: 700,
                                letterSpacing: '0.10em',
                                color: '#141210',
                              },
                              children: 'CHOLOFINO',
                            },
                          },
                        ],
                      },
                    },
                  ],
                },
              },
              {
                type: 'div',
                props: {
                  style: {
                    fontFamily: 'Playfair Display',
                    fontSize: titleClean.length > 74 ? '33px' : '37px',
                    fontWeight: 700,
                    lineHeight: 1.14,
                    letterSpacing: '-0.015em',
                    color: '#141210',
                  },
                  children: titleClean,
                },
              },
              {
                type: 'div',
                props: {
                  style: {
                    width: '100%',
                    height: '1px',
                    backgroundColor: 'rgba(28, 25, 23, 0.14)',
                  },
                },
              },
              {
                type: 'div',
                props: {
                  style: {
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '10px',
                  },
                  children: cleanPoints.map((pt, i) => ({
                    type: 'div',
                    props: {
                      style: {
                        display: 'flex',
                        flexDirection: 'row',
                        alignItems: 'center',
                        paddingLeft: '16px',
                        borderLeft: `4px solid ${accent}`,
                        ...(i > 0
                          ? { paddingTop: '10px', borderTop: '1px solid rgba(28, 25, 23, 0.08)' }
                          : {}),
                      },
                      children: [
                        {
                          type: 'div',
                          props: {
                            style: {
                              fontFamily: 'Outfit',
                              fontSize: cleanPoints.length >= 3 ? '20px' : '22px',
                              fontWeight: 700,
                              lineHeight: 1.24,
                              color: '#292524',
                            },
                            children: pt,
                          },
                        },
                      ],
                    },
                  })),
                },
              },
            ],
          },
        }
      : {
          type: 'div',
          props: {
            style: {
              position: 'relative',
              display: 'flex',
              flexDirection: 'column',
              gap: '14px',
              backgroundColor: 'rgba(20, 18, 16, 0.94)',
              color: '#f5f5f4',
              border: '1px solid rgba(255, 255, 255, 0.12)',
              borderTop: `6px solid ${accent}`,
              borderRadius: '6px',
              padding: '26px 36px 28px',
              boxShadow: '0 24px 56px rgba(0, 0, 0, 0.55)',
            },
            children: [
              {
                type: 'div',
                props: {
                  style: {
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '12px',
                  },
                  children: [
                    {
                      type: 'div',
                      props: {
                        style: {
                          display: 'flex',
                          alignItems: 'center',
                          gap: '10px',
                        },
                        children: [
                          {
                            type: 'div',
                            props: {
                              style: {
                                width: '4px',
                                height: '20px',
                                backgroundColor: accent,
                              },
                            },
                          },
                          {
                            type: 'div',
                            props: {
                              style: {
                                fontSize: '18px',
                                fontWeight: 900,
                                letterSpacing: '0.12em',
                                color: bicolorHighlight,
                              },
                              children: `${badgeText} · ${sectorLabel}`,
                            },
                          },
                        ],
                      },
                    },
                    {
                      type: 'div',
                      props: {
                        style: {
                          fontFamily: 'Playfair Display',
                          fontSize: '21px',
                          fontWeight: 700,
                          letterSpacing: '0.10em',
                          color: '#f8fafc',
                        },
                        children: 'CHOLOFINO',
                      },
                    },
                  ],
                },
              },
              {
                type: 'div',
                props: {
                  style: {
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'baseline',
                    columnGap: '10px',
                    rowGap: '2px',
                    fontFamily: 'Outfit',
                    fontSize: titleClean.length > 74 ? '31px' : '35px',
                    fontWeight: 900,
                    lineHeight: 1.12,
                    letterSpacing: '-0.015em',
                  },
                  children: [
                    ...(titleLead
                      ? titleLead.split(' ').map((w) => ({
                          type: 'span',
                          props: { style: { color: '#ffffff' }, children: w },
                        }))
                      : []),
                    ...(titleAccent
                      ? titleAccent.split(' ').map((w) => ({
                          type: 'span',
                          props: { style: { color: bicolorHighlight }, children: w },
                        }))
                      : []),
                  ],
                },
              },
              {
                type: 'div',
                props: {
                  style: {
                    width: '100%',
                    height: '1px',
                    backgroundColor: 'rgba(255, 255, 255, 0.16)',
                  },
                },
              },
              {
                type: 'div',
                props: {
                  style: {
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '10px',
                  },
                  children: cleanPoints.map((pt, i) => ({
                    type: 'div',
                    props: {
                      style: {
                        display: 'flex',
                        flexDirection: 'row',
                        alignItems: 'center',
                        paddingLeft: '16px',
                        borderLeft: `4px solid ${accent}`,
                        ...(i > 0
                          ? { paddingTop: '10px', borderTop: '1px solid rgba(255, 255, 255, 0.10)' }
                          : {}),
                      },
                      children: [
                        {
                          type: 'div',
                          props: {
                            style: {
                              fontFamily: 'Outfit',
                              fontSize: cleanPoints.length >= 3 ? '20px' : '22px',
                              fontWeight: 700,
                              lineHeight: 1.24,
                              color: '#e2e8f0',
                            },
                            children: pt,
                          },
                        },
                      ],
                    },
                  })),
                },
              },
            ],
          },
        };

  try {
    const svg = await satori(
      {
        type: 'div',
        props: {
          style: {
            width: '1080px',
            height: '1920px',
            display: 'flex',
            flexDirection: 'column',
            position: 'relative',
            overflow: 'hidden',
            background: 'linear-gradient(180deg, #1c1917 0%, #141210 50%, #0c0a09 100%)',
            color: '#f5f5f4',
            fontFamily: 'Outfit',
            padding: '292px 56px 0',
            boxSizing: 'border-box',
          },
          children: [
            ...(backdropUri
              ? [
                  {
                    type: 'img',
                    props: {
                      src: backdropUri,
                      width: 1080,
                      height: 1920,
                      style: {
                        position: 'absolute',
                        top: '0',
                        left: '0',
                        width: '1080px',
                        height: '1920px',
                        objectFit: 'cover',
                      },
                    },
                  },
                ]
              : []),
            // Scrim superior para contraste limpio del cintillo de fuente/categoría (top: 216px)
            {
              type: 'div',
              props: {
                style: {
                  position: 'absolute',
                  top: '0',
                  left: '0',
                  width: '1080px',
                  height: '320px',
                  background:
                    'linear-gradient(180deg, rgba(12, 10, 9, 0.90) 0%, rgba(12, 10, 9, 0.68) 65%, rgba(12, 10, 9, 0) 100%)',
                },
              },
            },
            // Scrim inferior suave para dejar respirar la foto y asegurar legibilidad de subtítulos (>= 1025px)
            {
              type: 'div',
              props: {
                style: {
                  position: 'absolute',
                  bottom: '0',
                  left: '0',
                  width: '1080px',
                  height: '960px',
                  background:
                    'linear-gradient(180deg, rgba(12, 10, 9, 0) 0%, rgba(12, 10, 9, 0.56) 24%, rgba(12, 10, 9, 0.85) 60%, rgba(12, 10, 9, 0.95) 100%)',
                },
              },
            },
            plateContent,
          ],
        },
      } as unknown as Parameters<typeof satori>[0],
      {
        width: 1080,
        height: 1920,
        fonts: [
          ...(input.fonts.serifBold
            ? [{ name: 'Playfair Display', data: input.fonts.serifBold, weight: 700 as const, style: 'normal' as const }]
            : []),
          { name: 'Outfit', data: input.fonts.sansRegular, weight: 400, style: 'normal' },
          { name: 'Outfit', data: input.fonts.sansBold, weight: 700, style: 'normal' },
          { name: 'Outfit', data: input.fonts.sansBlack, weight: 900, style: 'normal' },
        ],
      }
    );

    const pngBuf = new Resvg(svg, { fitTo: { mode: 'width', value: 1080 } }).render().asPng();
    const dir = dirname(input.outPath);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    await sharp(pngBuf).jpeg({ quality: 90 }).toFile(input.outPath);
    return existsSync(input.outPath);
  } catch {
    return false;
  }
}
