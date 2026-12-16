import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, it } from 'node:test';
import sharp from 'sharp';
import {
  buildEditorialPrompt,
  generateAiEditorialImage,
  getImageProviderCooldownState,
  resetImageProviderCooldownsForTest,
  resolveEditorialVisualGenre,
} from '../media/aiEditorialImageGenerator.js';
import { resolveVisualsForArticle } from '../media/visualResolver.js';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');

const ENV_KEYS = [
  'GEMINI_API_KEY',
  'GEMINI_MODEL',
  'GROQ_API_KEY',
  'GROQ_MODEL',
  'NVIDIA_API_KEY',
  'NVIDIA_MODEL',
  'OPENROUTER_API_KEY',
  'OPENROUTER_MODEL',
  'CEREBRAS_API_KEY',
  'MISTRAL_API_KEY',
  'DEEPSEEK_API_KEY',
  'CLOUDFLARE_ACCOUNT_ID',
  'CLOUDFLARE_API_TOKEN',
  'HF_TOKEN',
  'HF_LLM_MODEL',
  'POLLINATIONS_API_KEY',
  'ENABLE_GEMINI_IMAGE',
  'PEXELS_API_KEY',
] as const;

function saveEnv(): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const k of ENV_KEYS) out[k] = process.env[k];
  return out;
}

function clearEnv(): void {
  for (const k of ENV_KEYS) delete process.env[k];
}

function restoreEnv(saved: Record<string, string | undefined>): void {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

async function makeTexturedImageBuffer(width = 960, height = 540): Promise<Buffer> {
  const raw = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 3;
      raw[idx] = (x * 7 + y * 3) % 256;
      raw[idx + 1] = (x * 5 + y * 11 + 80) % 256;
      raw[idx + 2] = (x * 13 + y * 2 + 40) % 256;
    }
  }
  return sharp(raw, { raw: { width, height, channels: 3 } })
    .jpeg({ quality: 90 })
    .toBuffer();
}

describe('PR #101 · Phase 1 Editorial Art Direction, Dynamic Prompts & HF Router FLUX Fallback', () => {
  let savedEnv: Record<string, string | undefined> = {};
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    savedEnv = saveEnv();
    clearEnv();
    resetImageProviderCooldownsForTest();
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
    restoreEnv(savedEnv);
    resetImageProviderCooldownsForTest();
  });

  it('classifies 4 editorial visual genres and crafts topic-specific art-directed prompts', () => {
    assert.equal(
      resolveEditorialVisualGenre({
        title: 'Ecuador: trámites y obligaciones tributarias pendientes ante el SRI antes del cierre de 2026',
        category: 'negocios',
      }),
      'conceptual_press'
    );
    assert.equal(
      resolveEditorialVisualGenre({
        title: 'Tranvía de Cuenca proyecta reducir su déficit operativo a menos de USD 2 millones',
        category: 'actualidad',
      }),
      'civic_data_focus'
    );
    assert.equal(
      resolveEditorialVisualGenre({
        title: 'El Mesías de Händel llega a Cuenca en el Teatro Pumapungo',
        category: 'cultura',
      }),
      'cultural_heritage'
    );
    assert.equal(
      resolveEditorialVisualGenre({
        title: 'Recicladores de Cuenca exigen celeridad en obras del centro de acopio',
        category: 'actualidad',
      }),
      'andean_documentary'
    );

    const taxPrompt = buildEditorialPrompt({
      title: 'Obligaciones tributarias del SRI en diciembre',
      category: 'negocios',
    });
    assert.ok(taxPrompt.includes('balanced ledger papers'));
    assert.ok(taxPrompt.includes('The Economist and El Pais'));

    const recyclingPrompt = buildEditorialPrompt({
      title: 'Recicladores de Cuenca piden apoyo municipal',
      category: 'actualidad',
    });
    assert.ok(recyclingPrompt.includes('municipal recycling sorting center'));

    const floodPrompt = buildEditorialPrompt({
      title: 'INAMHI emite alerta por lluvias fuertes e inundación en ríos del Austro',
      category: 'actualidad',
    });
    assert.ok(floodPrompt.includes('Swollen misty Andean river'));

    const solidarityPrompt = buildEditorialPrompt({
      title: 'Acción Social Municipal recepta donaciones para damnificados',
      category: 'actualidad',
    });
    assert.ok(solidarityPrompt.includes('humanitarian relief supplies'));
  });

  it('uses updated Groq/OpenRouter models for dynamic prompts, cools down CF 429 immediately, and falls back to HF Router fal-ai FLUX', async () => {
    process.env.GROQ_API_KEY = 'groq-k';
    process.env.OPENROUTER_API_KEY = 'or-k';
    process.env.CLOUDFLARE_ACCOUNT_ID = 'cf-acc';
    process.env.CLOUDFLARE_API_TOKEN = 'cf-tok';
    process.env.HF_TOKEN = 'hf-k';

    const tmpDir = join(tmpdir(), `cholofino-pr101-${Date.now()}`);
    mkdirSync(tmpDir, { recursive: true });

    const samplePng = await makeTexturedImageBuffer(960, 540);
    assert.ok(samplePng.byteLength >= 12000);

    const groqModels: string[] = [];
    const orModels: string[] = [];
    let cfCalls = 0;
    let hfPostCalls = 0;

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url === 'https://api.groq.com/openai/v1/chat/completions') {
        const body = JSON.parse(String(init?.body || '{}')) as { model?: string };
        groqModels.push(body.model || '');
        return new Response('model not found', { status: 404 });
      }
      if (url === 'https://openrouter.ai/api/v1/chat/completions') {
        const body = JSON.parse(String(init?.body || '{}')) as { model?: string };
        orModels.push(body.model || '');
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content:
                    'Warm sunlit editorial photograph of municipal transit tram gliding along stone avenue in Cuenca Ecuador at morning',
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/ai/run/@cf/black-forest-labs/flux-1-schnell')) {
        cfCalls += 1;
        return new Response(
          JSON.stringify({
            errors: [{ message: 'you have used up your daily free allocation of 10,000 neurons' }],
          }),
          { status: 429, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === 'https://router.huggingface.co/fal-ai/fal-ai/flux/schnell') {
        hfPostCalls += 1;
        return new Response(
          JSON.stringify({
            images: [{ url: 'https://cdn.example.test/fal-output.png' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === 'https://cdn.example.test/fal-output.png') {
        return new Response(new Uint8Array(samplePng), {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        });
      }
      return new Response('', { status: 404 });
    }) as typeof fetch;

    try {
      const outPath1 = join(tmpDir, 'cover1.webp');
      const res1 = await generateAiEditorialImage({
        outPath: outPath1,
        slug: 'nota-1',
        title: 'Tranvía de Cuenca mejora frecuencias en hora pico',
        summary: 'Operación diaria del sistema tranviario en Cuenca.',
        category: 'actualidad',
        zone: 'Cuenca',
        sourceName: 'Test',
        relaxedQa: true,
      });

      assert.equal(res1.ok, true);
      assert.equal(res1.provider, 'huggingface-flux');
      assert.equal(existsSync(outPath1), true);
      const meta1 = await sharp(readFileSync(outPath1)).metadata();
      assert.equal(meta1.width, 1200);
      assert.equal(meta1.height, 675);

      assert.equal(groqModels.includes('llama-3.1-8b-instant'), false);
      assert.deepEqual(groqModels, ['qwen/qwen3.8-27b', 'openai/gpt-oss-20b']);
      assert.deepEqual(orModels, ['openrouter/free']);
      assert.equal(cfCalls, 1, 'Cloudflare daily 429 must immediately stop without retry sleep');
      assert.equal(hfPostCalls, 1);
      assert.ok((getImageProviderCooldownState()['cloudflare-flux'] ?? 0) > Date.now());

      const outPath2 = join(tmpDir, 'cover2.webp');
      const res2 = await generateAiEditorialImage({
        outPath: outPath2,
        slug: 'nota-2',
        title: 'Obras viales avanzan en la vía a Baños',
        category: 'actualidad',
        zone: 'Cuenca',
        sourceName: 'Test',
        relaxedQa: true,
      });
      assert.equal(res2.ok, true);
      assert.equal(cfCalls, 1, 'Cooled Cloudflare provider must be skipped on 2nd image generation');
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('skips secondary/tertiary AI image generation when needMultiSceneImages is false and run.ts passes it', async () => {
    const runSrc = readFileSync(resolve(REPO_ROOT, 'apps/pipeline/src/run.ts'), 'utf8');
    assert.ok(runSrc.includes('needMultiSceneImages: willNeedMultiScene'));

    process.env.HF_TOKEN = 'hf-k';
    const tmpRoot = join(tmpdir(), `cholofino-vr-101-${Date.now()}`);
    const webPublicDir = join(tmpRoot, 'public');
    mkdirSync(join(webPublicDir, 'images/cuenca-bank'), { recursive: true });

    const samplePng = await makeTexturedImageBuffer(960, 540);

    let hfImageCalls = 0;
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url === 'https://router.huggingface.co/fal-ai/fal-ai/flux/schnell') {
        hfImageCalls += 1;
        return new Response(new Uint8Array(samplePng), {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        });
      }
      return new Response('', { status: 404 });
    }) as typeof fetch;

    try {
      const visuals = await resolveVisualsForArticle({
        slug: 'nota-web-only',
        category: 'negocios',
        zone: 'Cuenca',
        title: 'SRI recuerda obligaciones tributarias de fin de año en Cuenca',
        summary: 'Contribuyentes deben completar declaraciones.',
        sourceName: 'Diario El Mercurio',
        tags: ['cuenca', 'sri'],
        webPublicDir,
        repoRoot: tmpRoot,
        needMultiSceneImages: false,
      });

      assert.equal(existsSync(visuals.primaryPhotoPath), true);
      assert.equal(hfImageCalls, 1, 'Only primary AI cover should be generated for web-only notes');
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
