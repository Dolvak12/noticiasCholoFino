import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname } from 'node:path';

/**
 * Offload multimodal destilado de OCR para PDFs escaneados e imágenes oficiales.
 * Protege la VM Oracle de 952 MiB (< 25 MiB pico local, sin ONNX/Tesseract en CPU)
 * manteniendo costo $0/mes mediante el tier gratuito de Gemini Flash Vision.
 */

export const MAX_VISION_OCR_BYTES = 4 * 1024 * 1024; // 4 MB
export const DEFAULT_VISION_OCR_MODELS = ['gemini-2.5-flash', 'gemini-2.5-flash-lite'] as const;

export type SupportedOcrMime = 'application/pdf' | 'image/jpeg' | 'image/png' | 'image/webp';

export interface GeminiVisionOcrResult {
  ok: boolean;
  status:
    | 'ok'
    | 'missing_api_key'
    | 'file_missing'
    | 'file_too_large'
    | 'unsupported_mime'
    | 'api_error';
  engine: 'gemini-vision-ocr-offload';
  modelUsed: string | null;
  markdownText: string;
  warnings: string[];
}

export function detectSupportedOcrMime(
  filePath?: string,
  buf?: Buffer
): SupportedOcrMime | null {
  if (buf && buf.byteLength >= 4) {
    if (
      buf[0] === 0x25 &&
      buf[1] === 0x50 &&
      buf[2] === 0x44 &&
      buf[3] === 0x46
    ) {
      return 'application/pdf';
    }
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
      return 'image/jpeg';
    }
    if (
      buf.byteLength >= 8 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47
    ) {
      return 'image/png';
    }
    if (
      buf.byteLength >= 12 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    ) {
      return 'image/webp';
    }
  }

  if (!filePath) return null;
  const ext = extname(filePath).toLowerCase();
  if (ext === '.pdf') return 'application/pdf';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  return null;
}

function redactSecret(text: string, secret: string): string {
  if (!secret || secret.length < 6) return text;
  return text.split(secret).join('[REDACTED]');
}

export async function extractTextWithGeminiVisionOcr(
  input: {
    filePath?: string;
    buffer?: Buffer;
    mimeType?: SupportedOcrMime;
    institution?: string;
  },
  options: {
    apiKey?: string;
    models?: readonly string[];
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
  } = {}
): Promise<GeminiVisionOcrResult> {
  const warnings: string[] = [];
  const apiKey = (options.apiKey ?? process.env.GEMINI_API_KEY ?? '').trim();

  let buf: Buffer;
  if (input.buffer) {
    buf = input.buffer;
  } else if (input.filePath) {
    if (!existsSync(input.filePath)) {
      return {
        ok: false,
        status: 'file_missing',
        engine: 'gemini-vision-ocr-offload',
        modelUsed: null,
        markdownText: '',
        warnings: [`Archivo no encontrado para OCR multimodal: ${input.filePath}`],
      };
    }
    const st = statSync(input.filePath);
    if (st.size > MAX_VISION_OCR_BYTES) {
      return {
        ok: false,
        status: 'file_too_large',
        engine: 'gemini-vision-ocr-offload',
        modelUsed: null,
        markdownText: '',
        warnings: [
          `Archivo excede límite de 4 MB para OCR multimodal (${st.size} bytes).`,
        ],
      };
    }
    buf = readFileSync(input.filePath);
  } else {
    return {
      ok: false,
      status: 'file_missing',
      engine: 'gemini-vision-ocr-offload',
      modelUsed: null,
      markdownText: '',
      warnings: ['No se proporcionó ruta ni buffer para OCR multimodal.'],
    };
  }

  if (buf.byteLength > MAX_VISION_OCR_BYTES) {
    return {
      ok: false,
      status: 'file_too_large',
      engine: 'gemini-vision-ocr-offload',
      modelUsed: null,
      markdownText: '',
      warnings: [
        `Archivo excede límite de 4 MB para OCR multimodal (${buf.byteLength} bytes).`,
      ],
    };
  }

  const mimeType = input.mimeType ?? detectSupportedOcrMime(input.filePath, buf);
  if (!mimeType) {
    return {
      ok: false,
      status: 'unsupported_mime',
      engine: 'gemini-vision-ocr-offload',
      modelUsed: null,
      markdownText: '',
      warnings: ['Formato no soportado por OCR multimodal (solo PDF, JPEG, PNG o WEBP).'],
    };
  }

  if (!apiKey) {
    return {
      ok: false,
      status: 'missing_api_key',
      engine: 'gemini-vision-ocr-offload',
      modelUsed: null,
      markdownText: '',
      warnings: ['GEMINI_API_KEY no configurada; se omitió el offload OCR multimodal.'],
    };
  }

  const configuredPrimary = (process.env.GEMINI_VISION_OCR_MODEL || '').trim();
  const models = options.models
    ? Array.from(options.models)
    : Array.from(
        new Set([
          ...(configuredPrimary ? [configuredPrimary] : []),
          ...DEFAULT_VISION_OCR_MODELS,
        ])
      );

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 25_000;
  const institutionHint = input.institution ? ` (entidad de referencia: ${input.institution})` : '';
  const prompt = `Transcribe literalmente el texto visible de este documento oficial${institutionHint} en Markdown limpio. Conserva tablas, montos, códigos SERCOP, fechas y nombres de instituciones exactamente como aparecen. Prohibido resumir, inventar o completar datos ilegibles; marca texto ilegible como [ILEGIBLE].`;

  const base64Data = buf.toString('base64');

  for (const model of models) {
    try {
      const res = await fetchImpl(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(timeoutMs),
          body: JSON.stringify({
            contents: [
              {
                role: 'user',
                parts: [
                  { text: prompt },
                  {
                    inline_data: {
                      mime_type: mimeType,
                      data: base64Data,
                    },
                  },
                ],
              },
            ],
            generationConfig: {
              temperature: 0,
              maxOutputTokens: 4096,
            },
          }),
        }
      );

      if (!res.ok) {
        warnings.push(`OCR multimodal (${model}) devolvió HTTP ${res.status}.`);
        continue;
      }

      const json = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const markdownText = (json.candidates?.[0]?.content?.parts || [])
        .map((p) => p.text || '')
        .join('\n')
        .trim();

      if (!markdownText) {
        warnings.push(`OCR multimodal (${model}) devolvió texto vacío.`);
        continue;
      }

      return {
        ok: true,
        status: 'ok',
        engine: 'gemini-vision-ocr-offload',
        modelUsed: model,
        markdownText,
        warnings,
      };
    } catch (err) {
      const msg = redactSecret(err instanceof Error ? err.message : 'network_error', apiKey);
      warnings.push(`Fallo en OCR multimodal (${model}): ${msg.slice(0, 140)}`);
    }
  }

  return {
    ok: false,
    status: 'api_error',
    engine: 'gemini-vision-ocr-offload',
    modelUsed: null,
    markdownText: '',
    warnings: warnings.length > 0 ? warnings : ['No se pudo completar OCR multimodal.'],
  };
}
