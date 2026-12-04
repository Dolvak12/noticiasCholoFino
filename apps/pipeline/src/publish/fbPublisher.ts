import { readFileSync } from 'node:fs';
import { uploadVideoToGitHubRelease } from './videoCloudUpload.js';

export interface FacebookPublishInput {
  imagePath: string;
  caption: string;
  articleUrl: string;
  tags: string[];
  dryRun: boolean;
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

  const hashtagLine = input.tags
    .slice(0, 4)
    .map((t) => `#${t.replace(/[^a-zA-Z0-9áéíóúÁÉÍÓÚñÑ]/g, '')}`)
    .join(' ');

  const fullCaption = `${input.caption.trim()}\n\n${hashtagLine} #Cholofino`;
  const commentText = `Lee la nota completa y verifica la fuente oficial aquí:\n${input.articleUrl}`;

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

  const hashtagLine = input.tags
    .slice(0, 4)
    .map((t) => `#${t.replace(/[^a-zA-Z0-9áéíóúÁÉÍÓÚñÑ]/g, '')}`)
    .join(' ');

  const fullDescription = `${input.description.trim()}\n\n${hashtagLine} #Cholofino #Cuenca`;
  const commentText = `Lee la nota completa y verifica las fuentes oficiales aquí:\n${input.articleUrl}`;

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

  if ((!pageId || !pageToken) && zapierVideoWebhook) {
    const hostedAssetUrl = await uploadVideoToGitHubRelease(input.videoPath);
    const zapierRes = await fetch(zapierVideoWebhook, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        videoUrl: hostedAssetUrl,
        title: input.title.slice(0, 200),
        description: `${fullDescription}\n\n${commentText}`,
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

  if (!pageId || !pageToken) {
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
}
