import dotenv from 'dotenv';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CATEGORY_LABELS,
  formatDateEc,
  slugify,
  type ArticleFrontmatter,
} from '@cholofino/shared';
import { OFFICIAL_SOURCES } from './config/sources.js';
import { ingestSource, type RawNewsItem } from './ingest/rssIngestor.js';
import { clusterRawItems, enrichCluster } from './ingest/enricher.js';
import { searchOpenNewsEcuador } from './ingest/googleNewsRadar.js';
import { createLLMProvider } from './ai/provider.js';
import { paraphraseArticle } from './ai/paraphraser.js';
import { buscarAntecedentes } from './editorial/redaccion.js';
import { enriquecerAntecedentesConObservatorio } from './editorial/civicContextBridge.js';
import { asegurarCoherencia } from './editorial/coherencia.js';
import { diaEnEcuador, evaluateFreshnessIso } from './ingest/freshnessGuard.js';
import { evaluateEditorialGuard } from './ai/guard.js';
import { enforcePipelinePublicationPolicy } from './editorial/gate.js';
import { EditorialCardGenerator } from './media/cardGenerator.js';
import { isSafeIncidentMapOnlyStory, resolveVisualsForArticle } from './media/visualResolver.js';
import { generateNewsVideo } from './media/videoGenerator.js';
import { pingIndexNow, writeArticleMarkdown } from './publish/webPublisher.js';
import { publishToFacebookPage, publishVideoToFacebookPage } from './publish/fbPublisher.js';
import { hashUrl, StateStore } from './store/stateStore.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../..');
dotenv.config({ path: resolve(REPO_ROOT, '.env') });
dotenv.config();
const WEB_PUBLIC_DIR = resolve(REPO_ROOT, 'apps/web/public');

function parseArgs(argv: string[]) {
  const qArg = argv.find((a) => a.startsWith('--query='));
  const positional = argv.find((a) => !a.startsWith('--'));
  return {
    query: (qArg ? qArg.split('=')[1] : positional || process.env.npm_config_query || '').trim(),
    dryRun: argv.includes('--dry-run') || process.env.npm_config_dry_run === 'true',
    withVideo: argv.includes('--with-video') || process.env.npm_config_with_video === 'true',
    skipFb: argv.includes('--skip-fb') || process.env.npm_config_skip_fb === 'true',
    provider: argv.find((a) => a.startsWith('--provider='))?.split('=')[1],
  };
}

function normalize(str: string): string {
  return str
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.query) {
    throw new Error('Uso: npm run pipeline:topic "--" --query="corte agua etapa" [--with-video]');
  }

  const terms = normalize(args.query)
    .split(/\s+/)
    .filter((w) => w.length >= 3);

  console.log(`=== Radar Rápido Cholofino: "${args.query}" ===`);
  const pool: RawNewsItem[] = [];
  for (const src of OFFICIAL_SOURCES) {
    try {
      const items = await ingestSource(src);
      for (const it of items) {
        const hay = normalize(`${it.title} ${it.rawSummary}`);
        if (terms.some((t) => hay.includes(t))) {
          pool.push(it);
        }
      }
    } catch {
      // Omitir fuente si falla temporalmente
    }
  }

  if (pool.length < 2) {
    const radarHits = await searchOpenNewsEcuador(`${args.query} Cuenca Ecuador`, 6);
    for (const hit of radarHits) {
      if (!pool.some((p) => p.link === hit.link)) {
        pool.push({
          sourceId: 'open-news-radar',
          sourceName: hit.sourceName,
          sourceType: 'verified-media',
          defaultCategory: 'actualidad',
          defaultZone: 'Cuenca',
          title: hit.title,
          link: hit.link,
          publishedAt: hit.publishedAt,
          rawSummary:
            hit.snippet ||
            `${hit.title}. Cobertura difundida por ${hit.sourceName} sobre ${args.query}.`,
          publisherLabel: hit.sourceName,
        });
      }
    }
  }

  if (pool.length === 0) {
    console.log('No se encontraron despachos recientes que coincidan con ese tema.');
    return;
  }

  const deHoy = pool.filter((p) => evaluateFreshnessIso(p.publishedAt).fresh);
  if (deHoy.length === 0) {
    console.log('Hay despachos de ese tema, pero ninguno es de hoy.');
    return;
  }

  const clusters = clusterRawItems(deHoy);
  const topCluster = clusters[0];
  console.log(
    `Coincidencias encontradas: ${pool.length} despachos (${topCluster.allSourceNames.join(' + ')})`
  );

  const llm = createLLMProvider(args.provider);
  const enrichment = await enrichCluster(topCluster, llm);
  const antecedentes = enriquecerAntecedentesConObservatorio(
    REPO_ROOT,
    {
      title: topCluster.primary.title,
      summary: topCluster.primary.rawSummary.slice(0, 600),
    },
    buscarAntecedentes(REPO_ROOT, {
      title: topCluster.primary.title,
      summary: topCluster.primary.rawSummary.slice(0, 600),
    })
  );
  const coherencia = await asegurarCoherencia(
    await paraphraseArticle(topCluster.primary, llm, enrichment, antecedentes),
    antecedentes,
    llm,
    async () => null
  );
  if (!coherencia.publicable) throw new Error(coherencia.motivos.join(' '));
  const rewritten = coherencia.article;
  const guard = evaluateEditorialGuard(topCluster.primary, rewritten);
  if (!guard.approved) {
    throw new Error(`Nota rechazada por compuerta editorial: ${guard.reason}`);
  }

  const slug = `${diaEnEcuador(topCluster.primary.publishedAt)}-${slugify(rewritten.title)}`.slice(0, 95);
  const siteUrl = (process.env.SITE_URL || 'https://cholofino.com').replace(/\/$/, '');

  const policy = await enforcePipelinePublicationPolicy({
    repoRoot: REPO_ROOT,
    slug,
    title: rewritten.title,
    summary: rewritten.summary,
    sourceName: enrichment.sourceNames.join(' / '),
    rawPayload: topCluster.primary,
    rewrittenPayload: rewritten,
    dryRun: args.dryRun,
  });
  if (!policy.allowed && !args.dryRun) {
    console.warn(`[Radar Rápido] Bloqueado por política editorial (${policy.reason}): ${slug}`);
    return;
  }

  if (args.dryRun) {
    console.log(`[DRY-RUN OK] ${slug}`);
    console.log(`Fuentes combinadas: ${enrichment.sourceNames.join(', ')}`);
    console.log(`Titular: ${rewritten.title}`);
    console.log(`Guion video: ${rewritten.videoScript?.narration}`);
    return;
  }

  const visuals = await resolveVisualsForArticle({
    slug,
    category: rewritten.category,
    zone: rewritten.zone,
    title: rewritten.title,
    summary: rewritten.summary,
    sourceName: topCluster.primary.sourceName,
    tags: rewritten.tags,
    officialImageUrl: enrichment.officialImageUrl,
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
    categoryLabel: CATEGORY_LABELS[rewritten.category],
    zone: rewritten.zone,
    sourceName: enrichment.sourceNames.join(' / '),
    publishedLabel: formatDateEc(topCluster.primary.publishedAt),
    sourcePhotoOverride: visuals.primaryPhotoPath,
    isTextPlateCover: visuals.primaryIsTextPlate,
    cardBackdropOverride: visuals.videoPrimaryPhotoPath,
  });

  const articleUrl = `${siteUrl}/noticias/${slug}/`;
  let fbVideoUrl: string | undefined;
  let fbPostId: string | undefined;

  if (args.withVideo && rewritten.videoScript) {
    const vid = await generateNewsVideo({
      repoRoot: REPO_ROOT,
      webPublicDir: WEB_PUBLIC_DIR,
      slug,
      title: rewritten.title,
      hook: rewritten.videoScript.hook,
      narration: rewritten.videoScript.narration,
      visualQueries: rewritten.videoScript.visualQueries,
      keyPoints: rewritten.keyPoints,
      factBox: rewritten.factBox,
      categoryLabel: CATEGORY_LABELS[rewritten.category],
      zone: rewritten.zone,
      badge: rewritten.badge,
      sourceName: enrichment.sourceNames.join(' / '),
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
    console.log(`[Video] Generado: ${vid.videoAbsolutePath}`);

    if (!args.skipFb) {
      const fbVid = await publishVideoToFacebookPage({
        videoPath: vid.videoAbsolutePath,
        title: rewritten.title,
        description: rewritten.fbCaption,
        articleUrl,
        tags: rewritten.tags,
        sourceName: enrichment.sourceNames.join(' / '),
        dryRun: false,
      });
      fbVideoUrl = fbVid.videoUrl;
      fbPostId = fbVid.videoId;
    }
  } else if (!args.skipFb) {
    const fbRes = await publishToFacebookPage({
      imagePath: media.fbCardAbsolutePath,
      caption: rewritten.fbCaption,
      articleUrl,
      tags: rewritten.tags,
      sourceName: enrichment.sourceNames.join(' / '),
      dryRun: false,
    });
    fbPostId = fbRes.postId;
  }

  const frontmatter: ArticleFrontmatter = {
    id: hashUrl(topCluster.primary.link),
    slug,
    title: rewritten.title,
    summary: rewritten.summary,
    keyPoints: rewritten.keyPoints,
    factBox: rewritten.factBox,
    citizenImpact: rewritten.citizenImpact,
    locationLabel: visuals.locationLabel,
    mapImage: visuals.mapImageRelativePath,
    additionalSources: enrichment.additionalSources.length
      ? enrichment.additionalSources
      : undefined,
    category: rewritten.category,
    zone: rewritten.zone,
    badge: rewritten.badge,
    publishedAt: topCluster.primary.publishedAt,
    author: 'Redacción Cholofino',
    sourceName: enrichment.sourceNames.join(' / '),
    sourceUrl: topCluster.primary.link,
    sourceType: topCluster.primary.sourceType,
    coverImage: media.webCoverRelativePath,
    coverImageSm: media.webCoverSmRelativePath,
    fbCardImage: media.fbCardRelativePath,
    imageCredit: visuals.imageCredit,
    facebookVideoUrl: fbVideoUrl,
    tags: rewritten.tags,
    featured: true,
    readingMinutes: 2,
  };

  const mdPath = writeArticleMarkdown({
    repoRoot: REPO_ROOT,
    frontmatter,
    paragraphs: rewritten.bodyParagraphs,
    sections: rewritten.sections,
    siteUrl,
  });

  const store = new StateStore(REPO_ROOT);
  store.recordPublished({
    urlHash: hashUrl(topCluster.primary.link),
    sourceUrl: topCluster.primary.link,
    slug,
    normalizedTitle: rewritten.title,
    publishedAt: topCluster.primary.publishedAt,
    fbPostId,
  });
  store.save();

  await pingIndexNow(siteUrl, articleUrl);
  console.log(`✅ Nota multi-fuente publicada: ${mdPath}`);
}

main().catch((err) => {
  console.error('Error en Radar Rápido:', err);
  process.exit(1);
});
