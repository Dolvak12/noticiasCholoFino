import { readFileSync } from 'node:fs';
import {
  CircuitBreaker,
  fetchWithRetry,
} from '../utils/retryPolicy.js';
import { createTraceId } from '../utils/structuredLogger.js';
import {
  canonicalizeUrl,
  computeEventSimilarity,
  extractEventTokens,
  extractFactTokens,
  filterSpecificFactTokens,
  hasConflictingLocationAnchor,
} from '../store/stateStore.js';
import { uploadVideoToR2IfConfigured } from '../media/r2Storage.js';
import { uploadVideoToGitHubRelease } from './videoCloudUpload.js';
import { metaAuthHeaders, resolveFbGraphVersion } from './metaGraph.js';

export class ReelPublishError extends Error {
  stage: 'start' | 'upload' | 'finish';
  httpStatus?: number;
  videoId?: string;

  constructor(
    message: string,
    details: { stage: 'start' | 'upload' | 'finish'; httpStatus?: number; videoId?: string }
  ) {
    super(message);
    this.name = 'ReelPublishError';
    this.stage = details.stage;
    this.httpStatus = details.httpStatus;
    this.videoId = details.videoId;
  }
}

/**
 * Shared circuit breaker for Meta Graph API endpoints to prevent hammering Facebook during outages.
 */
export const fbGraphCircuitBreaker = new CircuitBreaker({
  failureThreshold: 5,
  cooldownMs: 300_000,
  service: 'facebook',
});

async function metaGraphFetch(
  operation: string,
  url: string,
  init: RequestInit,
  timeoutMs = 20_000,
  maxAttempts = 3,
  traceId?: string
): Promise<Response> {
  return fetchWithRetry(url, init, {
    operation,
    service: 'facebook',
    timeoutMs,
    maxAttempts,
    baseDelayMs: 1200,
    maxDelayMs: 20_000,
    circuitBreaker: fbGraphCircuitBreaker,
    traceId: traceId || createTraceId('fb'),
  });
}

export interface FacebookPublishInput {
  imagePath: string;
  caption: string;
  articleUrl: string;
  tags: string[];
  category?: string;
  zone?: string;
  sourceName?: string;
  dryRun: boolean;
}

/**
 * Construye hasta 6 hashtags locales y temáticos limpios (sin duplicados).
 */
export function buildSmartHashtags(
  tags: string[],
  category?: string,
  zone?: string,
  contextText?: string
): string {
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

  const foldedCtx = `${zone || ''} ${tags.join(' ')} ${contextText || ''}`
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  if (/\b(cuenca|azuay|austro|molleturo|gualaceo|paute|emov|etapa|centrosur)\b/i.test(foldedCtx)) {
    pushTag('Cuenca');
    pushTag('Azuay');
  }
  if (
    /\b(migrant\w*|migracion|remesas?|nueva york|new york|brooklyn|queens|consulado|deportac\w*|visas?)\b/i.test(
      foldedCtx
    )
  ) {
    pushTag('EcuatorianosEnNY');
  }

  if (zone) pushTag(zone);
  if (category) pushTag(category);
  for (const t of tags) pushTag(t);
  pushTag('Cuenca');
  pushTag('Ecuador');
  pushTag('CholofinoNoticias');

  return out.slice(0, 4).join(' ');
}

const NATURAL_CTAS = [
  '📰 Lee el reporte completo y más noticias en nuestra web 👇',
  '🔗 Consulta los datos verificados y otras noticias aquí 👇',
  '📲 Amplía esta y más noticias de Cuenca en nuestra web 👇',
  '🗞️ Nota completa, detalles y fuentes consultadas aquí 👇',
  '🔎 Revisa qué implica para Cuenca y más noticias aquí 👇',
];

const EMOJI_TOPIC_RULES: ReadonlyArray<{ pattern: RegExp; emoji: string }> = [
  {
    pattern:
      /\b(robo|asalt\w*|sicariat\w*|asesinat\w*|homicidi\w*|balacer\w*|tirote\w*|secuestr\w*|extorsi\w*|fallecid\w*|muert\w*|emergenci\w*|incendi\w*|sism\w*|terremot\w*|alerta)\b/i,
    emoji: '🚨',
  },
  {
    pattern:
      /\b(transit\w*|emov|choque\w*|accident\w*|siniestr\w*|via|vial\w*|carreter\w*|molleturo|giron|derrumb\w*|deslizam\w*|bache\w*|tranvi\w*|congestion|cierre)\b/i,
    emoji: '🚧',
  },
  {
    pattern:
      /\b(polici\w*|operativ\w*|detenid\w*|aprehendid\w*|fiscali\w*|allanam\w*|armas?|decomis\w*|captur\w*)\b/i,
    emoji: '🚔',
  },
  {
    pattern: /\b(lluvi\w*|inundaci\w*|crecid\w*|desbord\w*|rio|nino|inamhi|aguacer\w*|torment\w*)\b/i,
    emoji: '🌧️',
  },
  {
    pattern: /\b(agua|etapa|potable|fuga|acueduct\w*|tuberia|alcantarill\w*)\b/i,
    emoji: '💧',
  },
  {
    pattern: /\b(luz|electri\w*|apagon\w*|energia|centrosur|celec|kilovatio\w*)\b/i,
    emoji: '⚡',
  },
  {
    pattern: /\b(salud|hospital\w*|iess|msp|medic\w*|vacun\w*|dengue)\b/i,
    emoji: '🏥',
  },
  {
    pattern:
      /\b(econom\w*|emple\w*|sri|preci\w*|tarif\w*|gasolin\w*|subsidi\w*|comerci\w*|presupuest\w*|impuest\w*|dolar\w*|multa\w*|sueldo\w*)\b/i,
    emoji: '💰',
  },
  {
    pattern:
      /\b(alcaldi\w*|municipi\w*|prefectur\w*|asamble\w*|gobiern\w*|decret\w*|ministr\w*|concej\w*|presiden\w*|ley|eleccion\w*)\b/i,
    emoji: '🏛️',
  },
  {
    pattern: /\b(deport\w*|deportivo\s+cuenca|futbol|ligapro|partido|estadio|torneo|campeonat\w*)\b/i,
    emoji: '⚽',
  },
  {
    pattern: /\b(cultur\w*|festival\w*|bienal|teatro|conciert\w*|museo|turism\w*|feria|patrimoni\w*)\b/i,
    emoji: '🎭',
  },
];

const CATEGORY_EMOJI_FALLBACK: Record<string, string> = {
  deportes: '⚽',
  cultura: '🎭',
  negocios: '💰',
  politica: '🏛️',
  actualidad: '📰',
};

export function pickContextualEmoji(text: string, category?: string): string {
  const normText = String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  for (const rule of EMOJI_TOPIC_RULES) {
    if (rule.pattern.test(normText)) {
      return rule.emoji;
    }
  }

  const normCat = String(category || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

  if (normCat.includes('deport')) return CATEGORY_EMOJI_FALLBACK.deportes;
  if (normCat.includes('cultur')) return CATEGORY_EMOJI_FALLBACK.cultura;
  if (normCat.includes('negoc') || normCat.includes('econom')) return CATEGORY_EMOJI_FALLBACK.negocios;
  if (normCat.includes('polit')) return CATEGORY_EMOJI_FALLBACK.politica;
  return CATEGORY_EMOJI_FALLBACK.actualidad;
}

export function ensureContextualEmojisInCaption(bodyText: string, category?: string): string {
  const cleanBody = bodyText.trim();
  if (!cleanBody) return '';
  if (/\p{Extended_Pictographic}/u.test(cleanBody)) {
    return cleanBody;
  }
  return `${pickContextualEmoji(cleanBody, category)} ${cleanBody}`;
}

export function pickNaturalCta(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return NATURAL_CTAS[hash % NATURAL_CTAS.length] || NATURAL_CTAS[0];
}

export function buildFirstCommentText(seed: string, articleUrl: string): string {
  return `${pickNaturalCta(seed)}\n${articleUrl}`;
}

const PROPRIETARY_SOURCE_PATTERNS: ReadonlyArray<RegExp> = [
  /^cholofino/i,
  /^redacci[oó]n\s+cholofino/i,
  /^investigaci[oó]n\s+(?:propia|especial)/i,
  /^especial\s+(?:cholofino|editorial)/i,
  /^fuente\s+propia$/i,
  /^radar\s+/i,
  /^google\s+news/i,
  /^bing\s+news/i,
];

/**
 * Formatea una línea discreta de atribución de fuente únicamente para la descripción de Facebook,
 * omitiendo etiquetas internas o contenido 100% propio de Cholofino.
 */
export function formatExternalSourceLine(sourceName?: string): string {
  const raw = String(sourceName || '').trim();
  if (!raw) return '';

  const parts = raw
    .split(/\s*\/\s*|\s*;\s*/)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  const seen = new Set<string>();
  const kept: string[] = [];
  for (const part of parts) {
    const clean = part.replace(/\s*\((?:youtube|rss|oficial|radar)\)$/i, '').trim();
    if (!clean) continue;
    if (PROPRIETARY_SOURCE_PATTERNS.some((re) => re.test(clean))) continue;
    const key = clean
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(clean);
  }

  if (kept.length === 0) return '';
  const joined = kept.join(' · ');
  const clipped = joined.length > 92 ? `${joined.slice(0, 89).trimEnd()}…` : joined;
  return `\n\n📌 Fuente: ${clipped}`;
}

const FACEBOOK_ANTI_SPAM_ACRONYMS = [
  'EMOV', 'ETAPA', 'IESS', 'SRI', 'ECU', 'UPC', 'DINASED', 'GAD', 'CGA', 'MTOP',
  'ATM', 'MSP', 'INAMHI', 'COIP', 'EMAC', 'CELEC', 'CTE', 'ANT', 'CNE', 'TCE',
  'ONU', 'IDV', 'BSC', 'LDU', 'EP', 'IVA', 'USD', 'RUC',
];

const ENGAGEMENT_BAIT_LINE_RE =
  /(?:^|\s)(?:dale\s+like|deja\s+tu\s+like|reg[aá]lanos\s+un\s+like|comparte\s+(?:esta\s+nota\s+)?(?:si|con\s+tus\s+amigos)|comenta\s+(?:si|abajo|qu[eé]\s+opinas)|etiqueta\s+a\s+un\s+amigo|s[ií]guenos\s+para\s+m[aá]s)[^.!?\n]*[.!?]?/gi;

function calmAllCapsLine(line: string): string {
  if (line.length < 24) return line;
  const letters = line.replace(/[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ]/g, '');
  if (letters.length < 18) return line;
  const upperCount = (letters.match(/[A-ZÁÉÍÓÚÜÑ]/g) || []).length;
  if (upperCount / letters.length < 0.7) return line;
  let lowered = line.toLowerCase();
  lowered = lowered.charAt(0).toUpperCase() + lowered.slice(1);
  lowered = lowered.replace(/\b(cuenca|azuay|ecuador|quito|guayaquil|molleturo|gualaceo|paute)\b/gi, (m) =>
    m.charAt(0).toUpperCase() + m.slice(1)
  );
  for (const acr of FACEBOOK_ANTI_SPAM_ACRONYMS) {
    lowered = lowered.replace(new RegExp(`\\b${acr.toLowerCase()}\\b`, 'g'), acr);
  }
  return lowered;
}

/**
 * Sanitizes Facebook captions against Meta engagement-bait, excessive shouting ALL-CAPS lines,
 * repeated punctuation (`!!!`), and extra blank lines.
 */
export function sanitizeFacebookCaptionAntiSpam(text: string): string {
  const normalized = String(text || '')
    .replace(ENGAGEMENT_BAIT_LINE_RE, ' ')
    .replace(/!{2,}/g, '!')
    .replace(/\?{2,}/g, '?')
    .replace(/[ \t]{2,}/g, ' ');

  const cleanedLines = normalized
    .split(/\r?\n/)
    .map((line) => calmAllCapsLine(line.trim()))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return cleanedLines;
}

export function composeSocialCaption(
  bodyText: string,
  articleUrl: string,
  hashtagLine: string,
  category?: string,
  sourceName?: string,
  linkInCaption = true
): string {
  const sanitized = sanitizeFacebookCaptionAntiSpam(bodyText);
  const cleanBody = ensureContextualEmojisInCaption(sanitized, category);
  const sourceBlock = /📌\s*fuente:/i.test(cleanBody) ? '' : formatExternalSourceLine(sourceName);
  const commentOnly = !linkInCaption || process.env.FB_COMMENT_ONLY_LINK === 'true';
  const linkBlock =
    !commentOnly && articleUrl && !cleanBody.includes(articleUrl)
      ? `\n\n🔗 Lee esta y más noticias en nuestra web:\n${articleUrl}`
      : '';
  const bodyHashtagCount = (cleanBody.match(/#[A-Za-z0-9_]+/g) || []).length;
  const remainingTagSlots = Math.max(0, 4 - bodyHashtagCount);
  const cappedHashtags = hashtagLine
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, remainingTagSlots)
    .join(' ');
  return cappedHashtags
    ? `${cleanBody}${sourceBlock}${linkBlock}\n\n${cappedHashtags}`
    : `${cleanBody}${sourceBlock}${linkBlock}`;
}

export function normalizeResolvedPostId(rawPostId: string, pageId?: string): string {
  const trimmed = rawPostId.trim();
  if (!trimmed) return '';
  if (trimmed.includes('_')) return trimmed;
  const cleanPageId = pageId?.trim();
  return cleanPageId ? `${cleanPageId}_${trimmed}` : trimmed;
}

async function resolveVideoPostTargetId(
  videoId: string,
  pageId: string | undefined,
  pageToken: string,
  graphVersion: string
): Promise<string | undefined> {
  try {
    const metaRes = await metaGraphFetch(
      'resolve_video_post_id',
      `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(videoId)}?fields=post_id`,
      { headers: metaAuthHeaders(pageToken) },
      8000,
      2
    );
    if (!metaRes.ok) return undefined;
    const metaJson = (await metaRes.json()) as { post_id?: string };
    if (!metaJson.post_id) return undefined;
    const normalized = normalizeResolvedPostId(metaJson.post_id, pageId);
    return normalized && normalized !== videoId ? normalized : undefined;
  } catch {
    return undefined;
  }
}

export async function postFacebookCommentWithRetry(
  targetId: string,
  message: string,
  options?: { initialDelayMs?: number; maxAttempts?: number }
): Promise<{
  ok: boolean;
  commentId?: string;
  permissionDenied?: boolean;
  lastError?: string;
}> {
  const pageId = process.env.FB_PAGE_ID?.trim();
  const pageToken = process.env.FB_PAGE_TOKEN?.trim();
  const graphVersion = resolveFbGraphVersion();
  if (!pageToken || !targetId) {
    return { ok: false, lastError: 'missing-fb-page-token-or-target' };
  }

  const initialDelayMs = options?.initialDelayMs ?? 0;
  const maxAttempts = Math.max(1, options?.maxAttempts ?? 4);
  const backoffs = [5000, 10000, 18000, 25000];

  if (initialDelayMs > 0) {
    await new Promise((r) => setTimeout(r, initialDelayMs));
  }

  let currentTargetId = targetId;
  let resolvedPostIdFallback = false;
  let lastError = 'unknown';
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let switchedTarget = false;
    try {
      const commentForm = new URLSearchParams();
      commentForm.set('message', message);
      commentForm.set('access_token', pageToken);

      const res = await metaGraphFetch(
        'comment_post',
        `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(currentTargetId)}/comments`,
        { method: 'POST', body: commentForm },
        12_000,
        1
      );
      if (res.ok) {
        const json = (await res.json()) as { id?: string };
        return { ok: true, commentId: json.id };
      }
      const errBody = await res.text();
      lastError = `HTTP ${res.status}: ${errBody.slice(0, 280)}`;
      const isPermissionError =
        res.status === 403 &&
        /#200|pages_read_user_content|pages_manage_engagement/i.test(errBody);
      const isUnsupportedPostError =
        res.status === 400 && /#100|Unsupported post request/i.test(errBody);

      if (
        (isPermissionError || isUnsupportedPostError) &&
        !resolvedPostIdFallback &&
        !currentTargetId.includes('_')
      ) {
        resolvedPostIdFallback = true;
        const resolved = await resolveVideoPostTargetId(
          currentTargetId,
          pageId,
          pageToken,
          graphVersion
        );
        if (resolved) {
          console.log(
            `[Facebook Comentario] Resolviendo ${currentTargetId} -> post_id=${resolved} para reintento.`
          );
          currentTargetId = resolved;
          switchedTarget = true;
        }
      }

      if (isPermissionError && !switchedTarget) {
        console.warn(
          `[Facebook Comentario] Permiso denegado en ${currentTargetId} (${lastError}); omitiendo reintentos.`
        );
        return { ok: false, permissionDenied: true, lastError };
      }
      console.warn(
        `[Facebook Comentario] Intento ${attempt}/${maxAttempts} falló en ${currentTargetId}: ${lastError}`
      );
    } catch (err) {
      lastError = (err as Error).message;
      console.warn(
        `[Facebook Comentario] Intento ${attempt}/${maxAttempts} error de red en ${currentTargetId}: ${lastError}`
      );
    }

    if (attempt < maxAttempts) {
      const waitMs = switchedTarget
        ? 250
        : backoffs[Math.min(attempt - 1, backoffs.length - 1)] || 10000;
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }

  return { ok: false, lastError };
}

export interface FacebookPublishResult {
  published: boolean;
  postId?: string;
  commentId?: string;
  commentPermissionDenied?: boolean;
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
  const graphVersion = resolveFbGraphVersion();

  const hashtagLine = buildSmartHashtags(input.tags, input.category, input.zone, input.caption);

  const fullCaption = composeSocialCaption(
    input.caption,
    input.articleUrl,
    hashtagLine,
    input.category,
    input.sourceName
  );
  const commentText = buildFirstCommentText(input.articleUrl, input.articleUrl);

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

  const photoRes = await metaGraphFetch(
    'publish_photo',
    `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(pageId)}/photos`,
    { method: 'POST', body: form },
    20_000,
    1
  );

  if (!photoRes.ok) {
    throw new Error(`Meta Graph API /photos HTTP ${photoRes.status}: ${await photoRes.text()}`);
  }

  const photoJson = (await photoRes.json()) as { id?: string; post_id?: string };
  const targetPostId = photoJson.post_id || photoJson.id;
  if (!targetPostId) {
    throw new Error('Meta Graph API no devolvió post_id al subir la foto');
  }

  // Paso 2: Publicar enlace a la web en el primer comentario con reintentos garantizados
  const commentRes = await postFacebookCommentWithRetry(targetPostId, commentText, {
    initialDelayMs: 2500,
    maxAttempts: 4,
  });

  return {
    published: true,
    postId: targetPostId,
    commentId: commentRes.commentId,
    commentPermissionDenied: commentRes.permissionDenied,
  };
}

export interface FacebookCarouselPublishInput {
  imagePaths: string[];
  caption: string;
  articleUrl: string;
  tags: string[];
  category?: string;
  zone?: string;
  sourceName?: string;
  dryRun: boolean;
}

/**
 * Consulta la última publicación de la Página de Facebook para evitar ráfagas o doble publicación entre workers.
 */
export async function hasRecentFacebookPost(
  minGapMinutes = 25
): Promise<{ recent: boolean; minutesAgo?: number }> {
  const pageId = process.env.FB_PAGE_ID?.trim();
  const pageToken = process.env.FB_PAGE_TOKEN?.trim();
  const graphVersion = resolveFbGraphVersion();
  if (!pageId || !pageToken) return { recent: false };

  try {
    const res = await metaGraphFetch(
      'check_recent_post',
      `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(pageId)}/posts?limit=1&fields=created_time`,
      { headers: metaAuthHeaders(pageToken) },
      5000,
      2
    );
    if (!res.ok) return { recent: false };
    const json = (await res.json()) as { data?: Array<{ created_time?: string }> };
    const latest = json.data?.[0]?.created_time;
    if (!latest) return { recent: false };
    const ms = new Date(latest).getTime();
    if (!Number.isFinite(ms)) return { recent: false };
    const minutesAgo = (Date.now() - ms) / 60000;
    return {
      recent: minutesAgo >= 0 && minutesAgo < minGapMinutes,
      minutesAgo: Number(minutesAgo.toFixed(1)),
    };
  } catch {
    return { recent: false };
  }
}

export interface LiveFacebookPostSummary {
  id?: string;
  created_time?: string;
  message?: string;
}

function stripSocialBoilerplate(text?: string): string {
  return String(text || '')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/#[A-Za-z0-9_ÁÉÍÓÚÜÑáéíóúüñ]+/g, ' ')
    .replace(/📌\s*Fuente:[^\n]*/gi, ' ')
    .replace(/🔗\s*Lee esta y más noticias[^\n]*/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Pure check matching a candidate article URL, headline, or caption fact tokens against live
 * recent Facebook Page posts within `windowHours` (default 36h) to prevent L1/L2 double-posts or same-event spam.
 */
export function isDuplicateAgainstLiveFacebookPosts(
  articleUrl: string,
  title: string,
  recentPosts: LiveFacebookPostSummary[],
  nowMs = Date.now(),
  windowHours = 36,
  caption?: string
): { duplicate: boolean; matchedPostId?: string; reason?: string } {
  const candUrl = articleUrl ? canonicalizeUrl(articleUrl) : '';
  const candTitle = String(title || '').trim();
  const cleanCaption = stripSocialBoilerplate(caption);
  const candGeoText = `${candTitle} ${cleanCaption}`.trim();
  const candFacts = candTitle || cleanCaption ? filterSpecificFactTokens(extractFactTokens(candTitle, cleanCaption)) : new Set<string>();
  const candSpecificTitleTokens = candTitle ? filterSpecificFactTokens(extractEventTokens(candTitle)) : new Set<string>();
  const windowMs = Math.max(1, windowHours) * 3600_000;

  for (const post of recentPosts) {
    if (!post?.message) continue;
    if (post.created_time) {
      const postMs = Date.parse(post.created_time);
      if (Number.isFinite(postMs) && nowMs - postMs > windowMs) continue;
    }

    const urlsInMsg = post.message.match(/https?:\/\/[^\s)\]]+/gi) || [];
    if (candUrl && urlsInMsg.some((u) => canonicalizeUrl(u) === candUrl)) {
      return { duplicate: true, matchedPostId: post.id, reason: 'duplicate-already-on-fb-url' };
    }

    const cleanPostMsg = stripSocialBoilerplate(post.message);
    if (hasConflictingLocationAnchor(candGeoText, cleanPostMsg)) {
      continue;
    }

    const msgHead = post.message
      .replace(/https?:\/\/[^\s]+/gi, ' ')
      .replace(/#[A-Za-z0-9_]+/g, ' ')
      .slice(0, 260)
      .trim();
    if (candTitle && msgHead) {
      const sim = computeEventSimilarity(candTitle, msgHead);
      if ((sim.intersection >= 4 && sim.overlap >= 0.55) || (sim.intersection >= 4 && sim.jaccard >= 0.45)) {
        const msgSpecificTokens = filterSpecificFactTokens(extractEventTokens(msgHead));
        let specificShared = 0;
        for (const tok of candSpecificTitleTokens) if (msgSpecificTokens.has(tok)) specificShared++;
        if (specificShared >= 2) {
          return { duplicate: true, matchedPostId: post.id, reason: 'duplicate-already-on-fb-event' };
        }
      }
    }

    if (candFacts.size > 0 && cleanPostMsg) {
      const postFacts = filterSpecificFactTokens(extractFactTokens('', cleanPostMsg));
      const minFacts = Math.min(candFacts.size, postFacts.size);
      if (minFacts > 0) {
        let shared = 0;
        for (const tok of candFacts) if (postFacts.has(tok)) shared++;
        if ((shared >= 5 && shared / minFacts >= 0.45) || (shared >= 7 && shared / minFacts >= 0.28)) {
          return { duplicate: true, matchedPostId: post.id, reason: 'duplicate-already-on-fb-event' };
        }
      }
    }
  }
  return { duplicate: false };
}

/**
 * Fetches recent posts AND native Reels from the Facebook Page Graph API
 * to catch duplicates published outside local state (e.g., L2 failover, manual posts,
 * or an ambiguous reel_finish that actually landed on /video_reels).
 */
export async function findDuplicateInRecentFacebookPosts(
  articleUrl: string,
  title: string,
  lookbackLimit = 10,
  caption?: string
): Promise<{ duplicate: boolean; matchedPostId?: string; reason?: string }> {
  const pageId = process.env.FB_PAGE_ID?.trim();
  const pageToken = process.env.FB_PAGE_TOKEN?.trim();
  const graphVersion = resolveFbGraphVersion();
  if (!pageId || !pageToken) return { duplicate: false };

  const clampedLimit = Math.max(1, Math.min(25, lookbackLimit));
  try {
    const [postsRes, reelsRes] = await Promise.all([
      metaGraphFetch(
        'check_recent_posts_dedup',
        `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(pageId)}/posts?limit=${clampedLimit}&fields=id,created_time,message`,
        { headers: metaAuthHeaders(pageToken) },
        6000,
        2
      ).catch(() => null),
      metaGraphFetch(
        'check_recent_reels_dedup',
        `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(pageId)}/video_reels?limit=${clampedLimit}&fields=id,created_time,description`,
        { headers: metaAuthHeaders(pageToken) },
        6000,
        2
      ).catch(() => null),
    ]);

    const combined: LiveFacebookPostSummary[] = [];
    const seenIds = new Set<string>();

    if (postsRes?.ok) {
      const json = (await postsRes.json()) as { data?: LiveFacebookPostSummary[] };
      for (const post of json.data || []) {
        const id = String(post?.id || '');
        if (id && seenIds.has(id)) continue;
        if (id) seenIds.add(id);
        combined.push(post);
      }
    }

    if (reelsRes?.ok) {
      const json = (await reelsRes.json()) as {
        data?: Array<{ id?: string; created_time?: string; description?: string }>;
      };
      for (const reel of json.data || []) {
        const id = String(reel?.id || '');
        if (id && seenIds.has(id)) continue;
        if (id) seenIds.add(id);
        combined.push({
          id: reel.id,
          created_time: reel.created_time,
          message: reel.description,
        });
      }
    }

    if (combined.length === 0) return { duplicate: false };
    return isDuplicateAgainstLiveFacebookPosts(articleUrl, title, combined, Date.now(), 36, caption);
  } catch {
    return { duplicate: false };
  }
}

/**
 * Publica un carrusel nativo de varias láminas (attached_media) en Facebook y deja el enlace en el primer comentario.
 */
export async function publishCarouselToFacebookPage(
  input: FacebookCarouselPublishInput
): Promise<FacebookPublishResult> {
  const pageId = process.env.FB_PAGE_ID?.trim();
  const pageToken = process.env.FB_PAGE_TOKEN?.trim();
  const graphVersion = resolveFbGraphVersion();

  const hashtagLine = buildSmartHashtags(input.tags, input.category, input.zone, input.caption);
  const fullCaption = composeSocialCaption(
    input.caption,
    input.articleUrl,
    hashtagLine,
    input.category,
    input.sourceName
  );
  const commentText = buildFirstCommentText(input.articleUrl, input.articleUrl);

  if (input.dryRun || !pageId || !pageToken) {
    return {
      published: false,
      dryRunPayload: {
        mode: input.dryRun ? 'dry-run-carousel' : 'skipped-missing-credentials',
        feedEndpoint: `https://graph.facebook.com/${graphVersion}/${pageId || '<FB_PAGE_ID>'}/feed`,
        imagePaths: input.imagePaths,
        caption: fullCaption,
        firstComment: commentText,
      },
    };
  }

  const validPaths = input.imagePaths.filter(Boolean).slice(0, 6);
  if (validPaths.length < 2) {
    return publishToFacebookPage({
      imagePath: validPaths[0] || '',
      caption: input.caption,
      articleUrl: input.articleUrl,
      tags: input.tags,
      category: input.category,
      zone: input.zone,
      sourceName: input.sourceName,
      dryRun: false,
    });
  }

  const mediaIds: string[] = [];
  for (let i = 0; i < validPaths.length; i++) {
    const imgPath = validPaths[i];
    const imgBytes = readFileSync(imgPath);
    const isJpeg = /\.jpe?g$/i.test(imgPath);
    const form = new FormData();
    form.append(
      'source',
      new Blob([imgBytes], { type: isJpeg ? 'image/jpeg' : 'image/png' }),
      isJpeg ? `cholofino-lamina-${i + 1}.jpg` : `cholofino-lamina-${i + 1}.png`
    );
    form.append('published', 'false');
    form.append('access_token', pageToken);

    const res = await metaGraphFetch(
      'carousel_upload_photo',
      `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(pageId)}/photos`,
      { method: 'POST', body: form },
      20_000,
      3
    );
    if (res.ok) {
      const json = (await res.json()) as { id?: string };
      if (json.id) mediaIds.push(json.id);
    } else {
      console.warn(`[Facebook Carrusel] Lámina ${i + 1} falló: HTTP ${res.status}`);
    }
  }

  if (mediaIds.length < 2) {
    return publishToFacebookPage({
      imagePath: validPaths[0],
      caption: input.caption,
      articleUrl: input.articleUrl,
      tags: input.tags,
      category: input.category,
      zone: input.zone,
      dryRun: false,
    });
  }

  const feedForm = new URLSearchParams();
  feedForm.set('message', fullCaption);
  mediaIds.forEach((id, idx) => {
    feedForm.set(`attached_media[${idx}]`, JSON.stringify({ media_fbid: id }));
  });
  feedForm.set('access_token', pageToken);

  const feedRes = await metaGraphFetch(
    'carousel_publish_feed',
    `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(pageId)}/feed`,
    { method: 'POST', body: feedForm },
    20_000,
    1
  );
  if (!feedRes.ok) {
    throw new Error(`Meta Graph API /feed carrusel HTTP ${feedRes.status}: ${await feedRes.text()}`);
  }

  const feedJson = (await feedRes.json()) as { id?: string };
  const targetPostId = feedJson.id;
  if (!targetPostId) {
    throw new Error('Meta Graph API /feed no devolvió post id del carrusel');
  }

  const commentRes = await postFacebookCommentWithRetry(targetPostId, commentText, {
    initialDelayMs: 3000,
    maxAttempts: 4,
  });

  return {
    published: true,
    postId: targetPostId,
    commentId: commentRes.commentId,
    commentPermissionDenied: commentRes.permissionDenied,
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
  sourceName?: string;
  /** false deja el enlace solo en el primer comentario. */
  linkInCaption?: boolean;
  dryRun: boolean;
}

export interface FacebookVideoPublishResult {
  published: boolean;
  videoId?: string;
  videoUrl?: string;
  hostedAssetUrl?: string;
  commentId?: string;
  commentPermissionDenied?: boolean;
  dryRunPayload?: Record<string, unknown>;
}

async function publishNativeFacebookReel(
  pageId: string,
  pageToken: string,
  graphVersion: string,
  videoBytes: Buffer,
  fullDescription: string
): Promise<{ videoId: string; videoUrl: string }> {
  const reelTraceId = createTraceId('reel');
  const startForm = new URLSearchParams();
  startForm.set('upload_phase', 'start');
  startForm.set('access_token', pageToken);

  let startRes: Response;
  try {
    startRes = await metaGraphFetch(
      'reel_start',
      `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(pageId)}/video_reels`,
      { method: 'POST', body: startForm },
      15_000,
      3,
      reelTraceId
    );
  } catch (err) {
    throw new ReelPublishError(`Meta /video_reels start error: ${(err as Error).message}`, {
      stage: 'start',
    });
  }
  if (!startRes.ok) {
    throw new ReelPublishError(
      `Meta /video_reels start HTTP ${startRes.status}: ${await startRes.text().catch(() => '')}`,
      { stage: 'start', httpStatus: startRes.status }
    );
  }

  const startJson = (await startRes.json()) as { video_id?: string; upload_url?: string };
  if (!startJson.video_id || !startJson.upload_url) {
    throw new ReelPublishError('Meta /video_reels start no devolvió video_id ni upload_url', {
      stage: 'start',
    });
  }

  let uploadRes: Response;
  try {
    uploadRes = await metaGraphFetch(
      'reel_upload',
      startJson.upload_url,
      {
        method: 'POST',
        headers: {
          Authorization: `OAuth ${pageToken}`,
          offset: '0',
          file_size: String(videoBytes.length),
          'Content-Type': 'application/octet-stream',
        },
        body: new Uint8Array(videoBytes),
      },
      45_000,
      2,
      reelTraceId
    );
  } catch (err) {
    throw new ReelPublishError(`Meta /video_reels upload error: ${(err as Error).message}`, {
      stage: 'upload',
      videoId: startJson.video_id,
    });
  }
  if (!uploadRes.ok) {
    throw new ReelPublishError(
      `Meta /video_reels upload HTTP ${uploadRes.status}: ${await uploadRes.text().catch(() => '')}`,
      { stage: 'upload', httpStatus: uploadRes.status, videoId: startJson.video_id }
    );
  }

  const finishForm = new URLSearchParams();
  finishForm.set('upload_phase', 'finish');
  finishForm.set('video_id', startJson.video_id);
  finishForm.set('video_state', 'PUBLISHED');
  finishForm.set('description', fullDescription);
  finishForm.set('access_token', pageToken);

  let finishRes: Response;
  try {
    finishRes = await metaGraphFetch(
      'reel_finish',
      `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(pageId)}/video_reels`,
      { method: 'POST', body: finishForm },
      20_000,
      1,
      reelTraceId
    );
  } catch (err) {
    throw new ReelPublishError(`Meta /video_reels finish error: ${(err as Error).message}`, {
      stage: 'finish',
      videoId: startJson.video_id,
    });
  }
  if (!finishRes.ok) {
    throw new ReelPublishError(
      `Meta /video_reels finish HTTP ${finishRes.status}: ${await finishRes.text().catch(() => '')}`,
      { stage: 'finish', httpStatus: finishRes.status, videoId: startJson.video_id }
    );
  }

  return {
    videoId: startJson.video_id,
    videoUrl: `https://www.facebook.com/reel/${encodeURIComponent(startJson.video_id)}/`,
  };
}

/**
 * Sube un video MP4 propio (9:16 con voz en off) a la Página de Facebook
 * vía Meta Graph API directo (Nivel 1A: Reel nativo /video_reels -> Nivel 1B: /videos)
 * o puente automático GitHub Releases + Zapier Webhook (`ZAPIER_VIDEO_WEBHOOK_URL`, Nivel 2).
 */
export async function publishVideoToFacebookPage(
  input: FacebookVideoPublishInput
): Promise<FacebookVideoPublishResult> {
  const pageId = process.env.FB_PAGE_ID?.trim();
  const pageToken = process.env.FB_PAGE_TOKEN?.trim();
  const zapierVideoWebhook = process.env.ZAPIER_VIDEO_WEBHOOK_URL?.trim();
  const graphVersion = resolveFbGraphVersion();

  const hashtagLine = buildSmartHashtags(
    input.tags,
    input.category,
    input.zone,
    `${input.title} ${input.description}`
  );

  const fullDescription = composeSocialCaption(
    input.description,
    input.articleUrl,
    hashtagLine,
    input.category,
    input.sourceName,
    input.linkInCaption
  );
  const commentText = buildFirstCommentText(input.title, input.articleUrl);

  if (input.dryRun) {
    return {
      published: false,
      dryRunPayload: {
        mode: 'dry-run',
        videoEndpoint: `https://graph.facebook.com/${graphVersion}/${pageId || '<FB_PAGE_ID>'}/video_reels`,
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
      let videoId: string | undefined;
      let videoUrl: string | undefined;

      // Nivel 1A: Reel nativo (/video_reels) para máximo alcance orgánico hacia no-seguidores
      try {
        const reelRes = await publishNativeFacebookReel(
          pageId,
          pageToken,
          graphVersion,
          videoBytes,
          fullDescription
        );
        videoId = reelRes.videoId;
        videoUrl = reelRes.videoUrl;
        console.log(`[Facebook Reel] Nivel 1A (/video_reels) publicado: ${videoUrl}`);
      } catch (reelErr) {
        const isAmbiguousFinish =
          reelErr instanceof ReelPublishError &&
          reelErr.stage === 'finish' &&
          !(reelErr.httpStatus !== undefined && reelErr.httpStatus >= 400 && reelErr.httpStatus < 500);
        if (isAmbiguousFinish) {
          const msg = `reel_finish_ambiguous_no_fallback: ${reelErr.message}`;
          console.warn(
            `[Facebook Reel] ${msg} (video_id=${reelErr.videoId ?? 'desconocido'}); NO se ejecuta fallback /videos para evitar duplicados.`
          );
          throw new Error(msg);
        }

        console.warn(
          `[Facebook Reel] Nivel 1A (/video_reels) falló (${(reelErr as Error).message}); cayendo a Nivel 1B (/videos)...`
        );

        const form = new FormData();
        form.append('source', new Blob([videoBytes], { type: 'video/mp4' }), 'cholofino-noticia.mp4');
        form.append('title', input.title.slice(0, 200));
        form.append('description', fullDescription);
        form.append('access_token', pageToken);

        const res = await metaGraphFetch(
          'publish_video_fallback',
          `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(pageId)}/videos`,
          { method: 'POST', body: form },
          45_000,
          1
        );

        if (!res.ok) {
          throw new Error(`Meta Graph API /videos HTTP ${res.status}: ${await res.text()}`);
        }

        const json = (await res.json()) as { id?: string };
        if (!json.id) {
          throw new Error('Meta Graph API no devolvió id al subir el video');
        }
        videoId = json.id;
        videoUrl = `https://www.facebook.com/${encodeURIComponent(pageId)}/videos/${encodeURIComponent(videoId)}/`;
      }

      // Meta procesa Reels nativos de forma asíncrona: esperar 12s antes del 1er intento de comentario
      const commentRes = await postFacebookCommentWithRetry(videoId, commentText, {
        initialDelayMs: 12000,
        maxAttempts: 4,
      });

      return {
        published: true,
        videoId,
        videoUrl,
        commentId: commentRes.commentId,
        commentPermissionDenied: commentRes.permissionDenied,
      };
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      if (!zapierVideoWebhook || errMsg.startsWith('reel_finish_ambiguous_no_fallback')) {
        throw err;
      }
      console.warn(
        `[Facebook Video] Nivel 1 (Meta Graph API) falló (${(err as Error).message}); escalando a Nivel 2 (Zapier Video Webhook)...`
      );
    }
  }

  if (zapierVideoWebhook) {
    // Primero el almacén propio: los archivos de GitHub dejan de ser públicos si el repositorio se vuelve privado.
    const hostedAssetUrl =
      (await uploadVideoToR2IfConfigured(input.videoPath)) ?? (await uploadVideoToGitHubRelease(input.videoPath));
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
 * Publica una tarjeta vertical 9:16 como Historia oficial en la Página de Facebook (Meta Graph API v24.0: 2 pasos).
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
  const graphVersion = resolveFbGraphVersion();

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

      const photoRes = await metaGraphFetch(
        'story_upload_photo',
        `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(pageId)}/photos`,
        { method: 'POST', body: uploadForm },
        20_000,
        3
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

      const storyRes = await metaGraphFetch(
        'story_publish',
        `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(pageId)}/photo_stories`,
        { method: 'POST', body: storyForm },
        20_000,
        1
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
