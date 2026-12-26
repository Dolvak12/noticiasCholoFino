import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import sharp from 'sharp';

export interface VisionQaInput {
  title: string;
  category: string;
  summary?: string;
  mode: 'stock' | 'ai' | 'official' | 'broll' | 'portrait';
  subjectName?: string;
  /** Dibujo en tinta sobre papel crema. */
  tinta?: boolean;
}

export interface VisionQaResult {
  ok: boolean;
  reason?: string;
  model?: string;
}

export type RenderedVideoDefectCode =
  | 'TEXT_BG'
  | 'BAD_MAP'
  | 'OFF_TOPIC'
  | 'BAD_CROP'
  | 'UNKNOWN';

export interface RenderedVideoQaResult {
  ok: boolean;
  defect?: RenderedVideoDefectCode;
  reason?: string;
  model?: string;
  skipped?: boolean;
}

const BASE_VISION_MODELS = [
  'gemini-flash-lite-latest',
  'gemini-flash-latest',
  'gemini-3.1-flash-lite',
  'gemini-2.5-flash',
] as const;

const CLOUDFLARE_VISION_MODELS = [
  '@cf/mistralai/mistral-small-3.1-24b-instruct',
  '@cf/qwen/qwen3.8-27b',
] as const;

/**
 * Returns true when Cloudflare Workers AI credentials are configured for multimodal Vision QA fallback.
 */
export function hasCloudflareVisionConfig(): boolean {
  return Boolean(
    process.env.CLOUDFLARE_ACCOUNT_ID?.trim() && process.env.CLOUDFLARE_API_TOKEN?.trim()
  );
}

/**
 * Returns true when NVIDIA NIM, Mistral, or DeepSeek V4.1 (`deepseek-flash`) vision fallback is configured.
 */
export function hasSecondaryOpenAiVisionConfig(): boolean {
  const hasNvidia = Boolean(process.env.NVIDIA_API_KEY?.trim());
  const hasMistral = Boolean(process.env.MISTRAL_API_KEY?.trim());
  const dsKey = process.env.DEEPSEEK_API_KEY?.trim();
  const dsModel = process.env.DEEPSEEK_MODEL?.trim() || 'deepseek-flash';
  const hasDeepSeekVision = Boolean(dsKey && !/v4-pro/i.test(dsModel));
  const hasOpenRouter = Boolean(process.env.OPENROUTER_API_KEY?.trim());
  return hasNvidia || hasMistral || hasDeepSeekVision || hasOpenRouter;
}

/**
 * Queries OpenAI-compatible multimodal fallbacks (NVIDIA NIM Vision -> Mistral -> DeepSeek V4.1 Flash)
 * when both Gemini Vision and Cloudflare Vision are unavailable.
 */
export async function callSecondaryVisionQa(
  imgBuf: Buffer,
  prompt: string,
  maxTokens = 48
): Promise<{ text: string; model: string } | null> {
  const dataUri = `data:image/jpeg;base64,${imgBuf.toString('base64')}`;
  const candidates: Array<{ name: string; url: string; key: string; model: string }> = [];

  const nvidiaKey = process.env.NVIDIA_API_KEY?.trim();
  if (nvidiaKey) {
    const model =
      process.env.NVIDIA_VISION_MODEL?.trim() || 'nvidia/nemotron-3.5-super-vl-120b-a12b';
    candidates.push({
      name: `nvidia:${model}`,
      url: 'https://integrate.api.nvidia.com/v1/chat/completions',
      key: nvidiaKey,
      model,
    });
  }

  const mistralKey = process.env.MISTRAL_API_KEY?.trim();
  if (mistralKey) {
    const model = process.env.MISTRAL_MODEL?.trim() || 'mistral-small-latest';
    candidates.push({
      name: `mistral:${model}`,
      url: 'https://api.mistral.ai/v1/chat/completions',
      key: mistralKey,
      model,
    });
  }

  const dsKey = process.env.DEEPSEEK_API_KEY?.trim();
  const dsModel = process.env.DEEPSEEK_MODEL?.trim() || 'deepseek-flash';
  if (dsKey && !/v4-pro/i.test(dsModel)) {
    const base = (process.env.DEEPSEEK_BASE_URL?.trim() || 'https://api.deepseek.com/v1').replace(
      /\/$/,
      ''
    );
    candidates.push({
      name: `deepseek:${dsModel}`,
      url: `${base}/chat/completions`,
      key: dsKey,
      model: dsModel,
    });
  }

  const openRouterKey = process.env.OPENROUTER_API_KEY?.trim();
  if (openRouterKey) {
    const model = process.env.OPENROUTER_VISION_MODEL?.trim() || 'openrouter/free';
    candidates.push({
      name: `openrouter:${model}`,
      url: 'https://openrouter.ai/api/v1/chat/completions',
      key: openRouterKey,
      model,
    });
  }

  for (const cand of candidates) {
    try {
      const res = await fetch(cand.url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cand.key}`,
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(10000),
        body: JSON.stringify({
          model: cand.model,
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: prompt },
                { type: 'image_url', image_url: { url: dataUri } },
              ],
            },
          ],
          max_tokens: maxTokens,
          temperature: 0,
        }),
      });
      if (!res.ok) {
        console.warn(`[VisionQA] ${cand.name} HTTP ${res.status}`);
        continue;
      }
      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string | Array<{ type?: string; text?: string }> } }>;
      };
      const raw = json.choices?.[0]?.message?.content;
      const text = (
        typeof raw === 'string'
          ? raw
          : Array.isArray(raw)
            ? raw.map((p) => p?.text || '').join(' ')
            : ''
      )
        .replace(/^\s*<think>[\s\S]*?<\/think>\s*/i, '')
        .trim();
      if (text) return { text, model: cand.name };
    } catch (err) {
      console.warn(`[VisionQA] Error en ${cand.name}: ${(err as Error).message || String(err)}`);
    }
  }
  return null;
}

/**
 * Queries Cloudflare Workers AI vision models as automatic fallback when Gemini Vision hits quota or outage.
 */
export async function callCloudflareVisionQa(
  imgBuf: Buffer,
  prompt: string,
  maxTokens = 48
): Promise<{ text: string; model: string } | null> {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
  const apiToken = process.env.CLOUDFLARE_API_TOKEN?.trim();
  if (!accountId || !apiToken) return null;

  const configured = process.env.CLOUDFLARE_VISION_MODEL?.trim();
  const models = Array.from(
    new Set([...(configured ? [configured] : []), ...CLOUDFLARE_VISION_MODELS])
  );
  const dataUri = `data:image/jpeg;base64,${imgBuf.toString('base64')}`;

  for (const model of models) {
    const endpoint = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(
      accountId
    )}/ai/run/${model}`;
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiToken}`,
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(10000),
        body: JSON.stringify({
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: prompt },
                { type: 'image_url', image_url: { url: dataUri } },
              ],
            },
          ],
          max_tokens: maxTokens,
          temperature: 0,
        }),
      });

      if (!res.ok) {
        console.warn(`[VisionQA] Cloudflare ${model} HTTP ${res.status}`);
        continue;
      }

      const json = (await res.json()) as {
        result?: {
          response?: string;
          choices?: Array<{
            message?: { content?: string | Array<{ type?: string; text?: string }> };
          }>;
        };
      };
      const rawContent = json.result?.choices?.[0]?.message?.content;
      const textFromChoices =
        typeof rawContent === 'string'
          ? rawContent
          : Array.isArray(rawContent)
            ? rawContent.map((part) => part?.text || '').join(' ')
            : '';
      const answer = (textFromChoices || json.result?.response || '').trim();
      if (answer) {
        return { text: answer, model };
      }
    } catch (err) {
      console.warn(
        `[VisionQA] Error en Cloudflare ${model}: ${(err as Error).message || String(err)}`
      );
    }
  }

  return null;
}

export function getVisionQaModels(): string[] {
  const configured = process.env.GEMINI_MODEL?.trim();
  const list: string[] = ['gemini-flash-lite-latest'];
  if (configured && !list.includes(configured)) {
    list.push(configured);
  }
  for (const fallback of BASE_VISION_MODELS) {
    if (!list.includes(fallback)) {
      list.push(fallback);
    }
  }
  const idx25 = list.indexOf('gemini-2.5-flash');
  if (idx25 >= 0 && idx25 < list.length - 1) {
    list.splice(idx25, 1);
    list.push('gemini-2.5-flash');
  }
  return list;
}

/** A 512 px un letrero inventado ("CUENECA") no se lee: las ilustraciones de IA se revisan más grandes. */
export function medidasRevision(mode: VisionQaInput['mode']): { ancho: number; alto: number; calidad: number } {
  return mode === 'ai' ? { ancho: 1024, alto: 640, calidad: 82 } : { ancho: 512, alto: 320, calidad: 72 };
}

function buildVisionPrompt(input: VisionQaInput): string {
  if (input.mode === 'ai' && input.tinta) {
    return `Eres editor gráfico de un diario de Cuenca, Ecuador. Debe ser un dibujo en tinta y acuarela sobre papel crema, sencillo y simbólico, para acompañar el titular: "${input.title}". Responde SOLO "SI" o "NO: motivo breve" (máximo 10 palabras). Las rayitas ilegibles dentro de un libro abierto se permiten. Responde NO si parece una fotografía, si hay palabras o letras que se puedan leer (en lomos, portadas, letreros o fachadas), rostros o manos deformes, banderas, logos, marcas de agua, o si lo dibujado no tiene relación con el titular.`;
  }
  if (input.mode === 'ai') {
    return `Eres editor gráfico de un diario de Cuenca, Ecuador. Estás revisando una ilustración editorial simbólica y referencial para acompañar el titular: "${input.title}" (no requiere texto ni mapas literales). Responde SOLO "SI" o "NO: motivo breve" (máximo 10 palabras). Responde NO si tiene texto visible, letras, palabras garabateadas, letreros de locales con nombres inventados o mal escritos, texto ilegible o garabatos pintados en los costados del bus o letreros, marcas de agua, logos, rostros o manos deformes, buses urbanos que no sean rojos (se permite el detalle o franja lateral/trasera blanca típica de los buses rojos de Cuenca; ningún bus amarillo, naranja, celeste, azul, verde o multicolor ajeno a Cuenca), rascacielos modernos de vidrio o palmeras costeras en noticias de Cuenca/Azuay, o si muestra un animal/objeto absurdo y ajeno al tema.`;
  }
  if (input.mode === 'official') {
    return `Eres editor gráfico de un diario de Cuenca, Ecuador. Estás revisando una imagen proveniente de un portal institucional para acompañar el titular: "${input.title}" (Categoría: ${input.category}). Responde SOLO "SI" o "NO: motivo breve" (máximo 10 palabras). Responde SI si es una fotografía real o escena pertinente al hecho. Responde NO únicamente si es un afiche/flyer cargado de texto grande, infografía con párrafos, captura de documento o pantalla, logo gigante, o algo completamente ajeno a la noticia.`;
  }
  if (input.mode === 'broll') {
    return `Eres editor gráfico estricto de un diario digital en Ecuador. Estás revisando un fotograma de video B-Roll de archivo para el titular: "${input.title}" (Categoría: ${input.category}). El video es apoyo temático ilustrativo para Cuenca (Ecuador), PERO debe verse compatible con una ciudad andina limpia y profesional. Responde SOLO "SI" o "NO: motivo breve" (máximo 10 palabras). Responde SI si ilustra de forma limpia y relacionada el tema/sector (ej. tráfico urbano moderado, carretera de montaña, calle residencial arbolada, bomberos o patrulla sin rótulos extranjeros) sin distraer ni ser gráfico. Responde NO si muestra rascacielos modernos de gran altura o torres de vidrio, palmeras costeras/playas, autopistas multinivel gigantes de 6+ carriles, neones asiáticos o norteamericanos, buses urbanos que no sean rojos (se permite franja o panel trasero blanco en buses rojos de Cuenca; ningún bus amarillo, naranja, celeste, azul, verde o multicolor ajeno a los buses urbanos rojos de Cuenca), escenas genéricas nocturnas de lluvia en vidrio si la noticia no trata de lluvia o clima, sangre, heridos, cuerpos, accidentes gráficos, texto o rótulos extranjeros visibles (ej. "HOUSTON", "LADDER", "FIRE DEPT", "FDNY", "NYPD", "FEUERWEHR", "POLIZEI"), afiches, marcas de agua, cartoons, animales/mascotas, iglesias, museos o algo ajeno al tema.`;
  }
  if (input.mode === 'portrait') {
    return `Eres editor gráfico estricto de un diario de Cuenca, Ecuador. Estás verificando un retrato fotográfico de "${input.subjectName || 'la persona protagonista'}" para el titular: "${input.title}". Responde SOLO "SI" o "NO: motivo breve" (máximo 10 palabras). Responde SI únicamente si es una fotografía real, actual y nítida de una persona viva relevante al titular. Responde NO si muestra una tumba, lápida, mausoleo, estatua, busto, monumento, placa con texto, billete, foto histórica antigua en blanco y negro, edificio, mapa, paisaje sin persona o algo ajeno a la noticia.`;
  }
  return `Eres editor gráfico estricto de un diario de Ecuador. Estás revisando una foto de archivo referencial para el titular: "${input.title}" (Categoría: ${input.category}). La foto es apoyo temático, PERO debe parecer compatible con Cuenca y el Ecuador andino sin elementos delatores extranjeros. Responde SOLO "SI" o "NO: motivo breve" (máximo 10 palabras). Responde SI si muestra de forma limpia y relacionada el tema/institución (ej. calle o vía urbana sin torres, árboles, bomberos sin texto extranjero, mazo de juez/carpetas/oficina legal, obras) sin ser gráfico. Responde NO si muestra rascacielos o torres de vidrio modernas, palmeras tropicales de playa, buses que no sean rojos (se permite franja o panel trasero blanco en buses rojos de Cuenca; ningún bus amarillo, naranja, celeste, azul, verde o multicolor ajeno a los buses urbanos rojos de Cuenca), sangre, heridos, cadáveres o choques gráficos, si se leen textos, siglas o placas extranjeras en camiones, fachadas o uniformes (ej. "HOUSTON", "LADDER CO", "FIRE DEPT", "FEUERWEHR", "POLIZEI", "FDNY", "NYPD", "US SUPREME COURT"), texto grande superpuesto, marcas de agua, cartoons, animales/aves/caballos/mascotas, iglesias, museos, rostros cortados arriba o algo ajeno al tema.`;
}

/** Una pregunta de sí o no a Gemini sobre una imagen ya reducida. `null` si no hay clave o ningún modelo contesta. */
export async function callGeminiVision(imgBuf: Buffer, prompt: string): Promise<{ text: string; model: string } | null> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  for (const model of getVisionQaModels()) {
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        signal: AbortSignal.timeout(9000),
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }, { inlineData: { mimeType: 'image/jpeg', data: imgBuf.toString('base64') } }] }],
          generationConfig: { temperature: 0, maxOutputTokens: 32 },
        }),
      });
      if (!res.ok) continue;
      const json = (await res.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
      const text = (json.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
      if (text) return { text, model };
    } catch {
      // Se prueba el siguiente modelo.
    }
  }
  return null;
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
  const hasCf = hasCloudflareVisionConfig();
  const hasSecondaryVision = hasSecondaryOpenAiVisionConfig();
  if (!apiKey && !hasCf && !hasSecondaryVision) {
    return { ok: true, reason: 'no_api_key_offline' };
  }

  let thumb: Buffer;
  try {
    const { ancho, alto, calidad } = medidasRevision(input.mode);
    thumb = await sharp(imgBuf)
      .resize(ancho, alto, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: calidad })
      .toBuffer();
  } catch {
    return { ok: input.mode !== 'stock', reason: 'image_decode_failed' };
  }

  const prompt = buildVisionPrompt(input);

  if (apiKey) {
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
  }

  if (hasCf) {
    console.warn(`[VisionQA] Activando respaldo Cloudflare Vision para "${input.title.slice(0, 60)}"`);
    const cf = await callCloudflareVisionQa(thumb, prompt, 32);
    if (cf) {
      if (/^NO\b/i.test(cf.text)) {
        console.log(`[VisionQA] Rechazada (cloudflare:${cf.model}) para "${input.title}": ${cf.text}`);
        return { ok: false, reason: cf.text, model: `cloudflare:${cf.model}` };
      }
      if (/^S[IÍ]\b/i.test(cf.text)) {
        return { ok: true, model: `cloudflare:${cf.model}` };
      }
    }
  }

  if (hasSecondaryVision) {
    console.warn(`[VisionQA] Activando respaldo Mistral/DeepSeek Vision para "${input.title.slice(0, 60)}"`);
    const sec = await callSecondaryVisionQa(thumb, prompt, 32);
    if (sec) {
      if (/^NO\b/i.test(sec.text)) {
        console.log(`[VisionQA] Rechazada (${sec.model}) para "${input.title}": ${sec.text}`);
        return { ok: false, reason: sec.text, model: sec.model };
      }
      if (/^S[IÍ]\b/i.test(sec.text)) {
        return { ok: true, model: sec.model };
      }
    }
  }

  if (input.mode === 'stock' || input.mode === 'portrait') {
    console.warn(`[VisionQA] Modelos no disponibles para auditar ${input.mode}; rechazando (fail-closed) para "${input.title}"`);
    return { ok: false, reason: 'vision_unavailable' };
  }
  return { ok: true, reason: 'vision_unavailable_fallback' };
}

/**
 * Parses Gemini Vision post-render Reel audit responses (`OK` vs `FAIL:<CODE>:<reason>`).
 */
export function parseVideoQaVerdict(
  rawAnswer: string,
  model?: string
): RenderedVideoQaResult | null {
  const clean = String(rawAnswer || '').trim();
  if (!clean) return null;

  if (/^OK\b/i.test(clean)) {
    return { ok: true, model };
  }

  const failMatch = clean.match(/^FAIL\s*[:|-]\s*([A-Z_]+)(?:\s*[:|-]\s*(.+))?$/i);
  if (failMatch) {
    const rawCode = failMatch[1].toUpperCase();
    const defect: RenderedVideoDefectCode =
      rawCode === 'TEXT_BG' ||
      rawCode === 'BAD_MAP' ||
      rawCode === 'OFF_TOPIC' ||
      rawCode === 'BAD_CROP'
        ? rawCode
        : 'UNKNOWN';
    return {
      ok: false,
      defect,
      reason: (failMatch[2] || clean).trim(),
      model,
    };
  }

  if (/^NO\b/i.test(clean)) {
    return {
      ok: false,
      defect: 'UNKNOWN',
      reason: clean,
      model,
    };
  }

  return null;
}

/**
 * Extracts midpoint frames of visual photo/B-Roll beats from a rendered 9:16 MP4,
 * stitches them into one lightweight contact sheet, and audits background integrity via Gemini Vision.
 */
export async function auditRenderedVideoContactSheet(input: {
  mp4Path: string;
  beats: Array<{
    kind: string;
    durationSec: number;
    offsetSec: number;
    transitionDurSec: number;
  }>;
  title: string;
  category: string;
  zone: string;
  safeIncidentMode?: boolean;
  workDir: string;
}): Promise<RenderedVideoQaResult> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  const hasCf = hasCloudflareVisionConfig();
  const hasSecondaryVision = hasSecondaryOpenAiVisionConfig();
  if (!apiKey && !hasCf && !hasSecondaryVision) {
    return { ok: true, skipped: true, reason: 'no_api_key_offline' };
  }
  if (!existsSync(input.mp4Path)) {
    return { ok: true, skipped: true, reason: 'missing_mp4' };
  }

  const timestamps: number[] = [];
  for (let i = 0; i < input.beats.length; i++) {
    const b = input.beats[i];
    if (b.kind !== 'photo-hook' && b.kind !== 'photo-clean' && b.kind !== 'photo-detail') {
      continue;
    }
    if (i === 0) {
      const mid = Math.max(0.5, Math.min(b.offsetSec * 0.6, b.durationSec * 0.55));
      timestamps.push(Number(mid.toFixed(2)));
    } else {
      const prevEnd = input.beats[i - 1].offsetSec + (input.beats[i - 1].transitionDurSec || 0.16);
      const visSpan = Math.max(0.6, b.offsetSec - prevEnd);
      const mid = prevEnd + visSpan * 0.5;
      timestamps.push(Number(mid.toFixed(2)));
    }
    if (timestamps.length >= 4) break;
  }

  if (timestamps.length === 0) {
    return { ok: true, skipped: true, reason: 'no_photo_beats' };
  }

  const frameBuffers: Buffer[] = [];
  for (let idx = 0; idx < timestamps.length; idx++) {
    const tSec = timestamps[idx];
    const framePath = resolve(input.workDir, `qa_frame_${idx}.jpg`);
    try {
      execFileSync(
        'ffmpeg',
        [
          '-y',
          '-ss',
          tSec.toFixed(2),
          '-i',
          input.mp4Path,
          '-vframes',
          '1',
          '-vf',
          'scale=360:640',
          '-q:v',
          '4',
          framePath,
        ],
        { stdio: 'pipe', timeout: 10000 }
      );
      if (existsSync(framePath)) {
        frameBuffers.push(readFileSync(framePath));
      }
    } catch {
      // Ignorar frame puntual si ffmpeg falla en algún timestamp de borde
    }
  }

  if (frameBuffers.length === 0) {
    return { ok: true, skipped: true, reason: 'frame_extract_failed' };
  }

  const sheetWidth = frameBuffers.length * 360;
  const contactSheetBuf = await sharp({
    create: {
      width: sheetWidth,
      height: 640,
      channels: 3,
      background: { r: 4, g: 6, b: 10 },
    },
  })
    .composite(
      frameBuffers.map((buf, idx) => ({
        input: buf,
        left: idx * 360,
        top: 0,
      }))
    )
    .jpeg({ quality: 80 })
    .toBuffer();

  writeFileSync(resolve(input.workDir, 'qa_contact_sheet.jpg'), contactSheetBuf);

  const prompt = `Eres auditor visual autónomo de un diario digital en Ecuador. Estás viendo ${frameBuffers.length} fotogramas de fondo de un Reel vertical para la noticia: "${input.title}" (Zona: ${input.zone}, Categoría: ${input.category}). IGNORA el pequeño badge superior "CHOLOFINO", la etiqueta pequeña de fuente y los subtítulos inferiores de 1-2 palabras en blanco/amarillo. Audita ÚNICAMENTE las imágenes o mapas de fondo detrás de esos subtítulos. Responde EXACTAMENTE "OK" si los fondos son limpios, coherentes con el tema y correctamente encuadrados (texturas abstractas limpias, mapas satelitales/callejeros de "${input.zone}", o fotos/videos ilustrativos del sector o institución son válidos y OK). Responde EXACTAMENTE "FAIL:TEXT_BG:motivo" si detrás se ven palabras grandes recortadas, afiches con texto o titulares gigantes incrustados en la imagen de fondo; "FAIL:BAD_MAP:motivo" si un mapa muestra un país/región ajeno a Ecuador o a "${input.title}"; "FAIL:OFF_TOPIC:motivo" si el fondo muestra animales, iglesias u objetos absurdos ajenos al tema; o "FAIL:BAD_CROP:motivo" si un rostro humano aparece cortado en el borde superior.`;

  if (apiKey) {
    const models = getVisionQaModels();
    for (const model of models) {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        model
      )}:generateContent?key=${encodeURIComponent(apiKey)}`;

      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(10000),
          body: JSON.stringify({
            contents: [
              {
                role: 'user',
                parts: [
                  { text: prompt },
                  {
                    inlineData: {
                      mimeType: 'image/jpeg',
                      data: contactSheetBuf.toString('base64'),
                    },
                  },
                ],
              },
            ],
            generationConfig: {
              temperature: 0,
              maxOutputTokens: 48,
            },
          }),
        });

        if (!res.ok) {
          console.warn(`[VideoQA] ${model} HTTP ${res.status}`);
          continue;
        }

        const json = (await res.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const rawAnswer = (json.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
        const parsed = parseVideoQaVerdict(rawAnswer, model);
        if (parsed) return parsed;
      } catch (err) {
        console.warn(`[VideoQA] Error en ${model}: ${(err as Error).message || String(err)}`);
      }
    }
  }

  if (hasCf) {
    console.warn(`[VideoQA] Activando respaldo Cloudflare Vision para "${input.title.slice(0, 60)}"`);
    const cf = await callCloudflareVisionQa(contactSheetBuf, prompt, 48);
    if (cf) {
      const parsed = parseVideoQaVerdict(cf.text, `cloudflare:${cf.model}`);
      if (parsed) return parsed;
    }
  }

  if (hasSecondaryVision) {
    console.warn(`[VideoQA] Activando respaldo Mistral/DeepSeek Vision para "${input.title.slice(0, 60)}"`);
    const sec = await callSecondaryVisionQa(contactSheetBuf, prompt, 48);
    if (sec) {
      const parsed = parseVideoQaVerdict(sec.text, sec.model);
      if (parsed) return parsed;
    }
  }

  return { ok: true, skipped: true, reason: 'vision_unavailable' };
}
