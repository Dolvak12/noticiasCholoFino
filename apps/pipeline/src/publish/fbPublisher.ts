import { readFileSync } from 'node:fs';
import { uploadVideoToGitHubRelease } from './videoCloudUpload.js';

export interface FacebookPublishInput {
  imagePath: string;
  caption: string;
  articleUrl: string;
  tags: string[];
  category?: string;
  zone?: string;
  dryRun: boolean;
}

/**
 * Construye hasta 6 hashtags locales y temáticos limpios (sin duplicados).
 */
export function buildSmartHashtags(tags: string[], category?: string, zone?: string): string {
  const seen = new Set<string>();
  const out: string[] = [];

  const pushTag = (raw: string) => {
    const cleaned = raw
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9]/g, '');
    if (cleaned.length < 2) return;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(`#${cleaned}`);
  };

  if (zone) pushTag(zone);
  if (category) pushTag(category);
  for (const t of tags) pushTag(t);
  pushTag('Cuenca');
  pushTag('Ecuador');
  pushTag('CholofinoNoticias');

  return out.slice(0, 3).join(' ');
}

const NATURAL_CTAS = [
  'Lee el reporte completo y detalles en:',
  'Consulta los datos verificados aquí:',
  'Amplía esta información en nuestra web:',
  'Nota completa y fuentes consultadas:',
  'Revisa qué implica para la ciudad en:',
];

export function pickNaturalCta(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return NATURAL_CTAS[hash % NATURAL_CTAS.length] || NATURAL_CTAS[0];
}

export interface FacebookPublishResult {
  published: boolean;
  postId?: string;
  commentId?: string;
  dryRunPayload?: Record<string, unknown>;
}

/**
 * Publica una tarjeta editorial en la Página de Facebook usando Meta Graph API oficial
 * y coloca el enlace completo de la web en el primer comentario (evita recorte de alcance).
 */
export async function publishToFacebookPage(
  input: FacebookPublishInput
): Promise<FacebookPublishResult> {
  const pageId = process.env.FB_PAGE_ID?.trim();
  const pageToken = process.env.FB_PAGE_TOKEN?.trim();
  const graphVersion = process.env.FB_GRAPH_VERSION?.trim() || 'v22.0';

  const hashtagLine = buildSmartHashtags(input.tags, input.category, input.zone);

  const fullCaption = `${input.caption.trim()}\n\n${hashtagLine}`;
  const commentText = `${pickNaturalCta(input.articleUrl)}\n${input.articleUrl}`;

  if (input.dryRun || !pageId || !pageToken) {
    return {
      published: false,
      dryRunPayload: {
        mode: input.dryRun ? 'dry-run' : 'skipped-missing-credentials',
        photoEndpoint: `https://graph.facebook.com/${graphVersion}/${pageId || '<FB_PAGE_ID>'}/photos`,
        imagePath: input.imagePath,
        caption: fullCaption,
        firstComment: commentText,
      },
    };
  }

  // Paso 1: Subir tarjeta gráfica 1080x1350 vía multipart/form-data
  const imgBytes = readFileSync(input.imagePath);
  const isJpeg = /\.jpe?g$/i.test(input.imagePath);
  const form = new FormData();
  form.append(
    'source',
    new Blob([imgBytes], { type: isJpeg ? 'image/jpeg' : 'image/png' }),
    isJpeg ? 'tarjeta-cholofino.jpg' : 'tarjeta-cholofino.png'
  );
  form.append('caption', fullCaption);
  form.append('access_token', pageToken);

  const photoRes = await fetch(
    `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(pageId)}/photos`,
    { method: 'POST', body: form }
  );

  if (!photoRes.ok) {
    throw new Error(`Meta Graph API /photos HTTP ${photoRes.status}: ${await photoRes.text()}`);
  }

  const photoJson = (await photoRes.json()) as { id?: string; post_id?: string };
  const targetPostId = photoJson.post_id || photoJson.id;
  if (!targetPostId) {
    throw new Error('Meta Graph API no devolvió post_id al subir la foto');
  }

  // Paso 2: Publicar enlace a la web en el primer comentario
  const commentForm = new URLSearchParams();
  commentForm.set('message', commentText);
  commentForm.set('access_token', pageToken);

  const commentRes = await fetch(
    `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(targetPostId)}/comments`,
    { method: 'POST', body: commentForm }
  );

  let commentId: string | undefined;
  if (commentRes.ok) {
    const commentJson = (await commentRes.json()) as { id?: string };
    commentId = commentJson.id;
  } else {
    console.warn(
      `[Facebook] La foto se publicó (${targetPostId}), pero falló el 1er comentario: HTTP ${commentRes.status}`
    );
  }

  return {
    published: true,
    postId: targetPostId,
    commentId,
  };
}

export interface FacebookVideoPublishInput {
  videoPath: string;
  title: string;
  description: string;
  articleUrl: string;
  tags: string[];
  category?: string;
  zone?: string;
  dryRun: boolean;
}

export interface FacebookVideoPublishResult {
  published: boolean;
  videoId?: string;
  videoUrl?: string;
  hostedAssetUrl?: string;
  commentId?: string;
  dryRunPayload?: Record<string, unknown>;
}

/**
 * Sube un video MP4 propio (9:16 con voz en off) a la Página de Facebook
 * vía Meta Graph API directo (si hay FB_PAGE_TOKEN) o puente automático
 * GitHub Releases + Zapier Webhook (`ZAPIER_VIDEO_WEBHOOK_URL`).
 */
export async function publishVideoToFacebookPage(
  input: FacebookVideoPublishInput
): Promise<FacebookVideoPublishResult> {
  const pageId = process.env.FB_PAGE_ID?.trim();
  const pageToken = process.env.FB_PAGE_TOKEN?.trim();
  const zapierVideoWebhook = process.env.ZAPIER_VIDEO_WEBHOOK_URL?.trim();
  const graphVersion = process.env.FB_GRAPH_VERSION?.trim() || 'v22.0';

  const hashtagLine = buildSmartHashtags(input.tags, input.category, input.zone);

  const fullDescription = `${input.description.trim()}\n\n${hashtagLine}`;
  const commentText = `${pickNaturalCta(input.title)}\n${input.articleUrl}`;

  if (input.dryRun) {
    return {
      published: false,
      dryRunPayload: {
        mode: 'dry-run',
        videoEndpoint: `https://graph.facebook.com/${graphVersion}/${pageId || '<FB_PAGE_ID>'}/videos`,
        zapierWebhookConfigured: Boolean(zapierVideoWebhook),
        videoPath: input.videoPath,
        title: input.title,
        description: fullDescription,
        firstComment: commentText,
      },
    };
  }

  if (pageId && pageToken) {
    try {
      const videoBytes = readFileSync(input.videoPath);
      const form = new FormData();
      form.append('source', new Blob([videoBytes], { type: 'video/mp4' }), 'cholofino-noticia.mp4');
      form.append('title', input.title.slice(0, 200));
      form.append('description', fullDescription);
      form.append('access_token', pageToken);

      const res = await fetch(
        `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(pageId)}/videos`,
        { method: 'POST', body: form }
      );

      if (!res.ok) {
        throw new Error(`Meta Graph API /videos HTTP ${res.status}: ${await res.text()}`);
      }

      const json = (await res.json()) as { id?: string };
      const videoId = json.id;
      if (!videoId) {
        throw new Error('Meta Graph API no devolvió id al subir el video');
      }

      const videoUrl = `https://www.facebook.com/${encodeURIComponent(pageId)}/videos/${encodeURIComponent(videoId)}/`;

      const commentForm = new URLSearchParams();
      commentForm.set('message', commentText);
      commentForm.set('access_token', pageToken);

      const commentRes = await fetch(
        `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(videoId)}/comments`,
        { method: 'POST', body: commentForm }
      );

      let commentId: string | undefined;
      if (commentRes.ok) {
        const commentJson = (await commentRes.json()) as { id?: string };
        commentId = commentJson.id;
      }

      return {
        published: true,
        videoId,
        videoUrl,
        commentId,
      };
    } catch (err) {
      if (!zapierVideoWebhook) {
        throw err;
      }
      console.warn(
        `[Facebook Video] Nivel 1 (Meta Graph API) falló (${(err as Error).message}); escalando a Nivel 2 (Zapier Video Webhook)...`
      );
    }
  }

  if (zapierVideoWebhook) {
    const hostedAssetUrl = await uploadVideoToGitHubRelease(input.videoPath);
    const zapierRes = await fetch(zapierVideoWebhook, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        videoUrl: hostedAssetUrl,
        title: input.title.slice(0, 200),
        description: fullDescription,
        firstComment: commentText,
        articleUrl: input.articleUrl,
      }),
    });

    if (!zapierRes.ok) {
      throw new Error(
        `Zapier Video Webhook HTTP ${zapierRes.status}: ${await zapierRes.text()}`
      );
    }

    return {
      published: true,
      hostedAssetUrl,
    };
  }

  return {
    published: false,
    dryRunPayload: {
      mode: 'skipped-missing-credentials',
      videoEndpoint: `https://graph.facebook.com/${graphVersion}/${pageId || '<FB_PAGE_ID>'}/videos`,
      videoPath: input.videoPath,
      title: input.title,
      description: fullDescription,
      firstComment: commentText,
    },
  };
}

export interface FacebookStoryPublishResult {
  published: boolean;
  storyId?: string;
  reason?: string;
}

/**
 * Publica una tarjeta vertical 9:16 como Historia oficial en la Página de Facebook (Meta Graph API v22.0: 2 pasos).
 */
export async function publishPhotoStoryToFacebookPage(input: {
  imagePath: string;
  storyImageUrl?: string;
  title?: string;
  articleUrl?: string;
  dryRun: boolean;
}): Promise<FacebookStoryPublishResult> {
  const pageId = process.env.FB_PAGE_ID?.trim();
  const pageToken = process.env.FB_PAGE_TOKEN?.trim();
  const zapierStoryWebhook = process.env.ZAPIER_STORY_WEBHOOK_URL?.trim();
  const graphVersion = process.env.FB_GRAPH_VERSION?.trim() || 'v22.0';

  if (input.dryRun) {
    return {
      published: false,
      reason: 'dry-run',
    };
  }

  if (pageId && pageToken) {
    try {
      const bytes = readFileSync(input.imagePath);
      const isJpeg = /\.jpe?g$/i.test(input.imagePath);
      const uploadForm = new FormData();
      uploadForm.append(
        'source',
        new Blob([bytes], { type: isJpeg ? 'image/jpeg' : 'image/png' }),
        isJpeg ? 'historia-cholofino.jpg' : 'historia-cholofino.png'
      );
      uploadForm.append('published', 'false');
      uploadForm.append('access_token', pageToken);

      const photoRes = await fetch(
        `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(pageId)}/photos`,
        { method: 'POST', body: uploadForm }
      );
      if (!photoRes.ok) {
        throw new Error(`Meta Story /photos HTTP ${photoRes.status}: ${await photoRes.text()}`);
      }

      const photoJson = (await photoRes.json()) as { id?: string };
      if (!photoJson.id) {
        throw new Error('Meta Story /photos no devolvió photo_id');
      }

      const storyForm = new URLSearchParams();
      storyForm.set('photo_id', photoJson.id);
      storyForm.set('access_token', pageToken);

      const storyRes = await fetch(
        `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(pageId)}/photo_stories`,
        { method: 'POST', body: storyForm }
      );
      if (!storyRes.ok) {
        throw new Error(`Meta /photo_stories HTTP ${storyRes.status}: ${await storyRes.text()}`);
      }

      const storyJson = (await storyRes.json()) as { post_id?: string; id?: string };
      return {
        published: true,
        storyId: storyJson.post_id || storyJson.id || photoJson.id,
      };
    } catch (err) {
      if (!zapierStoryWebhook || !input.storyImageUrl) {
        throw err;
      }
      console.warn(
        `[Facebook Story] Nivel 1 (Meta Graph API) falló (${(err as Error).message}); escalando a Nivel 2 (Zapier Story Webhook)...`
      );
    }
  }

  if (zapierStoryWebhook && input.storyImageUrl) {
    const hookRes = await fetch(zapierStoryWebhook, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(10000),
      body: JSON.stringify({
        storyImageUrl: input.storyImageUrl,
        title: input.title || '',
        articleUrl: input.articleUrl || '',
      }),
    });
    if (!hookRes.ok) {
      throw new Error(`Zapier Story Webhook HTTP ${hookRes.status}: ${await hookRes.text()}`);
    }
    return {
      published: true,
      storyId: `zapier-story-${Date.now()}`,
    };
  }

  return {
    published: false,
    reason: 'missing-fb-page-token',
  };
}
