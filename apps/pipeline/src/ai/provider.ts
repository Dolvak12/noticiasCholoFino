export interface ChatMessage {
  role: 'system' | 'user';
  content: string;
}

export interface LLMProvider {
  readonly name: string;
  generateJson(messages: ChatMessage[]): Promise<string>;
  analyzeImage?(imageBase64: string, mimeType: string, prompt: string): Promise<string>;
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
    return data.message?.content ?? '';
  }
}

export class GeminiProvider implements LLMProvider {
  readonly name = 'gemini';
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
    const retryStatuses = new Set([429, 500, 502, 503, 504]);
    let lastError = 'Sin respuesta de Gemini';

    for (const modelName of candidateModels) {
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

        if (res.ok) return res;
        lastError = `Gemini (${modelName}) error HTTP ${res.status}: ${await res.text()}`;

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
  readonly name = 'openai-compatible';
  constructor(
    private readonly baseUrl = process.env.LLM_BASE_URL || 'https://api.groq.com/openai/v1',
    private readonly apiKey = process.env.LLM_API_KEY || '',
    private readonly model = process.env.LLM_MODEL || 'llama-3.3-70b-versatile'
  ) {
    if (!this.apiKey) {
      throw new Error('Falta LLM_API_KEY para usar LLM_PROVIDER=openai-compatible');
    }
  }

  async generateJson(messages: ChatMessage[]): Promise<string> {
    const res = await fetch(`${this.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      signal: AbortSignal.timeout(35000),
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: this.model,
        messages,
        temperature: 0.25,
        response_format: { type: 'json_object' },
      }),
    });

    if (!res.ok) {
      throw new Error(`LLM API error HTTP ${res.status}: ${await res.text()}`);
    }
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    return data.choices?.[0]?.message?.content ?? '';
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

/**
 * Router multi-IA con respaldo automático en cadena:
 * 1) Gemini (multi-modelo) -> 2) OpenRouter -> 3) Groq (qwen3.8-27b / gpt-oss-120b) -> 4) Ollama local.
 */
export class FallbackLLMProvider implements LLMProvider {
  readonly name = 'multi-ai-qwen-fallback';
  private readonly primaryGemini: GeminiProvider | null;
  private readonly cloudFallbacks: Array<{ label: string; provider: OpenAICompatibleProvider }> = [];
  private readonly localOllama: OllamaProvider;

  constructor() {
    this.primaryGemini = process.env.GEMINI_API_KEY?.trim() ? new GeminiProvider() : null;

    const openRouterKey = process.env.OPENROUTER_API_KEY?.trim();
    const groqKey = process.env.GROQ_API_KEY?.trim();
    const genericKey = process.env.LLM_API_KEY?.trim();

    if (openRouterKey) {
      this.cloudFallbacks.push({
        label: 'OpenRouter',
        provider: new OpenAICompatibleProvider(
          'https://openrouter.ai/api/v1',
          openRouterKey,
          process.env.OPENROUTER_MODEL || 'qwen/qwen3.5-27b'
        ),
      });
    }

    if (groqKey) {
      const groqPrimary = process.env.GROQ_MODEL?.trim() || 'qwen/qwen3.8-27b';
      this.cloudFallbacks.push({
        label: `Groq (${groqPrimary})`,
        provider: new OpenAICompatibleProvider(
          'https://api.groq.com/openai/v1',
          groqKey,
          groqPrimary
        ),
      });
      if (groqPrimary !== 'openai/gpt-oss-120b') {
        this.cloudFallbacks.push({
          label: 'Groq (openai/gpt-oss-120b)',
          provider: new OpenAICompatibleProvider(
            'https://api.groq.com/openai/v1',
            groqKey,
            'openai/gpt-oss-120b'
          ),
        });
      }
    }

    if (genericKey) {
      this.cloudFallbacks.push({
        label: 'OpenAI-compatible',
        provider: new OpenAICompatibleProvider(),
      });
    }

    this.localOllama = new OllamaProvider(
      process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434',
      process.env.OLLAMA_MODEL || 'qwen3.5:4b'
    );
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

  async generateJson(messages: ChatMessage[]): Promise<string> {
    const errors: string[] = [];

    if (this.primaryGemini) {
      try {
        return await this.primaryGemini.generateJson(messages);
      } catch (err) {
        errors.push(`Gemini: ${(err as Error).message}`);
      }
    }

    for (const fb of this.cloudFallbacks) {
      try {
        console.warn(`[LLM Router] Activando respaldo ${fb.label}...`);
        return await fb.provider.generateJson(messages);
      } catch (err) {
        errors.push(`${fb.label}: ${(err as Error).message}`);
      }
    }

    if (await this.isOllamaReachable()) {
      try {
        console.warn('[LLM Router] Activando respaldo Ollama local (qwen3.5:4b)...');
        return await this.localOllama.generateJson(messages);
      } catch (err) {
        errors.push(`Ollama: ${(err as Error).message}`);
      }
    }

    throw new Error(`Todos los proveedores IA fallaron: ${errors.join(' | ')}`);
  }

  async analyzeImage(imageBase64: string, mimeType: string, prompt: string): Promise<string> {
    if (!this.primaryGemini) return 'SIN_DATOS_ADICIONALES';
    return this.primaryGemini.analyzeImage(imageBase64, mimeType, prompt);
  }
}

export function createLLMProvider(override?: string): LLMProvider {
  const mode = (override || process.env.LLM_PROVIDER || 'auto').toLowerCase();
  if (mode === 'gemini' || mode === 'auto') return new FallbackLLMProvider();
  if (mode === 'openai-compatible') return new OpenAICompatibleProvider();
  if (mode === 'extractive') return new ExtractiveFallbackProvider();
  return new OllamaProvider();
}
