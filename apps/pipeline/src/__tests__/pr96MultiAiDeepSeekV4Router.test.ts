import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import sharp from 'sharp';
import {
  FallbackLLMProvider,
  ensureJsonKeywordInMessages,
  stripThinkingBlocks,
} from '../ai/provider.js';
import { verifyImageRelevanceWithVision } from '../media/visionQa.js';

const ENV_KEYS = [
  'GEMINI_API_KEY',
  'GROQ_API_KEY',
  'GROQ_MODEL',
  'CEREBRAS_API_KEY',
  'CEREBRAS_MODEL',
  'MISTRAL_API_KEY',
  'MISTRAL_MODEL',
  'OPENROUTER_API_KEY',
  'OPENROUTER_MODEL',
  'DEEPSEEK_API_KEY',
  'DEEPSEEK_MODEL',
  'DEEPSEEK_BASE_URL',
  'CLOUDFLARE_ACCOUNT_ID',
  'CLOUDFLARE_API_TOKEN',
  'CLOUDFLARE_LLM_MODEL',
  'HF_TOKEN',
  'HF_LLM_MODEL',
  'LLM_API_KEY',
  'LLM_FALLBACK_ORDER',
] as const;

function saveEnv(): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const k of ENV_KEYS) out[k] = process.env[k];
  return out;
}

function clearAiEnv(): void {
  for (const k of ENV_KEYS) delete process.env[k];
}

function restoreEnv(saved: Record<string, string | undefined>): void {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

describe('PR #96 · Multi-AI Router (DeepSeek V4.1, Mistral, Cerebras, Cloudflare, HF + Visión)', () => {
  it('encadena gratis-primero Gemini -> Groq -> Cerebras -> Mistral -> OpenRouter -> DeepSeek V4.1 y asegura palabra json', async () => {
    const origFetch = globalThis.fetch;
    const saved = saveEnv();
    clearAiEnv();

    process.env.GEMINI_API_KEY = 'gem-k';
    process.env.GROQ_API_KEY = 'groq-k';
    process.env.CEREBRAS_API_KEY = 'cer-k';
    process.env.MISTRAL_API_KEY = 'mis-k';
    process.env.OPENROUTER_API_KEY = 'or-k';
    process.env.DEEPSEEK_API_KEY = 'ds-k';

    const visited: string[] = [];
    let deepSeekSawJsonWord = false;
    let deepSeekModel = '';

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('generativelanguage.googleapis.com')) {
        if (!visited.includes('gemini')) visited.push('gemini');
        return new Response('quota', { status: 429 });
      }
      if (url.includes('api.groq.com')) {
        if (!visited.includes('groq')) visited.push('groq');
        return new Response('busy', { status: 503 });
      }
      if (url.includes('api.cerebras.ai')) {
        if (!visited.includes('cerebras')) visited.push('cerebras');
        return new Response('busy', { status: 503 });
      }
      if (url.includes('api.mistral.ai')) {
        if (!visited.includes('mistral')) visited.push('mistral');
        return new Response('busy', { status: 503 });
      }
      if (url.includes('openrouter.ai')) {
        if (!visited.includes('openrouter')) visited.push('openrouter');
        return new Response('busy', { status: 503 });
      }
      if (url.includes('api.deepseek.com/v1/chat/completions')) {
        visited.push('deepseek');
        const body = JSON.parse(String(init?.body || '{}')) as {
          model?: string;
          messages?: Array<{ content: string }>;
        };
        deepSeekModel = body.model || '';
        deepSeekSawJsonWord = Boolean(
          body.messages?.some((m) => /\bjson\b/i.test(m.content || ''))
        );
        return new Response(
          JSON.stringify({
            choices: [
              { message: { content: '<think>razonamiento interno</think>{"title":"Nota Cuenca"}' } },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('', { status: 404 });
    }) as typeof fetch;

    try {
      const llm = new FallbackLLMProvider();
      // Prompt intencionalmente SIN la palabra "json"
      const out = await llm.generateJson([{ role: 'user', content: 'Redacta noticia de Cuenca' }]);
      assert.equal(out, '{"title":"Nota Cuenca"}');
      assert.equal(deepSeekModel, 'deepseek-flash');
      assert.equal(deepSeekSawJsonWord, true);
      assert.deepEqual(visited, [
        'gemini',
        'groq',
        'cerebras',
        'mistral',
        'openrouter',
        'deepseek',
      ]);

      assert.equal(stripThinkingBlocks('<think>abc</think> {"ok":1}'), '{"ok":1}');
      assert.equal(
        ensureJsonKeywordInMessages([{ role: 'user', content: 'Hola' }]).some((m) =>
          /\bjson\b/i.test(m.content)
        ),
        true
      );
    } finally {
      globalThis.fetch = origFetch;
      restoreEnv(saved);
    }
  });

  it('continúa desde DeepSeek 503 hacia Cloudflare Workers AI y Hugging Face Router', async () => {
    const origFetch = globalThis.fetch;
    const saved = saveEnv();
    clearAiEnv();

    process.env.DEEPSEEK_API_KEY = 'ds-k';
    process.env.CLOUDFLARE_ACCOUNT_ID = 'cf-acc';
    process.env.CLOUDFLARE_API_TOKEN = 'cf-tok';
    process.env.HF_TOKEN = 'hf-k';

    let cfOk = false;
    const order: string[] = [];

    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('api.deepseek.com')) {
        order.push('deepseek');
        return new Response('rate', { status: 429 });
      }
      if (url.includes('api.cloudflare.com/client/v4/accounts/cf-acc/ai/run/')) {
        order.push('cloudflare');
        if (cfOk) {
          return new Response(
            JSON.stringify({ result: { response: '{"via":"cloudflare"}' } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response('busy', { status: 503 });
      }
      if (url.includes('router.huggingface.co/v1/chat/completions')) {
        order.push('huggingface');
        return new Response(
          JSON.stringify({ choices: [{ message: { content: '{"via":"huggingface"}' } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('', { status: 404 });
    }) as typeof fetch;

    try {
      const llm = new FallbackLLMProvider();
      const viaHf = await llm.generateJson([{ role: 'user', content: 'json' }]);
      assert.equal(viaHf, '{"via":"huggingface"}');
      assert.deepEqual(order, ['deepseek', 'cloudflare', 'cloudflare', 'huggingface']);

      order.length = 0;
      cfOk = true;
      const viaCf = await llm.generateJson([{ role: 'user', content: 'json' }]);
      assert.equal(viaCf, '{"via":"cloudflare"}');
      assert.deepEqual(order, ['deepseek', 'cloudflare']);
    } finally {
      globalThis.fetch = origFetch;
      restoreEnv(saved);
    }
  });

  it('respeta LLM_FALLBACK_ORDER personalizado y fallback visual hasta DeepSeek V4.1 Flash', async () => {
    const origFetch = globalThis.fetch;
    const saved = saveEnv();
    clearAiEnv();

    process.env.GEMINI_API_KEY = 'gem-k';
    process.env.DEEPSEEK_API_KEY = 'ds-k';
    process.env.MISTRAL_API_KEY = 'mis-k';
    process.env.CLOUDFLARE_ACCOUNT_ID = 'cf-acc';
    process.env.CLOUDFLARE_API_TOKEN = 'cf-tok';
    process.env.LLM_FALLBACK_ORDER = 'deepseek,gemini';

    const textTrace: string[] = [];
    const visionTrace: string[] = [];

    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('generativelanguage.googleapis.com')) {
        visionTrace.push('gemini');
        return new Response('quota', { status: 429 });
      }
      if (url.includes('api.cloudflare.com')) {
        visionTrace.push('cloudflare');
        return new Response('busy', { status: 503 });
      }
      if (url.includes('api.mistral.ai')) {
        visionTrace.push('mistral');
        return new Response('busy', { status: 503 });
      }
      if (url.includes('api.deepseek.com')) {
        textTrace.push('deepseek-text');
        visionTrace.push('deepseek-vision');
        return new Response(
          JSON.stringify({ choices: [{ message: { content: 'SI' } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('', { status: 404 });
    }) as typeof fetch;

    try {
      const llm = new FallbackLLMProvider();
      await llm.generateJson([{ role: 'user', content: 'json' }]);
      assert.deepEqual(textTrace, ['deepseek-text']);

      const visionOut = await llm.analyzeImage('AAAA', 'image/jpeg', 'Describe');
      assert.equal(visionOut, 'SI');
      assert.ok(visionTrace.includes('cloudflare'));
      assert.ok(visionTrace.includes('mistral'));
      assert.ok(visionTrace.includes('deepseek-vision'));

      const imgBuf = await sharp({
        create: { width: 120, height: 80, channels: 3, background: { r: 80, g: 80, b: 80 } },
      })
        .jpeg()
        .toBuffer();
      const qaRes = await verifyImageRelevanceWithVision(imgBuf, {
        title: 'Control en Quingeo',
        category: 'actualidad',
        mode: 'stock',
      });
      assert.equal(qaRes.ok, true);
      assert.equal(qaRes.model, 'deepseek:deepseek-flash');

      // Con deepseek-v4-pro (sin visión), Vision QA no debe llamar a DeepSeek
      process.env.DEEPSEEK_MODEL = 'deepseek-v4-pro';
      const noProVision: string[] = [];
      globalThis.fetch = (async (input: string | URL | Request) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (url.includes('api.deepseek.com')) noProVision.push('deepseek');
        return new Response('down', { status: 503 });
      }) as typeof fetch;
      const llmPro = new FallbackLLMProvider();
      const proRes = await llmPro.analyzeImage('AAAA', 'image/jpeg', 'Describe');
      assert.equal(proRes, 'SIN_DATOS_ADICIONALES');
      assert.deepEqual(noProVision, []);
    } finally {
      globalThis.fetch = origFetch;
      restoreEnv(saved);
    }
  });
});
