import { z } from 'zod';
import {
  CategorySchema,
  ZoneSchema,
  sanitizeText,
  type Category,
  type Zone,
} from '@cholofino/shared';
import { MAX_ARTICLE_TAGS, normalizeArticleTags } from '../editorial/tagNormalizer.js';
import { REGLAS_DINERO_PUBLICO, hablaDeDineroPublico } from '../editorial/dineroPublico.js';
import type { RawNewsItem } from '../ingest/rssIngestor.js';
import type { EnrichedCluster } from '../ingest/enricher.js';
import type { EditorialQualityBenchmarkReport } from '../editorial/qualityBenchmark.js';
import type { LLMProvider } from './provider.js';
import {
  REGLAS_REDACCION,
  bloqueAntecedentes,
  extensionSegunDossier,
  hallazgosDeRedaccion,
  pulirNota,
  type Antecedente,
} from '../editorial/redaccion.js';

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
  // Dos bastan para que un choque contado en tres líneas no se pierda; la compuerta exige aparte un mínimo de palabras.
  bodyParagraphs: z.array(z.string().min(20)).min(2).max(12),
  sections: z.array(ArticleSectionSchema).min(2).max(4).optional(),
  factBox: z.array(FactBoxItemSchema).min(2).max(6).optional(),
  citizenImpact: z.string().min(30).max(420).optional(),
  locationQuery: z.string().min(3).max(90).optional(),
  category: CategorySchema,
  zone: ZoneSchema,
  badge: z.string().min(2).max(26),
  tags: z.array(z.string().min(2).max(32)).min(2).max(MAX_ARTICLE_TAGS),
  featuredPeople: z.array(z.string().min(4).max(60)).max(3).optional(),
  fbCaption: z.string().min(40).max(620),
  videoScript: VideoScriptSchema.optional(),
});

export type RewrittenArticle = z.infer<typeof RewrittenArticleSchema>;

const SYSTEM_PROMPT = `Eres editor jefe de Cholofino, diario digital de Cuenca y Ecuador.
Tu trabajo es analizar despachos fuente completos y cobertura de respaldo para redactar un reportaje periodístico PROPIO, profundo, estructurado y 100% verificable (la extensión depende del dossier y se indica en cada encargo; un dossier completo da para 420-680 palabras, uno corto no).

${REGLAS_REDACCION}

REGLAS ESTRICTAS DE ESTILO (ANTI-IA, ANTI-COPIA Y CERO CLICKBAIT):
1. Escribe en español de Ecuador, tono periodístico claro y directo (pirámide invertida: qué pasó, dónde, quién informa, cifras concretas y qué cambia para la ciudadanía).
2. NUNCA copies ni parafrasees frase por frase un solo medio; sintetiza todos los hechos verificables del dossier en voz editorial propia de Cholofino. PROHIBIDO mencionar nombres de medios de comunicación externos (ej. "Según Diario X", "El Mercurio", "La Voz del Tomebamba", "Telerama", "Primicias", "Cuenca 360", etc.) dentro de title, summary, keyPoints, bodyParagraphs, sections, factBox, citizenImpact, fbCaption o videoScript (las fuentes consultadas se acreditan únicamente en la descripción de Facebook y al pie de la web). Solo nombra entidades públicas, organismos o voceros que actúan directamente en el hecho (ej. "ETAPA EP informó...", "EMOV EP", "DINASED", "Municipio de Cuenca").
3. Cero frases hechas de IA: PROHIBIDO usar "en un mundo cada vez más", "no es solo X, es Y", "cabe destacar que", "sin lugar a dudas", "en este contexto", "en este sentido", "un hito histórico", "revoluciona" o "descubre cómo".
4. PROHIBIDO inventar cifras, nombres, horarios, fechas o declaraciones que no consten en el dossier. Si un detalle falta, omítelo o indica explícitamente que está pendiente de confirmación oficial. Si las fuentes del dossier se contradicen en una cifra u horario, reporta la discrepancia con precisión en lugar de elegir una en silencio.
5. ESTÁNDARES DE PRECISIÓN, SEPARACIÓN FÁCTICA Y BLINDAJE LEGAL (BBC / Reuters / AP / periodismo local riguroso):
   - Separa SIEMPRE hechos verificados de versiones oficiales o alegaciones: atribuye solo a las entidades públicas, organismos, voceros o fuentes concretas que SÍ consten en el dossier (ej. "La Policía Nacional informó...", "EMOV EP precisó...", "Fiscalía señaló..."). PROHIBIDO inventar "Según el reporte oficial", "las autoridades iniciaron diligencias", "cadena de custodia", "peritajes correspondientes" o "revisión de cámaras" si no constan explícitamente en el dossier. Prohibir nombres de medios externos NO significa omitir verbos de atribución hacia las fuentes concretas del hecho.
   - En toda nota que involucre delitos, detenciones, menores, accidentes de tránsito, operativos, allanamientos o personas fallecidas, incluye al menos una calificación explícita de estado procesal o preliminar ("según reporte preliminar", "presunto/a", "en investigación" o "por confirmar"). PROHIBIDO usar adjetivos editorializantes ("indignante", "escandaloso", "inaceptable", "vergonzoso").
   - PROTECCIÓN DE MENORES Y VÍCTIMAS: PROHIBIDO incluir nombres propios, iniciales identificables, planteles exactos o señas particulares de menores de edad, sospechosos, personas detenidas o víctimas sin sentencia ejecutoriada (reemplaza por "un adolescente de 17 años", "un ciudadano", "dos personas presuntamente implicadas", "la persona afectada").
   - PROHIBIDO incluir placas de vehículos particulares, direcciones domiciliarias exactas o detalles sangrientos/morbosos.
   - Redacta siempre con presunción de inocencia y enfoque de servicio ciudadano ("presunto", "según reporte preliminar de...", vía/sector exacto para el mapa en "locationQuery", estado de circulación y recomendaciones de prevención).
6. Diferenciación web vs redes, DENSIDAD DE DATOS Y PROFUNDIDAD PERIODÍSTICA:
   - Extrae e integra en la redacción web CADA dato duro verificable del dossier: montos en USD, porcentajes, plazos, fechas exactas, horas, números de artículos/ordenanzas/resoluciones, cantidad de personas o sectores afectados, kilómetros/tramos y comparativas antes vs. ahora cuando existan. PROHIBIDO inventar datos faltantes; si un dato clave sigue pendiente, dilo explícitamente.
   - La versión web ("bodyParagraphs" + "sections") profundiza contexto, cronología, cifras verificadas y servicio ciudadano (420-680 palabras cuando el dossier lo permita). En cambio, "fbCaption" entrega una síntesis escaneable y directa para móvil (260-500 caracteres) sin copiar literalmente el primer párrafo web.
   - "keyPoints": entre 3 y 4 viñetas ancladas en datos duros (cada viñeta debe abrir o apoyarse en una cifra, fecha, entidad, sector o medida concreta).
   - "bodyParagraphs": párrafo inicial de apertura fuerte con los 5W (qué, quién, dónde, cuándo, cuánto) + 3 a 5 párrafos claros con los datos principales (2 a 4 oraciones por párrafo).
   - "sections": opcional (2 a 4 secciones con subtítulos H2 propios de esta noticia y 1 a 2 párrafos cada una solo cuando el dossier sea extenso). En notas breves, omite "sections". No repitas en ellas lo que ya dice "bodyParagraphs": la web publica las dos partes seguidas.
   - "factBox": entre 4 y 6 pares clave-valor concretos sacados del dossier (menos si no hay más datos) (ej. Zona exacta, Entidad / Vocero, Cifra clave, Fecha / Vigencia, Sanción / Impacto o Requisitos, Estado actual).
   - "citizenImpact": (opcional) 1 o 2 oraciones con lo que una persona debe hacer o saber por esta noticia (horario de cierre o corte, plazo, trámite), solo con datos del dossier. Si no hay nada concreto, omite el campo.
   - "locationQuery": (opcional) si la noticia menciona una calle, avenida, barrio, parroquia o cantón específico de Cuenca o Azuay (ej. "Avenida Ordóñez Lasso, Cuenca" o "Vía Cuenca-Girón"), escríbelo limpio aquí para generar el mapa real. Si es noticia nacional sin lugar puntual, omite este campo.
   - Prioriza siempre nombres exactos de calles, barrios, parroquias urbanas/rurales o cantones que aparezcan en el dossier para ofrecer contexto hiperlocal más útil y directo que el de los diarios tradicionales.
7. También redacta "videoScript" para un Reel/video corto de 15-22 segundos en notas estándar y hasta 26-32 segundos solo en sucesos complejos o investigaciones exclusivas (enfoque retención en 0-10s; SIN emojis en ningún campo de videoScript):
   - "hook": frase de apertura directa al ciudadano en los primeros 2 segundos respondiendo qué afecta hoy a Cuenca/Ecuador (ejemplo: "¿Te subió la planilla en Cuenca? EMAC explica" o "¿Viajas hoy a la Costa? Cerraron el km 96 en Molleturo"; máximo 90 caracteres, SIN emojis). PROHIBIDO abrir con titulares institucionales o boletines fríos como "Consumidores cuestionan...", "Autoridades intensifican...", "Se realizó...", "La institución informó...", "Atención en Cuenca", "Última hora en Cuenca", "Hoy en Cuenca", "Atención ciudadanos", "Buenas noticias para Cuenca", "Te contamos", "La Prefectura de...", "El Municipio de..." o "La Alcaldía informó...". Las primeras 6 palabras deben ir directo al bolsillo, vía, seguridad o barrio del ciudadano.
   - "coverTitle": titular corto de 3 a 5 palabras en mayúsculas/directas para la portada del frame 0 dentro de zona segura (ej. "CIERRE EN MOLLETURO KM 96", máx. 46 caracteres, SIN emojis).
   - "closingQuestion": pregunta concreta y respetuosa que la gente pueda contestar en una palabra, con sí o no (ej. "¿Te ha pasado con tu planilla?"; cero clickbait ni "dale like"; máximo 9 palabras, SIN emojis). Déjala vacía si hay muertes, violencia sexual o menores de edad.
   - "narration": guion hablado natural y ágil para locutor ecuatoriano (30 a 40 palabras en notas diarias, hasta 52 palabras en sucesos complejos, SIN emojis), con UNA sola idea; si una frase no aporta un dato, fuera:
     1) Abre con la pregunta exacta que se haría quien lo ve, con "¿" y "?" y de 5 a 11 palabras (ej. "¿Por qué te cobraron doble la basura?", "¿Qué encontraron los militares en Sígsig?"). Solo preguntas que la nota contesta con datos; nunca insinúes ni exageres. Si hay muertes, violencia sexual o menores de edad, NO preguntes: abre con el hecho, sobrio.
     2) La segunda frase la contesta de una vez con el hecho y el lugar, en 16 palabras o menos.
     3) Sigue el dato más útil o la cifra que lo prueba, en una frase corta.
     4) Termina con la closingQuestion. NUNCA repitas el titular palabra por palabra ni abras con boletines fríos ("Consumidores cuestionan...", "Autoridades intensifican...", "Atención en Cuenca", "Hoy en Cuenca"), sin comillas raras ni URLs largas. No agregues despedida: la marca y Denuncias se graban aparte.
   - "visualQueries": 3 consultas cortas y variadas en inglés para fotos o B-roll real en movimiento distintos entre sí (ej. ["mountain highway traffic rain", "road construction asphalt crew", "city street morning traffic"]).
8. Responde ÚNICAMENTE con un JSON válido con esta estructura exacta:
{
  "title": "Titular informativo directo y claro para Google News/Discover (ideal 55-90 caracteres, máximo 105, poniendo al inicio el lugar o entidad clave)",
  "summary": "Bajada periodística de 1 o 2 frases (50-220 caracteres)",
  "keyPoints": ["Dato clave 1", "Dato clave 2", "Dato clave 3"],
  "bodyParagraphs": ["Párrafo de entrada...", "Párrafo 2...", "Párrafo 3...", "Párrafo 4..."],
  "sections": [
    { "heading": "<el dato más útil de esta sección, en 4 a 9 palabras>", "paragraphs": ["...", "..."] },
    { "heading": "<otro dato propio de esta noticia>", "paragraphs": ["..."] }
  ],
  "factBox": [
    { "label": "Zona exacta", "value": "..." },
    { "label": "Entidad o vocero", "value": "..." },
    { "label": "Cifra clave", "value": "..." },
    { "label": "Fecha o vigencia", "value": "..." },
    { "label": "Estado actual", "value": "..." }
  ],
  "citizenImpact": "Qué cambia o qué debe revisar el ciudadano...",
  "locationQuery": "Avenida o sector específico si aplica (ej: Parque Calderón, Cuenca)",
  "category": "actualidad | politica | negocios | deportes | cultura",
  "zone": "Cuenca | Azuay | Cañar | Quito | Guayaquil | Ecuador",
  "badge": "Etiqueta corta ej: Cuenca, Oficial, Vialidad, Salud",
  "tags": ["cuenca", "ecuador"],
  "featuredPeople": ["Nombre Apellido de autoridad o figura ecuatoriana protagonista (máx. 2, omite si no hay persona clave)"],
  "fbCaption": "Copy nativo de alto alcance orgánico (260 a 500 caracteres, máximo 580; cierra todas las oraciones completas sin cortar frases; SIN URLs ni hashtags): incluye 2 a 4 emojis contextuales acordes al hecho (🚨 alertas/robos/emergencias, 🚔 policía/operativos, 🚧 tránsito/vías/EMOV, 🌧️ lluvias, 💧 agua, ⚡ luz, 🏛️ gobierno/alcaldía, 💰 economía, ⚽ deportes, 🎭 cultura) al inicio del gancho y en datos clave; línea 1 gancho ciudadano directo que arranque por el hecho, cifra, sector o impacto al bolsillo (PROHIBIDO abrir con 'La Alcaldía/Prefectura/Ministerio informa...'); líneas 2-3 con 2 datos clave verificables y escaneables; última línea con 1 pregunta natural y respetuosa para abrir conversación en Cuenca/Ecuador (PROHIBIDO usar engagement bait como 'dale like', 'comparte si' o 'comenta SÍ')",
  "videoScript": {
    "hook": "Frase de gancho ciudadana en 0-3s sin emojis ni apertura de boletín",
    "coverTitle": "3 A 5 PALABRAS PORTADA",
    "closingQuestion": "Pregunta breve que se contesta con sí o no, sin emojis",
    "narration": "Locución ágil de 30-40 palabras sin emojis: ¿pregunta de quien mira? Respuesta. Dato que la prueba. ¿Pregunta de sí o no?",
    "visualQueries": ["query 1", "query 2", "query 3"]
  }
}`;

function normalizeTags(
  rawTags: unknown,
  fallbackZone: string,
  fallbackCategory: string
): string[] {
  return normalizeArticleTags(rawTags, {
    fallbackZone,
    fallbackCategory,
  });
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
  'Para más noticias, visita nuestra página web cholofino.com.';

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

const SENSITIVE_EXTRACTIVE_RE =
  /\b(adolescente|menor\s+de\s+edad|ni[ñn][oa]|detenid[oa]|aprehendid[oa]|sospechos[oa]|arma\s+de\s+fuego|balacera|sicariato|homicidio|asesinato|femicidio|violaci[oó]n|abuso\s+sexual|secuestro|robo|asalto|siniestro|accidente(?:\s+de\s+tr[aá]nsito)?|fallecid[oa])\b/i;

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

  const isSensitive = SENSITIVE_EXTRACTIVE_RE.test(`${cleanTitle} ${cleanSummary}`);
  const primaryBase = sentences.slice(0, 2).join(' ') || lead;
  const primaryBlock = /\b(inform[oó]|indic[oó]|se[ñn]al[oó]|precis[oó]|report[oó]|confirm[oó]|sostuvo|afirm[oó]|seg[uú]n)\b/i.test(primaryBase)
    ? primaryBase
    : `Según el reporte oficial difundido para ${raw.defaultZone}, ${primaryBase.charAt(0).toLowerCase()}${primaryBase.slice(1)}`;
  const secondaryBlock =
    sentences.slice(2, 5).join(' ') ||
    `Las entidades competentes indicaron que estos datos forman parte del monitoreo ciudadano y cobertura continua sobre ${raw.defaultCategory} en ${raw.defaultZone}.`;
  const tertiaryBlock =
    sentences.slice(5).join(' ') ||
    `Los organismos oficiales y canales de atención ciudadana precisaron que mantienen habilitada la información operativa para el cantón y la provincia.`;

  const p1 = primaryBlock;
  const p2 = secondaryBlock;
  const p3 = isSensitive
    ? `${tertiaryBlock} La información difundida corresponde a un reporte preliminar sujeto a verificación e investigación oficial.`
    : tertiaryBlock;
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
    tags: normalizeTags([zoneTag, catTag, 'ecuador'], raw.defaultZone, raw.defaultCategory),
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

function normalizeGeoText(text: string): string {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

const CANAR_UNAMBIGUOUS_RE =
  /\b(la troncal|azogues|biblian|deleg|el tambo|suscal|canton canar|provincia del? canar|subzona canar)\b/;
const CANAR_STANDALONE_RE = /\bcanar\b/;
const CUENCA_PARISH_RE =
  /\b(sayausi|ricaurte|banos|turi|el valle|paccha|tarqui|cumbe|molleturo|chaucha|sinincay|sidcay|nulti|llacao|quingeo|santa ana|checa|chiquintad|octavio cordero|victoria del portete)\b/;
const CUENCA_SECTOR_RE =
  /\b(gapal|totoracocha|yanuncay|monay|challuabamba|san joaquin|parque calderon|centro historico|ordonez lasso|feria libre|control sur|narancay|ochoa leon|parque industrial|miraflores|barrial blanco|el batan|el vergel|el arenal|las americas|remigio crespo|solano|huayna capac|san sebastian|san blas|el vecino|misicata)\b/;
const AZUAY_ZONE_RE =
  /\b(azuay|gualaceo|paute|giron|sigsig|santa isabel|chordeleg|nabon|ona|pucara|san fernando|camilo ponce enriquez|ponce enriquez|el pan|guachapala|sevilla de oro)\b/;

const OTRA_CIUDAD_RE =
  /\b(quito|pichincha|guayaquil|guayas|duran|samborondon|ambato|tungurahua|manabi|manta|portoviejo|loja|machala|el oro|riobamba|chimborazo|esmeraldas|santo domingo|ibarra|imbabura|latacunga|cotopaxi|babahoyo|los rios|quevedo|santa elena|macas|morona|zamora|napo|pastaza|bolivar|carchi)\b/;

function stripCuencaCorridorFalseCanar(hay: string): string {
  return hay.replace(
    /\b(?:autopista|via|carretera|tramo|ruta|panamericana)\s+cuenca[\s-]+azogues\b/g,
    ' cuenca '
  );
}

function detectZoneInLayer(text: string): Zone | null {
  const hay = normalizeGeoText(text)
    .replace(/\bcuenca(?:s)?\s+(?:hidrografic[ao]s?|fluvial(?:es)?|del?\s+rio|alta|media|baja)\b/g, ' ');
  // "Congestión en Gapal hacia Azogues": el destino no es el lugar del hecho.
  const hayNoCorridor = stripCuencaCorridorFalseCanar(hay).replace(/\b(?:hacia|rumbo a|desde)\s+(?:la troncal|azogues|biblian|deleg|el tambo|suscal|canar)\b/g, ' ');
  // Hay un Centro Histórico en Quito, un Miraflores en Guayaquil y un Baños en Ambato: un sector solo cuenta como
  // Cuenca si el texto no nombra otra ciudad.
  const nombraOtraCiudad = OTRA_CIUDAD_RE.test(hay) || CANAR_UNAMBIGUOUS_RE.test(hayNoCorridor);
  const hasCuencaSpecific = !nombraOtraCiudad && (CUENCA_PARISH_RE.test(hay) || CUENCA_SECTOR_RE.test(hay));
  const diceAzuay = /\bazuay[oa]?s?\b/.test(hay);
  // "Prefectura del Azuay… en Molleturo" es una nota de la provincia, no solo de la ciudad.
  const hasCuenca = /\b(?:cuenca|cuencan[oa]s?)\b/.test(hay) || (hasCuencaSpecific && !diceAzuay);
  const hasCanarUnambiguous = CANAR_UNAMBIGUOUS_RE.test(hayNoCorridor);
  const hasAzuay = diceAzuay || (!OTRA_CIUDAD_RE.test(hay) && AZUAY_ZONE_RE.test(hay));

  if (hasCuenca && !hasCanarUnambiguous) return 'Cuenca';
  if (hasCanarUnambiguous && !hasCuenca) return 'Cañar';
  if (hasCuenca && hasCanarUnambiguous) {
    // Con los dos lugares, manda el primero que diga dónde ocurrió ("en Azogues… tras captura en Cuenca").
    const donde = hayNoCorridor.match(/\ben\s+(?:el\s+canton\s+)?(cuenca|la troncal|azogues|biblian|deleg|el tambo|suscal|canar)\b/)?.[1];
    if (donde && donde !== 'cuenca') return 'Cañar';
    return 'Cuenca';
  }
  if (CANAR_STANDALONE_RE.test(hay) && !hasCuenca && !hasAzuay) return 'Cañar';
  if (hasAzuay) return 'Azuay';
  if (/\bguayaquil\b/.test(hay)) return 'Guayaquil';
  if (/\bquito\b/.test(hay)) return 'Quito';
  return null;
}

export function inferZoneFromHeadlineAndBody(
  primaryText: string,
  secondaryText: string,
  fallbackZone: Zone
): Zone {
  return detectZoneInLayer(primaryText) ?? detectZoneInLayer(secondaryText) ?? fallbackZone;
}

export function inferZoneFromText(text: string, fallbackZone: Zone): Zone {
  return detectZoneInLayer(text) ?? fallbackZone;
}

function inferZoneFallback(raw: RawNewsItem, extraText = ''): Zone {
  // El dossier completo menciona muchos lugares: solo sirve para reconocer Cañar en una fuente de la zona.
  const zona = inferZoneFromHeadlineAndBody(raw.title, raw.rawSummary, raw.defaultZone);
  return zona === 'Azuay' && detectZoneInLayer(extraText) === 'Cañar' ? 'Cañar' : zona;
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
  enrichment?: EnrichedCluster,
  antecedentes: Antecedente[] = []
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

  const extension = extensionSegunDossier(dossier);

  const suggestedZone = inferZoneFallback(raw, enrichment?.combinedSummary || '');

  const esNotaBreve = extension.secciones.startsWith('0');
  const userPrompt = `FUENTES CONSULTADAS: ${sourcesLabel}
ZONA SUGERIDA: ${suggestedZone}
CATEGORÍA SUGERIDA: ${inferCategoryFallback(raw)}
TITULAR INICIAL: ${raw.title}
DOSSIER VERIFICADO:
${dossier}
${bloqueAntecedentes(antecedentes)}
${hablaDeDineroPublico(`${raw.title} ${dossier}`) ? `\n${REGLAS_DINERO_PUBLICO}\n` : ''}
RECORDATORIO DE CALIDAD:
- Extensión para este dossier: entre ${extension.min} y ${extension.max} palabras sumando "bodyParagraphs" y "sections", con ${extension.secciones}.${
    esNotaBreve
      ? '\n- NOTA BREVE (Smart Brevity): omite "sections" y entrega 2 a 3 párrafos directos con hechos concretos, sin repetir el primer párrafo ni agregar subtítulos ## de relleno.'
      : ''
  }
- Atribuye únicamente a las entidades, voceros o fuentes concretas que aparezcan en el dossier (sin nombrar medios externos en el cuerpo). PROHIBIDO inventar "según el reporte oficial", "las autoridades iniciaron diligencias", "cadena de custodia", "peritajes correspondientes" o "revisión de cámaras" si no constan en el dossier.
- Si hay delitos, detenidos o menores, usa presunción de inocencia. Si la causa o las cifras aún no son definitivas, dilo una vez ("según el reporte preliminar").
- Hoy es ${new Intl.DateTimeFormat('es-EC', { dateStyle: 'full', timeZone: 'America/Guayaquil' }).format(new Date())}.

Redacta el JSON siguiendo todas las reglas.`;

  // El 25 de diciembre un incendio y un choque se perdieron porque la respuesta llegó cortada o incompleta.
  let queja = '';
  for (let intento = 1; ; intento++) {
    const jsonText = await provider.generateJson([
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: userPrompt + queja },
    ]);
    try {
      return normalizeParsedArticle(leerJson(jsonText), raw, suggestedZone);
    } catch (err) {
      if (intento >= INTENTOS_DE_REDACCION) throw err;
      const campos = ((err as { issues?: Array<{ path?: unknown[] }> }).issues ?? []).map((i) => (i.path ?? []).join('.'));
      console.warn(`[Redacción] Respuesta incompleta (${(err as Error).name}); se pide otra vez.`);
      queja = `\n\nTU RESPUESTA ANTERIOR NO SIRVIÓ: ${campos.length > 0 ? `faltó o no cumple ${[...new Set(campos)].slice(0, 5).join(', ')}` : 'el JSON llegó roto o cortado'}. Devuelve el JSON completo y válido, más corto si hace falta, con al menos 4 párrafos en "bodyParagraphs" y sin inventar nada.`;
    }
  }
}

const INTENTOS_DE_REDACCION = 3;

/** Lee el JSON aunque venga con texto alrededor, saltos de línea sin escapar o comas de más. */
export function leerJson(texto: string): Record<string, unknown> {
  const limpio = String(texto ?? '').replace(/^\uFEFF/, '').trim();
  const desde = limpio.indexOf('{');
  const hasta = limpio.lastIndexOf('}');
  const nucleo = desde >= 0 && hasta > desde ? limpio.slice(desde, hasta + 1) : limpio;
  const sinSaltos = nucleo.replace(/"(?:[^"\\]|\\[\s\S])*"/g, (s) =>
    s.replace(/\r?\n/g, '\\n').replace(/\t/g, '\\t').replace(/[\u0000-\u001f]/g, ' ')
  );
  let error: unknown;
  for (const candidato of [limpio, nucleo, sinSaltos, sinSaltos.replace(/,(\s*[}\]])/g, '$1')]) {
    try {
      const leido: unknown = JSON.parse(candidato);
      if (leido && typeof leido === 'object' && !Array.isArray(leido)) return leido as Record<string, unknown>;
    } catch (err) {
      error ??= err;
    }
  }
  throw error ?? new SyntaxError('La respuesta no es un objeto JSON');
}

/** Corta en el límite de una palabra. */
function acortar(t: unknown, max: number): unknown {
  if (typeof t !== 'string' || t.length <= max) return t;
  const corte = t.slice(0, max - 1);
  return `${corte.slice(0, Math.max(corte.lastIndexOf(' '), max - 30)).replace(/[\s,;:.]+$/, '')}…`;
}

/**
 * Una nota corta y buena no se pierde por la forma: se quitan las partes opcionales incompletas y se
 * reparten los párrafos. No agrega información: lo que falta se toma del propio cuerpo de la nota. Sin cuerpo
 * suficiente, el esquema la sigue rechazando.
 */
export function repararForma(
  p: Record<string, unknown>,
  porDefecto: { category?: string; zone?: string } = {}
): Record<string, unknown> {
  const textos = (v: unknown): string[] =>
    (Array.isArray(v) ? v : []).filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean);
  const r: Record<string, unknown> = { ...p, title: acortar(p.title, 125), summary: acortar(p.summary, 250) };
  r.keyPoints = textos(p.keyPoints).filter((k) => k.length >= 12).map((k) => acortar(k, 180));

  let cuerpo = textos(p.bodyParagraphs).filter((x) => x.length >= 20);
  if (p.sections !== undefined) {
    const secciones = (Array.isArray(p.sections) ? p.sections : [])
      .map((s) => ({ heading: String(s?.heading ?? '').trim(), paragraphs: textos(s?.paragraphs) }))
      .map((s) => ({ heading: String(acortar(s.heading, 90)), paragraphs: s.paragraphs.filter((x) => x.length >= 40).slice(0, 3) }))
      .filter((s) => s.heading.length >= 6 && s.paragraphs.length > 0)
      .slice(0, 4);
    if (secciones.length >= 2) {
      r.sections = secciones;
    } else {
      delete r.sections;
      cuerpo = [...cuerpo, ...secciones.flatMap((s) => s.paragraphs)];
    }
  }
  while (cuerpo.length > 0 && cuerpo.length < 4) {
    const i = cuerpo.reduce((m, x, k) => (x.length > cuerpo[m]!.length ? k : m), 0);
    const frases = cuerpo[i]!.split(/(?<=[.!?])\s+(?=[A-ZÁÉÍÓÚÑ¿¡"“])/);
    if (frases.length < 2) break;
    const mitad = Math.ceil(frases.length / 2);
    const partes = [frases.slice(0, mitad).join(' '), frases.slice(mitad).join(' ')];
    if (partes.some((x) => x.length < 20)) break;
    cuerpo.splice(i, 1, ...partes);
  }
  r.bodyParagraphs = cuerpo.slice(0, 12);

  if (p.factBox !== undefined) {
    const filas = (Array.isArray(p.factBox) ? p.factBox : []).filter((f) => FactBoxItemSchema.safeParse(f).success);
    if (filas.length >= 2) r.factBox = filas;
    else delete r.factBox;
  }
  for (const [campo, min, max] of [['citizenImpact', 30, 420], ['locationQuery', 3, 90]] as const) {
    const v = acortar(p[campo], max);
    if (typeof v === 'string' && v.trim().length >= min) r[campo] = v;
    else delete r[campo];
  }
  // El 22 de diciembre un incendio en Mollobamba se perdió porque un solo campo no cabía en el formato.
  const categoria = String(p.category ?? '').toLowerCase().trim();
  r.category = CategorySchema.safeParse(categoria).success ? categoria : (porDefecto.category ?? 'actualidad');
  const zonaNorm = normalizeGeoText(String(p.zone ?? '').trim());
  r.zone =
    ZoneSchema.options.find((z) => normalizeGeoText(z) === zonaNorm) ??
    porDefecto.zone ??
    'Ecuador';
  const factBoxGeo = Array.isArray(r.factBox)
    ? (r.factBox as Array<{ label?: unknown; value?: unknown }>)
        .filter((f) => /\b(zona|ubicacion|lugar|canton|provincia)\b/.test(normalizeGeoText(String(f?.label ?? ''))))
        .map((f) => String(f?.value ?? ''))
        .join(' ')
    : '';
  const primaryGeo = [factBoxGeo, r.locationQuery, r.title]
    .filter((v) => typeof v === 'string' && v.trim().length > 0)
    .join(' ');
  const secondaryGeo = typeof r.summary === 'string' ? r.summary : '';
  if (
    (r.zone === 'Azuay' || r.zone === 'Ecuador') &&
    inferZoneFromHeadlineAndBody(primaryGeo, secondaryGeo, r.zone as Zone) === 'Cañar'
  ) {
    r.zone = 'Cañar';
  }
  const etiqueta = String(p.badge ?? '').replace(/\s+/g, ' ').trim();
  r.badge = etiqueta.length < 2 ? r.zone : etiqueta.length <= 26 ? etiqueta : etiqueta.slice(0, 27).replace(/\s+\S*$/, '').slice(0, 26);

  const frases = cuerpo.flatMap((x) => x.split(/(?<=[.!?])\s+(?=[A-ZÁÉÍÓÚÑ¿¡"“])/)).map((x) => x.trim());
  const claves = r.keyPoints as string[];
  for (const f of frases) {
    if (claves.length >= 2) break;
    if (f.length >= 30 && f.length <= 180 && !claves.includes(f)) claves.push(f);
  }
  if (String(r.summary ?? '').trim().length < 45) {
    const bajada = frases.find((f) => f.length >= 45 && f.length <= 250);
    if (bajada) r.summary = bajada;
  }
  if (String(p.fbCaption ?? '').trim().length < 40) r.fbCaption = acortar([r.summary, cuerpo[0]].filter(Boolean).join('\n\n'), 600);

  if (p.videoScript !== undefined && !VideoScriptSchema.safeParse(p.videoScript).success) delete r.videoScript;
  if (p.featuredPeople !== undefined) {
    r.featuredPeople = textos(p.featuredPeople).filter((x) => x.length >= 4 && x.length <= 60).slice(0, 3);
  }
  return r;
}

function normalizeParsedArticle(
  parsed: Record<string, unknown>,
  raw: RawNewsItem,
  suggestedZone: Zone = inferZoneFallback(raw)
): RewrittenArticle {
  parsed.tags = normalizeTags(parsed.tags, suggestedZone, raw.defaultCategory);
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
  return pulirNota(
    RewrittenArticleSchema.parse(repararForma(parsed, { category: raw.defaultCategory, zone: suggestedZone }))
  );
}

const REVISION_INDICATOR_KEYS = [
  'factualSeparation',
  'sourceAttribution',
  'minorAndSensitiveSafety',
  'readability',
] as const;

/**
 * Ejecuta una única pasada quirúrgica de auto-revisión editorial cuando el benchmark
 * detecta brechas en atribución, separación fáctica, resguardo o legibilidad.
 * Nunca inventa datos; retorna null ante cualquier fallo para no bloquear la publicación.
 */
export async function reviseArticleForEditorialQuality(
  article: RewrittenArticle,
  report: EditorialQualityBenchmarkReport,
  raw: RawNewsItem,
  provider: LLMProvider,
  enrichment?: EnrichedCluster,
  antecedentes: Antecedente[] = [],
  problemas: string[] = []
): Promise<RewrittenArticle | null> {
  if (provider.name === 'extractive') {
    return article;
  }

  const weakNotes = REVISION_INDICATOR_KEYS.filter((k) => report.indicators[k].score < 10).map(
    (k) => `- ${k} (${report.indicators[k].score}/10): ${report.indicators[k].note}`
  );
  const dossier = (enrichment?.combinedSummary || raw.rawSummary).slice(0, 5000);
  const redaccion = hallazgosDeRedaccion(article);

  const revisionPrompt = `Revisa y mejora QUIRÚRGICAMENTE el siguiente borrador JSON de noticia para corregir únicamente los hallazgos editoriales listados.

REGLAS CRÍTICAS:
- NO inventes cifras, fechas, nombres, sectores ni declaraciones que no existan en el borrador o en el dossier.
- PROHIBIDO nombrar medios externos o inventar 'según el reporte oficial', 'cadena de custodia', 'peritajes' o 'diligencias en curso' si no constan en el dossier.
- Si los hallazgos señalan repetición o subtítulos redundantes, ELIMINA las secciones "sections" redundantes (omite "sections" por completo en notas breves) y borra cualquier oración sin respaldo en lugar de parafrasearla.
- Atribuye solo a entidades públicas, voceros u organismos concretos que aparezcan en el dossier.
- Si la nota menciona delitos, detenciones, menores, accidentes, operativos o fallecidos, di una vez qué causa, cifra o responsabilidad sigue "preliminar", "en investigación" o "por confirmar" cuando conste en la fuente, usa "presunto/a" solo con personas o delitos, y protege la identidad de menores/víctimas.
- Mantén el mismo esquema JSON exacto y diferencia claramente la versión web (más profunda) de fbCaption (síntesis móvil).

${problemas.length > 0 ? `CORRECCIONES PRIORITARIAS DEL EDITOR/JUEZ (APLICAR PRIMERO):\n${problemas.map((p) => `- ${p}`).join('\n')}\n` : ''}HALLAZGOS A CORREGIR (score actual: ${report.score}/100):
${weakNotes.length > 0 ? weakNotes.join('\n') : '- Mejorar rigor y claridad editorial general.'}
${report.safetyFlags.length > 0 ? `ALERTAS DE SEGURIDAD:\n${report.safetyFlags.map((f) => `- ${f}`).join('\n')}` : ''}
${report.recommendations.length > 0 ? `RECOMENDACIONES:\n${report.recommendations.map((r) => `- ${r}`).join('\n')}` : ''}
${redaccion.length > 0 ? `REDACCIÓN:\n${redaccion.map((h) => `- ${h}`).join('\n')}` : ''}

DOSSIER ORIGINAL:
${dossier}
${bloqueAntecedentes(antecedentes)}

BORRADOR JSON ACTUAL:
${JSON.stringify(article)}

Devuelve ÚNICAMENTE el JSON corregido y válido.`;

  try {
    const jsonText = await provider.generateJson([
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: revisionPrompt },
    ]);
    const revisado = normalizeParsedArticle(
      leerJson(jsonText),
      raw,
      inferZoneFallback(raw, enrichment?.combinedSummary || '')
    );
    return revisado && pulirNota(revisado);
  } catch (err) {
    console.warn(
      `[EditorialQA AutoFix] Revisión omitida por error (${(err as Error).message}).`
    );
    return null;
  }
}
