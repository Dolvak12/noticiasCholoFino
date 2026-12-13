import dotenv from 'dotenv';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import type { CuencaBankPhotoEntry } from './media/cuencaPhotoBank.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../..');
dotenv.config({ path: resolve(REPO_ROOT, '.env') });
dotenv.config();

const WILDCARDS = new Set(['cuenca', 'azuay', 'actualidad', 'ciudad', 'ecuador', 'noticias']);

async function describePhotoWithGeminiVision(
  filePath: string,
  apiKey: string
): Promise<string[] | null> {
  const thumb = await sharp(filePath)
    .resize(512, 512, { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 82 })
    .toBuffer();

  const prompt = `Analiza esta fotografía real tomada en Cuenca, Ecuador.
Extrae entre 5 y 8 palabras clave visuales en español minúsculas que describan EXCLUSIVAMENTE lo que se ve en la foto para indexar un archivo periodístico.
Ejemplos de etiquetas útiles: bus urbano, parada, transporte, pasajeros, bicicleta publica, emov, ciclovia, rio tomebamba, barranco, puente, catedral, iglesia, arquitectura colonial, plaza, parque calderon, iluminacion nocturna, trafico vehicular, peatones, acera, noche, atardecer, lluvia, mercado, fachadas.
PROHIBIDO usar palabras genéricas comodín como: cuenca, azuay, ecuador, actualidad, ciudad, noticias.
Responde ÚNICAMENTE con un JSON válido: {"topics": ["...", "..."]}`;

  for (const model of ['gemini-2.5-flash', 'gemini-flash-lite-latest', 'gemini-3.5-flash-lite']) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
          model
        )}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(18000),
          body: JSON.stringify({
            contents: [
              {
                role: 'user',
                parts: [
                  { text: prompt },
                  { inlineData: { mimeType: 'image/jpeg', data: thumb.toString('base64') } },
                ],
              },
            ],
            generationConfig: { temperature: 0.15, responseMimeType: 'application/json' },
          }),
        }
      );
      if (!res.ok) continue;
      const json = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const raw = json.candidates?.[0]?.content?.parts?.[0]?.text || '';
      const parsed = JSON.parse(raw) as { topics?: unknown[] };
      if (Array.isArray(parsed.topics)) {
        const cleaned = Array.from(
          new Set(
            parsed.topics
              .map((t) =>
                String(t || '')
                  .toLowerCase()
                  .normalize('NFD')
                  .replace(/[\u0300-\u036f]/g, '')
                  .replace(/[^a-z0-9\s-]/g, ' ')
                  .replace(/\s+/g, ' ')
                  .trim()
              )
              .filter((t) => t.length >= 3 && !WILDCARDS.has(t))
          )
        ).slice(0, 8);
        if (cleaned.length >= 2) return cleaned;
      }
    } catch {
      // probar siguiente modelo
    }
  }
  return null;
}

async function main() {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('Falta GEMINI_API_KEY en .env para etiquetar el banco de Cuenca con Vision.');
  }
  const missingOnly = process.argv.includes('--missing-only');

  const bankDir = resolve(REPO_ROOT, 'apps/web/public/images/cuenca-bank');
  const manifestPath = resolve(bankDir, 'manifest.json');
  const entries = JSON.parse(readFileSync(manifestPath, 'utf-8')) as CuencaBankPhotoEntry[];
  let updated = 0;

  for (const entry of entries) {
    if (!entry.id.startsWith('cuenca-20261211_')) continue;
    const isLikelyFallbackOnly =
      entry.topics.includes('iluminacion nocturna') === false &&
      entry.topics.includes('arquitectura colonial') === false &&
      entry.topics.includes('bus urbano') === false;
    if (missingOnly && !isLikelyFallbackOnly) continue;

    const absPath = resolve(bankDir, entry.file);
    if (!existsSync(absPath)) continue;

    const visionTopics = await describePhotoWithGeminiVision(absPath, apiKey);
    if (visionTopics && visionTopics.length >= 2) {
      entry.topics = visionTopics;
      updated += 1;
      console.log(`[VisionTag] ${entry.id} -> ${visionTopics.join(', ')}`);
    } else {
      entry.topics = entry.topics.filter(
        (t) => !WILDCARDS.has(t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''))
      );
      console.warn(`[VisionTag] Fallback sin comodines para ${entry.id}`);
    }
    await new Promise((r) => setTimeout(r, 2600));
  }

  writeFileSync(manifestPath, JSON.stringify(entries, null, 2) + '\n', 'utf-8');
  console.log(`✅ Etiquetadas ${updated} fotos propias de Cuenca en ${manifestPath}`);
}

main().catch((err) => {
  console.error('[VisionTag] Error:', err);
  process.exit(1);
});
