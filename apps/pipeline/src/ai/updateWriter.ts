import { z } from 'zod';
import type { LLMProvider } from './provider.js';
import type { RawNewsItem } from '../ingest/rssIngestor.js';

const UpdateSchema = z.object({
  hasNewFacts: z.boolean(),
  update: z.string().max(600).default(''),
});

/**
 * Redacta 1-3 frases con SOLO los datos nuevos que trae un despacho sobre un hecho ya publicado.
 * Si no hay nada nuevo devuelve null (se descarta como duplicado, sin ruido).
 */
export async function writeUpdateParagraph(
  llm: LLMProvider,
  existing: { title: string; summary: string; body: string },
  incoming: RawNewsItem
): Promise<string | null> {
  const system = `Eres editor de Cholofino Noticias (Cuenca). Te doy una nota YA publicada y un despacho nuevo sobre el MISMO hecho.
Escribe en español neutro, con tus propias palabras, 1 a 3 frases que contengan SOLO datos nuevos (cifras, horarios, decisiones, afectados, estado de vías) que NO estén en la nota publicada.
Prohibido inventar o deducir: cada cifra o nombre debe aparecer en el despacho nuevo.
Responde SOLO JSON: {"hasNewFacts": true|false, "update": "texto"}`;
  const user = `NOTA PUBLICADA
Título: ${existing.title}
Bajada: ${existing.summary}
Cuerpo: ${existing.body.slice(0, 2500)}

DESPACHO NUEVO (${incoming.sourceName})
Título: ${incoming.title}
Texto: ${incoming.rawSummary.slice(0, 1800)}`;
  try {
    const raw = await llm.generateJson([
      { role: 'system', content: system },
      { role: 'user', content: user },
    ]);
    const parsed = UpdateSchema.parse(JSON.parse(raw));
    if (!parsed.hasNewFacts || parsed.update.trim().length < 40) return null;
    // Chequeo de hechos: toda cifra del update debe existir en el despacho nuevo.
    const sourceDigits = `${incoming.title} ${incoming.rawSummary}`.replace(/[.,](?=\d{3}\b)/g, '');
    for (const n of parsed.update.replace(/[.,](?=\d{3}\b)/g, '').match(/\b\d{2,}\b/g) || []) {
      if (!sourceDigits.includes(n)) return null;
    }
    return parsed.update.trim();
  } catch {
    return null;
  }
}
