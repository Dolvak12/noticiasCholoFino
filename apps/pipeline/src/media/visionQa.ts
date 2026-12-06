import sharp from 'sharp';

export interface VisionQaInput {
  title: string;
  category: string;
  summary?: string;
  mode: 'stock' | 'ai';
}

export interface VisionQaResult {
  ok: boolean;
  reason?: string;
  model?: string;
}

const BASE_VISION_MODELS = [
  'gemini-flash-lite-latest',
  'gemini-2.5-flash',
  'gemini-flash-latest',
] as const;

export function getVisionQaModels(): string[] {
  const configured = process.env.GEMINI_MODEL?.trim();
  const list: string[] = [...BASE_VISION_MODELS];
  if (configured && !list.includes(configured)) {
    list.push(configured);
  }
  return list;
}

function buildVisionPrompt(input: VisionQaInput): string {
  if (input.mode === 'ai') {
    return `Eres editor gráfico de un diario. Estás revisando una ilustración editorial simbólica y referencial para acompañar el titular: "${input.title}" (no requiere texto ni mapas literales). Responde SOLO "SI" o "NO: motivo breve" (máximo 10 palabras). Responde NO únicamente si tiene texto garabateado ilegible, marcas de agua, logos, rostros o manos deformes, o si muestra un animal/objeto totalmente absurdo y ajeno al tema.`;
  }
  return `Eres editor gráfico estricto de un diario de Cuenca, Ecuador. Titular: "${input.title}" (Categoría: ${input.category}). Responde SOLO "SI" o "NO: motivo breve" (máximo 10 palabras). Responde SI únicamente si la foto ilustra de forma directa, seria y coherente este titular. Responde NO si muestra animales/aves/caballos/mascotas, altares/crucifijos/interiores de iglesia, objetos de museo/antigüedades, logos/texto extraño, o algo sin relación con la noticia (salvo que el titular trate explícitamente de ese animal, iglesia o museo).`;
}

/**
 * Evaluates visual coherence and safety using Gemini Vision across fallback models.
 * Fails closed for unverified stock photography (`mode: 'stock'`) whenever an API key is configured.
 */
export async function verifyImageRelevanceWithVision(
  imgBuf: Buffer,
  input: VisionQaInput
): Promise<VisionQaResult> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return { ok: true, reason: 'no_api_key_offline' };
  }

  let thumb: Buffer;
  try {
    thumb = await sharp(imgBuf)
      .resize(512, 320, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 72 })
      .toBuffer();
  } catch {
    return { ok: input.mode !== 'stock', reason: 'image_decode_failed' };
  }

  const prompt = buildVisionPrompt(input);
  const models = getVisionQaModels();

  for (const model of models) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(7500),
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [
                { text: prompt },
                {
                  inlineData: {
                    mimeType: 'image/jpeg',
                    data: thumb.toString('base64'),
                  },
                },
              ],
            },
          ],
          generationConfig: {
            temperature: 0,
            maxOutputTokens: 32,
          },
        }),
      });

      if (!res.ok) {
        console.warn(`[VisionQA] ${model} HTTP ${res.status} para "${input.title.slice(0, 60)}"`);
        continue;
      }

      const json = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const rawAnswer = (json.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
      if (!rawAnswer) continue;

      if (/^NO\b/i.test(rawAnswer)) {
        console.log(`[VisionQA] Rechazada (${model}) para "${input.title}": ${rawAnswer}`);
        return { ok: false, reason: rawAnswer, model };
      }
      if (/^S[IÍ]\b/i.test(rawAnswer)) {
        return { ok: true, model };
      }
    } catch (err) {
      console.warn(
        `[VisionQA] Error en ${model}: ${(err as Error).message || String(err)}`
      );
    }
  }

  if (input.mode === 'stock') {
    console.warn(`[VisionQA] Modelos no disponibles para auditar stock; rechazando (fail-closed) para "${input.title}"`);
    return { ok: false, reason: 'vision_unavailable' };
  }
  return { ok: true, reason: 'vision_unavailable_ai_fallback' };
}
