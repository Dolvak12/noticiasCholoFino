import { z } from 'zod';
import {
  CategorySchema,
  ZoneSchema,
  sanitizeText,
  type Category,
  type Zone,
} from '@cholofino/shared';
import type { RawNewsItem } from '../ingest/rssIngestor.js';
import type { EnrichedCluster } from '../ingest/enricher.js';
import type { LLMProvider } from './provider.js';

export const VideoScriptSchema = z.object({
  hook: z.string().min(12).max(120),
  narration: z.string().min(80).max(950),
  visualQueries: z.array(z.string().min(2).max(50)).min(1).max(3),
});

export const RewrittenArticleSchema = z.object({
  title: z.string().min(15).max(125),
  summary: z.string().min(45).max(250),
  keyPoints: z.array(z.string().min(12).max(180)).min(2).max(4),
  bodyParagraphs: z.array(z.string().min(40)).min(2).max(6),
  category: CategorySchema,
  zone: ZoneSchema,
  badge: z.string().min(2).max(26),
  tags: z.array(z.string().min(2).max(32)).min(2).max(6),
  fbCaption: z.string().min(40).max(420),
  videoScript: VideoScriptSchema.optional(),
});

export type RewrittenArticle = z.infer<typeof RewrittenArticleSchema>;

const SYSTEM_PROMPT = `Eres editor jefe de Cholofino, diario digital de Cuenca y Ecuador.
Tu trabajo es analizar uno o varios despachos fuente (y datos visuales de infografías si los hay) para redactar una versión periodística PROPIA, sobria, clara y verificable.

REGLAS ESTRICTAS DE ESTILO (ANTI-IA, ANTI-COPIA Y CERO CLICKBAIT):
1. Escribe en español de Ecuador, tono periodístico directo (pirámide invertida: qué pasó, dónde, quién informa y qué cambia para la gente).
2. NUNCA copies ni parafrasees frase por frase un solo medio; sintetiza los hechos reales y cita explícitamente las fuentes consultadas.
3. Cero frases hechas de IA: PROHIBIDO usar "en un mundo cada vez más", "no es solo X, es Y", "cabe destacar que", "sin lugar a dudas", "en este contexto", "un hito histórico", "revoluciona" o listas artificiales de tres adjetivos.
4. NO inventes cifras, nombres, fechas ni citas que no estén en el texto fuente o infografía. Si falta un dato, omítelo.
5. Párrafos cortos y concretos (2 a 3 oraciones por párrafo).
6. También redacta "videoScript" para un Reel/video corto de 35-45 segundos narrado en voz en off:
   - "hook": frase inicial corta que capte la atención con el dato más importante (máximo 95 caracteres).
   - "narration": guion fluido para locutor ecuatoriano (70 a 105 palabras, sin comillas raras ni URLs), cerrando SIEMPRE exactamente con: "Esto fue Cholofino Noticias Cuenca. Lee la nota completa y verifica la fuente en el primer comentario."
   - "visualQueries": 2 consultas cortas en inglés para buscar fotos libres del tema (ej. ["ecuador city traffic", "cuenca ecuador"]).
7. Responde ÚNICAMENTE con un JSON válido con esta estructura exacta:
{
  "title": "Titular informativo directo (máximo 110 caracteres)",
  "summary": "Bajada periodística de 1 o 2 frases (50-220 caracteres)",
  "keyPoints": [
    "Dato clave 1 verificable (qué pasó o medida principal)",
    "Dato clave 2 verificable (zona, horario, plazo o cifra oficial)",
    "Dato clave 3 verificable (a quién aplica o dónde revisar)"
  ],
  "bodyParagraphs": ["Párrafo 1...", "Párrafo 2...", "Párrafo 3..."],
  "category": "actualidad | politica | negocios | deportes | cultura",
  "zone": "Cuenca | Azuay | Quito | Guayaquil | Ecuador",
  "badge": "Etiqueta corta ej: Cuenca, Oficial, Vialidad, Deportes",
  "tags": ["cuenca", "movilidad"],
  "fbCaption": "Texto breve y directo para acompañar la tarjeta o video en Facebook sin poner links ni emojis excesivos",
  "videoScript": {
    "hook": "Frase de gancho informativa",
    "narration": "Locución completa terminando con: Esto fue Cholofino Noticias Cuenca. Lee la nota completa y verifica la fuente en el primer comentario.",
    "visualQueries": ["query 1", "query 2"]
  }
}`;

function truncateAtWord(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  const sliced = text.slice(0, maxLen - 1);
  const lastSpace = sliced.lastIndexOf(' ');
  return (lastSpace > 40 ? sliced.slice(0, lastSpace) : sliced).trimEnd() + '…';
}

function buildExtractiveArticle(raw: RawNewsItem): RewrittenArticle {
  const cleanTitle = sanitizeText(raw.title).slice(0, 120);
  const cleanSummary = sanitizeText(raw.rawSummary);
  const lead =
    cleanSummary.length >= 50
      ? truncateAtWord(cleanSummary, 220)
      : `${cleanTitle}. Reporte difundido por ${raw.sourceName} para ${raw.defaultZone}.`;

  const p1 = `${lead} La información fue confirmada en el reporte oficial emitido por ${raw.sourceName}.`;
  const p2 = `La cobertura aplica para ${raw.defaultZone} dentro de la sección ${raw.defaultCategory}. Los ciudadanos pueden revisar el comunicado completo y actualizaciones operativas directamente en el enlace oficial de la entidad.`;

  const zoneTag = raw.defaultZone.toLowerCase();
  const catTag = raw.defaultCategory.toLowerCase();
  const keyPoints = [
    truncateAtWord(cleanTitle, 140),
    `Cobertura en ${raw.defaultZone} dentro de la sección ${raw.defaultCategory}.`,
    `Información verificada en el despacho oficial de ${raw.sourceName}.`,
  ];

  const narration = `${cleanTitle}. ${lead} La información fue confirmada por ${raw.sourceName} para ${raw.defaultZone}. Esto fue Cholofino Noticias Cuenca. Lee la nota completa y verifica la fuente en el primer comentario.`;

  return RewrittenArticleSchema.parse({
    title: cleanTitle,
    summary: lead,
    keyPoints,
    bodyParagraphs: [p1, p2],
    category: raw.defaultCategory,
    zone: raw.defaultZone,
    badge: raw.defaultZone === 'Cuenca' ? 'Cuenca' : 'Oficial',
    tags: Array.from(new Set([zoneTag, catTag, 'ecuador'])),
    fbCaption: `${cleanTitle}\n\n${lead}\nFuente: ${raw.sourceName}.`,
    videoScript: {
      hook: truncateAtWord(cleanTitle, 95),
      narration: truncateAtWord(narration, 920),
      visualQueries: [
        `${raw.defaultZone.toLowerCase()} ecuador`,
        raw.defaultCategory,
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

  const dossier = enrichment?.combinedSummary || raw.rawSummary.slice(0, 1800);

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

  const parsed = JSON.parse(jsonText);
  return RewrittenArticleSchema.parse(parsed);
}
