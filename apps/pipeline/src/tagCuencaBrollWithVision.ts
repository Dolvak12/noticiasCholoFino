import dotenv from 'dotenv';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CuencaBrollEntry } from './media/cuencaBrollBank.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../..');
dotenv.config({ path: resolve(REPO_ROOT, '.env') });
dotenv.config();

const WILDCARDS = new Set(['cuenca', 'azuay', 'actualidad', 'ciudad', 'ecuador', 'noticias']);

export interface BrollVisionAuditResult {
  topics: string[];
  neighborhood: string;
  timeOfDay: 'day' | 'night';
  quality: 'good' | 'reject';
  hasCloseFaces: boolean;
  description: string;
}

function normalizeTopic(raw: unknown): string {
  return String(raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractSampleFrames(mp4Path: string, durationSec: number, tmpDir: string, id: string): Buffer[] {
  const safeDur = Math.max(2, Number(durationSec) || 5);
  const t1 = Math.min(1.0, Number((safeDur * 0.2).toFixed(2)));
  const t2 = Math.min(Math.max(1.2, safeDur - 0.8), Number((safeDur * 0.65).toFixed(2)));
  const out: Buffer[] = [];

  for (const [idx, ts] of [t1, t2].entries()) {
    const outJpg = resolve(tmpDir, `${id}_f${idx + 1}.jpg`);
    try {
      execFileSync(
        'ffmpeg',
        [
          '-y',
          '-ss',
          String(ts),
          '-i',
          mp4Path,
          '-frames:v',
          '1',
          '-vf',
          'scale=540:-2',
          '-q:v',
          '4',
          outJpg,
        ],
        { stdio: 'pipe', timeout: 15000 }
      );
      if (existsSync(outJpg)) {
        const buf = readFileSync(outJpg);
        if (buf.byteLength > 2000) out.push(buf);
      }
    } catch {
      // Omitir fotograma fallido
    }
  }
  return out;
}

async function auditBrollWithGeminiVision(
  frames: Buffer[],
  fallbackNeighborhood: string,
  apiKey: string
): Promise<BrollVisionAuditResult | null> {
  if (frames.length === 0) return null;

  const prompt = `Audita estos 2 fotogramas reales de un clip B-roll vertical grabado en Cuenca, Ecuador para un medio periodístico.
Responde ÚNICAMENTE con JSON válido:
{
  "topics": ["...", "..."],
  "neighborhood": "nombre corto del sector o escena real (ej: Centro Histórico / Bici Pública EMOV, El Barranco / Calle Larga, Parque Calderón)",
  "timeOfDay": "day" | "night",
  "quality": "good" | "reject",
  "hasCloseFaces": true | false,
  "description": "1 frase corta exacta describiendo qué se ve realmente en los planos"
}

Reglas estrictas de auditoría:
1. Marca "quality": "reject" si el plano muestra bolsas o fundas de basura dominando la escena, rejas o muros cercanos sin contexto, césped/arbustos oscuros borrosos sin sujeto informativo, reflejos/destellos fuertes que tapan la toma, suelo vacío o cámara muy movida/desenfocada.
2. Marca "quality": "good" SOLO si el clip sirve como plano editorial limpio de ciudad, movilidad, río, calle colonial, ciclovía, estación EMOV, bus, tranvía, parque o tráfico reconocible.
3. "hasCloseFaces": true si aparecen transeúntes o rostros de personas reconocibles de frente/cerca en la escena (para no exponer inocentes en notas policiales).
4. "timeOfDay": "day" si es iluminación natural diurna o atardecer claro; "night" si es escena nocturna con alumbrado público/oscuridad.
5. En "topics", pon entre 4 y 7 palabras clave concretas en español minúsculas visibles en los planos (ej: "bici publica", "emov", "movilidad", "trafico", "bus urbano", "rio tomebamba", "barranco", "parque calderon", "alumbrado", "centro historico", "peatones"). PROHIBIDO usar palabras comodín como: cuenca, azuay, ecuador, actualidad, ciudad, noticias.`;

  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [{ text: prompt }];
  for (const frame of frames) {
    parts.push({ inlineData: { mimeType: 'image/jpeg', data: frame.toString('base64') } });
  }

  for (const model of ['gemini-2.5-flash', 'gemini-flash-latest', 'gemini-flash-lite-latest']) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
          model
        )}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(22000),
          body: JSON.stringify({
            contents: [{ role: 'user', parts }],
            generationConfig: { temperature: 0.1, responseMimeType: 'application/json' },
          }),
        }
      );
      if (!res.ok) continue;
      const json = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const raw = json.candidates?.[0]?.content?.parts?.[0]?.text || '';
      const parsed = JSON.parse(raw) as Partial<BrollVisionAuditResult> & { topics?: unknown[] };
      const cleanedTopics = Array.isArray(parsed.topics)
        ? Array.from(
            new Set(parsed.topics.map(normalizeTopic).filter((t) => t.length >= 3 && !WILDCARDS.has(t)))
          ).slice(0, 8)
        : [];
      const timeOfDay: 'day' | 'night' = parsed.timeOfDay === 'day' ? 'day' : 'night';
      const quality: 'good' | 'reject' = parsed.quality === 'reject' ? 'reject' : 'good';
      const hasCloseFaces = Boolean(parsed.hasCloseFaces);
      const neighborhood = String(parsed.neighborhood || fallbackNeighborhood).trim() || fallbackNeighborhood;
      const description = String(parsed.description || '').replace(/\s+/g, ' ').trim().slice(0, 180);

      if (cleanedTopics.length >= 2 || quality === 'reject') {
        return {
          topics: cleanedTopics,
          neighborhood,
          timeOfDay,
          quality,
          hasCloseFaces,
          description,
        };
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
    throw new Error('Falta GEMINI_API_KEY en .env para auditar el banco B-roll con Vision.');
  }

  const manifestPath = resolve(REPO_ROOT, 'data/cuenca-broll-manifest.json');
  const cacheDir = resolve(REPO_ROOT, 'apps/pipeline/out/cache/cuenca-broll');
  const tmpFramesDir = resolve(REPO_ROOT, 'apps/pipeline/out/tmp-broll-vision');
  mkdirSync(cacheDir, { recursive: true });
  mkdirSync(tmpFramesDir, { recursive: true });

  const entries = JSON.parse(readFileSync(manifestPath, 'utf-8')) as CuencaBrollEntry[];
  let audited = 0;
  let goodCount = 0;
  let rejectCount = 0;
  let dayCount = 0;
  let nightCount = 0;

  try {
    for (const entry of entries) {
      const localMp4 = resolve(cacheDir, `${entry.id}.mp4`);
      if (!existsSync(localMp4) && entry.r2Url) {
        try {
          const res = await fetch(entry.r2Url, { signal: AbortSignal.timeout(25000) });
          if (res.ok) {
            const buf = Buffer.from(await res.arrayBuffer());
            if (buf.byteLength >= 10_000) {
              writeFileSync(localMp4, buf);
            }
          }
        } catch {
          // continuar si falla descarga puntual
        }
      }

      if (!existsSync(localMp4)) {
        console.warn(`[BrollVision] Sin archivo local para ${entry.id}; removiendo comodines.`);
        entry.topics = (entry.topics || []).filter((t) => !WILDCARDS.has(normalizeTopic(t)));
        continue;
      }

      const frames = extractSampleFrames(localMp4, entry.durationSec, tmpFramesDir, entry.id);
      const result = await auditBrollWithGeminiVision(frames, entry.neighborhood, apiKey);
      if (result) {
        entry.topics = result.topics.length > 0 ? result.topics : entry.topics.filter((t) => !WILDCARDS.has(normalizeTopic(t)));
        entry.neighborhood = result.neighborhood;
        entry.timeOfDay = result.timeOfDay;
        entry.quality = result.quality;
        entry.hasCloseFaces = result.hasCloseFaces;
        entry.description = result.description;
        audited += 1;
        if (result.quality === 'good') goodCount += 1;
        else rejectCount += 1;
        if (result.timeOfDay === 'day') dayCount += 1;
        else nightCount += 1;
        console.log(
          `[BrollVision] ${entry.id} | ${result.quality.toUpperCase()} | ${result.timeOfDay} | ${entry.topics.join(', ')} | "${result.description}"`
        );
      } else {
        entry.topics = (entry.topics || []).filter((t) => !WILDCARDS.has(normalizeTopic(t)));
        console.warn(`[BrollVision] Sin respuesta Vision para ${entry.id}`);
      }
      await new Promise((r) => setTimeout(r, 2200));
    }
  } finally {
    rmSync(tmpFramesDir, { recursive: true, force: true });
  }

  writeFileSync(manifestPath, JSON.stringify(entries, null, 2) + '\n', 'utf-8');
  console.log(
    `✅ B-roll auditados=${audited}/${entries.length} | good=${goodCount} | reject=${rejectCount} | day=${dayCount} | night=${nightCount}`
  );
}

main().catch((err) => {
  console.error('[BrollVision] Error:', err);
  process.exit(1);
});
