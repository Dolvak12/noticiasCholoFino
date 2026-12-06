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

  const pageId = (process.env.FB_PAGE_ID || '1540779625777323').trim();
  const pageToken = process.env.FB_PAGE_TOKEN?.trim();
  const graphVersion = (process.env.FB_GRAPH_VERSION || 'v22.0').trim();

  if (!pageToken) {
    return res.status(200).json({
      ok: false,
      ready: false,
      missingEnv: ['FB_PAGE_TOKEN'],
      hint: 'Carga FB_PAGE_TOKEN permanente en Vercel Environment Variables para publicar Historias 9:16 automáticas.',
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

  const imageUrl = String(payload.imageUrl || '').trim();
  if (!imageUrl || !/^https?:\/\//i.test(imageUrl)) {
    return res.status(400).json({ ok: false, error: 'Se requiere imageUrl HTTPS válida.' });
  }

  try {
    // Paso 1: Subir foto sin publicar (published=false)
    const uploadForm = new URLSearchParams();
    uploadForm.set('url', imageUrl);
    uploadForm.set('published', 'false');
    uploadForm.set('access_token', pageToken);

    const photoRes = await fetch(
      `https://graph.facebook.com/${encodeURIComponent(graphVersion)}/${encodeURIComponent(pageId)}/photos`,
      { method: 'POST', signal: AbortSignal.timeout(12000), body: uploadForm }
    );
    const photoJson = (await photoRes.json()) as { id?: string; error?: unknown };
    if (!photoRes.ok || !photoJson.id) {
      return res.status(502).json({
        ok: false,
        step: 'upload-unpublished-photo',
        status: photoRes.status,
        error: photoJson,
      });
    }

    // Paso 2: Publicar como Historia oficial (photo_stories)
    const storyForm = new URLSearchParams();
    storyForm.set('photo_id', photoJson.id);
    storyForm.set('access_token', pageToken);

    const storyRes = await fetch(
      `https://graph.facebook.com/${encodeURIComponent(graphVersion)}/${encodeURIComponent(pageId)}/photo_stories`,
      { method: 'POST', signal: AbortSignal.timeout(12000), body: storyForm }
    );
    const storyJson = (await storyRes.json()) as { post_id?: string; id?: string; error?: unknown };
    if (!storyRes.ok) {
      return res.status(502).json({
        ok: false,
        step: 'publish-photo-story',
        status: storyRes.status,
        error: storyJson,
      });
    }

    return res.status(200).json({
      ok: true,
      storyId: storyJson.post_id || storyJson.id || photoJson.id,
      photoId: photoJson.id,
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}
