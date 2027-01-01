import { metaAuthHeaders, resolveFbGraphVersion } from './metaGraph.js';

/**
 * Publicadores oficiales opt-in y fail-open para Instagram Reels (Meta Graph v24.0 + Bearer)
 * y TikTok Content Posting API (PULL_FROM_URL + Bearer).
 *
 * Seguridad:
 * - Cero `access_token` en URLs.
 * - `maxAttempts = 1` en mutaciones (no reintentar tras error ambiguo para evitar duplicados).
 * - Nunca imprime tokens en logs ni mensajes de error.
 */

export interface SocialVideoPublishResult {
  ok: boolean;
  skipped?: boolean;
  reason?: string;
  mediaId?: string;
  publishId?: string;
}

export interface InstagramReelPublishInput {
  videoUrl: string;
  caption: string;
  fetchFn?: typeof fetch;
  maxPollAttempts?: number;
  pollIntervalMs?: number;
}

export interface TikTokReelPublishInput {
  videoUrl: string;
  caption: string;
  fetchFn?: typeof fetch;
}

function isPublicHttpsUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:';
  } catch {
    return false;
  }
}

export async function publishReelToInstagram(
  input: InstagramReelPublishInput
): Promise<SocialVideoPublishResult> {
  if (process.env.ENABLE_IG_AUTOPUBLISH !== 'true') {
    return { ok: false, skipped: true, reason: 'ig_autopublish_disabled' };
  }
  const igUserId = (process.env.IG_USER_ID || '').trim();
  const token = (process.env.IG_ACCESS_TOKEN || process.env.FB_PAGE_TOKEN || '').trim();
  if (!igUserId || !token) {
    return { ok: false, skipped: true, reason: 'ig_credentials_missing' };
  }
  if (!isPublicHttpsUrl(input.videoUrl)) {
    return { ok: false, skipped: true, reason: 'ig_video_url_not_https' };
  }

  const fetchFn = input.fetchFn ?? globalThis.fetch;
  const graphVersion = resolveFbGraphVersion();
  const maxPollAttempts = Math.max(1, input.maxPollAttempts ?? 12);
  const pollIntervalMs = Math.max(0, input.pollIntervalMs ?? 5_000);

  try {
    // Paso 1: Crear contenedor de Reel (1 solo intento)
    const createRes = await fetchFn(
      `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(igUserId)}/media`,
      {
        method: 'POST',
        headers: metaAuthHeaders(token, { 'Content-Type': 'application/json' }),
        signal: AbortSignal.timeout(15_000),
        body: JSON.stringify({
          media_type: 'REELS',
          video_url: input.videoUrl,
          caption: input.caption.slice(0, 2200),
          share_to_feed: true,
        }),
      }
    );
    if (!createRes.ok) {
      return { ok: false, reason: `ig_media_create_http_${createRes.status}` };
    }
    const created = (await createRes.json()) as { id?: string };
    const creationId = String(created?.id || '').trim();
    if (!creationId) {
      return { ok: false, reason: 'ig_missing_creation_id' };
    }

    // Paso 2: Polling acotado hasta FINISHED
    let ready = false;
    for (let attempt = 0; attempt < maxPollAttempts; attempt += 1) {
      const statusRes = await fetchFn(
        `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(creationId)}?fields=status_code,status`,
        {
          method: 'GET',
          headers: metaAuthHeaders(token),
          signal: AbortSignal.timeout(10_000),
        }
      );
      if (!statusRes.ok) {
        return { ok: false, reason: `ig_status_http_${statusRes.status}` };
      }
      const statusJson = (await statusRes.json()) as { status_code?: string };
      const code = String(statusJson?.status_code || '').toUpperCase();
      if (code === 'FINISHED' || code === 'PUBLISHED') {
        ready = true;
        break;
      }
      if (code === 'ERROR' || code === 'EXPIRED') {
        return { ok: false, reason: `ig_container_${code.toLowerCase()}` };
      }
      if (pollIntervalMs > 0 && attempt + 1 < maxPollAttempts) {
        await new Promise((r) => setTimeout(r, pollIntervalMs));
      }
    }

    if (!ready) {
      return { ok: false, reason: 'ig_container_poll_timeout' };
    }

    // Paso 3: Publicar contenedor (1 solo intento; ante error ambiguo no reintentar)
    const pubRes = await fetchFn(
      `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(igUserId)}/media_publish`,
      {
        method: 'POST',
        headers: metaAuthHeaders(token, { 'Content-Type': 'application/json' }),
        signal: AbortSignal.timeout(15_000),
        body: JSON.stringify({ creation_id: creationId }),
      }
    );
    if (!pubRes.ok) {
      return { ok: false, reason: `ig_media_publish_http_${pubRes.status}` };
    }
    const published = (await pubRes.json()) as { id?: string };
    const mediaId = String(published?.id || '').trim();
    if (!mediaId) {
      return { ok: false, reason: 'ig_missing_media_id' };
    }
    return { ok: true, mediaId };
  } catch (err) {
    const kind = err instanceof Error ? err.name : 'network_error';
    return { ok: false, reason: `ig_${kind}` };
  }
}

export async function publishReelToTikTok(
  input: TikTokReelPublishInput
): Promise<SocialVideoPublishResult> {
  if (process.env.ENABLE_TIKTOK_AUTOPUBLISH !== 'true') {
    return { ok: false, skipped: true, reason: 'tiktok_autopublish_disabled' };
  }
  const token = (process.env.TIKTOK_ACCESS_TOKEN || '').trim();
  if (!token) {
    return { ok: false, skipped: true, reason: 'tiktok_credentials_missing' };
  }
  if (!isPublicHttpsUrl(input.videoUrl)) {
    return { ok: false, skipped: true, reason: 'tiktok_video_url_not_https' };
  }

  const fetchFn = input.fetchFn ?? globalThis.fetch;
  try {
    const res = await fetchFn('https://open.tiktokapis.com/v2/post/publish/video/init/', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json; charset=UTF-8',
      },
      signal: AbortSignal.timeout(15_000),
      body: JSON.stringify({
        post_info: {
          title: input.caption.slice(0, 2200),
          privacy_level: 'PUBLIC_TO_EVERYONE',
          disable_duet: false,
          disable_comment: false,
          disable_stitch: false,
        },
        source_info: {
          source: 'PULL_FROM_URL',
          video_url: input.videoUrl,
        },
      }),
    });

    if (!res.ok) {
      return { ok: false, reason: `tiktok_init_http_${res.status}` };
    }
    const json = (await res.json()) as {
      data?: { publish_id?: string };
      error?: { code?: string };
    };
    const publishId = String(json?.data?.publish_id || '').trim();
    if (!publishId) {
      const code = String(json?.error?.code || 'missing_publish_id');
      return { ok: false, reason: `tiktok_${code}` };
    }
    return { ok: true, publishId };
  } catch (err) {
    const kind = err instanceof Error ? err.name : 'network_error';
    return { ok: false, reason: `tiktok_${kind}` };
  }
}
