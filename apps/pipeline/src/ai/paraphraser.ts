import { z } from 'zod';
import {
  CategorySchema,
  ZoneSchema,
  sanitizeText,
  slugify,
  type Category,
  type Zone,
} from '@cholofino/shared';
import type { RawNewsItem } from '../ingest/rssIngestor.js';
import type { EnrichedCluster } from '../ingest/enricher.js';
import type { LLMProvider } from './provider.js';

/**
 * Clamps a stock visual search query cleanly at a word boundary within Zod's max length.
 */
export function clampVisualQuery(raw: string, maxChars = 50): string {
  const clean = String(raw || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= maxChars) return clean;
  const sliced = clean.slice(0, maxChars);
  const lastSpace = sliced.lastIndexOf(' ');
  const candidate = (lastSpace >= 8 ? sliced.slice(0, lastSpace) : sliced).trim();
  return candidate.length >= 2 ? candidate : clean.slice(0, maxChars).trim();
}

export const VideoScriptSchema = z.object({
  hook: z.string().min(12).max(120),
  coverTitle: z.string().min(6).max(52).optional(),
  closingQuestion: z.string().min(12).max(120).optional(),
  narration: z.string().min(80).max(950),
  visualQueries: z.array(z.string().min(2).max(50)).min(1).max(3),
});

export const ArticleSectionSchema = z.object({
  heading: z.string().min(6).max(90),
  paragraphs: z.array(z.string().min(40)).min(1).max(3),
});

export const FactBoxItemSchema = z.object({
  label: z.string().min(2).max(60),
  value: z.string().min(2).max(220),
});

export const RewrittenArticleSchema = z.object({
  title: z.string().min(15).max(125),
  summary: z.string().min(45).max(250),
  keyPoints: z.array(z.string().min(12).max(180)).min(2).max(4),
  bodyParagraphs: z.array(z.string().min(20)).min(4).max(12),
  sections: z.array(ArticleSectionSchema).min(2).max(4).optional(),
  factBox: z.array(FactBoxItemSchema).min(2).max(6).optional(),
  citizenImpact: z.string().min(30).max(420).optional(),
  locationQuery: z.string().min(3).max(90).optional(),
  category: CategorySchema,
  zone: ZoneSchema,
  badge: z.string().min(2).max(26),
  tags: z.array(z.string().min(2).max(32)).min(2).max(6),
  featuredPeople: z.array(z.string().min(4).max(60)).max(3).optional(),
  fbCaption: z.string().min(40).max(620),
  videoScript: VideoScriptSchema.optional(),
});

export type RewrittenArticle = z.infer<typeof RewrittenArticleSchema>;

const SYSTEM_PROMPT = `Eres editor jefe de Cholofino, diario digital de Cuenca y Ecuador.
Tu trabajo es analizar despachos fuente completos y cobertura de respaldo para redactar un reportaje periodístico PROPIO, profundo, estructurado y 100% verificable (apunta a un mínimo de 220 palabras y un rango óptimo de 300-520 palabras totales cuando el dossier tenga suficiente información).

REGLAS ESTRICTAS DE ESTILO (ANTI-IA, ANTI-COPIA Y CERO CLICKBAIT):
1. Escribe en español de Ecuador, tono periodístico claro y directo (pirámide invertida: qué pasó, dónde, quién informa, cifras concretas y qué cambia para la ciudadanía).
2. NUNCA copies ni parafrasees frase por frase un solo medio; sintetiza todos los hechos verificables del dossier en voz editorial propia de Cholofino. PROHIBIDO mencionar nombres de medios de comunicación externos (ej. "Según Diario X", "El Mercurio", "La Voz del Tomebamba", "Telerama", "Primicias", "Cuenca 360", etc.) dentro de title, summary, keyPoints, bodyParagraphs, sections, factBox, citizenImpact, fbCaption o videoScript (las fuentes consultadas se acreditan únicamente en la descripción de Facebook y al pie de la web). Solo nombra entidades públicas, organismos o voceros que actúan directamente en el hecho (ej. "ETAPA EP informó...", "EMOV EP", "DINASED", "Municipio de Cuenca").
3. Cero frases hechas de IA: PROHIBIDO usar "en un mundo cada vez más", "no es solo X, es Y", "cabe destacar que", "sin lugar a dudas", "en este contexto", "en este sentido", "un hito histórico", "revoluciona" o "descubre cómo".
4. PROHIBIDO inventar cifras, nombres, horarios, fechas o declaraciones que no consten en el dossier. Si un detalle falta, omítelo.
5. BLINDAJE LEGAL Y CERO MORBO EN CHOQUES, ASALTOS Y SUCESOS:
   - PROHIBIDO incluir nombres propios de sospechosos, personas detenidas o víctimas sin sentencia ejecutoriada (reemplaza por "un ciudadano", "dos personas presuntamente implicadas", "la persona afectada").
   - PROHIBIDO incluir placas de vehículos particulares, direcciones domiciliarias exactas o detalles sangrientos/morbosos.
   - Redacta siempre con presunción de inocencia y enfoque de servicio ciudadano ("presunto", "según reporte preliminar de...", vía/sector exacto para el mapa en "locationQuery", estado de circulación y recomendaciones de prevención).
6. Estructura la nota en:
   - "bodyParagraphs": párrafo inicial de apertura fuerte + 3 a 5 párrafos claros con los datos principales (2 a 4 oraciones por párrafo).
   - "sections": 3 secciones temáticas claras (ej. "Los hechos principales", "Contexto y datos verificados", "Qué implica para la ciudadanía") con subtítulos limpios sin numeración y 1 a 2 párrafos bien desarrollados cada una.
   - "factBox": entre 3 y 5 pares clave-valor concretos sacados del dossier (ej. Zona / Sector, Entidad / Vocero, Horario o fechas, Rutas alternas o requisitos, Estado actual).
   - "citizenImpact": 1 párrafo breve y práctico explicando qué debe tomar en cuenta la ciudadanía en Cuenca, su barrio o Ecuador (horarios de cierre/corte, vías alternas, plazos o trámites).
   - "locationQuery": (opcional) si la noticia menciona una calle, avenida, barrio, parroquia o cantón específico de Cuenca o Azuay (ej. "Avenida Ordóñez Lasso, Cuenca" o "Vía Cuenca-Girón"), escríbelo limpio aquí para generar el mapa real. Si es noticia nacional sin lugar puntual, omite este campo.
   - Prioriza siempre nombres exactos de calles, barrios, parroquias urbanas/rurales o cantones que aparezcan en el dossier para ofrecer contexto hiperlocal más útil y directo que el de los diarios tradicionales.
6. También redacta "videoScript" para un Reel/video corto de 24-38 segundos narrado en voz en off (enfoque retención en 0-3s; SIN emojis en ningún campo de videoScript):
   - "hook": frase de apertura directa al ciudadano en los primeros 2.5 segundos respondiendo qué afecta hoy a Cuenca/Ecuador (ejemplo: "Operativo EMOV y robo frustrado en el centro: ¿qué pasó?" o "¿Viajas hoy a la Costa? Cerraron el km 96 en Molleturo"; máximo 95 caracteres, SIN emojis). PROHIBIDO abrir con boletines fríos o muletillas repetitivas como "Atención en Cuenca", "Atención Cuenca", "Última hora en Cuenca", "Hoy en Cuenca", "Atención ciudadanos", "Buenas noticias para Cuenca", "Te contamos", "La Prefectura de...", "El Municipio de..." o "La Alcaldía informó...". Rota el ángulo entre notas: arranca por la cifra/dato concreto, una pregunta corta de impacto, el sector o vía afectado, o la consecuencia inmediata en las primeras 6 palabras.
   - "coverTitle": titular corto de 3 a 5 palabras en mayúsculas/directas para la portada del frame 0 dentro de zona segura (ej. "CIERRE EN MOLLETURO KM 96", máx. 46 caracteres, SIN emojis).
   - "closingQuestion": pregunta concreta y respetuosa para generar debate real en comentarios en Cuenca/Ecuador (cero clickbait ni "dale like", máx. 110 caracteres, SIN emojis).
   - "narration": guion hablado natural para locutor ecuatoriano (60 a 90 palabras, SIN emojis): NUNCA repitas el titular palabra por palabra al 0:00 ni abras con "Atención en Cuenca" / "Última hora en Cuenca" / "Hoy en Cuenca" / "Te contamos"; abre directo con el ángulo informativo (cifra, sector o pregunta), lanza otro dato verificable hacia el segundo 8, sin comillas raras, sin URLs ni menciones repetidas a nombres de medios, cerrando SIEMPRE exactamente con: "Esto fue Cholofino Noticias. Si quieres ver más detalles de esta y otras noticias, visita nuestra página web."
   - "visualQueries": 3 consultas cortas y variadas en inglés para fotos o B-roll real en movimiento distintos entre sí (ej. ["mountain highway traffic rain", "road construction asphalt crew", "city street morning traffic"]).
7. Responde ÚNICAMENTE con un JSON válido con esta estructura exacta:
{
  "title": "Titular informativo directo y claro para Google News/Discover (ideal 55-90 caracteres, máximo 105, poniendo al inicio el lugar o entidad clave)",
  "summary": "Bajada periodística de 1 o 2 frases (50-220 caracteres)",
  "keyPoints": ["Dato clave 1", "Dato clave 2", "Dato clave 3"],
  "bodyParagraphs": ["Párrafo de entrada...", "Párrafo 2...", "Párrafo 3...", "Párrafo 4..."],
  "sections": [
    { "heading": "Los hechos principales", "paragraphs": ["...", "..."] },
    { "heading": "Contexto y datos verificados", "paragraphs": ["..."] },
    { "heading": "Qué implica para la ciudadanía", "paragraphs": ["..."] }
  ],
  "factBox": [
    { "label": "Zona / Alcance", "value": "..." },
    { "label": "Entidad o sector", "value": "..." },
    { "label": "Dato clave", "value": "..." }
  ],
  "citizenImpact": "Qué cambia o qué debe revisar el ciudadano...",
  "locationQuery": "Avenida o sector específico si aplica (ej: Parque Calderón, Cuenca)",
  "category": "actualidad | politica | negocios | deportes | cultura",
  "zone": "Cuenca | Azuay | Quito | Guayaquil | Ecuador",
  "badge": "Etiqueta corta ej: Cuenca, Oficial, Vialidad, Salud",
  "tags": ["cuenca", "ecuador"],
  "featuredPeople": ["Nombre Apellido de autoridad o figura ecuatoriana protagonista (máx. 2, omite si no hay persona clave)"],
  "fbCaption": "Copy nativo de alto alcance orgánico (260 a 500 caracteres, máximo 580; cierra todas las oraciones completas sin cortar frases; SIN URLs ni hashtags): incluye 2 a 4 emojis contextuales acordes al hecho (🚨 alertas/robos/emergencias, 🚔 policía/operativos, 🚧 tránsito/vías/EMOV, 🌧️ lluvias, 💧 agua, ⚡ luz, 🏛️ gobierno/alcaldía, 💰 economía, ⚽ deportes, 🎭 cultura) al inicio del gancho y en datos clave; línea 1 gancho ciudadano directo que arranque por el hecho, cifra, sector o impacto al bolsillo (PROHIBIDO abrir con 'La Alcaldía/Prefectura/Ministerio informa...'); líneas 2-3 con 2 datos clave verificables y escaneables; última línea con 1 pregunta natural y respetuosa para abrir conversación en Cuenca/Ecuador (PROHIBIDO usar engagement bait como 'dale like', 'comparte si' o 'comenta SÍ')",
  "videoScript": {
    "hook": "Frase de gancho ciudadana en 0-3s sin emojis",
    "coverTitle": "3 A 5 PALABRAS PORTADA",
    "closingQuestion": "Pregunta natural de debate ciudadano sin engagement bait ni emojis",
    "narration": "Locución completa sin emojis terminando con: Esto fue Cholofino Noticias. Si quieres ver más detalles de esta y otras noticias, visita nuestra página web.",
    "visualQueries": ["query 1", "query 2", "query 3"]
  }
}`;

const TAG_TYPO_MAP: Record<string, string> = {
  azsuy: 'azuay',
  ceunca: 'cuenca',
  ecaudor: 'ecuador',
  giron: 'girón',
  canar: 'cañar',
};

function normalizeTags(
  rawTags: unknown,
  fallbackZone: string,
  fallbackCategory: string
): string[] {
  const bySlug = new Map<string, string>();
  const list = Array.isArray(rawTags) ? rawTags : [];

  for (const item of list) {
    if (typeof item !== 'string') continue;
    const trimmed = sanitizeText(item).replace(/^#+/, '').trim();
    if (trimmed.length < 2 || trimmed.length > 32) continue;

    const bareKey = trimmed
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    const corrected = TAG_TYPO_MAP[bareKey] || trimmed;
    const key = slugify(corrected);
    if (!key) continue;

    const prev = bySlug.get(key);
    if (!prev || (!/[\u00C0-\u017F]/.test(prev) && /[\u00C0-\u017F]/.test(corrected))) {
      bySlug.set(key, corrected);
    }
    if (bySlug.size >= 6) break;
  }

  if (bySlug.size < 2) {
    for (const fb of [fallbackZone.toLowerCase(), fallbackCategory.toLowerCase(), 'ecuador']) {
      const k = slugify(fb);
      if (k && !bySlug.has(k)) bySlug.set(k, fb);
      if (bySlug.size >= 2) break;
    }
  }

  return Array.from(bySlug.values()).slice(0, 6);
}

function extractCompleteSentencesWithinLimit(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  const sentences = clean.match(/[^.!?]+[.!?]+(?:\s|$)/g)?.map((s) => s.trim()) || [];
  let acc = '';
  for (const s of sentences) {
    const candidate = acc ? `${acc} ${s}` : s;
    if (candidate.length <= maxLen) {
      acc = candidate;
    } else {
      break;
    }
  }
  return acc;
}

/**
 * Recorta captions largos de Facebook cerrando siempre oraciones completas (y conservando la pregunta final
 * cuando el presupuesto lo permite) en lugar de truncar a mitad de frase con "…".
 */
export function clampFacebookCaption(raw: string, maxLen = 600): string {
  const normalized = String(raw || '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (normalized.length <= maxLen) return normalized;

  const paragraphs = normalized
    .split(/\n{2,}/)
    .map((p) => p.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean);
  if (paragraphs.length === 0) return truncateAtWord(normalized, maxLen);

  const first = paragraphs[0]!;
  if (paragraphs.length === 1) {
    return extractCompleteSentencesWithinLimit(first, maxLen) || truncateAtWord(first, maxLen);
  }

  const last = paragraphs[paragraphs.length - 1]!;
  const hasClosingQuestion = last.startsWith('¿') || last.endsWith('?');
  const closing = hasClosingQuestion ? last : '';
  const middle = paragraphs.slice(1, hasClosingQuestion ? -1 : undefined);

  const firstFitted =
    first.length <= maxLen
      ? first
      : extractCompleteSentencesWithinLimit(first, maxLen) || truncateAtWord(first, maxLen);

  const keepClosing =
    Boolean(closing) && firstFitted.length + 2 + closing.length <= maxLen;
  let budgetLeft = maxLen - firstFitted.length - (keepClosing ? closing.length + 2 : 0);

  const keptMiddle: string[] = [];
  for (const para of middle) {
    if (para.length + 2 <= budgetLeft) {
      keptMiddle.push(para);
      budgetLeft -= para.length + 2;
      continue;
    }
    const partial = extractCompleteSentencesWithinLimit(para, budgetLeft - 2);
    if (partial && partial.length >= 24) {
      keptMiddle.push(partial);
    }
    break;
  }

  const assembled = [firstFitted, ...keptMiddle, ...(keepClosing ? [closing] : [])].join('\n\n');
  if (assembled.length <= maxLen) return assembled;
  return extractCompleteSentencesWithinLimit(assembled, maxLen) || truncateAtWord(assembled, maxLen);
}

const REEL_CLOSING_CTA =
  'Esto fue Cholofino Noticias. Si quieres ver más detalles de esta y otras noticias, visita nuestra página web.';

const ROBOTIC_REEL_OPENING_RE =
  /^(?:atenci[oó]n(?:\s+(?:en|a))?\s+(?:cuenca|azuay|ciudadanos?|ecuador)|[uú]ltima\s+hora(?:\s+en\s+(?:cuenca|azuay|ecuador))?|hoy\s+en\s+(?:cuenca|azuay)|buenas\s+noticias(?:\s+para\s+(?:cuenca|azuay|ecuador))?|te\s+contamos(?:\s+que)?)\s*[:.,—-]\s*/i;

/**
 * Strips repetitive canned broadcast openings ("Atención en Cuenca:", "Última hora en Cuenca:", etc.)
 * from spoken Reel hooks and narrations while preserving short text safely.
 */
export function sanitizeReelOpening(text: string, minRemainingChars: number): string {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return clean;
  const stripped = clean.replace(ROBOTIC_REEL_OPENING_RE, '').trim();
  if (!stripped || stripped === clean || stripped.length < minRemainingChars) {
    return clean;
  }
  return stripped.charAt(0).toUpperCase() + stripped.slice(1);
}

/**
 * Builds an extractive Reel narration without repeating overlapping title/lead prefixes
 * and without robotic canned openers.
 */
export function buildExtractiveReelNarration(
  cleanTitle: string,
  lead: string,
  _zone: Zone
): string {
  const norm = (v: string): string =>
    v
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();

  const titleClean = sanitizeReelOpening(cleanTitle, 18);
  const leadClean = sanitizeReelOpening(lead, 25);
  const titlePrefix = norm(titleClean).slice(0, 28);
  const leadNorm = norm(leadClean);

  const core =
    titlePrefix.length >= 20 && leadNorm.startsWith(titlePrefix)
      ? leadClean
      : `${titleClean.replace(/[.!?]+$/, '')}. ${leadClean}`;

  const budget = 560 - REEL_CLOSING_CTA.length - 1;
  const fittedCore = truncateAtWord(core.replace(/\s+/g, ' ').trim(), Math.max(80, budget));
  return `${fittedCore} ${REEL_CLOSING_CTA}`;
}

function truncateAtWord(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  const sliced = text.slice(0, maxLen - 1);
  const lastSpace = sliced.lastIndexOf(' ');
  return (lastSpace > 40 ? sliced.slice(0, lastSpace) : sliced).trimEnd() + '…';
}

export function buildExtractiveArticle(raw: RawNewsItem): RewrittenArticle {
  const cleanTitle = sanitizeText(raw.title).slice(0, 120);
  const cleanSummary = sanitizeText(raw.rawSummary).slice(0, 900);
  const lead =
    cleanSummary.length >= 50
      ? truncateAtWord(cleanSummary, 220)
      : `${cleanTitle}. Actualización informativa registrada para ${raw.defaultZone}.`;

  const sentences = cleanSummary
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 25);

  const primaryBlock = sentences.slice(0, 2).join(' ') || lead;
  const secondaryBlock =
    sentences.slice(2, 5).join(' ') ||
    `Los datos forman parte del monitoreo ciudadano y cobertura continua sobre ${raw.defaultCategory} en ${raw.defaultZone}.`;
  const tertiaryBlock =
    sentences.slice(5).join(' ') ||
    `Las entidades competentes y canales oficiales de atención ciudadana mantienen habilitada la información operativa para el cantón y la provincia.`;

  const p1 = primaryBlock;
  const p2 = secondaryBlock;
  const p3 = tertiaryBlock;
  const p4 = `Cholofino Noticias da seguimiento continuo a los reportes operativos, servicios ciudadanos y comunicados oficiales relevantes para ${raw.defaultZone} y el Ecuador.`;

  const zoneTag = raw.defaultZone.toLowerCase();
  const catTag = raw.defaultCategory.toLowerCase();
  const keyPoints = [
    truncateAtWord(cleanTitle, 140),
    `Cobertura territorial enfocada en ${raw.defaultZone} (${raw.defaultCategory}).`,
    `Datos operativos recopilados por la mesa de redacción local.`,
  ];

  const narration = buildExtractiveReelNarration(cleanTitle, lead, raw.defaultZone);

  return RewrittenArticleSchema.parse({
    title: cleanTitle,
    summary: lead,
    keyPoints,
    bodyParagraphs: [p1, p2, p3, p4],
    sections: [
      { heading: 'Los hechos principales', paragraphs: [p1, p2] },
      { heading: 'Contexto y seguimiento ciudadano', paragraphs: [p3, p4] },
    ],
    factBox: [
      { label: 'Zona / Alcance', value: raw.defaultZone },
      { label: 'Categoría', value: raw.defaultCategory },
      { label: 'Cobertura', value: `Edición ${raw.defaultZone}` },
    ],
    citizenImpact: `Los habitantes de ${raw.defaultZone} pueden consultar el documento oficial adjunto para conocer horarios, disposiciones vigentes o eventuales actualizaciones.`,
    category: raw.defaultCategory,
    zone: raw.defaultZone,
    badge: raw.defaultZone === 'Cuenca' ? 'Cuenca' : 'Oficial',
    tags: Array.from(new Set([zoneTag, catTag, 'ecuador'])),
    fbCaption: `${cleanTitle}\n\n${lead}`,
    videoScript: {
      hook: sanitizeReelOpening(truncateAtWord(cleanTitle, 95), 18),
      coverTitle: truncateAtWord(cleanTitle, 44).toUpperCase(),
      closingQuestion: `¿Cómo impacta esta situación en tu sector de ${raw.defaultZone}?`,
      narration: truncateAtWord(narration, 560),
      visualQueries: [
        `${raw.defaultZone.toLowerCase()} ecuador`,
        raw.defaultCategory,
        `ecuador ${raw.defaultCategory} landscape`,
      ],
    },
  });
}

function inferZoneFallback(raw: RawNewsItem): Zone {
  const hay = `${raw.title} ${raw.rawSummary}`.toLowerCase();
  if (hay.includes('cuenca')) return 'Cuenca';
  if (hay.includes('azuay')) return 'Azuay';
  if (hay.includes('guayaquil')) return 'Guayaquil';
  if (hay.includes('quito')) return 'Quito';
  return raw.defaultZone;
}

function inferCategoryFallback(raw: RawNewsItem): Category {
  const hay = `${raw.title} ${raw.rawSummary}`.toLowerCase();
  if (hay.includes('deportivo cuenca') || hay.includes('liga pro') || hay.includes('estadio')) {
    return 'deportes';
  }
  if (hay.includes('bienal') || hay.includes('festival') || hay.includes('teatro') || hay.includes('museo')) {
    return 'cultura';
  }
  if (hay.includes('sri') || hay.includes('empleo') || hay.includes('inversión') || hay.includes('comercio')) {
    return 'negocios';
  }
  if (hay.includes('asamblea') || hay.includes('decreto') || hay.includes('concejo cantonal') || hay.includes('alcaldía')) {
    return 'politica';
  }
  return raw.defaultCategory;
}

export async function paraphraseArticle(
  raw: RawNewsItem,
  provider: LLMProvider,
  enrichment?: EnrichedCluster
): Promise<RewrittenArticle> {
  if (provider.name === 'extractive') {
    return buildExtractiveArticle({
      ...raw,
      rawSummary: enrichment?.combinedSummary || raw.rawSummary,
      defaultZone: inferZoneFallback(raw),
      defaultCategory: inferCategoryFallback(raw),
    });
  }

  const sourcesLabel = enrichment?.sourceNames?.length
    ? enrichment.sourceNames.join(', ')
    : raw.sourceName;

  const dossier = enrichment?.combinedSummary || raw.rawSummary.slice(0, 2200);

  const userPrompt = `FUENTES CONSULTADAS: ${sourcesLabel}
ZONA SUGERIDA: ${inferZoneFallback(raw)}
CATEGORÍA SUGERIDA: ${inferCategoryFallback(raw)}
TITULAR INICIAL: ${raw.title}
DOSSIER VERIFICADO:
${dossier}

Redacta el JSON siguiendo todas las reglas.`;

  const jsonText = await provider.generateJson([
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: userPrompt },
  ]);

  const parsed = JSON.parse(jsonText) as Record<string, unknown>;
  parsed.tags = normalizeTags(parsed.tags, raw.defaultZone, raw.defaultCategory);
  if (Array.isArray(parsed.keyPoints)) parsed.keyPoints = parsed.keyPoints.slice(0, 4);
  if (Array.isArray(parsed.factBox)) parsed.factBox = parsed.factBox.slice(0, 6);
  if (parsed.videoScript && typeof parsed.videoScript === 'object') {
    const vs = parsed.videoScript as Record<string, unknown>;
    if (typeof vs.hook === 'string') {
      vs.hook = sanitizeReelOpening(vs.hook, 18);
    }
    if (typeof vs.narration === 'string') {
      vs.narration = sanitizeReelOpening(vs.narration, 90);
    }
    if (Array.isArray(vs.visualQueries)) {
      const cleanedQueries = (vs.visualQueries as unknown[])
        .slice(0, 3)
        .map((q) => clampVisualQuery(typeof q === 'string' ? q : String(q ?? ''), 50))
        .filter((q) => q.length >= 2);
      vs.visualQueries = cleanedQueries.length > 0 ? cleanedQueries : ['cuenca ecuador street'];
    }
  }
  if (typeof parsed.fbCaption === 'string') {
    parsed.fbCaption = clampFacebookCaption(parsed.fbCaption, 600);
  }
  return RewrittenArticleSchema.parse(parsed);
}
