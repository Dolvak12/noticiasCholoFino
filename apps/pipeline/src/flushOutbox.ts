import dotenv from 'dotenv';
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { alcanceDe, ArticleFrontmatterSchema, CATEGORY_LABELS } from '@cholofino/shared';
import { evaluateAdvertorialFilter } from './editorial/advertorialFilter.js';
import { tienePase } from './editorial/hechosDuros.js';
import { isStrictVideoOnlyCrimeStory } from './ingest/enricher.js';
import {
  buildFirstCommentText,
  findDuplicateInRecentFacebookPosts,
  hasRecentFacebookPost,
  postFacebookCommentWithRetry,
  publishCarouselToFacebookPage,
  publishPhotoStoryToFacebookPage,
  publishToFacebookPage,
  publishVideoToFacebookPage,
} from './publish/fbPublisher.js';
import { publishToTelegramChannel } from './publish/telegramPublisher.js';
import { adaptContentForPlatforms } from './publish/multichannelDistributor.js';
import { publishReelToInstagram, publishReelToTikTok } from './publish/igPublisher.js';
import { publishVideoToYoutubeShorts } from './publish/youtubeShortsPublisher.js';
import { pingIndexNow, pingWebSubHub } from './publish/webPublisher.js';
import { loadOutbox, saveOutbox, waitForLiveUrl200, type OutboxReceipt } from './publish/outbox.js';
import {
  countDispatchedFacebookTodayEc,
  countOverflowDispatchedFacebookTodayEc,
  countRegularDispatchedFacebookTodayEc,
  countStoriesPublishedTodayEc,
  countTelegramSentTodayEc,
  evaluateFacebookDailyCap,
  evaluateOutboxStaleness,
  findOutboxDuplicateEvent,
  getEcuadorHour,
  getMinutesSinceLastDispatchedOutbox,
  markOutboxDeferredReason,
  minutosDeEsperaPorVideos,
  resolveEffectiveFacebookGapMinutes,
  resolveOutboxVideoDispatchDecision,
  selectOutboxDispatchOrder,
  shouldPublishFacebookStory,
  shouldReserveLastFacebookSlot,
} from './publish/outboxPolicy.js';
import { respetarTurnoDelRespaldo } from './utils/turnoDelRespaldo.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../..');
dotenv.config({ path: resolve(REPO_ROOT, '.env') });
dotenv.config();

/**
 * Resuelve rutas guardadas en outbox.json tanto si provienen de Windows (C:\...\apps\...)
 * como de runners Linux (/app/apps/... o /builds/.../apps/...).
 */
export function resolveOutboxAssetPath(repoRoot: string, rawPath?: string): string {
  if (!rawPath) return '';
  if (existsSync(rawPath)) return rawPath;
  const normalized = rawPath.replace(/\\/g, '/');
  const match = normalized.match(/(apps\/.+)$/);
  return match?.[1] ? resolve(repoRoot, match[1]) : rawPath;
}

function resolveCanonicalUrl(rawUrl: string, siteUrl: string): string {
  if (!rawUrl) return rawUrl;
  return rawUrl.replace(/^https?:\/\/cholofino-noticias\.vercel\.app(?=\/|$)/i, siteUrl);
}

function resolveRemoteVideoUrlForItem(repoRoot: string, item: OutboxReceipt): string | undefined {
  if (item.nativeVideoUrl?.startsWith('https://')) return item.nativeVideoUrl;
  const mdPath = resolve(repoRoot, 'apps/web/src/content/news', `${item.slug}.md`);
  if (!existsSync(mdPath)) return undefined;
  try {
    const raw = readFileSync(mdPath, 'utf-8');
    const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    if (!m?.[1]) return undefined;
    const parsedFm = YAML.parse(m[1]) as { nativeVideoUrl?: unknown };
    if (typeof parsedFm?.nativeVideoUrl === 'string' && parsedFm.nativeVideoUrl.startsWith('https://')) {
      return parsedFm.nativeVideoUrl;
    }
  } catch {
    // ignorar si el markdown no es legible
  }
  return undefined;
}

function resolveSourceUrlForItem(repoRoot: string, item: OutboxReceipt): string | undefined {
  if (item.sourceUrl?.trim()) return item.sourceUrl.trim();
  const mdPath = resolve(repoRoot, 'apps/web/src/content/news', `${item.slug}.md`);
  if (!existsSync(mdPath)) return undefined;
  try {
    const raw = readFileSync(mdPath, 'utf-8');
    const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    if (!m?.[1]) return undefined;
    const parsedFm = YAML.parse(m[1]) as { sourceUrl?: unknown };
    if (typeof parsedFm?.sourceUrl === 'string' && parsedFm.sourceUrl.trim()) {
      return parsedFm.sourceUrl.trim();
    }
  } catch {
    // ignorar si el markdown no es legible
  }
  return undefined;
}

async function downloadRemoteVideoToTemp(url: string, slug: string): Promise<string | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(60000) });
    if (!res.ok) return null;
    const contentLen = Number(res.headers.get('content-length') || '0');
    if (contentLen > 120 * 1024 * 1024) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 16384 || buf.length > 120 * 1024 * 1024) return null;
    const tmpPath = resolve(tmpdir(), `cholofino-outbox-${slug.slice(0, 48)}-${Date.now()}.mp4`);
    writeFileSync(tmpPath, buf);
    return tmpPath;
  } catch {
    return null;
  }
}

function markArticleSocialMetadata(
  repoRoot: string,
  slug: string,
  patch: { fbPostId?: string; facebookVideoUrl?: string; videoPublished?: boolean; fbPublished?: boolean }
): void {
  const mdPath = resolve(repoRoot, 'apps/web/src/content/news', `${slug}.md`);
  if (!existsSync(mdPath)) return;
  try {
    const raw = readFileSync(mdPath, 'utf-8');
    const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
    if (!m?.[1]) return;
    const parsedFm = YAML.parse(m[1]) as Record<string, unknown>;
    const updated = {
      ...parsedFm,
      ...(patch.fbPublished !== undefined ? { fbPublished: patch.fbPublished } : {}),
      ...(patch.fbPostId ? { fbPostId: patch.fbPostId } : {}),
      ...(patch.facebookVideoUrl ? { facebookVideoUrl: patch.facebookVideoUrl } : {}),
      ...(patch.videoPublished !== undefined ? { videoPublished: patch.videoPublished } : {}),
    };
    const validated = ArticleFrontmatterSchema.parse(updated);
    const yamlText = YAML.stringify(validated, { lineWidth: 0 }).trim();
    writeFileSync(mdPath, `---\n${yamlText}\n---\n\n${m[2].trim()}\n`, 'utf-8');
  } catch (err) {
    console.warn(`[Outbox] No se pudo actualizar frontmatter de ${slug}:`, (err as Error).message);
  }
}

async function main() {
  const siteUrl = (process.env.SITE_URL || 'https://cholofino.com').replace(/\/$/, '');
  const force = process.argv.includes('--force') || process.env.npm_config_force === 'true';
  const minFbGapMinutes = Math.max(
    15,
    Number.parseInt(process.env.FB_MIN_POST_GAP_MINUTES || '120', 10) || 120
  );
  const fbMaxDailyRaw = process.env.FB_MAX_DAILY_POSTS?.trim();
  const fbMaxDaily =
    fbMaxDailyRaw === '0'
      ? 0
      : Math.max(1, Number.parseInt(fbMaxDailyRaw || '8', 10) || 8);
  const fbOverflowRaw = process.env.FB_BREAKING_OVERFLOW_MAX?.trim();
  const fbBreakingOverflowMax =
    fbOverflowRaw === '0'
      ? 0
      : Math.max(0, Number.parseInt(fbOverflowRaw || '4', 10) || 4);
  const breakingMinGapMinutes = Math.max(
    10,
    Number.parseInt(process.env.FB_BREAKING_MIN_GAP_MINUTES || '30', 10) || 30
  );
  const rawViolenceGap = Number.parseInt(process.env.FB_VIOLENCE_MIN_GAP_MINUTES || '', 10);
  const violenceMinGapMinutes = Math.max(0, Number.isFinite(rawViolenceGap) ? rawViolenceGap : 5);
  const storiesMaxRaw = process.env.FB_MAX_DAILY_STORIES?.trim();
  const fbMaxDailyStories =
    storiesMaxRaw === '0'
      ? 0
      : Math.max(0, Number.parseInt(storiesMaxRaw || '3', 10) || 3);
  const telegramMaxRaw = process.env.TELEGRAM_MAX_DAILY_POSTS?.trim();
  const telegramMaxDaily =
    telegramMaxRaw === '0'
      ? 0
      : Math.max(0, Number.parseInt(telegramMaxRaw || '15', 10) || 15);
  const items = loadOutbox(REPO_ROOT);

  const nowMs = Date.now();
  let changed = false;
  let publishedNewPostThisRun = false;

  for (const item of selectOutboxDispatchOrder(items, nowMs)) {
    if (item.status === 'done' || item.status === 'failed') continue;
    let itemMutated = false;
    const normalizedArticleUrl = resolveCanonicalUrl(item.articleUrl, siteUrl);
    if (normalizedArticleUrl !== item.articleUrl) {
      item.articleUrl = normalizedArticleUrl;
      itemMutated = true;
      changed = true;
    }
    const normalizedStoryUrl = resolveCanonicalUrl(item.storyImageUrl, siteUrl);
    if (normalizedStoryUrl !== item.storyImageUrl) {
      item.storyImageUrl = normalizedStoryUrl;
      itemMutated = true;
      changed = true;
    }
    const staleness = evaluateOutboxStaleness(item, nowMs);
    if (staleness.stale) {
      item.status = 'failed';
      item.lastError = staleness.reason || 'expired-stale';
      item.updatedAt = new Date().toISOString();
      itemMutated = true;
      changed = true;
      continue;
    }

    if (item.attempts >= 8) {
      item.status = 'failed';
      item.lastError = item.lastError || 'max-attempts-reached';
      item.updatedAt = new Date().toISOString();
      itemMutated = true;
      changed = true;
      continue;
    }

    try {
      // Fase 1: Si está pendiente de publicación inicial, verificar filtro editorial y HTTP 200 real en Vercel antes de tocar Facebook
      if (item.status === 'pending') {
        const editorialCheck = evaluateAdvertorialFilter({
          title: item.title,
          summary: item.caption,
          url: item.articleUrl,
          sourceName: item.sourceName,
        });
        // Una nota que entró en la cola antes de la regla tampoco sale a redes. En la web no se borra nada.
        const alcance = alcanceDe({ title: item.title, summary: item.caption, zone: item.zone, enlace: resolveSourceUrlForItem(REPO_ROOT, item) });
        if (alcance.alcance === 'fuera') {
          item.status = 'failed';
          item.lastError = 'fuera-del-enfoque';
          item.updatedAt = new Date().toISOString();
          changed = true;
          console.warn(`[Outbox Enfoque] ${item.slug} no va a redes: ${alcance.motivo}.`);
          continue;
        }
        if (editorialCheck.rejected) {
          item.status = 'failed';
          item.lastError = 'editorial-fluff-filtered';
          item.updatedAt = new Date().toISOString();
          changed = true;
          console.warn(
            `[Outbox Editorial Guard] Descartando ${item.slug} de FB (${editorialCheck.reasons.join(', ')}).`
          );
          continue;
        }

        const liveOk = await waitForLiveUrl200(item.articleUrl, 150);
        if (!liveOk) {
          if (markOutboxDeferredReason(item, 'waiting-vercel-200')) {
            changed = true;
          }
          console.warn(`[Outbox] ${item.slug} aún no responde HTTP 200 en producción; se reintentará luego.`);
          continue;
        }

        const dedupNowMs = Date.now();
        const candidateWithSource = {
          ...item,
          sourceUrl: resolveSourceUrlForItem(REPO_ROOT, item),
        };
        const itemsWithSource = items.map((existing) => {
          if (existing.slug === item.slug || existing.status === 'failed') return existing;
          if (!['done', 'posted_needs_comment', 'posted_needs_story'].includes(existing.status)) return existing;
          const refMs = Date.parse(existing.updatedAt || existing.createdAt || '');
          if (Number.isFinite(refMs) && dedupNowMs - refMs > 36 * 3600_000) return existing;
          return { ...existing, sourceUrl: resolveSourceUrlForItem(REPO_ROOT, existing) };
        });
        const outboxDup = findOutboxDuplicateEvent(candidateWithSource, itemsWithSource, {
          onlyDispatched: true,
          nowMs: dedupNowMs,
        });
        if (outboxDup.duplicate) {
          item.status = 'failed';
          item.lastError = `${outboxDup.reason || 'duplicate-outbox'}-${(outboxDup.matchedSlug || '').slice(0, 28)}`;
          item.updatedAt = new Date().toISOString();
          changed = true;
          console.warn(`[Outbox Dedup] Descartando ${item.slug}: duplica despacho reciente ${outboxDup.matchedSlug}.`);
          continue;
        }

        const resolvedVideoPath = resolveOutboxAssetPath(REPO_ROOT, item.videoPath);
        const resolvedFbCardPath = resolveOutboxAssetPath(REPO_ROOT, item.fbCardPath);
        const resolvedCarouselPaths = (item.carouselPaths || []).map((p) =>
          resolveOutboxAssetPath(REPO_ROOT, p)
        );

        // Canal de boletín en Telegram desacoplado del tope de Facebook (corre tras HTTP 200 real)
        if (!item.telegramSent) {
          const telegramToday = countTelegramSentTodayEc(items, Date.now());
          if (telegramMaxDaily === 0 || telegramToday < telegramMaxDaily) {
            const tgRes = await publishToTelegramChannel({
              title: item.title,
              summary: item.caption.split('\n')[0] || item.title,
              keyPoints: [],
              zone: item.zone,
              categoryLabel: item.categoryLabel || CATEGORY_LABELS.actualidad,
              articleUrl: item.articleUrl,
              imagePath: resolvedFbCardPath,
              dryRun: false,
            }).catch(() => ({ published: false as const }));
            if (tgRes.published) {
              item.telegramSent = true;
              item.telegramSentAt = new Date().toISOString();
              changed = true;
            }
          }
        }

        const strictViolenceCrime = isStrictVideoOnlyCrimeStory(item.title, item.caption);

        if (!force) {
          if (publishedNewPostThisRun) {
            console.log(
              `[Outbox] Ya se publicó una nota nueva en esta corrida; diferiendo ${item.slug} para mantener espaciado.`
            );
            continue;
          }
          if (fbMaxDaily > 0) {
            const nowMsForCap = Date.now();
            const regularDispatchedToday = countRegularDispatchedFacebookTodayEc(items, nowMsForCap);
            const overflowDispatchedToday = countOverflowDispatchedFacebookTodayEc(items, nowMsForCap);
            const totalDispatchedToday = countDispatchedFacebookTodayEc(items, nowMsForCap);
            const capEval = evaluateFacebookDailyCap({
              dispatchedToday: regularDispatchedToday,
              fbMaxDaily,
              breakingOverflowMax: fbBreakingOverflowMax,
              breakingOverflowEligible: item.breakingOverflowEligible,
              overflowDispatchedToday,
              pase: tienePase({ title: item.title, summary: item.caption, zone: item.zone }),
            });
            if (!capEval.allowed) {
              if (markOutboxDeferredReason(item, `fb-daily-cap-${totalDispatchedToday}/${capEval.effectiveMax}`)) {
                changed = true;
              }
              console.log(
                `[Outbox] Tope diario FB alcanzado (regulares=${regularDispatchedToday}/${fbMaxDaily}, emergencia=${overflowDispatchedToday}/${fbBreakingOverflowMax}); diferiendo ${item.slug}.`
              );
              continue;
            }
            if (capEval.isOverflow) {
              console.log(
                `[Outbox] Bypass controlado de última hora Cuenca/Azuay (${overflowDispatchedToday + 1}/${fbBreakingOverflowMax} extra, regulares=${regularDispatchedToday}/${fbMaxDaily}) para ${item.slug}.`
              );
            } else if (
              shouldReserveLastFacebookSlot({
                dispatchedToday: regularDispatchedToday,
                fbMaxDaily,
                hourEc: getEcuadorHour(nowMsForCap),
                isBreaking: item.isBreaking,
                priorityScore: item.priorityScore,
              })
            ) {
              if (markOutboxDeferredReason(item, `fb-reserved-breaking-slot-${regularDispatchedToday}/${fbMaxDaily}`)) {
                changed = true;
              }
              console.log(
                `[Outbox] Reservando último cupo FB (${regularDispatchedToday}/${fbMaxDaily}) antes de 18h ECT para alertas/virales; diferiendo ${item.slug}.`
              );
              continue;
            }
          }
          const esperaVideos = strictViolenceCrime ? 0 : minutosDeEsperaPorVideos(item, items);
          if (esperaVideos > 0) {
            if (markOutboxDeferredReason(item, `cooldown-local-videos-${esperaVideos}m`, { stablePrefix: 'cooldown-' })) {
              changed = true;
            }
            console.log(`[Outbox] Ya salieron varios videos seguidos; ${item.slug} espera ${esperaVideos} min más.`);
            continue;
          }
          const effectiveGapMinutes = resolveEffectiveFacebookGapMinutes({
            minFbGapMinutes,
            breakingMinGapMinutes,
            violenceMinGapMinutes,
            isBreaking: item.isBreaking,
            breakingOverflowEligible: item.breakingOverflowEligible,
            videoOnly: item.videoOnly,
            strictViolenceCrime,
            mode: item.mode === 'video' ? 'video' : 'photo',
          });
          const localGapMins = getMinutesSinceLastDispatchedOutbox(items, Date.now());
          if (localGapMins !== null && localGapMins >= 0 && localGapMins < effectiveGapMinutes) {
            if (markOutboxDeferredReason(item, `cooldown-local-${localGapMins}m`, { stablePrefix: 'cooldown-' })) {
              changed = true;
            }
            console.log(
              `[Outbox] Cooldown local FB activo (${localGapMins}m < ${effectiveGapMinutes}m); esperando próximo ciclo para ${item.slug}.`
            );
            continue;
          }
          const recentFb = await hasRecentFacebookPost(effectiveGapMinutes);
          if (recentFb.recent) {
            if (markOutboxDeferredReason(item, `cooldown-fb-${recentFb.minutesAgo}m`, { stablePrefix: 'cooldown-' })) {
              changed = true;
            }
            console.log(`[Outbox] Cooldown FB activo (${recentFb.minutesAgo}m); esperando próximo ciclo para ${item.slug}.`);
            continue;
          }
          const liveFbDup = await findDuplicateInRecentFacebookPosts(item.articleUrl, item.title, 10, item.caption);
          if (liveFbDup.duplicate) {
            item.status = 'failed';
            item.lastError = `${liveFbDup.reason || 'duplicate-already-on-fb'}-${liveFbDup.matchedPostId || ''}`;
            item.updatedAt = new Date().toISOString();
            changed = true;
            console.warn(`[Outbox Live FB Dedup] Omitiendo ${item.slug}: evento/enlace ya publicado en Página FB (${liveFbDup.matchedPostId || 'post'}).`);
            continue;
          }
        }

        item.attempts++;
        item.updatedAt = new Date().toISOString();
        itemMutated = true;
        changed = true;

        const remoteVideoUrl = resolveRemoteVideoUrlForItem(REPO_ROOT, item);
        const dispatchDecision = resolveOutboxVideoDispatchDecision({
          mode: item.mode,
          videoOnly: item.videoOnly,
          strictViolenceCrime,
          localVideoExists: Boolean(resolvedVideoPath && existsSync(resolvedVideoPath)),
          remoteVideoUrl,
        });

        if (dispatchDecision === 'block_photo_fallback') {
          item.lastError = 'video-missing-strict-no-photo-fallback';
          console.warn(
            `[Outbox Video-Only Guard] Bloqueado envío en foto para ${item.slug}: robo/asalto/violencia exige Video/Reel obligatorio.`
          );
          continue;
        }

        if (dispatchDecision === 'publish_local_video' || dispatchDecision === 'download_and_publish_video') {
          let videoPathForPublish = resolvedVideoPath;
          let tempDownloadedPath: string | null = null;
          if (dispatchDecision === 'download_and_publish_video' && remoteVideoUrl) {
            tempDownloadedPath = await downloadRemoteVideoToTemp(remoteVideoUrl, item.slug);
            if (!tempDownloadedPath) {
              if (item.videoOnly || strictViolenceCrime) {
                item.lastError = 'video-download-failed-no-photo-fallback';
                console.warn(
                  `[Outbox Video-Only Guard] No se pudo recuperar MP4 remoto para ${item.slug}; bloqueado fallback a foto.`
                );
                continue;
              }
            } else {
              videoPathForPublish = tempDownloadedPath;
            }
          }

          if (videoPathForPublish && existsSync(videoPathForPublish)) {
            let res: Awaited<ReturnType<typeof publishVideoToFacebookPage>>;
            try {
              res = await publishVideoToFacebookPage({
                videoPath: videoPathForPublish,
                title: item.title,
                description: item.caption,
                articleUrl: item.articleUrl,
                tags: item.tags,
                category: item.categoryLabel,
                zone: item.zone,
                sourceName: item.sourceName,
                dryRun: false,
              });
            } finally {
              if (tempDownloadedPath) {
                try {
                  unlinkSync(tempDownloadedPath);
                } catch {
                  // ignorar fallo al limpiar temporal
                }
              }
            }
            if (!res.published) {
              item.lastError = 'video-not-published';
              continue;
            }
            publishedNewPostThisRun = true;
            item.dispatchedAt = new Date().toISOString();
            item.postId = res.videoId;
            item.videoUrl = res.videoUrl;
            item.commentId = res.commentId;
            itemMutated = true;
            changed = true;
            markArticleSocialMetadata(REPO_ROOT, item.slug, {
              fbPostId: res.videoId,
              facebookVideoUrl: res.videoUrl,
              videoPublished: true,
            });
            // Distribución opt-in y fail-open a Instagram Reels, TikTok (URL pública HTTPS en R2) y YouTube Shorts (MP4 local)
            try {
              const todayEc = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Guayaquil' }).format(new Date());
              const pack = adaptContentForPlatforms({
                title: item.title,
                caption: item.caption,
                articleUrl: item.articleUrl,
                zone: item.zone,
                categoryLabel: item.categoryLabel,
                tags: item.tags,
                sourceName: item.sourceName,
              });

              if (remoteVideoUrl && remoteVideoUrl.startsWith('https://')) {
                const maxIg = Math.max(0, Number.parseInt(process.env.IG_MAX_DAILY_REELS || '4', 10) || 4);
                const maxTt = Math.max(0, Number.parseInt(process.env.TIKTOK_MAX_DAILY_REELS || '4', 10) || 4);
                const igToday = items.filter((x) => x.igPublishedAt && x.igPublishedAt.slice(0, 10) === todayEc).length;
                const ttToday = items.filter((x) => x.tiktokPublishedAt && x.tiktokPublishedAt.slice(0, 10) === todayEc).length;

                if (!item.igMediaId && igToday < maxIg) {
                  const igRes = await publishReelToInstagram({
                    videoUrl: remoteVideoUrl,
                    caption: pack.instagram.caption,
                  });
                  if (igRes.ok && igRes.mediaId) {
                    item.igMediaId = igRes.mediaId;
                    item.igPublishedAt = new Date().toISOString();
                    console.log(`[Instagram Reels] Publicado ${item.slug} -> ${igRes.mediaId}`);
                  } else if (!igRes.skipped) {
                    console.warn(`[Instagram Reels] No publicado (${igRes.reason || 'err'}).`);
                  }
                }

                if (!item.tiktokPublishId && ttToday < maxTt) {
                  const ttRes = await publishReelToTikTok({
                    videoUrl: remoteVideoUrl,
                    caption: pack.tiktok.caption,
                  });
                  if (ttRes.ok && ttRes.publishId) {
                    item.tiktokPublishId = ttRes.publishId;
                    item.tiktokPublishedAt = new Date().toISOString();
                    console.log(`[TikTok] Iniciado ${item.slug} -> ${ttRes.publishId}`);
                  } else if (!ttRes.skipped) {
                    console.warn(`[TikTok] No publicado (${ttRes.reason || 'err'}).`);
                  }
                }
              }

              const maxYt = Math.max(0, Number.parseInt(process.env.YT_SHORTS_MAX_DAILY || '4', 10) || 4);
              const ytToday = items.filter((x) => x.ytShortPublishedAt && x.ytShortPublishedAt.slice(0, 10) === todayEc).length;
              if (!item.ytShortVideoId && ytToday < maxYt && videoPathForPublish && existsSync(videoPathForPublish)) {
                const ytRes = await publishVideoToYoutubeShorts({
                  videoPath: videoPathForPublish,
                  title: pack.youtubeShorts.title,
                  description: pack.youtubeShorts.description,
                  tags: item.tags,
                });
                if (ytRes.ok && ytRes.videoId) {
                  item.ytShortVideoId = ytRes.videoId;
                  item.ytShortPublishedAt = new Date().toISOString();
                  console.log(`[YouTube Shorts] Publicado ${item.slug} -> ${ytRes.videoUrl}`);
                } else if (!ytRes.skipped) {
                  console.warn(`[YouTube Shorts] No publicado (${ytRes.reason || 'err'}).`);
                }
              }
            } catch (mcErr) {
              console.warn(
                '[Multicanal] Error no fatal en distribución IG/TikTok/YouTube Shorts:',
                mcErr instanceof Error ? mcErr.name : 'error'
              );
            }
            if (res.commentId) {
              item.status = 'posted_needs_story';
            } else if (!res.videoId) {
              item.commentId = 'external-webhook-no-post-id';
              item.status = 'posted_needs_story';
            } else if (res.commentPermissionDenied) {
              item.commentId = 'link-in-caption-fallback';
              item.status = 'posted_needs_story';
            } else {
              item.status = 'posted_needs_comment';
            }
            continue;
          }
          if (item.videoOnly || strictViolenceCrime) {
            item.lastError = 'video-missing-strict-no-photo-fallback';
            continue;
          }
        }

        if (item.videoOnly || strictViolenceCrime) {
          item.lastError = 'video-missing-strict-no-photo-fallback';
          continue;
        }

        {
          const validCarousel = resolvedCarouselPaths.filter((p) => existsSync(p));
          const enableCarousel = process.env.FB_ENABLE_CAROUSEL === 'true';
          const res =
            enableCarousel && item.mode === 'carousel' && validCarousel.length >= 2
              ? await publishCarouselToFacebookPage({
                  imagePaths: validCarousel,
                  caption: item.caption,
                  articleUrl: item.articleUrl,
                  tags: item.tags,
                  category: item.categoryLabel,
                  zone: item.zone,
                  sourceName: item.sourceName,
                  dryRun: false,
                })
              : await publishToFacebookPage({
                  imagePath: resolvedFbCardPath,
                  caption: item.caption,
                  articleUrl: item.articleUrl,
                  tags: item.tags,
                  category: item.categoryLabel,
                  zone: item.zone,
                  sourceName: item.sourceName,
                  dryRun: false,
                });

          if (!res.published) {
            item.lastError = 'post-not-published';
            continue;
          }
          if (item.mode === 'video') {
            item.mode = 'photo';
            delete item.videoPath;
          }
          publishedNewPostThisRun = true;
          item.dispatchedAt = new Date().toISOString();
          item.postId = res.postId;
          item.commentId = res.commentId;
          itemMutated = true;
          changed = true;
          markArticleSocialMetadata(REPO_ROOT, item.slug, {
            fbPublished: true,
            fbPostId: res.postId,
          });
          if (res.commentId) {
            item.status = 'posted_needs_story';
          } else if (!res.postId) {
            item.commentId = 'external-webhook-no-post-id';
            item.status = 'posted_needs_story';
          } else if (res.commentPermissionDenied) {
            item.commentId = 'link-in-caption-fallback';
            item.status = 'posted_needs_story';
          } else {
            item.status = 'posted_needs_comment';
          }
        }
      }

      // Fase 2: Garantizar 1er comentario si faltó en la primera pasada (y recuperar ítems zombi sin postId de webhooks externos)
      if (item.status === 'posted_needs_comment' && !item.postId) {
        item.dispatchedAt = item.dispatchedAt || item.createdAt;
        item.commentId = item.commentId || 'external-webhook-no-post-id';
        item.status = 'posted_needs_story';
        itemMutated = true;
        changed = true;
        console.warn(
          `[Outbox Recovery] Graduando ítem sin postId ${item.slug} fuera de posted_needs_comment para evitar bloqueo de cooldown.`
        );
      }
      if (item.status === 'posted_needs_comment' && item.postId && !item.commentId) {
        item.attempts++;
        item.updatedAt = new Date().toISOString();
        itemMutated = true;
        changed = true;
        if (
          item.lastError &&
          /#200|pages_read_user_content|pages_manage_engagement/i.test(item.lastError)
        ) {
          item.commentId = 'link-in-caption-fallback';
          item.status = 'posted_needs_story';
        } else {
          const commentText = buildFirstCommentText(
            item.mode === 'video' ? item.title : item.articleUrl,
            item.articleUrl
          );
          const cRes = await postFacebookCommentWithRetry(item.postId, commentText, {
            initialDelayMs: 4000,
            maxAttempts: 4,
          });
          if (cRes.ok) {
            item.commentId = cRes.commentId || 'confirmed';
            item.status = 'posted_needs_story';
          } else if (cRes.permissionDenied) {
            item.commentId = 'link-in-caption-fallback';
            item.status = 'posted_needs_story';
          } else {
            item.lastError = `comment-retry-failed: ${cRes.lastError}`;
            console.warn(
              `[Outbox] 1er comentario pendiente aún para ${item.slug}: ${item.lastError}`
            );
          }
        }
      }

      // Fase 3: Publicar Historia 9:16 (máx. 2-3/día para cuidar retención) y enviar pings SEO (IndexNow + WebSub)
      if (item.status === 'posted_needs_story') {
        item.attempts++;
        item.updatedAt = new Date().toISOString();
        itemMutated = true;
        changed = true;
        const storiesToday = countStoriesPublishedTodayEc(items, Date.now());
        const delEnfoque = alcanceDe({ title: item.title, summary: item.caption, zone: item.zone, enlace: resolveSourceUrlForItem(REPO_ROOT, item) }).alcance !== 'fuera';
        const allowStory =
          force ||
          (delEnfoque && shouldPublishFacebookStory({
            storiesToday,
            maxDailyStories: fbMaxDailyStories,
            isBreaking: item.isBreaking,
            breakingOverflowEligible: item.breakingOverflowEligible,
            priorityScore: item.priorityScore,
          }));
        if (!allowStory) {
          console.log(
            `[Outbox] Historia 9:16 omitida por tope/reserva diaria (${storiesToday}/${fbMaxDailyStories}) para ${item.slug}.`
          );
        } else {
          try {
            const delayRaw = process.env.STORY_DELAY_SECONDS;
            const storyDelay =
              delayRaw !== undefined
                ? Math.max(0, Number.parseInt(delayRaw, 10) || 0)
                : 180;
            const resolvedStoryCardPath = resolveOutboxAssetPath(REPO_ROOT, item.storyCardPath);
            if (storyDelay > 0 && resolvedStoryCardPath && existsSync(resolvedStoryCardPath)) {
              console.log(`[Outbox] Esperando ${storyDelay}s antes de Historia 9:16 (${item.slug})...`);
              await new Promise((r) => setTimeout(r, storyDelay * 1000));
            }
            if (resolvedStoryCardPath && existsSync(resolvedStoryCardPath)) {
              const storyRes = await publishPhotoStoryToFacebookPage({
                imagePath: resolvedStoryCardPath,
                storyImageUrl: item.storyImageUrl,
                title: item.title,
                articleUrl: item.articleUrl,
                dryRun: false,
              });
              if (storyRes.published) {
                item.storyId = storyRes.storyId;
              }
            }
          } catch (err) {
            console.warn(`[Outbox] Historia 9:16 omitida para ${item.slug}:`, (err as Error).message);
          }
        }

        await pingIndexNow(siteUrl, [item.articleUrl, `${siteUrl}/`]);
        await pingWebSubHub(siteUrl);

        item.status = item.commentId ? 'done' : 'posted_needs_comment';
        item.lastError = undefined;
        console.log(`[Outbox] Completado ${item.slug} -> status=${item.status}, post=${item.postId}, comment=${item.commentId}`);
      }
    } catch (err) {
      item.lastError = (err as Error).message;
      itemMutated = true;
      changed = true;
      console.warn(`[Outbox] Error procesando ${item.slug}:`, item.lastError);
    }

    if (itemMutated) {
      item.updatedAt = new Date().toISOString();
    }
  }

  if (changed) {
    saveOutbox(REPO_ROOT, items);
  }
}

const isDirectEntry =
  Boolean(process.argv[1]) && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isDirectEntry) {
  respetarTurnoDelRespaldo('Facebook');
  main().catch((err) => {
    console.error('[Outbox] Error fatal:', err);
    process.exit(1);
  });
}
