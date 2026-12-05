import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import sharp from 'sharp';
import { BOT_USER_AGENT } from '../config/sources.js';
import { computeImageDHash, isVisuallyDuplicate } from './imageDedup.js';

export interface AiEditorialImageResult {
  ok: boolean;
  dhash?: string;
  provider?: string;
  creditLabel?: string;
}

const HARD_NEWS_SENSITIVE_RE =
  /(homicid|asesin|sicariat|fallec|muert|cadaver|detenid|captur|allanamiento|secuestr|extorsion|narcotraf|herid|victima|choque fatal|siniestro|balacera|crimen|delito|policia detiene|fiscalia investiga)/i;

function normalizeText(value: string): string {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Blocks synthetic AI imagery on violent, fatal, judicial, or police hard-news stories
 * to preserve journalistic accuracy and avoid fabricated crime/accident scenes.
 */
export function isHardNewsSensitiveForAi(title: string, _category: string): boolean {
  return HARD_NEWS_SENSITIVE_RE.test(normalizeText(title));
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
  return hasCloudflare || hasHf || hasPollinationsKey || hasGeminiImage;
}

function buildEditorialPrompt(input: { title: string; category: string; zone?: string }): string {
  const norm = normalizeText(input.title);
  const zoneClean = normalizeText(input.zone || 'cuenca');

  let scene = 'Andean colonial plazas, tiled roofs, and Tomebamba riverbanks in Cuenca Ecuador';
  if (/(agua|etapa|alcantarillado|tuberia|reservorio|planta|caudal)/.test(norm)) {
    scene = 'Clean municipal water treatment reservoir and clear mountain river in the Ecuadorian Andes';
  } else if (/(via|carretera|puente|asfalto|bacheo|movilidad|obra|infraestructura)/.test(norm)) {
    scene = 'Mountain highway infrastructure winding through green Andean valleys in southern Ecuador';
  } else if (/(energia|electric|centrosur|paute|mazar|hidroelectric|luz)/.test(norm)) {
    scene = 'Hydroelectric dam and misty mountain canyon generating clean energy in the Andes';
  } else if (/(tranvia|bus|transporte|estacion|pasajero)/.test(norm)) {
    scene = 'Modern light rail tram gliding along a stone-paved boulevard in an Andean city';
  } else if (/(impuesto|sri|economia|negocio|comercio|empleo|banco|mercado|empresa)/.test(norm)) {
    scene = 'Vibrant daytime commercial street, historic balconies, and small businesses in an Andean city center';
  } else if (/(escuela|colegio|universidad|educacion|estudiante|beca)/.test(norm)) {
    scene = 'Warm sunlit university courtyard with brick arches and students walking in the Andes';
  } else if (/(hospital|salud|iess|medicina|clinica|vacuna)/.test(norm)) {
    scene = 'Modern bright public health center exterior with landscaped courtyard in the Andes';
  } else if (/(futbol|deporte|estadio|atletismo|torneo|equipo|medalla)/.test(norm)) {
    scene = 'Sunlit Andean municipal sports stadium surrounded by green hills and track lanes';
  } else if (/(cultura|museo|arte|feria|musica|teatro|patrimonio|festival)/.test(norm)) {
    scene = 'Artisan cultural exhibition courtyard with warm terracotta walls and handmade crafts in Cuenca Ecuador';
  } else if (/politica|municipio|alcaldia|prefectura|ordenanza|concejo/.test(norm)) {
    scene = `Symmetric neoclassical civic architecture overlooking a peaceful central square in ${zoneClean}, Ecuador`;
  }

  return `${scene}. Contemporary editorial press illustration, clean documentary visual metaphor, Andean Ecuadorian architecture and atmosphere, natural lighting, wide 16:9 composition, strictly no text, no letters, no numbers, no logos, no watermarks, no recognizable political faces.`;
}

async function tryCloudflareFlux(prompt: string): Promise<Buffer | null> {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
  const apiToken = process.env.CLOUDFLARE_API_TOKEN?.trim();
  if (!accountId || !apiToken) return null;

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
        body: JSON.stringify({ prompt }),
      }
    );
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      console.warn(`[AiImage] Cloudflare error ${res.status}: ${errBody.slice(0, 180)}`);
      return null;
    }
    const json = (await res.json()) as { success?: boolean; result?: { image?: string } };
    const b64 = json.result?.image;
    if (!b64) return null;
    return Buffer.from(b64, 'base64');
  } catch {
    return null;
  }
}

async function tryHuggingFaceFlux(prompt: string): Promise<Buffer | null> {
  const token = process.env.HF_TOKEN?.trim();
  if (!token) return null;

  try {
    const res = await fetch(
      'https://router.huggingface.co/hf-inference/models/black-forest-labs/FLUX.1-schnell',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'image/png',
        },
        signal: AbortSignal.timeout(24000),
        body: JSON.stringify({ inputs: prompt }),
      }
    );
    if (!res.ok) return null;
    const mime = res.headers.get('content-type')?.toLowerCase() || '';
    if (!mime.startsWith('image/') || mime.includes('svg')) return null;
    return Buffer.from(await res.arrayBuffer());
  } catch {
    return null;
  }
}

async function tryPollinationsAuthenticated(prompt: string, slug: string): Promise<Buffer | null> {
  const key = process.env.POLLINATIONS_API_KEY?.trim();
  if (!key) return null;

  const seed = createHash('md5').update(slug).digest().readUInt32BE(0) % 1000000;
  const url =
    `https://gen.pollinations.ai/image/${encodeURIComponent(prompt)}` +
    `?width=1200&height=675&model=flux&nologo=true&seed=${seed}`;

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

async function verifyAiIllustrationQuality(imgBuf: Buffer, title: string): Promise<boolean> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return true;

  try {
    const thumb = await sharp(imgBuf)
      .resize(512, 288, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 72 })
      .toBuffer();

    const model = (process.env.GEMINI_MODEL || 'gemini-2.5-flash-lite').trim();
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const prompt = `Responde SI o NO (en la primera palabra) y explica en máximo 10 palabras el motivo. ¿Esta ilustración editorial está libre de texto garabateado, marcas de agua, logos o caras deformes, y es apropiada para acompañar el titular: "${title}"?`;

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(6500),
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

    if (!res.ok) return true;
    const json = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const rawAnswer = (json.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
    const answer = rawAnswer.toUpperCase();
    if (/^NO\b/.test(answer)) {
      console.log(`[AiImage] Descartada por Gemini Vision QA para: ${title} -> ${rawAnswer}`);
      return false;
    }
    return true;
  } catch {
    return true;
  }
}

/**
 * Generates an on-demand 1200x675 WebP editorial AI illustration using configured
 * watermark-free providers, protected by hard-news guardrails, dHash dedup, and Gemini Vision QA.
 */
export async function generateAiEditorialImage(input: {
  outPath: string;
  slug: string;
  title: string;
  category: string;
  zone?: string;
  sourceName: string;
  existingDHashes?: Iterable<string>;
}): Promise<AiEditorialImageResult> {
  if (isHardNewsSensitiveForAi(input.title, input.category)) {
    console.log('[AiImage] Omitiendo generación IA por política editorial (noticia sensible)');
    return { ok: false };
  }

  if (!hasConfiguredAiImageProvider()) {
    return { ok: false };
  }

  const prompt = buildEditorialPrompt({
    title: input.title,
    category: input.category,
    zone: input.zone,
  });

  const attempts: Array<{ name: string; run: () => Promise<Buffer | null> }> = [
    { name: 'cloudflare-flux', run: () => tryCloudflareFlux(prompt) },
    { name: 'huggingface-flux', run: () => tryHuggingFaceFlux(prompt) },
    { name: 'pollinations-auth', run: () => tryPollinationsAuthenticated(prompt, input.slug) },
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
  if (!rawBuf) return { ok: false };

  try {
    const meta = await sharp(rawBuf).metadata();
    if (!meta.width || !meta.height || meta.width < 512 || meta.height < 512) {
      return { ok: false };
    }

    const outBuf = await sharp(rawBuf)
      .resize(1200, 675, { fit: 'cover', position: 'centre' })
      .webp({ quality: 86 })
      .toBuffer();

    const dhash = await computeImageDHash(outBuf);
    if (input.existingDHashes && isVisuallyDuplicate(dhash, input.existingDHashes, 8)) {
      console.log(`[AiImage] Ilustración descartada por similitud dHash (${dhash})`);
      return { ok: false };
    }

    const passedQa = await verifyAiIllustrationQuality(outBuf, input.title);
    if (!passedQa) return { ok: false };

    const dir = dirname(input.outPath);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    writeFileSync(input.outPath, outBuf);

    return {
      ok: true,
      dhash,
      provider,
      creditLabel: `Ilustración editorial IA (referencial) · Fuente informativa: ${input.sourceName}`,
    };
  } catch {
    return { ok: false };
  }
}
