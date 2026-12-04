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

  private async fetchWithRetry(endpoint: string, payload: unknown): Promise<Response> {
    const retryStatuses = new Set([429, 500, 502, 503, 504]);
    const waits = [2000, 4500];
    let lastStatus = 0;
    let lastBody = '';

    for (let attempt = 0; attempt <= waits.length; attempt++) {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(45000),
        body: JSON.stringify(payload),
      });

      if (res.ok) return res;
      lastStatus = res.status;
      lastBody = await res.text();

      if (!retryStatuses.has(res.status) || attempt === waits.length) {
        break;
      }
      await new Promise((r) => setTimeout(r, waits[attempt]));
    }

    throw new Error(`Gemini error HTTP ${lastStatus}: ${lastBody}`);
  }

  async generateJson(messages: ChatMessage[]): Promise<string> {
    const systemMsg = messages.find((m) => m.role === 'system')?.content ?? '';
    const userMsg = messages.find((m) => m.role === 'user')?.content ?? '';

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      this.model
    )}:generateContent?key=${encodeURIComponent(this.apiKey)}`;

    const res = await this.fetchWithRetry(endpoint, {
      systemInstruction: systemMsg ? { parts: [{ text: systemMsg }] } : undefined,
      contents: [{ role: 'user', parts: [{ text: userMsg }] }],
      generationConfig: {
        temperature: 0.25,
        responseMimeType: 'application/json',
      },
    });

    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    return data.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
  }

  async analyzeImage(imageBase64: string, mimeType: string, prompt: string): Promise<string> {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      this.model
    )}:generateContent?key=${encodeURIComponent(this.apiKey)}`;

    const res = await this.fetchWithRetry(endpoint, {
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
    });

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

export function createLLMProvider(override?: string): LLMProvider {
  const mode = (override || process.env.LLM_PROVIDER || 'ollama').toLowerCase();
  if (mode === 'gemini') return new GeminiProvider();
  if (mode === 'openai-compatible') return new OpenAICompatibleProvider();
  if (mode === 'extractive') return new ExtractiveFallbackProvider();
  return new OllamaProvider();
}
