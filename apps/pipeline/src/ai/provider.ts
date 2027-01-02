export interface ChatMessage {
  role: 'system' | 'user';
  content: string;
}

export class ExternalJudgeUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExternalJudgeUnavailableError';
  }
}

export interface LLMProvider {
  readonly name: string;
  generateJson(messages: ChatMessage[]): Promise<string>;
  analyzeImage?(imageBase64: string, mimeType: string, prompt: string): Promise<string>;
  getLastUsedProvider?(): { slot: LLMProviderSlotId | null; label: string | null };
  generateJsonExcludingSlot?(
    excludedSlot: LLMProviderSlotId | null,
    messages: ChatMessage[]
  ): Promise<{ raw: string; slot: LLMProviderSlotId; label: string }>;
}

export interface OpenAICompatibleOptions {
  label?: string;
  supportsVision?: boolean;
  timeoutMs?: number;
  extraHeaders?: Record<string, string>;
  forceJsonFormat?: boolean;
}

export const DEFAULT_LLM_FALLBACK_ORDER = [
  'gemini',
  'groq',
  'nvidia',
  'cerebras',
  'mistral',
  'openrouter',
  'deepseek',
  'cloudflare',
  'huggingface',
  'openai-compatible',
  'ollama',
] as const;

export type LLMProviderSlotId = (typeof DEFAULT_LLM_FALLBACK_ORDER)[number];

/**
 * Classifies an LLM API error message to determine whether a provider/model should enter
 * immediate cooldown (fatal auth/billing, hard daily quota, missing model) or wait for
 * consecutive transient failures (temporary 429 rate limits, 5xx/timeouts).
 */
export function classifyProviderErrorCooldownMs(errorMessage: string): {
  cooldownMs: number;
  immediate: boolean;
} {
  const msg = String(errorMessage || '');
  if (
    /\b(?:HTTP\s*)?(?:401|402)\b/i.test(msg) ||
    /billing_no_api_budget|insufficient_balance|invalid_api_key|unauthorized|no\s+api\s+budget/i.test(
      msg
    ) ||
    (/\b(?:HTTP\s*)?403\b/i.test(msg) && !/rate|limit|temporar|timeout|1010|cloudflare/i.test(msg))
  ) {
    return { cooldownMs: 60 * 60 * 1000, immediate: true };
  }
  if (
    /exceeded your current quota|daily free allocation|quota_exceeded|free allocation of 10,?000 neurons/i.test(
      msg
    ) ||
    (/\b(?:HTTP\s*)?429\b/i.test(msg) && /billing details/i.test(msg))
  ) {
    return { cooldownMs: 15 * 60 * 1000, immediate: true };
  }
  if (
    /\b(?:HTTP\s*)?404\b/i.test(msg) ||
    /model_not_found|no longer available|does not exist/i.test(msg)
  ) {
    return { cooldownMs: 60 * 60 * 1000, immediate: true };
  }
  if (/\b(?:HTTP\s*)?429\b|rate[\s_-]*limit|too many requests/i.test(msg)) {
    return { cooldownMs: 3 * 60 * 1000, immediate: false };
  }
  return { cooldownMs: 90 * 1000, immediate: false };
}

/**
 * Ensures the literal word "json" exists in the chat payload so strict APIs
 * (such as DeepSeek V4.1 with response_format=json_object) never reject HTTP 400.
 */
export function ensureJsonKeywordInMessages(messages: ChatMessage[]): ChatMessage[] {
  if (messages.some((m) => /\bjson\b/i.test(m.content))) {
    return messages;
  }
  const sysIdx = messages.findIndex((m) => m.role === 'system');
  if (sysIdx >= 0) {
    return messages.map((m, idx) =>
      idx === sysIdx
        ? { ...m, content: `${m.content.trim()}\nResponde únicamente con un objeto JSON válido.` }
        : m
    );
  }
  return [
    { role: 'system', content: 'Responde únicamente con un objeto JSON válido.' },
    ...messages,
  ];
}

/**
 * Removes leading <think>...</think> reasoning blocks emitted by thinking-capable models.
 */
export function stripThinkingBlocks(raw: string): string {
  return String(raw || '')
    .replace(/^\s*<think>[\s\S]*?<\/think>\s*/i, '')
    .trim();
}

export class OllamaProvider implements LLMProvider {
  readonly name = 'ollama';
  constructor(
    private readonly baseUrl = process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434',
    private readonly model = process.env.OLLAMA_MODEL || 'qwen2.5:7b'
  ) {}

  async generateJson(messages: ChatMessage[]): Promise<string> {
    const res = await fetch(`${this.baseUrl.replace(/\/$/, '')}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: this.model,
        messages,
        stream: false,
        format: 'json',
        options: { temperature: 0.25 },
      }),
    });

    if (!res.ok) {
      throw new Error(`Ollama error HTTP ${res.status}: ${await res.text()}`);
    }
    const data = (await res.json()) as { message?: { content?: string } };
    return stripThinkingBlocks(data.message?.content ?? '');
  }
}

export class GeminiProvider implements LLMProvider {
  readonly name = 'gemini';
  private readonly modelCooldownUntil = new Map<string, number>();

  constructor(
    private readonly apiKey = process.env.GEMINI_API_KEY || '',
    private readonly model = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite'
  ) {
    if (!this.apiKey) {
      throw new Error('Falta GEMINI_API_KEY para usar LLM_PROVIDER=gemini');
    }
  }

  private async callModelsWithFallback(buildPayload: () => unknown): Promise<Response> {
    const candidateModels = Array.from(
      new Set([this.model, 'gemini-3.5-flash', 'gemini-3.1-flash-lite', 'gemini-flash-lite-latest'])
    );
    const now = Date.now();
    const activeModels = candidateModels.filter(
      (m) => (this.modelCooldownUntil.get(m) ?? 0) <= now
    );
    const orderedModels =
      activeModels.length > 0
        ? activeModels
        : [...candidateModels].sort(
            (a, b) => (this.modelCooldownUntil.get(a) ?? 0) - (this.modelCooldownUntil.get(b) ?? 0)
          );
    const retryStatuses = new Set([429, 500, 502, 503, 504]);
    let lastError = 'Sin respuesta de Gemini';

    for (const modelName of orderedModels) {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        modelName
      )}:generateContent?key=${encodeURIComponent(this.apiKey)}`;
      const waits = [1500, 3500];

      for (let attempt = 0; attempt <= waits.length; attempt++) {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(45000),
          body: JSON.stringify(buildPayload()),
        });

        if (res.ok) {
          this.modelCooldownUntil.delete(modelName);
          return res;
        }
        lastError = `Gemini (${modelName}) error HTTP ${res.status}: ${await res.text()}`;

        const { cooldownMs, immediate } = classifyProviderErrorCooldownMs(lastError);
        if (immediate) {
          this.modelCooldownUntil.set(modelName, Date.now() + cooldownMs);
          break;
        }
        if (res.status === 404 || res.status === 400) break;
        if (!retryStatuses.has(res.status) || attempt === waits.length) break;
        await new Promise((r) => setTimeout(r, waits[attempt]));
      }
    }

    throw new Error(lastError);
  }

  async generateJson(messages: ChatMessage[]): Promise<string> {
    const systemMsg = messages.find((m) => m.role === 'system')?.content ?? '';
    const userMsg = messages.find((m) => m.role === 'user')?.content ?? '';

    const res = await this.callModelsWithFallback(() => ({
      systemInstruction: systemMsg ? { parts: [{ text: systemMsg }] } : undefined,
      contents: [{ role: 'user', parts: [{ text: userMsg }] }],
      generationConfig: {
        temperature: 0.25,
        responseMimeType: 'application/json',
      },
    }));

    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    return data.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
  }

  async analyzeImage(imageBase64: string, mimeType: string, prompt: string): Promise<string> {
    const res = await this.callModelsWithFallback(() => ({
      contents: [
        {
          role: 'user',
          parts: [
            { text: prompt },
            { inlineData: { mimeType, data: imageBase64 } },
          ],
        },
      ],
      generationConfig: {
        temperature: 0.15,
      },
    }));

    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    return data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() ?? '';
  }
}

export class OpenAICompatibleProvider implements LLMProvider {
  readonly name: string;
  readonly supportsVision: boolean;
  private readonly timeoutMs: number;
  private readonly extraHeaders: Record<string, string>;
  private readonly forceJsonFormat: boolean;

  constructor(
    private readonly baseUrl = process.env.LLM_BASE_URL || 'https://api.groq.com/openai/v1',
    private readonly apiKey = process.env.LLM_API_KEY || '',
    private readonly model = process.env.LLM_MODEL || 'llama-3.3-70b-versatile',
    options: OpenAICompatibleOptions = {}
  ) {
    if (!this.apiKey) {
      throw new Error('Falta LLM_API_KEY para usar LLM_PROVIDER=openai-compatible');
    }
    this.name = options.label || 'openai-compatible';
    this.supportsVision = Boolean(options.supportsVision);
    this.timeoutMs = options.timeoutMs ?? 25000;
    this.extraHeaders = options.extraHeaders || {};
    this.forceJsonFormat = options.forceJsonFormat !== false;
  }

  private buildHeaders(): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${this.apiKey}`,
      ...this.extraHeaders,
    };
  }

  async generateJson(messages: ChatMessage[]): Promise<string> {
    const safeMessages = this.forceJsonFormat
      ? ensureJsonKeywordInMessages(messages)
      : messages;

    const sendRequest = async (useResponseFormat: boolean): Promise<Response> =>
      fetch(`${this.baseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        signal: AbortSignal.timeout(this.timeoutMs),
        headers: this.buildHeaders(),
        body: JSON.stringify({
          model: this.model,
          messages: safeMessages,
          temperature: 0.25,
          ...(useResponseFormat ? { response_format: { type: 'json_object' } } : {}),
        }),
      });

    let res = await sendRequest(this.forceJsonFormat);
    if (!res.ok && res.status === 400 && this.forceJsonFormat) {
      const errBody = await res.text();
      if (/response_format|json_object|unsupported/i.test(errBody)) {
        res = await sendRequest(false);
      } else {
        throw new Error(`LLM API (${this.name}) error HTTP ${res.status}: ${errBody}`);
      }
    }

    if (!res.ok) {
      throw new Error(`LLM API (${this.name}) error HTTP ${res.status}: ${await res.text()}`);
    }
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string | Array<{ type?: string; text?: string }> } }>;
    };
    const raw = data.choices?.[0]?.message?.content;
    const text =
      typeof raw === 'string'
        ? raw
        : Array.isArray(raw)
          ? raw.map((part) => part?.text || '').join('')
          : '';
    return stripThinkingBlocks(text);
  }

  async analyzeImage(imageBase64: string, mimeType: string, prompt: string): Promise<string> {
    if (!this.supportsVision) {
      throw new Error(`${this.name} no tiene soporte multimodal habilitado`);
    }
    const dataUri = `data:${mimeType};base64,${imageBase64}`;
    const res = await fetch(`${this.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      signal: AbortSignal.timeout(Math.min(this.timeoutMs, 18000)),
      headers: this.buildHeaders(),
      body: JSON.stringify({
        model: this.model,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: prompt },
              { type: 'image_url', image_url: { url: dataUri } },
            ],
          },
        ],
        temperature: 0.15,
        max_tokens: 450,
      }),
    });

    if (!res.ok) {
      throw new Error(`Vision API (${this.name}) error HTTP ${res.status}: ${await res.text()}`);
    }
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string | Array<{ type?: string; text?: string }> } }>;
    };
    const raw = data.choices?.[0]?.message?.content;
    const text =
      typeof raw === 'string'
        ? raw
        : Array.isArray(raw)
          ? raw.map((part) => part?.text || '').join(' ')
          : '';
    return stripThinkingBlocks(text);
  }
}

/**
 * Proveedor Cloudflare Workers AI (capa gratuita de 10 000 Neurons/día):
 * soporta texto JSON estructurado y análisis multimodal de imágenes.
 */
export class CloudflareWorkersAIProvider implements LLMProvider {
  readonly name = 'cloudflare-workers-ai';
  private readonly textModels: string[];
  private readonly visionModels: string[];

  constructor(
    private readonly accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim() || '',
    private readonly apiToken = process.env.CLOUDFLARE_API_TOKEN?.trim() || ''
  ) {
    if (!this.accountId || !this.apiToken) {
      throw new Error('Faltan CLOUDFLARE_ACCOUNT_ID y CLOUDFLARE_API_TOKEN');
    }
    const customText = process.env.CLOUDFLARE_LLM_MODEL?.trim();
    const customVision = process.env.CLOUDFLARE_VISION_MODEL?.trim();
    this.textModels = Array.from(
      new Set([
        ...(customText ? [customText] : []),
        '@cf/mistralai/mistral-small-3.1-24b-instruct',
        '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
      ])
    );
    this.visionModels = Array.from(
      new Set([
        ...(customVision ? [customVision] : []),
        '@cf/mistralai/mistral-small-3.1-24b-instruct',
        '@cf/qwen/qwen3.8-27b',
      ])
    );
  }

  private extractText(json: {
    result?: {
      response?: string;
      choices?: Array<{
        message?: { content?: string | Array<{ type?: string; text?: string }> };
      }>;
    };
  }): string {
    const raw = json.result?.choices?.[0]?.message?.content;
    const fromChoices =
      typeof raw === 'string'
        ? raw
        : Array.isArray(raw)
          ? raw.map((part) => part?.text || '').join(' ')
          : '';
    return stripThinkingBlocks(fromChoices || json.result?.response || '');
  }

  async generateJson(messages: ChatMessage[]): Promise<string> {
    const safeMessages = ensureJsonKeywordInMessages(messages);
    let lastError = 'Sin respuesta de Cloudflare Workers AI';

    for (const model of this.textModels) {
      const endpoint = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(
        this.accountId
      )}/ai/run/${model}`;
      const res = await fetch(endpoint, {
        method: 'POST',
        signal: AbortSignal.timeout(22000),
        headers: {
          Authorization: `Bearer ${this.apiToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messages: safeMessages,
          temperature: 0.25,
          max_tokens: 2600,
        }),
      });

      if (!res.ok) {
        lastError = `Cloudflare (${model}) error HTTP ${res.status}: ${await res.text()}`;
        continue;
      }

      const text = this.extractText(
        (await res.json()) as Parameters<CloudflareWorkersAIProvider['extractText']>[0]
      );
      if (text) return text;
    }

    throw new Error(lastError);
  }

  async analyzeImage(imageBase64: string, mimeType: string, prompt: string): Promise<string> {
    const dataUri = `data:${mimeType};base64,${imageBase64}`;
    let lastError = 'Sin respuesta visual de Cloudflare Workers AI';

    for (const model of this.visionModels) {
      const endpoint = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(
        this.accountId
      )}/ai/run/${model}`;
      const res = await fetch(endpoint, {
        method: 'POST',
        signal: AbortSignal.timeout(15000),
        headers: {
          Authorization: `Bearer ${this.apiToken}`,
          'Content-Type': 'application/json',
        },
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
          temperature: 0.15,
          max_tokens: 450,
        }),
      });

      if (!res.ok) {
        lastError = `Cloudflare Vision (${model}) error HTTP ${res.status}`;
        continue;
      }

      const text = this.extractText(
        (await res.json()) as Parameters<CloudflareWorkersAIProvider['extractText']>[0]
      );
      if (text) return text;
    }

    throw new Error(lastError);
  }
}

/**
 * Fallback determinístico sin IA generativa: útil para probar ingesta,
 * validación Zod, generación de tarjetas y payload de Facebook sin costos ni Ollama activo.
 */
export class ExtractiveFallbackProvider implements LLMProvider {
  readonly name = 'extractive';
  async generateJson(): Promise<string> {
    return '';
  }
}

interface RoutedProviderEntry {
  slot: LLMProviderSlotId;
  label: string;
  provider: LLMProvider;
}

function parseFallbackOrder(): LLMProviderSlotId[] {
  const raw = process.env.LLM_FALLBACK_ORDER?.trim();
  if (!raw) return [...DEFAULT_LLM_FALLBACK_ORDER];
  const valid = new Set<string>(DEFAULT_LLM_FALLBACK_ORDER);
  const parsed = raw
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((s): s is LLMProviderSlotId => valid.has(s));
  if (parsed.length === 0) return [...DEFAULT_LLM_FALLBACK_ORDER];
  for (const fallbackSlot of DEFAULT_LLM_FALLBACK_ORDER) {
    if (!parsed.includes(fallbackSlot)) parsed.push(fallbackSlot);
  }
  return parsed;
}

/**
 * Router multi-IA con respaldo automático en cadena (por defecto gratis primero):
 * Gemini -> Groq -> NVIDIA NIM -> Cerebras -> Mistral -> OpenRouter -> DeepSeek V4.1 (deepseek-flash)
 * -> Cloudflare Workers AI -> Hugging Face Router -> OpenAI-compatible -> Ollama local.
 */
export class FallbackLLMProvider implements LLMProvider {
  readonly name = 'multi-ai-qwen-fallback';
  private readonly primaryGemini: GeminiProvider | null;
  private readonly routedProviders: RoutedProviderEntry[] = [];
  private readonly visionFallbacks: Array<{ label: string; provider: LLMProvider }> = [];
  private readonly localOllama: OllamaProvider;
  private readonly providerCooldownUntil = new Map<string, number>();
  private readonly consecutiveFailures = new Map<string, number>();
  private lastUsedSlot: LLMProviderSlotId | null = null;
  private lastUsedLabel: string | null = null;

  constructor() {
    this.primaryGemini = process.env.GEMINI_API_KEY?.trim() ? new GeminiProvider() : null;

    const groqKey = process.env.GROQ_API_KEY?.trim();
    const nvidiaKey = process.env.NVIDIA_API_KEY?.trim();
    const cerebrasKey = process.env.CEREBRAS_API_KEY?.trim();
    const mistralKey = process.env.MISTRAL_API_KEY?.trim();
    const openRouterKey = process.env.OPENROUTER_API_KEY?.trim();
    const deepSeekKey = process.env.DEEPSEEK_API_KEY?.trim();
    const cfAccount = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
    const cfToken = process.env.CLOUDFLARE_API_TOKEN?.trim();
    const hfToken = process.env.HF_TOKEN?.trim();
    const genericKey = process.env.LLM_API_KEY?.trim();

    this.localOllama = new OllamaProvider(
      process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434',
      process.env.OLLAMA_MODEL || 'qwen3.5:4b'
    );

    const bySlot = new Map<LLMProviderSlotId, RoutedProviderEntry[]>();

    if (this.primaryGemini) {
      bySlot.set('gemini', [{ slot: 'gemini', label: 'Gemini', provider: this.primaryGemini }]);
      this.visionFallbacks.push({ label: 'Gemini Vision', provider: this.primaryGemini });
    }

    if (groqKey) {
      const groqPrimary = process.env.GROQ_MODEL?.trim() || 'qwen/qwen3.8-27b';
      const groqModels = Array.from(
        new Set([groqPrimary, 'openai/gpt-oss-120b', 'openai/gpt-oss-20b'])
      );
      bySlot.set(
        'groq',
        groqModels.map((model) => ({
          slot: 'groq',
          label: `Groq (${model})`,
          provider: new OpenAICompatibleProvider(
            'https://api.groq.com/openai/v1',
            groqKey,
            model,
            { label: `Groq (${model})`, timeoutMs: 24000 }
          ),
        }))
      );
    }

    let nvidiaVisionProvider: OpenAICompatibleProvider | null = null;
    if (nvidiaKey) {
      const nvidiaPrimary = process.env.NVIDIA_MODEL?.trim() || 'qwen/qwen4-35b-a3b';
      const nvidiaModels = Array.from(
        new Set([nvidiaPrimary, 'nvidia/nemotron-3.5-lightning-30b-a3b'])
      );
      bySlot.set(
        'nvidia',
        nvidiaModels.map((model) => ({
          slot: 'nvidia',
          label: `NVIDIA NIM (${model})`,
          provider: new OpenAICompatibleProvider(
            'https://integrate.api.nvidia.com/v1',
            nvidiaKey,
            model,
            { label: `NVIDIA NIM (${model})`, timeoutMs: 26000 }
          ),
        }))
      );
      const nvidiaVisionModel =
        process.env.NVIDIA_VISION_MODEL?.trim() || 'nvidia/nemotron-3.5-super-vl-120b-a12b';
      nvidiaVisionProvider = new OpenAICompatibleProvider(
        'https://integrate.api.nvidia.com/v1',
        nvidiaKey,
        nvidiaVisionModel,
        {
          label: `NVIDIA NIM Vision (${nvidiaVisionModel})`,
          supportsVision: true,
          timeoutMs: 24000,
        }
      );
    }

    if (cerebrasKey) {
      const cerebrasPrimary = process.env.CEREBRAS_MODEL?.trim() || 'qwen-3.8-27b';
      const cerebrasModels = Array.from(new Set([cerebrasPrimary, 'gpt-oss-120b']));
      bySlot.set(
        'cerebras',
        cerebrasModels.map((model) => ({
          slot: 'cerebras',
          label: `Cerebras (${model})`,
          provider: new OpenAICompatibleProvider(
            'https://api.cerebras.ai/v1',
            cerebrasKey,
            model,
            { label: `Cerebras (${model})`, timeoutMs: 20000 }
          ),
        }))
      );
    }

    let mistralVisionProvider: OpenAICompatibleProvider | null = null;
    if (mistralKey) {
      const mistralModel = process.env.MISTRAL_MODEL?.trim() || 'mistral-small-latest';
      const mistralProvider = new OpenAICompatibleProvider(
        'https://api.mistral.ai/v1',
        mistralKey,
        mistralModel,
        {
          label: `Mistral (${mistralModel})`,
          supportsVision: true,
          timeoutMs: 24000,
        }
      );
      mistralVisionProvider = mistralProvider;
      bySlot.set('mistral', [
        { slot: 'mistral', label: `Mistral (${mistralModel})`, provider: mistralProvider },
      ]);
    }

    if (openRouterKey) {
      const orPrimary = process.env.OPENROUTER_MODEL?.trim() || 'openrouter/free';
      const orFreeFallback = 'openrouter/free';
      const orModels = Array.from(new Set([orPrimary, orFreeFallback]));
      const orHeaders = {
        'HTTP-Referer': process.env.SITE_URL || 'https://cholofino.com',
        'X-Title': 'Cholofino Noticias',
      };
      bySlot.set(
        'openrouter',
        orModels.map((model) => ({
          slot: 'openrouter',
          label: `OpenRouter (${model})`,
          provider: new OpenAICompatibleProvider(
            'https://openrouter.ai/api/v1',
            openRouterKey,
            model,
            { label: `OpenRouter (${model})`, extraHeaders: orHeaders, timeoutMs: 24000 }
          ),
        }))
      );
    }

    let deepSeekVisionProvider: OpenAICompatibleProvider | null = null;
    if (deepSeekKey) {
      const dsModel = process.env.DEEPSEEK_MODEL?.trim() || 'deepseek-flash';
      const dsSupportsVision = !/v4-pro/i.test(dsModel);
      const dsProvider = new OpenAICompatibleProvider(
        process.env.DEEPSEEK_BASE_URL?.trim() || 'https://api.deepseek.com/v1',
        deepSeekKey,
        dsModel,
        {
          label: `DeepSeek (${dsModel})`,
          supportsVision: dsSupportsVision,
          timeoutMs: 28000,
        }
      );
      if (dsSupportsVision) deepSeekVisionProvider = dsProvider;
      bySlot.set('deepseek', [
        { slot: 'deepseek', label: `DeepSeek (${dsModel})`, provider: dsProvider },
      ]);
    }

    let cfProvider: CloudflareWorkersAIProvider | null = null;
    if (cfAccount && cfToken) {
      cfProvider = new CloudflareWorkersAIProvider(cfAccount, cfToken);
      bySlot.set('cloudflare', [
        { slot: 'cloudflare', label: 'Cloudflare Workers AI', provider: cfProvider },
      ]);
    }

    if (hfToken) {
      const hfModel = process.env.HF_LLM_MODEL?.trim() || 'Qwen/Qwen2.5-72B-Instruct';
      bySlot.set('huggingface', [
        {
          slot: 'huggingface',
          label: `HuggingFace (${hfModel})`,
          provider: new OpenAICompatibleProvider(
            'https://router.huggingface.co/v1',
            hfToken,
            hfModel,
            { label: `HuggingFace (${hfModel})`, timeoutMs: 24000 }
          ),
        },
      ]);
    }

    if (genericKey) {
      bySlot.set('openai-compatible', [
        {
          slot: 'openai-compatible',
          label: 'OpenAI-compatible',
          provider: new OpenAICompatibleProvider(),
        },
      ]);
    }

    if (cfProvider) {
      this.visionFallbacks.push({ label: 'Cloudflare Vision', provider: cfProvider });
    }
    if (nvidiaVisionProvider) {
      this.visionFallbacks.push({
        label: nvidiaVisionProvider.name,
        provider: nvidiaVisionProvider,
      });
    }
    if (mistralVisionProvider) {
      this.visionFallbacks.push({ label: mistralVisionProvider.name, provider: mistralVisionProvider });
    }
    if (deepSeekVisionProvider) {
      this.visionFallbacks.push({ label: deepSeekVisionProvider.name, provider: deepSeekVisionProvider });
    }

    const order = parseFallbackOrder();
    for (const slot of order) {
      if (slot === 'ollama') continue;
      const entries = bySlot.get(slot);
      if (entries?.length) {
        this.routedProviders.push(...entries);
      }
    }
  }

  getConfiguredProviderNames(): string[] {
    return this.routedProviders.map((entry) => entry.label);
  }

  getCooldownState(): Record<string, number> {
    const now = Date.now();
    const out: Record<string, number> = {};
    for (const [label, until] of this.providerCooldownUntil.entries()) {
      if (until > now) out[label] = until;
    }
    return out;
  }

  private async isOllamaReachable(): Promise<boolean> {
    try {
      const base = (process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434').replace(/\/$/, '');
      const res = await fetch(`${base}/api/tags`, { signal: AbortSignal.timeout(2000) });
      return res.ok;
    } catch {
      return false;
    }
  }

  getLastUsedProvider(): { slot: LLMProviderSlotId | null; label: string | null } {
    return { slot: this.lastUsedSlot, label: this.lastUsedLabel };
  }

  private getOrderedCandidates(excludedSlot?: LLMProviderSlotId | null): {
    orderedCandidates: RoutedProviderEntry[];
    activeCount: number;
  } {
    const now = Date.now();
    const active: RoutedProviderEntry[] = [];
    const cooled: RoutedProviderEntry[] = [];

    for (const entry of this.routedProviders) {
      if (excludedSlot && entry.slot === excludedSlot) continue;
      if ((this.providerCooldownUntil.get(entry.label) ?? 0) > now) {
        cooled.push(entry);
      } else {
        active.push(entry);
      }
    }

    const orderedCandidates =
      active.length > 0
        ? active
        : [...cooled].sort(
            (a, b) =>
              (this.providerCooldownUntil.get(a.label) ?? 0) -
              (this.providerCooldownUntil.get(b.label) ?? 0)
          );
    return { orderedCandidates, activeCount: active.length };
  }

  async generateJsonExcludingSlot(
    excludedSlot: LLMProviderSlotId | null,
    messages: ChatMessage[]
  ): Promise<{ raw: string; slot: LLMProviderSlotId; label: string }> {
    const { orderedCandidates, activeCount } = this.getOrderedCandidates(excludedSlot);
    const errors: string[] = [];

    for (let idx = 0; idx < orderedCandidates.length; idx += 1) {
      const entry = orderedCandidates[idx]!;
      try {
        if (idx > 0 || activeCount === 0) {
          console.warn(`[Juez Externo] Probando familia distinta ${entry.label}...`);
        }
        const raw = await entry.provider.generateJson(messages);
        this.consecutiveFailures.delete(entry.label);
        this.providerCooldownUntil.delete(entry.label);
        return { raw, slot: entry.slot, label: entry.label };
      } catch (err) {
        const msg = (err as Error).message || String(err);
        errors.push(`${entry.label}: ${msg}`);
        const { cooldownMs, immediate } = classifyProviderErrorCooldownMs(msg);
        const streak = (this.consecutiveFailures.get(entry.label) ?? 0) + 1;
        this.consecutiveFailures.set(entry.label, streak);
        if (immediate || streak >= 2) {
          this.providerCooldownUntil.set(entry.label, Date.now() + cooldownMs);
        }
      }
    }

    if (excludedSlot !== 'ollama' && (await this.isOllamaReachable())) {
      try {
        const raw = await this.localOllama.generateJson(messages);
        return { raw, slot: 'ollama', label: 'Ollama (local)' };
      } catch (err) {
        errors.push(`Ollama: ${(err as Error).message}`);
      }
    }

    throw new ExternalJudgeUnavailableError(
      orderedCandidates.length === 0
        ? `No hay proveedores IA ajenos a "${excludedSlot ?? 'none'}" configurados.`
        : `Todos los proveedores IA ajenos a "${excludedSlot ?? 'none'}" fallaron: ${errors.join(' | ')}`
    );
  }

  async generateJson(messages: ChatMessage[]): Promise<string> {
    const errors: string[] = [];
    const { orderedCandidates, activeCount } = this.getOrderedCandidates(null);

    for (let idx = 0; idx < orderedCandidates.length; idx += 1) {
      const entry = orderedCandidates[idx]!;
      try {
        if (idx > 0 || activeCount === 0) {
          console.warn(`[LLM Router] Activando respaldo ${entry.label}...`);
        }
        const result = await entry.provider.generateJson(messages);
        this.consecutiveFailures.delete(entry.label);
        this.providerCooldownUntil.delete(entry.label);
        this.lastUsedSlot = entry.slot;
        this.lastUsedLabel = entry.label;
        return result;
      } catch (err) {
        const msg = (err as Error).message || String(err);
        errors.push(`${entry.label}: ${msg}`);
        const { cooldownMs, immediate } = classifyProviderErrorCooldownMs(msg);
        const streak = (this.consecutiveFailures.get(entry.label) ?? 0) + 1;
        this.consecutiveFailures.set(entry.label, streak);
        if (immediate || streak >= 2) {
          this.providerCooldownUntil.set(entry.label, Date.now() + cooldownMs);
          console.warn(
            `[LLM Router] Cooldown ${Math.round(cooldownMs / 1000)}s para ${entry.label}`
          );
        }
      }
    }

    if (await this.isOllamaReachable()) {
      try {
        console.warn('[LLM Router] Activando respaldo Ollama local (qwen3.5:4b)...');
        const result = await this.localOllama.generateJson(messages);
        this.lastUsedSlot = 'ollama';
        this.lastUsedLabel = 'Ollama (local)';
        return result;
      } catch (err) {
        errors.push(`Ollama: ${(err as Error).message}`);
      }
    }

    throw new Error(`Todos los proveedores IA fallaron: ${errors.join(' | ')}`);
  }

  async analyzeImage(imageBase64: string, mimeType: string, prompt: string): Promise<string> {
    if (this.visionFallbacks.length === 0) return 'SIN_DATOS_ADICIONALES';

    for (let idx = 0; idx < this.visionFallbacks.length; idx += 1) {
      const entry = this.visionFallbacks[idx]!;
      if (!entry.provider.analyzeImage) continue;
      try {
        if (idx > 0) {
          console.warn(`[Vision Router] Activando respaldo visual ${entry.label}...`);
        }
        const out = (await entry.provider.analyzeImage(imageBase64, mimeType, prompt)).trim();
        if (out) return out;
      } catch (err) {
        console.warn(`[Vision Router] ${entry.label} falló: ${(err as Error).message}`);
      }
    }

    return 'SIN_DATOS_ADICIONALES';
  }
}

export function createLLMProvider(override?: string): LLMProvider {
  const mode = (override || process.env.LLM_PROVIDER || 'auto').toLowerCase();
  if (mode === 'gemini' || mode === 'auto') return new FallbackLLMProvider();
  if (mode === 'deepseek') {
    const dsModel = process.env.DEEPSEEK_MODEL?.trim() || 'deepseek-flash';
    return new OpenAICompatibleProvider(
      process.env.DEEPSEEK_BASE_URL?.trim() || 'https://api.deepseek.com/v1',
      process.env.DEEPSEEK_API_KEY?.trim() || '',
      dsModel,
      { label: `DeepSeek (${dsModel})`, supportsVision: !/v4-pro/i.test(dsModel) }
    );
  }
  if (mode === 'mistral') {
    const mModel = process.env.MISTRAL_MODEL?.trim() || 'mistral-small-latest';
    return new OpenAICompatibleProvider(
      'https://api.mistral.ai/v1',
      process.env.MISTRAL_API_KEY?.trim() || '',
      mModel,
      { label: `Mistral (${mModel})`, supportsVision: true }
    );
  }
  if (mode === 'nvidia') {
    const nvModel = process.env.NVIDIA_MODEL?.trim() || 'qwen/qwen4-35b-a3b';
    return new OpenAICompatibleProvider(
      'https://integrate.api.nvidia.com/v1',
      process.env.NVIDIA_API_KEY?.trim() || '',
      nvModel,
      { label: `NVIDIA NIM (${nvModel})` }
    );
  }
  if (mode === 'cerebras') {
    const cModel = process.env.CEREBRAS_MODEL?.trim() || 'qwen-3.8-27b';
    return new OpenAICompatibleProvider(
      'https://api.cerebras.ai/v1',
      process.env.CEREBRAS_API_KEY?.trim() || '',
      cModel,
      { label: `Cerebras (${cModel})` }
    );
  }
  if (mode === 'cloudflare') return new CloudflareWorkersAIProvider();
  if (mode === 'huggingface') {
    const hfModel = process.env.HF_LLM_MODEL?.trim() || 'Qwen/Qwen2.5-72B-Instruct';
    return new OpenAICompatibleProvider(
      'https://router.huggingface.co/v1',
      process.env.HF_TOKEN?.trim() || '',
      hfModel,
      { label: `HuggingFace (${hfModel})` }
    );
  }
  if (mode === 'openai-compatible') return new OpenAICompatibleProvider();
  if (mode === 'extractive') return new ExtractiveFallbackProvider();
  return new OllamaProvider();
}
