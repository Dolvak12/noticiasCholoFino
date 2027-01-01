import dotenv from 'dotenv';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CATEGORY_LABELS,
  formatDateEc,
  slugify,
  type ArticleFrontmatter,
} from '@cholofino/shared';
import { createLLMProvider } from './ai/provider.js';
import { paraphraseArticle } from './ai/paraphraser.js';
import { buscarAntecedentes } from './editorial/redaccion.js';
import { enriquecerAntecedentesConObservatorio } from './editorial/civicContextBridge.js';
import { asegurarCoherencia } from './editorial/coherencia.js';
import { diaEnEcuador } from './ingest/freshnessGuard.js';
import { evaluateEditorialGuard, isCuencaAzuayOrHighImpact } from './ai/guard.js';
import { enforcePipelinePublicationPolicy } from './editorial/gate.js';
import { fetchYoutubeTranscript } from './ingest/youtubeRadar.js';
import { EditorialCardGenerator } from './media/cardGenerator.js';
import { uploadVideoToR2IfConfigured } from './media/r2Storage.js';
import { isSafeIncidentMapOnlyStory, resolveVisualsForArticle } from './media/visualResolver.js';
import { generateArticleAudioMp3, generateNewsVideo } from './media/videoGenerator.js';
import { enqueueOutboxItem } from './publish/outbox.js';
import { writeArticleMarkdown } from './publish/webPublisher.js';
import { hashUrl, StateStore } from './store/stateStore.js';
import type { RawNewsItem } from './ingest/rssIngestor.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../..');
dotenv.config({ path: resolve(REPO_ROOT, '.env') });
dotenv.config();
const WEB_PUBLIC_DIR = resolve(REPO_ROOT, 'apps/web/public');

function parseArgs(argv: string[]) {
  const getVal = (prefix: string) =>
    argv.find((a) => a.startsWith(prefix))?.slice(prefix.length);
  return {
    url: getVal('--url=') || '',
    text: getVal('--text=') || '',
    source: getVal('--source=') || 'Azuay Informa / Redacción Digital',
    zone: (getVal('--zone=') || 'Cuenca') as 'Cuenca' | 'Azuay' | 'Ecuador',
    dryRun: argv.includes('--dry-run') || process.env.npm_config_dry_run === 'true',
    skipFb: argv.includes('--skip-fb') || process.env.npm_config_skip_fb === 'true',
    withVideo: argv.includes('--with-video') || process.env.npm_config_with_video === 'true',
    deferSocial:
      argv.includes('--defer-social') || process.env.DEFER_SOCIAL_PUBLISH === 'true',
  };
}

function extractMetaTag(html: string, key: string): string {
  const re1 = new RegExp(
    `<meta[^>]+(?:property|name)=["']${key}["'][^>]+content=["']([^"']+)["']`,
    'i'
  );
  const re2 = new RegExp(
    `<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${key}["']`,
    'i'
  );
  return (html.match(re1)?.[1] || html.match(re2)?.[1] || '').trim();
}

function extractYoutubeId(rawUrl: string): string | null {
  const m =
    rawUrl.match(/[?&]v=([a-zA-Z0-9_-]{11})/) ||
    rawUrl.match(/youtu\.be\/([a-zA-Z0-9_-]{11})/) ||
    rawUrl.match(/youtube\.com\/shorts\/([a-zA-Z0-9_-]{11})/);
  return m?.[1] || null;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const siteUrl = (process.env.SITE_URL || 'https://cholofino.com').replace(/\/$/, '');

  if (!args.url && !args.text) {
    console.error('Uso: npm run pipeline:reel -- --url="https://..." [--text="resumen o transcripcion"] [--source="Azuay Informa"] [--dry-run]');
    process.exit(1);
  }

  let title = '';
  let body = args.text.trim();
  const sourceUrl = args.url.trim() || `${siteUrl}/cuenca-hoy/`;

  const ytId = args.url ? extractYoutubeId(args.url) : null;
  if (ytId) {
    const tr = fetchYoutubeTranscript(ytId);
    if (tr.ok && tr.fullText) {
      body = [body, tr.fullText].filter(Boolean).join('\n\n');
    }
  }

  if (args.url) {
    try {
      const res = await fetch(args.url, {
        signal: AbortSignal.timeout(9000),
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; CholofinoNewsBot/6.0)',
          'Accept-Language': 'es-EC,es;q=0.9',
        },
      });
      if (res.ok) {
        const html = await res.text();
        title =
          extractMetaTag(html, 'og:title') ||
          html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1]?.trim() ||
          '';
        const desc =
          extractMetaTag(html, 'og:description') || extractMetaTag(html, 'description');
        if (desc) {
          body = [body, desc].filter(Boolean).join('\n\n');
        }
      }
    } catch (err) {
      console.warn('[Reel Ingest] No se pudo leer URL directa (usando --text):', (err as Error).message);
    }
  }

  if (!title) {
    title = body.split(/[.!?\n]/)[0]?.trim().slice(0, 110) || `Reporte ciudadano desde ${args.source}`;
  }

  const raw: RawNewsItem = {
    sourceId: 'manual-reel',
    sourceName: args.source,
    sourceType: 'verified-media',
    defaultCategory: 'actualidad',
    defaultZone: args.zone,
    title,
    link: sourceUrl,
    publishedAt: new Date().toISOString(),
    rawSummary: body.slice(0, 4500),
    publisherLabel: args.source,
  };

  const geo = isCuencaAzuayOrHighImpact(raw);
  if (!geo.accepted) {
    console.error(`[Reel Ingest] Descartado por filtro Cuenca/Ecuador: ${geo.reason}`);
    process.exit(1);
  }

  const llm = createLLMProvider();
  const antecedentes = enriquecerAntecedentesConObservatorio(
    REPO_ROOT,
    { title: raw.title, summary: raw.rawSummary.slice(0, 600) },
    buscarAntecedentes(REPO_ROOT, { title: raw.title, summary: raw.rawSummary.slice(0, 600) })
  );
  const borrador = await paraphraseArticle(raw, llm, {
    cluster: {
      primary: raw,
      related: [],
      allSourceNames: [args.source],
    },
    combinedSummary: body.slice(0, 3500),
    sourceNames: [args.source],
    additionalSources: [],
  }, antecedentes);
  const coherencia = await asegurarCoherencia(borrador, antecedentes, llm, async () => null);
  if (!coherencia.publicable) {
    console.error(`[Reel Ingest] ${coherencia.motivos.join(' ')}`);
    process.exit(1);
  }
  const rewritten = coherencia.article;

  const guard = evaluateEditorialGuard(raw, rewritten);
  if (!guard.approved) {
    console.error(`[Reel Ingest] Rechazado por guardia editorial: ${guard.reason}`);
    process.exit(1);
  }

  const slug = `${diaEnEcuador(raw.publishedAt)}-${slugify(rewritten.title)}`.slice(0, 95);
  const categoryLabel = CATEGORY_LABELS[rewritten.category];

  const policy = await enforcePipelinePublicationPolicy({
    repoRoot: REPO_ROOT,
    slug,
    title: rewritten.title,
    summary: rewritten.summary,
    sourceName: args.source,
    rawPayload: raw,
    rewrittenPayload: rewritten,
    dryRun: args.dryRun,
  });
  if (!policy.allowed && !args.dryRun) {
    console.warn(`[Reel Ingest] Bloqueado por política editorial (${policy.reason}): ${slug}`);
    return;
  }

  if (args.dryRun) {
    console.log('[Reel Ingest DRY-RUN OK]', {
      slug,
      title: rewritten.title,
      zone: rewritten.zone,
      source: args.source,
      keyPoints: rewritten.keyPoints,
    });
    return;
  }

  const visuals = await resolveVisualsForArticle({
    slug,
    category: rewritten.category,
    zone: rewritten.zone,
    title: rewritten.title,
    summary: rewritten.summary,
    sourceName: args.source,
    tags: rewritten.tags,
    visualQueries: rewritten.videoScript?.visualQueries,
    locationQuery: rewritten.locationQuery,
    webPublicDir: WEB_PUBLIC_DIR,
    repoRoot: REPO_ROOT,
  });

  const mediaGen = new EditorialCardGenerator(WEB_PUBLIC_DIR);
  const media = await mediaGen.generateArticleMedia({
    slug,
    title: rewritten.title,
    summary: rewritten.summary,
    category: rewritten.category,
    categoryLabel,
    zone: rewritten.zone,
    sourceName: args.source,
    publishedLabel: formatDateEc(raw.publishedAt),
    sourcePhotoOverride: visuals.primaryPhotoPath,
    isTextPlateCover: visuals.primaryIsTextPlate,
    cardBackdropOverride: visuals.videoPrimaryPhotoPath,
    keyPoints: rewritten.keyPoints,
    factBox: rewritten.factBox,
    carouselOutDir: resolve(REPO_ROOT, 'apps/pipeline/out/tmp-carousel'),
  });

  let generatedVideoPath: string | undefined;
  if (args.withVideo && rewritten.videoScript) {
    try {
      const videoRes = await generateNewsVideo({
        repoRoot: REPO_ROOT,
        webPublicDir: WEB_PUBLIC_DIR,
        slug,
        title: rewritten.title,
        hook: rewritten.videoScript.hook,
        narration: rewritten.videoScript.narration,
        keyPoints: rewritten.keyPoints,
        factBox: rewritten.factBox,
        categoryLabel,
        zone: rewritten.zone,
        badge: rewritten.badge,
        sourceName: args.source,
        primaryPhotoPath: visuals.videoPrimaryPhotoPath || media.webCoverAbsolutePath,
        secondaryPhotoPath: visuals.secondaryPhotoPath,
        tertiaryPhotoPath: visuals.tertiaryPhotoPath,
        extraPhotoPaths: visuals.extraPhotoPaths,
        featuredPerson: visuals.featuredPerson,
        ...(visuals.mapImageRelativePath
          ? { mapImagePath: resolve(WEB_PUBLIC_DIR, visuals.mapImageRelativePath.replace(/^\/+/, '')), mapAttribution: visuals.mapAttribution }
          : {}),
        locationLabel: visuals.locationLabel,
        allowThematicBroll: visuals.allowThematicBroll,
        safeIncidentMode: isSafeIncidentMapOnlyStory(
          rewritten.title,
          rewritten.category,
          rewritten.summary
        ),
        primaryIsTextPlate: visuals.primaryIsTextPlate,
      });
      generatedVideoPath = videoRes.videoAbsolutePath;
      console.log(`[Reel Ingest] Video generado MP4 (${videoRes.durationSeconds}s): ${generatedVideoPath}`);
    } catch (err) {
      console.warn('[Reel Ingest] Video omitido, se mantiene carrusel/foto:', (err as Error).message);
    }
  }

  let audioUrl: string | undefined;
  try {
    const audioRes = await generateArticleAudioMp3({
      repoRoot: REPO_ROOT,
      webPublicDir: WEB_PUBLIC_DIR,
      slug,
      title: rewritten.title,
      summary: rewritten.summary,
      bodyText: rewritten.bodyParagraphs.slice(0, 3).join(' '),
    });
    audioUrl = audioRes.audioRelativePath;
  } catch {
    // Opcional
  }

  const nativeVideoUrl = await uploadVideoToR2IfConfigured(generatedVideoPath);

  const frontmatter: ArticleFrontmatter = {
    id: hashUrl(`${sourceUrl}#${slug}`),
    slug,
    title: rewritten.title,
    summary: rewritten.summary,
    keyPoints: rewritten.keyPoints,
    factBox: rewritten.factBox,
    citizenImpact: rewritten.citizenImpact,
    locationLabel: visuals.locationLabel,
    mapImage: visuals.mapImageRelativePath,
    category: rewritten.category,
    zone: rewritten.zone,
    badge: rewritten.badge,
    publishedAt: raw.publishedAt,
    author: 'Redacción Cholofino',
    sourceName: args.source,
    sourceUrl,
    sourceType: 'verified-media',
    coverImage: media.webCoverRelativePath,
    coverImageSm: media.webCoverSmRelativePath,
    fbCardImage: media.fbCardRelativePath,
    storyCardImage: media.storyCardRelativePath,
    imageCredit: visuals.imageCredit,
    ...(nativeVideoUrl ? { nativeVideoUrl } : {}),
    audioUrl,
    tags: rewritten.tags,
    featured: false,
    readingMinutes: 2,
  };

  writeArticleMarkdown({
    repoRoot: REPO_ROOT,
    frontmatter,
    paragraphs: rewritten.bodyParagraphs,
    sections: rewritten.sections,
    siteUrl,
  });

  const store = new StateStore(REPO_ROOT);
  store.recordPublished({
    urlHash: hashUrl(`${sourceUrl}#${slug}`),
    sourceUrl,
    slug,
    normalizedTitle: rewritten.title,
    publishedAt: raw.publishedAt,
  });
  store.save();

  if (!args.skipFb) {
    const articleUrl = `${siteUrl}/noticias/${slug}/`;
    const outboxMode = generatedVideoPath
      ? 'video'
      : media.carouselAbsolutePaths?.length
        ? 'carousel'
        : 'photo';
    enqueueOutboxItem(REPO_ROOT, {
      slug,
      articleUrl,
      sourceUrl,
      mode: outboxMode,
      title: rewritten.title,
      caption: rewritten.fbCaption,
      tags: rewritten.tags,
      categoryLabel,
      zone: rewritten.zone,
      ...(generatedVideoPath ? { videoPath: generatedVideoPath } : {}),
      ...(media.carouselAbsolutePaths ? { carouselPaths: media.carouselAbsolutePaths } : {}),
      fbCardPath: media.fbCardAbsolutePath,
      storyCardPath: media.storyCardAbsolutePath,
      storyImageUrl: `${siteUrl}${media.storyCardRelativePath}`,
    });
  }

  console.log(`[Reel Ingest] Nota generada y encolada en Outbox: ${slug}`);
}

main().catch((err) => {
  console.error('[Reel Ingest] Error:', err);
  process.exit(1);
});
