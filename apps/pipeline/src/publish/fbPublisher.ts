import { readFileSync } from 'node:fs';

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
  const form = new FormData();
  form.append('source', new Blob([imgBytes], { type: 'image/png' }), 'tarjeta-cholofino.png');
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
