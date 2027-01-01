import { existsSync, readFileSync, statSync } from 'node:fs';

/**
 * Publicador oficial opt-in y fail-open de YouTube Shorts (YouTube Data API v3 resumable upload).
 * - 0 dependencias externas (usa fetch + node:fs).
 * - maxAttempts = 1 en mutaciones (no reintentar upload para evitar duplicados).
 * - Nunca imprime ni devuelve secretos OAuth en logs o errores.
 */

export const MAX_YT_SHORT_FILE_BYTES = 100 * 1024 * 1024; // 100 MB

export interface YoutubeShortPublishInput {
  videoPath: string;
  title: string;
  description: string;
  tags?: string[];
  fetchFn?: typeof fetch;
}

export interface YoutubeShortPublishResult {
  ok: boolean;
  skipped?: boolean;
  reason?: string;
  videoId?: string;
  videoUrl?: string;
}

export async function publishVideoToYoutubeShorts(
  input: YoutubeShortPublishInput
): Promise<YoutubeShortPublishResult> {
  if (process.env.ENABLE_YT_SHORTS_AUTOPUBLISH !== 'true') {
    return { ok: false, skipped: true, reason: 'yt_shorts_autopublish_disabled' };
  }

  const clientId = (process.env.YT_CLIENT_ID || '').trim();
  const clientSecret = (process.env.YT_CLIENT_SECRET || '').trim();
  const refreshToken = (process.env.YT_REFRESH_TOKEN || '').trim();
  if (!clientId || !clientSecret || !refreshToken) {
    return { ok: false, skipped: true, reason: 'yt_shorts_credentials_missing' };
  }

  if (!input.videoPath || !existsSync(input.videoPath)) {
    return { ok: false, skipped: true, reason: 'yt_shorts_video_missing' };
  }

  const size = statSync(input.videoPath).size;
  if (size <= 0 || size > MAX_YT_SHORT_FILE_BYTES) {
    return { ok: false, skipped: true, reason: 'yt_shorts_video_size_invalid' };
  }

  const fetchFn = input.fetchFn ?? globalThis.fetch;

  try {
    // Paso 1: Refrescar token OAuth2
    const tokenBody = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    });
    const tokenRes = await fetchFn('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal: AbortSignal.timeout(12_000),
      body: tokenBody.toString(),
    });
    if (!tokenRes.ok) {
      return { ok: false, reason: `yt_oauth_http_${tokenRes.status}` };
    }
    const tokenJson = (await tokenRes.json()) as { access_token?: string };
    const accessToken = String(tokenJson?.access_token || '').trim();
    if (!accessToken) {
      return { ok: false, reason: 'yt_oauth_missing_access_token' };
    }

    // Paso 2: Iniciar sesión resumable (1 solo intento)
    const cleanTags = (input.tags || [])
      .map((t) => String(t || '').trim().slice(0, 30))
      .filter(Boolean)
      .slice(0, 15);
    const initRes = await fetchFn(
      'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Type': 'video/mp4',
          'X-Upload-Content-Length': String(size),
        },
        signal: AbortSignal.timeout(15_000),
        body: JSON.stringify({
          snippet: {
            title: input.title.slice(0, 100),
            description: input.description.slice(0, 5000),
            ...(cleanTags.length > 0 ? { tags: cleanTags } : {}),
            categoryId: '25', // News & Politics
            defaultLanguage: 'es',
          },
          status: {
            privacyStatus: 'public',
            selfDeclaredMadeForKids: false,
          },
        }),
      }
    );
    if (!initRes.ok) {
      return { ok: false, reason: `yt_init_http_${initRes.status}` };
    }
    const uploadUrl = initRes.headers.get('location')?.trim();
    if (!uploadUrl || !uploadUrl.startsWith('https://')) {
      return { ok: false, reason: 'yt_missing_upload_location' };
    }

    // Paso 3: Subir binario MP4 (1 solo intento)
    const videoBuffer = readFileSync(input.videoPath);
    const putRes = await fetchFn(uploadUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': 'video/mp4',
        'Content-Length': String(videoBuffer.byteLength),
      },
      signal: AbortSignal.timeout(90_000),
      body: videoBuffer,
    });
    if (!putRes.ok) {
      return { ok: false, reason: `yt_upload_http_${putRes.status}` };
    }
    const uploaded = (await putRes.json()) as { id?: string };
    const videoId = String(uploaded?.id || '').trim();
    if (!videoId) {
      return { ok: false, reason: 'yt_missing_video_id' };
    }

    return {
      ok: true,
      videoId,
      videoUrl: `https://www.youtube.com/shorts/${videoId}`,
    };
  } catch (err) {
    const kind = err instanceof Error ? err.name : 'network_error';
    return { ok: false, reason: `yt_${kind}` };
  }
}
