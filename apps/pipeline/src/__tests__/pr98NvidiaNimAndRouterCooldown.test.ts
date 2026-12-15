import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import sharp from 'sharp';
import {
  classifyProviderErrorCooldownMs,
  createLLMProvider,
  DEFAULT_LLM_FALLBACK_ORDER,
  FallbackLLMProvider,
} from '../ai/provider.js';
import {
  callSecondaryVisionQa,
  getVisionQaModels,
  hasSecondaryOpenAiVisionConfig,
} from '../media/visionQa.js';

const ENV_KEYS = [
  'GEMINI_API_KEY',
  'GEMINI_MODEL',
  'GROQ_API_KEY',
  'GROQ_MODEL',
  'NVIDIA_API_KEY',
  'NVIDIA_MODEL',
  'NVIDIA_VISION_MODEL',
  'CEREBRAS_API_KEY',
  'CEREBRAS_MODEL',
  'MISTRAL_API_KEY',
  'MISTRAL_MODEL',
  'OPENROUTER_API_KEY',
  'OPENROUTER_MODEL',
  'DEEPSEEK_API_KEY',
  'DEEPSEEK_MODEL',
  'CLOUDFLARE_ACCOUNT_ID',
  'CLOUDFLARE_API_TOKEN',
  'HF_TOKEN',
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

describe('PR #98 · NVIDIA NIM, Cooldown Circuit Breaker & Live Model Fixes', () => {
  it('places nvidia after groq in DEFAULT_LLM_FALLBACK_ORDER, routes to NVIDIA NIM, and supports createLLMProvider("nvidia")', async () => {
    const groqIdx = DEFAULT_LLM_FALLBACK_ORDER.indexOf('groq');
    const nvidiaIdx = DEFAULT_LLM_FALLBACK_ORDER.indexOf('nvidia');
    assert.ok(groqIdx >= 0 && nvidiaIdx === groqIdx + 1);

    const origFetch = globalThis.fetch;
    const saved = saveEnv();
    clearAiEnv();
    process.env.NVIDIA_API_KEY = 'nvapi-test-key';

    const requestedModels: string[] = [];
    const requestedUrls: string[] = [];

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      requestedUrls.push(url);
      if (url === 'https://integrate.api.nvidia.com/v1/chat/completions') {
        const body = JSON.parse(String(init?.body || '{}')) as { model?: string };
        requestedModels.push(body.model || '');
        if (body.model === 'qwen/qwen4-35b-a3b') {
          return new Response('temporary', { status: 503 });
        }
        return new Response(
          JSON.stringify({ choices: [{ message: { content: '{"provider":"nvidia"}' } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('', { status: 404 });
    }) as typeof fetch;

    try {
      const router = new FallbackLLMProvider();
      assert.deepEqual(router.getConfiguredProviderNames(), [
        'NVIDIA NIM (qwen/qwen4-35b-a3b)',
        'NVIDIA NIM (nvidia/nemotron-3.5-lightning-30b-a3b)',
      ]);

      const res = await router.generateJson([{ role: 'user', content: 'json' }]);
      assert.equal(res, '{"provider":"nvidia"}');
      assert.deepEqual(requestedModels, [
        'qwen/qwen4-35b-a3b',
        'nvidia/nemotron-3.5-lightning-30b-a3b',
      ]);
      assert.ok(
        requestedUrls.every((u) => u === 'https://integrate.api.nvidia.com/v1/chat/completions')
      );

      const direct = createLLMProvider('nvidia');
      assert.equal(direct.name, 'NVIDIA NIM (qwen/qwen4-35b-a3b)');
    } finally {
      globalThis.fetch = origFetch;
      restoreEnv(saved);
    }
  });

  it('replaces retired Groq/OpenRouter fallbacks with openai/gpt-oss-20b and openrouter/free', async () => {
    const origFetch = globalThis.fetch;
    const saved = saveEnv();
    clearAiEnv();
    process.env.GROQ_API_KEY = 'groq-test';
    process.env.OPENROUTER_API_KEY = 'or-test';

    const groqModelsSeen: string[] = [];
    const orModelsSeen: string[] = [];

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const body = JSON.parse(String(init?.body || '{}')) as { model?: string };
      if (url.includes('api.groq.com')) {
        groqModelsSeen.push(body.model || '');
        return new Response('rate limit', { status: 503 });
      }
      if (url.includes('openrouter.ai')) {
        orModelsSeen.push(body.model || '');
        return new Response(
          JSON.stringify({ choices: [{ message: { content: '{"via":"openrouter"}' } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('', { status: 404 });
    }) as typeof fetch;

    try {
      const router = new FallbackLLMProvider();
      const configured = router.getConfiguredProviderNames();
      assert.equal(configured.includes('Groq (llama-3.3-70b-versatile)'), false);
      assert.ok(configured.includes('Groq (openai/gpt-oss-20b)'));
      assert.equal(configured.includes('OpenRouter (meta-llama/llama-3.3-70b-instruct:free)'), false);
      assert.ok(configured.includes('OpenRouter (openrouter/free)'));

      const out = await router.generateJson([{ role: 'user', content: 'json' }]);
      assert.equal(out, '{"via":"openrouter"}');
      assert.deepEqual(groqModelsSeen, [
        'qwen/qwen3.8-27b',
        'openai/gpt-oss-120b',
        'openai/gpt-oss-20b',
      ]);
      assert.deepEqual(orModelsSeen, ['openrouter/free']);
    } finally {
      globalThis.fetch = origFetch;
      restoreEnv(saved);
    }
  });

  it('cools down HTTP 402 and daily-quota HTTP 429 immediately, including per-model cooldown inside GeminiProvider', async () => {
    assert.deepEqual(
      classifyProviderErrorCooldownMs('LLM API (Mistral) error HTTP 402: billing_no_api_budget_configured'),
      { cooldownMs: 60 * 60 * 1000, immediate: true }
    );
    assert.deepEqual(
      classifyProviderErrorCooldownMs(
        'Gemini (gemini-3.5-flash-lite) error HTTP 429: You exceeded your current quota, check your billing details'
      ),
      { cooldownMs: 15 * 60 * 1000, immediate: true }
    );
    assert.deepEqual(
      classifyProviderErrorCooldownMs('LLM API (DeepSeek) error HTTP 429: rate'),
      { cooldownMs: 3 * 60 * 1000, immediate: false }
    );

    const origFetch = globalThis.fetch;
    const saved = saveEnv();
    clearAiEnv();
    process.env.GEMINI_API_KEY = 'gem-test';
    process.env.GEMINI_MODEL = 'gemini-3.5-flash-lite';
    process.env.MISTRAL_API_KEY = 'mis-test';
    process.env.OPENROUTER_API_KEY = 'or-test';

    let mistralCalls = 0;
    const geminiModelsCall1: string[] = [];
    const geminiModelsCall2: string[] = [];
    let callPhase = 1;

    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('generativelanguage.googleapis.com')) {
        const modelMatch = url.match(/models\/([^:]+):generateContent/);
        const modelName = decodeURIComponent(modelMatch?.[1] || '');
        if (callPhase === 1) {
          geminiModelsCall1.push(modelName);
          // Exhaust all Gemini models on call 1
          return new Response(
            JSON.stringify({
              error: {
                code: 429,
                message: 'You exceeded your current quota, please check your billing details.',
              },
            }),
            { status: 429 }
          );
        }
        geminiModelsCall2.push(modelName);
        return new Response('', { status: 500 });
      }
      if (url.includes('api.mistral.ai')) {
        mistralCalls += 1;
        return new Response('billing_no_api_budget_configured', { status: 402 });
      }
      if (url.includes('openrouter.ai')) {
        return new Response(
          JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('', { status: 404 });
    }) as typeof fetch;

    try {
      const router = new FallbackLLMProvider();
      const out1 = await router.generateJson([{ role: 'user', content: 'json' }]);
      assert.equal(out1, '{"ok":true}');
      assert.equal(mistralCalls, 1);
      // Verify GeminiProvider moved cleanly through all 4 models without sleeping
      assert.deepEqual(geminiModelsCall1, [
        'gemini-3.5-flash-lite',
        'gemini-3.5-flash',
        'gemini-3.1-flash-lite',
        'gemini-flash-lite-latest',
      ]);

      const cooldowns = router.getCooldownState();
      assert.ok((cooldowns['Gemini'] ?? 0) > Date.now());
      assert.ok((cooldowns['Mistral (mistral-small-latest)'] ?? 0) > Date.now());

      callPhase = 2;
      const out2 = await router.generateJson([{ role: 'user', content: 'json' }]);
      assert.equal(out2, '{"ok":true}');
      // Both Gemini and Mistral were skipped on call 2
      assert.equal(geminiModelsCall2.length, 0);
      assert.equal(mistralCalls, 1);

      // Now test per-model Gemini cooldown when gemini-3.1-flash-lite succeeds
      clearAiEnv();
      process.env.GEMINI_API_KEY = 'gem-test';
      process.env.GEMINI_MODEL = 'gemini-3.5-flash-lite';
      const geminiSeq1: string[] = [];
      const geminiSeq2: string[] = [];
      let gPhase = 1;
      globalThis.fetch = (async (input: string | URL | Request) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        const modelMatch = url.match(/models\/([^:]+):generateContent/);
        const modelName = decodeURIComponent(modelMatch?.[1] || '');
        if (gPhase === 1) geminiSeq1.push(modelName);
        else geminiSeq2.push(modelName);
        if (modelName === 'gemini-3.1-flash-lite') {
          return new Response(
            JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"gemini":"3.1"}' }] } }] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response('You exceeded your current quota, check billing details', { status: 429 });
      }) as typeof fetch;

      const geminiOnly = new FallbackLLMProvider();
      assert.equal(await geminiOnly.generateJson([{ role: 'user', content: 'json' }]), '{"gemini":"3.1"}');
      gPhase = 2;
      assert.equal(await geminiOnly.generateJson([{ role: 'user', content: 'json' }]), '{"gemini":"3.1"}');
      assert.deepEqual(geminiSeq1, ['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-3.1-flash-lite']);
      assert.deepEqual(geminiSeq2, ['gemini-3.1-flash-lite']);
    } finally {
      globalThis.fetch = origFetch;
      restoreEnv(saved);
    }
  });

  it('activates cooldown after 2 consecutive transient 503s and keeps all-in-cooldown safety valve', async () => {
    const origFetch = globalThis.fetch;
    const saved = saveEnv();
    clearAiEnv();
    process.env.NVIDIA_API_KEY = 'nvapi-test';
    process.env.OPENROUTER_API_KEY = 'or-test';
    process.env.LLM_FALLBACK_ORDER = 'nvidia,openrouter';

    let nvPrimaryCalls = 0;
    let nvSecondaryCalls = 0;
    let failAll = false;

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const body = JSON.parse(String(init?.body || '{}')) as { model?: string };
      if (url.includes('integrate.api.nvidia.com')) {
        if (body.model === 'qwen/qwen4-35b-a3b') {
          nvPrimaryCalls += 1;
          return new Response('busy', { status: 503 });
        }
        nvSecondaryCalls += 1;
        return new Response('busy', { status: 503 });
      }
      if (url.includes('openrouter.ai')) {
        if (failAll) return new Response('busy', { status: 503 });
        return new Response(
          JSON.stringify({ choices: [{ message: { content: '{"via":"openrouter"}' } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('', { status: 404 });
    }) as typeof fetch;

    try {
      const router = new FallbackLLMProvider();
      // Call 1: 1st 503 -> NOT in cooldown yet
      await router.generateJson([{ role: 'user', content: 'json' }]);
      assert.equal(nvPrimaryCalls, 1);
      assert.equal(Object.keys(router.getCooldownState()).length, 0);

      // Call 2: 2nd consecutive 503 -> enters cooldown
      await router.generateJson([{ role: 'user', content: 'json' }]);
      assert.equal(nvPrimaryCalls, 2);
      assert.ok((router.getCooldownState()['NVIDIA NIM (qwen/qwen4-35b-a3b)'] ?? 0) > Date.now());

      // Call 3: NVIDIA models skipped, goes straight to OpenRouter
      await router.generateJson([{ role: 'user', content: 'json' }]);
      assert.equal(nvPrimaryCalls, 2);
      assert.equal(nvSecondaryCalls, 2);

      // Force OpenRouter into cooldown twice so ALL providers are cooled, then verify safety valve still attempts
      failAll = true;
      await assert.rejects(() => router.generateJson([{ role: 'user', content: 'json' }]));
      await assert.rejects(() => router.generateJson([{ role: 'user', content: 'json' }]));
      failAll = false;
      const beforeSafety = nvPrimaryCalls;
      const recovered = await router.generateJson([{ role: 'user', content: 'json' }]);
      assert.equal(recovered, '{"via":"openrouter"}');
      assert.ok(nvPrimaryCalls > beforeSafety, 'Safety valve must retry cooled providers when all are cooled');
    } finally {
      globalThis.fetch = origFetch;
      restoreEnv(saved);
    }
  });

  it('includes gemini-3.1-flash-lite before gemini-2.5-flash and routes secondary Vision QA to NVIDIA NIM', async () => {
    const models = getVisionQaModels();
    assert.ok(models.includes('gemini-3.1-flash-lite'));
    assert.equal(models[models.length - 1], 'gemini-2.5-flash');

    const origFetch = globalThis.fetch;
    const saved = saveEnv();
    clearAiEnv();
    assert.equal(hasSecondaryOpenAiVisionConfig(), false);

    process.env.NVIDIA_API_KEY = 'nvapi-vision-test';
    assert.equal(hasSecondaryOpenAiVisionConfig(), true);

    const imgBuf = await sharp({
      create: { width: 64, height: 64, channels: 3, background: { r: 20, g: 40, b: 80 } },
    })
      .jpeg()
      .toBuffer();

    let calledUrl = '';
    let calledModel = '';
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      calledUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const body = JSON.parse(String(init?.body || '{}')) as { model?: string };
      calledModel = body.model || '';
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'SI' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    try {
      const verdict = await callSecondaryVisionQa(imgBuf, '¿Es relevante?');
      assert.deepEqual(verdict, {
        text: 'SI',
        model: 'nvidia:nvidia/nemotron-3.5-super-vl-120b-a12b',
      });
      assert.equal(calledUrl, 'https://integrate.api.nvidia.com/v1/chat/completions');
      assert.equal(calledModel, 'nvidia/nemotron-3.5-super-vl-120b-a12b');
    } finally {
      globalThis.fetch = origFetch;
      restoreEnv(saved);
    }
  });
});
