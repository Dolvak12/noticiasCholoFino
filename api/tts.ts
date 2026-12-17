interface ApiRequest {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  query?: Record<string, string | string[] | undefined>;
  body?: unknown;
}

interface ApiResponse {
  status: (code: number) => ApiResponse;
  setHeader: (name: string, value: string) => void;
  send: (body: Buffer) => void;
  json: (body: unknown) => void;
}

function wrapPcm16MonoAsWav(pcm: Buffer, sampleRate = 24000): Buffer {
  const header = Buffer.alloc(44);
  const byteRate = sampleRate * 2;
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

const ALLOWED_TTS_VOICES: Record<string, string> = {
  orus: 'Orus',
  aoede: 'Aoede',
  kore: 'Kore',
  puck: 'Puck',
};

export function resolveWebTtsVoice(raw?: string): string {
  const key = String(raw || '').trim().toLowerCase();
  return ALLOWED_TTS_VOICES[key] || 'Orus';
}

export function cleanTtsInput(raw: string, maxChars = 2400): string {
  const cleaned = String(raw || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/\[[^\]]+\]/g, '')
    .replace(/[→➔➜•|★·]/g, ', ')
    .replace(/\bcholofino\.com\b/gi, 'Cholo Fino, punto com')
    .replace(/\bECU[-\s]?911\b/gi, 'ECU nueve once')
    .replace(/\bkm\s*\/\s*h\b/gi, 'kilómetros por hora')
    .replace(/\bUSD\s*\$?\s*(\d[\d.,]*)/gi, '$1 dólares')
    .replace(/USD\s*\$?\s*/gi, 'dólares ')
    .replace(/\bAv\.\s*/g, 'Avenida ')
    .replace(/\s+/g, ' ')
    .trim();

  if (cleaned.length <= maxChars) {
    return cleaned;
  }

  const sliced = cleaned.slice(0, maxChars);
  const minSentenceCut = Math.floor(maxChars * 0.6);
  const sentenceMatch = Math.max(
    sliced.lastIndexOf('. '),
    sliced.lastIndexOf('! '),
    sliced.lastIndexOf('? ')
  );
  if (sentenceMatch >= minSentenceCut) {
    return sliced.slice(0, sentenceMatch + 1).trim();
  }

  const lastSpace = sliced.lastIndexOf(' ');
  return (lastSpace > minSentenceCut ? sliced.slice(0, lastSpace) : sliced).trim();
}

export function isAllowedTtsOrigin(
  originHeader: string,
  refererHeader: string,
  siteUrl = process.env.SITE_URL
): boolean {
  const candidate = (originHeader || refererHeader || '').trim();
  if (!candidate) return false;

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return false;
  }

  const allowedHosts = new Set([
    'cholofino.com',
    'www.cholofino.com',
    'cholofino-noticias.vercel.app',
    'localhost',
    '127.0.0.1',
  ]);
  if (siteUrl) {
    try {
      allowedHosts.add(new URL(siteUrl).hostname.toLowerCase());
    } catch {
      // ignore malformed SITE_URL
    }
  }

  return allowedHosts.has(parsed.hostname.toLowerCase());
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
  }

  const originHeader = String(req.headers.origin || '').trim();
  const refererHeader = String(req.headers.referer || '').trim();
  if (!isAllowedTtsOrigin(originHeader, refererHeader)) {
    return res.status(403).json({ ok: false, error: 'Origin not allowed' });
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return res.status(503).json({ ok: false, error: 'TTS service not configured' });
  }

  let rawText = '';
  let rawVoice = '';
  if (req.method === 'GET') {
    const q = req.query?.text;
    const qv = req.query?.voice;
    rawText = Array.isArray(q) ? q[0] || '' : q || '';
    rawVoice = Array.isArray(qv) ? qv[0] || '' : qv || '';
  } else if (typeof req.body === 'string') {
    try {
      const parsed = JSON.parse(req.body) as { text?: string; voice?: string };
      rawText = parsed.text || '';
      rawVoice = parsed.voice || '';
    } catch {
      rawText = req.body;
    }
  } else if (req.body && typeof req.body === 'object') {
    rawText = String((req.body as { text?: unknown }).text || '');
    rawVoice = String((req.body as { voice?: unknown }).voice || '');
  }

  const text = cleanTtsInput(rawText);
  if (text.length < 10) {
    return res.status(400).json({ ok: false, error: 'Texto demasiado corto para locutar' });
  }

  const primaryVoice = resolveWebTtsVoice(rawVoice);
  const companionVoice = primaryVoice === 'Aoede' ? 'Orus' : 'Aoede';
  const voiceAttempts = [primaryVoice, companionVoice];
  let sawRateLimit = false;
  const models = ['gemini-2.5-flash-preview-tts'];
  for (const model of models) {
    for (const voiceName of voiceAttempts) {
      try {
        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(
          apiKey
        )}`;
        const upstream = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(25000),
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text }] }],
            generationConfig: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: { prebuiltVoiceConfig: { voiceName } },
              },
            },
          }),
        });
        if (upstream.status === 429) {
          sawRateLimit = true;
          break;
        }
        if (!upstream.ok) continue;

        const json = (await upstream.json()) as {
          candidates?: Array<{
            content?: { parts?: Array<{ inlineData?: { mimeType?: string; data?: string } }> };
          }>;
        };
        const inline = json.candidates?.[0]?.content?.parts?.[0]?.inlineData;
        if (!inline?.data) continue;

        const rawAudio = Buffer.from(inline.data, 'base64');
        const mime = (inline.mimeType || '').toLowerCase();
        let wavBuffer: Buffer | null = null;
        if (mime.includes('wav')) {
          wavBuffer = rawAudio;
        } else if (mime.includes('l16') || mime.includes('pcm')) {
          const rateMatch = mime.match(/rate=(\d+)/);
          const rate = Number.parseInt(rateMatch?.[1] || '24000', 10) || 24000;
          wavBuffer = wrapPcm16MonoAsWav(rawAudio, rate);
        }
        if (!wavBuffer || wavBuffer.length <= 44) continue;

        res.setHeader('Content-Type', 'audio/wav');
        res.setHeader('X-Cholofino-Tts-Voice', voiceName);
        res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400');
        return res.status(200).send(wavBuffer);
      } catch {
        // Probar voz de respaldo o siguiente modelo TTS
      }
    }
  }

  if (sawRateLimit) {
    res.setHeader('Retry-After', '20');
    return res.status(429).json({ ok: false, error: 'TTS rate limited' });
  }

  return res.status(502).json({ ok: false, error: 'TTS upstream unavailable' });
}
