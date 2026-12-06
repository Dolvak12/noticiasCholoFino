import { timingSafeEqual } from 'node:crypto';

interface ApiRequest {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
}

function safeCompareSecret(actual: string, expected: string): boolean {
  const a = Buffer.from(actual, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

interface ApiResponse {
  status: (code: number) => ApiResponse;
  json: (body: unknown) => void;
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method Not Allowed (usa POST)' });
  }

  const cronSecret = process.env.CRON_SECRET?.trim();
  if (!cronSecret) {
    return res.status(503).json({ ok: false, error: 'CRON_SECRET not configured' });
  }
  const authHeader = String(req.headers.authorization || '').trim();
  const customSecret = String(req.headers['x-cholofino-secret'] || '').trim();
  if (
    !safeCompareSecret(authHeader, `Bearer ${cronSecret}`) &&
    !safeCompareSecret(customSecret, cronSecret)
  ) {
    return res.status(401).json({ ok: false, error: 'Unauthorized' });
  }

  const pageToken = process.env.FB_PAGE_TOKEN?.trim();
  const graphVersion = (process.env.FB_GRAPH_VERSION || 'v22.0').trim();
  if (!pageToken) {
    return res.status(200).json({
      ok: false,
      ready: false,
      missingEnv: ['FB_PAGE_TOKEN'],
      hint: 'Carga FB_PAGE_TOKEN permanente en Vercel Environment Variables para publicar comentarios automáticos vía Meta Graph API.',
    });
  }

  let payload: Record<string, unknown> = {};
  if (typeof req.body === 'string') {
    try {
      payload = JSON.parse(req.body) as Record<string, unknown>;
    } catch {
      return res.status(400).json({ ok: false, error: 'JSON inválido en body' });
    }
  } else if (req.body && typeof req.body === 'object') {
    payload = req.body as Record<string, unknown>;
  }

  const postId = String(payload.postId || '').trim();
  const articleUrl = String(payload.articleUrl || '').trim();
  const message =
    String(payload.message || '').trim() ||
    `Lee el informe completo, ficha de datos y fuentes oficiales verificadas aquí:\n${articleUrl}`;

  if (!postId || !articleUrl) {
    return res.status(400).json({
      ok: false,
      error: 'Se requieren postId y articleUrl en el body JSON.',
    });
  }

  try {
    const form = new URLSearchParams();
    form.set('message', message);
    form.set('access_token', pageToken);

    const fbRes = await fetch(
      `https://graph.facebook.com/${encodeURIComponent(graphVersion)}/${encodeURIComponent(postId)}/comments`,
      {
        method: 'POST',
        signal: AbortSignal.timeout(12000),
        body: form,
      }
    );

    const text = await fbRes.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      parsed = { raw: text };
    }

    if (!fbRes.ok) {
      return res.status(502).json({
        ok: false,
        status: fbRes.status,
        postId,
        error: parsed,
      });
    }

    return res.status(200).json({
      ok: true,
      postId,
      commentId: parsed.id ?? null,
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}
