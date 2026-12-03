import { z } from 'zod';
import {
  CategorySchema,
  ZoneSchema,
  sanitizeText,
  type Category,
  type Zone,
} from '@cholofino/shared';
import type { RawNewsItem } from '../ingest/rssIngestor.js';
import type { LLMProvider } from './provider.js';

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
});

export type RewrittenArticle = z.infer<typeof RewrittenArticleSchema>;

const SYSTEM_PROMPT = `Eres editor jefe de Cholofino, diario digital de Cuenca y Ecuador.
Tu trabajo es redactar noticias claras, sobrias y verificables a partir de un boletín o despacho fuente.

REGLAS ESTRICTAS DE ESTILO (ANTI-IA Y CERO CLICKBAIT):
1. Escribe en español de Ecuador, tono periodístico directo (pirámide invertida: qué pasó, dónde, quién informa y qué cambia para la gente).
2. Cero frases hechas de IA: PROHIBIDO usar "en un mundo cada vez más", "no es solo X, es Y", "cabe destacar que", "sin lugar a dudas", "en este contexto", "un hito histórico", "revoluciona" o listas artificiales de tres adjetivos.
3. NO inventes cifras, nombres, fechas ni citas que no estén en el texto fuente. Si falta un dato, omítelo.
4. Cita explícitamente la fuente institucional en el primer o segundo párrafo.
5. Párrafos cortos y concretos (2 a 3 oraciones por párrafo).
6. Responde ÚNICAMENTE con un JSON válido con esta estructura exacta:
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
  "fbCaption": "Texto breve y directo para acompañar la tarjeta en Facebook sin poner links ni emojis excesivos"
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
  provider: LLMProvider
): Promise<RewrittenArticle> {
  if (provider.name === 'extractive') {
    return buildExtractiveArticle({
      ...raw,
      defaultZone: inferZoneFallback(raw),
      defaultCategory: inferCategoryFallback(raw),
    });
  }

  const userPrompt = `FUENTE: ${raw.sourceName}
ZONA SUGERIDA: ${inferZoneFallback(raw)}
CATEGORÍA SUGERIDA: ${inferCategoryFallback(raw)}
TITULAR ORIGINAL: ${raw.title}
RESUMEN / DESPACHO ORIGINAL:
${raw.rawSummary.slice(0, 1800)}

Redacta el JSON siguiendo todas las reglas.`;

  const jsonText = await provider.generateJson([
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: userPrompt },
  ]);

  const parsed = JSON.parse(jsonText);
  return RewrittenArticleSchema.parse(parsed);
}
