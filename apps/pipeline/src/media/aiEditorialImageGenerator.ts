import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import satori from 'satori';
import sharp from 'sharp';
import { isCrimeOrPoliceNews } from '@cholofino/shared';
import { BOT_USER_AGENT } from '../config/sources.js';
import { computeImageDHash, isVisuallyDuplicate } from './imageDedup.js';
import type { IncidentDiagramArchetype } from './incidentDiagramGenerator.js';
import type { LoadedFonts } from './videoGenerator.js';
import { verifyImageRelevanceWithVision } from './visionQa.js';

export interface AiEditorialImageResult {
  ok: boolean;
  dhash?: string;
  provider?: string;
  creditLabel?: string;
}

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
export function isHardNewsSensitiveForAi(title: string, _category: string, summary = ''): boolean {
  return isCrimeOrPoliceNews(title, summary);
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

export type AiVariantAngle = 'primary' | 'secondary' | 'tertiary';

function buildEditorialPrompt(input: {
  title: string;
  category: string;
  zone?: string;
  variantAngle?: AiVariantAngle;
}): string {
  const norm = normalizeText(input.title);
  const zoneClean = normalizeText(input.zone || 'cuenca');

  let scene = 'Andean colonial plazas, tiled roofs, and Tomebamba riverbanks in Cuenca Ecuador';
  if (/(agua|etapa|alcantarillado|tuberia|reservorio|planta|caudal)/.test(norm)) {
    scene = 'Clean municipal water treatment reservoir and clear mountain river in the Ecuadorian Andes';
  } else if (/(reposteria|matcha|champagne|gastronomia|receta|pastel|comida|restaurante|panaderia|mercado gastron)/.test(norm)) {
    scene = 'Artisanal Ecuadorian pastry dessert table and warm bakery cafe counter without text or logos';
  } else if (/(hospital|salud|iess|medicina|clinica|vacuna|neumonia|respirator|cardiac|enfermedad)/.test(norm)) {
    scene = 'Modern bright public health clinic exterior and medical consultation corridor in the Andes';
  } else if (/(eleccion|electoral|voto|cne|contrapeso|asamblea|democracia)/.test(norm)) {
    scene = 'Symbolic editorial press illustration of a clean ballot box with folded paper ballots beside an abstract regional map of Ecuador on a wooden civic table, warm documentary daylight';
  } else if (/(via|carretera|puente|asfalto|bacheo|movilidad|obra|infraestructura|deslizamiento|derrumbe|cierre vial|molleturo)/.test(norm)) {
    scene = 'Andean mountain highway winding along steep forested slopes with misty clouds in southern Ecuador';
  } else if (/(energia|electric|centrosur|paute|mazar|hidroelectric|luz)/.test(norm)) {
    scene = 'Hydroelectric dam and misty mountain canyon generating clean energy in the Andes';
  } else if (/(tranvia|bus|transporte|estacion|pasajero)/.test(norm)) {
    scene = 'Modern light rail tram gliding along a stone-paved boulevard in an Andean city';
  } else if (/(impuesto|sri|economia|negocio|comercio|empleo|banco|mercado|empresa)/.test(norm)) {
    scene = 'Vibrant daytime commercial street, historic balconies, and small businesses in an Andean city center';
  } else if (/(escuela|colegio|universidad|educacion|estudiante|beca)/.test(norm)) {
    scene = 'Warm sunlit university courtyard with brick arches and students walking in the Andes';
  } else if (/(futbol|deporte|estadio|atletismo|torneo|equipo|medalla)/.test(norm)) {
    scene = 'Sunlit Andean municipal sports stadium surrounded by green hills and track lanes';
  } else if (/(cultura|museo|arte|feria|musica|teatro|patrimonio|festival)/.test(norm)) {
    scene = 'Artisan cultural exhibition courtyard with warm terracotta walls and handmade crafts in Cuenca Ecuador';
  } else if (/politica|municipio|alcaldia|prefectura|ordenanza|concejo/.test(norm)) {
    scene = `Symmetric neoclassical civic architecture overlooking a peaceful central square in ${zoneClean}, Ecuador`;
  }

  const angleCue =
    input.variantAngle === 'secondary'
      ? ' Different secondary camera angle: close-up documentary detail shot at street level with warm golden-hour contrast, distinct composition from the establishing shot.'
      : input.variantAngle === 'tertiary'
        ? ' Different third camera angle: wide panoramic architectural or landscape perspective showing broader context of the city and region, distinct composition.'
        : '';

  return `${scene}.${angleCue} Contemporary editorial press illustration, clean documentary visual metaphor, Andean Ecuadorian architecture and atmosphere, natural lighting, wide 16:9 composition, strictly no text, no letters, no numbers, no logos, no watermarks, no recognizable political faces.`;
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

async function tryPollinationsAuthenticated(
  prompt: string,
  slug: string,
  variantAngle: AiVariantAngle = 'primary'
): Promise<Buffer | null> {
  const key = process.env.POLLINATIONS_API_KEY?.trim();
  if (!key) return null;

  const seed = createHash('md5').update(`${slug}:${variantAngle}`).digest().readUInt32BE(0) % 1000000;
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

async function buildDynamicEditorialPrompt(input: {
  title: string;
  summary?: string;
  category: string;
  zone?: string;
  locationLabel?: string;
  variantAngle?: AiVariantAngle;
}): Promise<string> {
  const angleCue =
    input.variantAngle === 'secondary'
      ? 'Close-up documentary detail composition from street level, distinct from wide shot.'
      : input.variantAngle === 'tertiary'
        ? 'Wide atmospheric landscape architectural perspective showing surrounding Cuenca/Andean hills.'
        : 'Strong balanced editorial 16:9 establishing composition.';

  const userMsg = `Headline: ${input.title}
Summary: ${(input.summary || '').slice(0, 260)}
Sector/Zone: ${input.locationLabel || input.zone || 'Cuenca, Azuay, Ecuador'}
Category: ${input.category}
Camera framing: ${angleCue}

Write a 35-50 word English image generation prompt describing a realistic/illustrative Andean Ecuador editorial visual metaphor that specifically represents this news topic (avoiding generic unrelated streets). Output ONLY the prompt text.`;

  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  const groqKey = process.env.GROQ_API_KEY?.trim();

  if (geminiKey) {
    try {
      const model = (process.env.GEMINI_MODEL || 'gemini-2.5-flash').trim();
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
          model
        )}:generateContent?key=${encodeURIComponent(geminiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(7000),
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: userMsg }] }],
            generationConfig: { temperature: 0.45, maxOutputTokens: 140 },
          }),
        }
      );
      if (res.ok) {
        const json = (await res.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const text = json.candidates?.[0]?.content?.parts?.[0]?.text?.replace(/\s+/g, ' ').trim();
        if (text && text.length >= 25) {
          return `${text.slice(0, 320)}. Strictly no text, no letters, no numbers, no signs, no logos, no watermarks, no recognizable faces.`;
        }
      }
    } catch {
      // Fallback limpio abajo
    }
  }

  if (groqKey) {
    try {
      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${groqKey}`,
        },
        signal: AbortSignal.timeout(7000),
        body: JSON.stringify({
          model: 'llama-3.1-8b-instant',
          messages: [{ role: 'user', content: userMsg }],
          temperature: 0.45,
          max_tokens: 140,
        }),
      });
      if (res.ok) {
        const json = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const text = json.choices?.[0]?.message?.content?.replace(/\s+/g, ' ').trim();
        if (text && text.length >= 25) {
          return `${text.slice(0, 320)}. Strictly no text, no letters, no numbers, no signs, no logos, no watermarks, no recognizable faces.`;
        }
      }
    } catch {
      // Fallback limpio abajo
    }
  }

  return buildEditorialPrompt(input);
}

/**
 * Generates an on-demand 1200x675 WebP editorial AI illustration using configured
 * watermark-free providers, protected by hard-news guardrails, dHash dedup, and Gemini Vision QA.
 */
export async function generateAiEditorialImage(input: {
  outPath: string;
  slug: string;
  title: string;
  summary?: string;
  category: string;
  zone?: string;
  locationLabel?: string;
  sourceName: string;
  existingDHashes?: Iterable<string>;
  variantAngle?: AiVariantAngle;
}): Promise<AiEditorialImageResult> {
  if (isHardNewsSensitiveForAi(input.title, input.category, input.summary || '')) {
    console.log('[AiImage] Omitiendo generación IA por política editorial (noticia sensible)');
    return { ok: false };
  }

  if (!hasConfiguredAiImageProvider()) {
    return { ok: false };
  }

  const prompt = await buildDynamicEditorialPrompt({
    title: input.title,
    summary: input.summary,
    category: input.category,
    zone: input.zone,
    locationLabel: input.locationLabel,
    variantAngle: input.variantAngle,
  });

  const attempts: Array<{ name: string; run: () => Promise<Buffer | null> }> = [
    { name: 'cloudflare-flux', run: () => tryCloudflareFlux(prompt) },
    { name: 'huggingface-flux', run: () => tryHuggingFaceFlux(prompt) },
    {
      name: 'pollinations-auth',
      run: () => tryPollinationsAuthenticated(prompt, input.slug, input.variantAngle),
    },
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
      .webp({ quality: 76, effort: 5 })
      .toBuffer();

    const dhash = await computeImageDHash(outBuf);
    if (input.existingDHashes && isVisuallyDuplicate(dhash, input.existingDHashes, 8)) {
      console.log(`[AiImage] Ilustración descartada por similitud dHash (${dhash})`);
      return { ok: false };
    }

    const qa = await verifyImageRelevanceWithVision(outBuf, {
      title: input.title,
      category: input.category,
      mode: 'ai',
    });
    if (!qa.ok) return { ok: false };

    const dir = dirname(input.outPath);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    writeFileSync(input.outPath, outBuf);

    return {
      ok: true,
      dhash,
      provider,
      creditLabel: `Ilustración editorial Cholofino · Archivo referencial (${provider})`,
    };
  } catch {
    return { ok: false };
  }
}

const ARCHETYPE_AI_PROMPT: Record<
  IncidentDiagramArchetype,
  { badge: string; accent: string; promptScene: string }
> = {
  moto_robbery: {
    badge: 'RECONSTRUCCIÓN EDITORIAL · ALERTA',
    accent: '#ef4444',
    promptScene:
      'Bright crisp flat vector press infographic illustration of a daytime cobblestone Andean city street intersection with clean teal-slate buildings, glowing amber motion vector arrow showing a dark motorcycle silhouette passing a minimalist silhouetted pedestrian silhouette, clear contrast like Vox explanatory journalism',
  },
  homicide_investigation: {
    badge: 'RECONSTRUCCIÓN EDITORIAL · PERITAJE',
    accent: '#ef4444',
    promptScene:
      'Bright crisp flat vector press infographic illustration of a clear blue-slate Andean colonial plaza perimeter marked with bold yellow caution tape, white evidence cones and two high-contrast silhouetted forensic figures inspecting the zone, clear daylight visibility',
  },
  traffic_crash: {
    badge: 'RECONSTRUCCIÓN EDITORIAL · TRÁNSITO',
    accent: '#f59e0b',
    promptScene:
      'Bright crisp flat vector press infographic illustration of a multi-lane urban asphalt avenue intersection in clear daylight with two stylized car silhouettes at an accident point highlighted by an amber triangle marker and traffic detour arrows',
  },
  police_operation: {
    badge: 'RECONSTRUCCIÓN EDITORIAL · OPERATIVO',
    accent: '#3b82f6',
    promptScene:
      'Bright crisp flat vector press infographic illustration of clean stylized police patrol vehicles with subtle blue-red signal bars along an illuminated teal-slate Andean boulevard, minimalist schematic city map grid background',
  },
};

async function buildDynamicIncidentPrompt(input: {
  archetype: IncidentDiagramArchetype;
  title: string;
  locationLabel?: string;
}): Promise<string> {
  const spec = ARCHETYPE_AI_PROMPT[input.archetype];
  const basePrompt =
    `${spec.promptScene}, muted slate navy and warm amber palette, high-contrast simplified shapes, ` +
    `strictly no blood, no weapons in close-up, no injuries, no recognizable faces, no text, no letters, no shopfront signs, no building lettering, no misspelled words, no numbers, no logos, vertical 3:4 upper framing.`;

  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  const groqKey = process.env.GROQ_API_KEY?.trim();
  const userMsg = `Archetype: ${input.archetype}
Headline: ${input.title}
Location: ${input.locationLabel || 'Cuenca, Ecuador'}

Adapt this flat vector editorial illustration concept to match the specific sector scenery and real action of the headline (e.g., bus stop, bridge, avenue intersection, market corridor, store perimeter, night patrol), keeping Vox-style clean silhouette press vector art:
Base: ${spec.promptScene}
Constraints: zero blood, zero weapons in close-up, zero recognizable faces, strictly zero text, zero store signs, zero painted words on facades, zero numbers/logos.
Output ONLY a concise 35-50 word English prompt.`;

  if (geminiKey) {
    try {
      const model = (process.env.GEMINI_MODEL || 'gemini-2.5-flash').trim();
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
          model
        )}:generateContent?key=${encodeURIComponent(geminiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(6500),
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: userMsg }] }],
            generationConfig: { temperature: 0.35, maxOutputTokens: 140 },
          }),
        }
      );
      if (res.ok) {
        const json = (await res.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const text = json.candidates?.[0]?.content?.parts?.[0]?.text?.replace(/\s+/g, ' ').trim();
        if (text && text.length >= 25) {
          return `${text.slice(0, 320)}. Strictly no blood, no weapons in close-up, no injuries, no recognizable faces, zero text, zero shopfront lettering, zero words on walls or facades, no numbers, no logos.`;
        }
      }
    } catch {
      // Fallback limpio al prompt del arquetipo
    }
  }

  if (groqKey) {
    try {
      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${groqKey}`,
        },
        signal: AbortSignal.timeout(6500),
        body: JSON.stringify({
          model: 'llama-3.1-8b-instant',
          messages: [{ role: 'user', content: userMsg }],
          temperature: 0.35,
          max_tokens: 140,
        }),
      });
      if (res.ok) {
        const json = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const text = json.choices?.[0]?.message?.content?.replace(/\s+/g, ' ').trim();
        if (text && text.length >= 25) {
          return `${text.slice(0, 320)}. Strictly no blood, no weapons in close-up, no injuries, no recognizable faces, zero text, zero shopfront lettering, zero words on walls or facades, no numbers, no logos.`;
        }
      }
    } catch {
      // Fallback limpio al prompt del arquetipo
    }
  }

  return basePrompt;
}

/**
 * Generates a stylized 1080x1920 non-gore editorial graphic illustration for incident reels
 * (kept strictly in its own scene separate from the HD sector map and with y > 1050 clean for captions).
 */
export async function generateIncidentEditorialIllustration(input: {
  outPath: string;
  slug: string;
  archetype: IncidentDiagramArchetype;
  title: string;
  locationLabel?: string;
  fonts: LoadedFonts;
}): Promise<boolean> {
  if (!hasConfiguredAiImageProvider()) return false;
  const spec = ARCHETYPE_AI_PROMPT[input.archetype];
  const prompt = await buildDynamicIncidentPrompt({
    archetype: input.archetype,
    title: input.title,
    locationLabel: input.locationLabel,
  });

  let rawBuf = await tryCloudflareFlux(prompt);
  if (!rawBuf) rawBuf = await tryHuggingFaceFlux(prompt);
  if (!rawBuf) return false;

  try {
    const meta = await sharp(rawBuf).metadata();
    if (!meta.width || !meta.height || meta.width < 480 || meta.height < 480) return false;

    const sceneJpg = await sharp(rawBuf)
      .resize(940, 620, { fit: 'cover', position: 'centre' })
      .jpeg({ quality: 88 })
      .toBuffer();
    const sceneUri = `data:image/jpeg;base64,${sceneJpg.toString('base64')}`;

    const sectorLabel = (input.locationLabel || 'Cuenca, Azuay').replace(/\s+/g, ' ').trim().slice(0, 56);
    const headlineShort = input.title.replace(/\s+/g, ' ').trim().slice(0, 96);

    const frameSvg = await satori(
      {
        type: 'div',
        props: {
          style: {
            width: '1080px',
            height: '1920px',
            display: 'flex',
            flexDirection: 'column',
            background: 'linear-gradient(180deg, #070b14 0%, #0d1424 52%, #070b14 100%)',
            color: '#f8fafc',
            fontFamily: 'Outfit',
            padding: '278px 70px 80px',
            boxSizing: 'border-box',
          },
          children: [
            {
              type: 'div',
              props: {
                style: {
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '14px',
                  backgroundColor: 'rgba(15, 23, 42, 0.90)',
                  border: '1px solid rgba(255, 255, 255, 0.14)',
                  borderTop: `6px solid ${spec.accent}`,
                  borderRadius: '20px',
                  padding: '24px 30px',
                },
                children: [
                  {
                    type: 'div',
                    props: {
                      style: {
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                      },
                      children: [
                        {
                          type: 'div',
                          props: {
                            style: {
                              backgroundColor: spec.accent,
                              color: input.archetype === 'traffic_crash' ? '#090d16' : '#ffffff',
                              padding: '8px 16px',
                              borderRadius: '8px',
                              fontSize: '18px',
                              fontWeight: 900,
                              letterSpacing: '0.07em',
                            },
                            children: spec.badge,
                          },
                        },
                        {
                          type: 'div',
                          props: {
                            style: {
                              fontSize: '18px',
                              fontWeight: 700,
                              color: '#cbd5e1',
                            },
                            children: sectorLabel,
                          },
                        },
                      ],
                    },
                  },
                  {
                    type: 'img',
                    props: {
                      src: sceneUri,
                      width: 876,
                      height: 510,
                      style: {
                        width: '876px',
                        height: '510px',
                        borderRadius: '14px',
                        objectFit: 'cover',
                        border: '1px solid rgba(255, 255, 255, 0.10)',
                      },
                    },
                  },
                  {
                    type: 'div',
                    props: {
                      style: {
                        fontSize: '23px',
                        fontWeight: 700,
                        lineHeight: 1.28,
                        color: '#e2e8f0',
                      },
                      children: headlineShort,
                    },
                  },
                  {
                    type: 'div',
                    props: {
                      style: {
                        fontSize: '15px',
                        fontWeight: 700,
                        letterSpacing: '0.08em',
                        color: '#94a3b8',
                      },
                      children: 'ILUSTRACIÓN EDITORIAL REFERENCIAL · CHOLOFINO.COM',
                    },
                  },
                ],
              },
            },
          ],
        },
      },
      {
        width: 1080,
        height: 1920,
        fonts: [
          { name: 'Outfit', data: input.fonts.sansRegular, weight: 400, style: 'normal' },
          { name: 'Outfit', data: input.fonts.sansBold, weight: 700, style: 'normal' },
          { name: 'Outfit', data: input.fonts.sansBlack, weight: 900, style: 'normal' },
        ],
      }
    );

    const pngBuf = new Resvg(frameSvg, { fitTo: { mode: 'width', value: 1080 } }).render().asPng();
    const dir = dirname(input.outPath);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    await sharp(pngBuf).jpeg({ quality: 90 }).toFile(input.outPath);
    return existsSync(input.outPath);
  } catch {
    return false;
  }
}

/**
 * Renders a 1080x1920 crisp editorial key-points infogram scene occupying only the upper
 * band (y <= 1020) so subtitles at y >= 1025 remain completely unobstructed.
 */
export async function renderEditorialFactsInfogramScene(input: {
  outPath: string;
  badge: string;
  title: string;
  locationLabel?: string;
  keyPoints: readonly string[];
  isUrgent?: boolean;
  fonts: LoadedFonts;
}): Promise<boolean> {
  const cleanPoints = input.keyPoints
    .map((p) => String(p || '').replace(/\s+/g, ' ').trim().slice(0, 96))
    .filter((p) => p.length >= 10)
    .slice(0, 3);
  if (cleanPoints.length < 2) return false;

  const accent = input.isUrgent ? '#ef4444' : '#f59e0b';
  const badgeText = input.isUrgent ? 'CLAVES DEL CASO' : 'DATOS CLAVE · REPORTE';
  const sectorLabel = (input.locationLabel || 'Cuenca, Azuay').replace(/\s+/g, ' ').trim().slice(0, 48);
  const titleShort = input.title.replace(/\s+/g, ' ').trim().slice(0, 86);

  try {
    const svg = await satori(
      {
        type: 'div',
        props: {
          style: {
            width: '1080px',
            height: '1920px',
            display: 'flex',
            flexDirection: 'column',
            background: 'linear-gradient(180deg, #070b14 0%, #0f172a 50%, #070b14 100%)',
            color: '#f8fafc',
            fontFamily: 'Outfit',
            padding: '278px 70px 80px',
            boxSizing: 'border-box',
          },
          children: [
            {
              type: 'div',
              props: {
                style: {
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '18px',
                  backgroundColor: 'rgba(15, 23, 42, 0.94)',
                  border: '1px solid rgba(255, 255, 255, 0.14)',
                  borderTop: `6px solid ${accent}`,
                  borderRadius: '20px',
                  padding: '26px 32px',
                },
                children: [
                  {
                    type: 'div',
                    props: {
                      style: {
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                      },
                      children: [
                        {
                          type: 'div',
                          props: {
                            style: {
                              backgroundColor: accent,
                              color: input.isUrgent ? '#ffffff' : '#090d16',
                              padding: '8px 16px',
                              borderRadius: '8px',
                              fontSize: '18px',
                              fontWeight: 900,
                              letterSpacing: '0.07em',
                            },
                            children: badgeText,
                          },
                        },
                        {
                          type: 'div',
                          props: {
                            style: {
                              fontSize: '18px',
                              fontWeight: 700,
                              color: '#cbd5e1',
                            },
                            children: sectorLabel,
                          },
                        },
                      ],
                    },
                  },
                  {
                    type: 'div',
                    props: {
                      style: {
                        fontSize: '26px',
                        fontWeight: 900,
                        lineHeight: 1.2,
                        color: '#ffffff',
                      },
                      children: titleShort,
                    },
                  },
                  {
                    type: 'div',
                    props: {
                      style: {
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '12px',
                      },
                      children: cleanPoints.map((pt, i) => ({
                        type: 'div',
                        props: {
                          style: {
                            display: 'flex',
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: '16px',
                            backgroundColor: 'rgba(30, 41, 59, 0.85)',
                            borderRadius: '12px',
                            padding: '14px 18px',
                            borderLeft: `4px solid ${accent}`,
                          },
                          children: [
                            {
                              type: 'div',
                              props: {
                                style: {
                                  fontSize: '24px',
                                  fontWeight: 900,
                                  color: accent,
                                  flexShrink: 0,
                                },
                                children: `0${i + 1}`,
                              },
                            },
                            {
                              type: 'div',
                              props: {
                                style: {
                                  fontSize: '22px',
                                  fontWeight: 700,
                                  lineHeight: 1.24,
                                  color: '#e2e8f0',
                                },
                                children: pt,
                              },
                            },
                          ],
                        },
                      })),
                    },
                  },
                  {
                    type: 'div',
                    props: {
                      style: {
                        fontSize: '15px',
                        fontWeight: 700,
                        letterSpacing: '0.08em',
                        color: '#94a3b8',
                      },
                      children: 'INFOGRAFÍA EDITORIAL · CHOLOFINO.COM',
                    },
                  },
                ],
              },
            },
          ],
        },
      },
      {
        width: 1080,
        height: 1920,
        fonts: [
          { name: 'Outfit', data: input.fonts.sansRegular, weight: 400, style: 'normal' },
          { name: 'Outfit', data: input.fonts.sansBold, weight: 700, style: 'normal' },
          { name: 'Outfit', data: input.fonts.sansBlack, weight: 900, style: 'normal' },
        ],
      }
    );

    const pngBuf = new Resvg(svg, { fitTo: { mode: 'width', value: 1080 } }).render().asPng();
    const dir = dirname(input.outPath);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    await sharp(pngBuf).jpeg({ quality: 90 }).toFile(input.outPath);
    return existsSync(input.outPath);
  } catch {
    return false;
  }
}
