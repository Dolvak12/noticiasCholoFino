import 'dotenv/config';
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
import { hashUrl, StateStore } from './store/stateStore.js';
import { createLLMProvider } from './ai/provider.js';
import { paraphraseArticle } from './ai/paraphraser.js';
import { evaluateEditorialGuard, sendToQuarantine } from './ai/guard.js';
import { EditorialCardGenerator } from './media/cardGenerator.js';
import { pingIndexNow, writeArticleMarkdown } from './publish/webPublisher.js';
import { publishToFacebookPage } from './publish/fbPublisher.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../..');
const WEB_PUBLIC_DIR = resolve(REPO_ROOT, 'apps/web/public');

function parseCliArgs(argv: string[]) {
  const dryRun = argv.includes('--dry-run') || process.env.npm_config_dry_run === 'true';
  const skipFb = argv.includes('--skip-fb') || process.env.npm_config_skip_fb === 'true';
  const limitArg = argv.find((a) => a.startsWith('--limit='));
  const providerArg = argv.find((a) => a.startsWith('--provider='));

  const limitRaw = limitArg
    ? limitArg.split('=')[1]
    : process.env.npm_config_limit || process.env.MAX_ARTICLES_PER_RUN || '3';
  const limit = Math.max(1, Number.parseInt(limitRaw || '3', 10));

  const providerOverride = providerArg
    ? providerArg.split('=')[1]
    : process.env.npm_config_provider || undefined;
  return { dryRun, skipFb, limit, providerOverride };
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  const siteUrl = (process.env.SITE_URL || 'https://cholofino-noticias.vercel.app').replace(/\/$/, '');

  console.log('=== Cholofino Pipeline v6.0 ===');
  console.log(`Modo: ${args.dryRun ? 'DRY-RUN (sin escribir ni publicar)' : 'PRODUCCIÓN'}`);

  const store = new StateStore(REPO_ROOT);
  const llm = createLLMProvider(args.providerOverride);
  const mediaGen = new EditorialCardGenerator(WEB_PUBLIC_DIR);

  console.log(`LLM Provider activo: ${llm.name}`);

  // 1. Ingesta ética de fuentes oficiales
  const rawPool: RawNewsItem[] = [];
  for (const source of OFFICIAL_SOURCES) {
    try {
      const items = await ingestSource(source);
      console.log(`[Ingesta] ${source.id}: ${items.length} ítems`);
      rawPool.push(...items);
    } catch (err) {
      console.warn(`[Ingesta] Fuente omitida (${source.id}):`, (err as Error).message);
    }
  }

  // Ordenar por fecha más reciente primero
  rawPool.sort(
    (a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime()
  );

  let publishedCount = 0;
  let quarantinedCount = 0;
  let skippedDupCount = 0;

  for (const raw of rawPool) {
    if (publishedCount >= args.limit) break;

    const dup = store.isDuplicate(raw.link, raw.title);
    if (dup.duplicate) {
      skippedDupCount++;
      continue;
    }

    try {
      // 2. Redacción periodística estructurada y validada con Zod
      const rewritten = await paraphraseArticle(raw, llm);
      const baseSlug = slugify(rewritten.title);
      const datePrefix = raw.publishedAt.slice(0, 10);
      const slug = `${datePrefix}-${baseSlug}`.slice(0, 95);

      // 3. Compuerta de seguridad editorial (anti-slop, anti-thin, riesgo legal)
      const guard = evaluateEditorialGuard(raw, rewritten);
      if (!guard.approved) {
        quarantinedCount++;
        const qPath = sendToQuarantine(REPO_ROOT, slug, guard.reason || 'Rechazada', {
          raw,
          rewritten,
        });
        console.warn(`[Cuarentena] ${slug}: ${guard.reason} -> ${qPath}`);
        continue;
      }

      const categoryLabel = CATEGORY_LABELS[rewritten.category];
      const publishedLabel = formatDateEc(raw.publishedAt);

      if (args.dryRun) {
        const fbPreview = await publishToFacebookPage({
          imagePath: `apps/web/public/images/news/${slug}-fb.png`,
          caption: rewritten.fbCaption,
          articleUrl: `${siteUrl}/noticias/${slug}/`,
          tags: rewritten.tags,
          dryRun: true,
        });

        console.log(`\n[DRY-RUN OK] ${slug}`);
        console.log(`  Titular: ${rewritten.title}`);
        console.log(`  Zona/Cat: ${rewritten.zone} · ${categoryLabel}`);
        console.log(`  Claves: ${rewritten.keyPoints.join(' | ')}`);
        console.log(`  Fuente: ${raw.sourceName} (${raw.link})`);
        console.log(`  Payload FB:`, JSON.stringify(fbPreview.dryRunPayload, null, 2));
        publishedCount++;
        continue;
      }

      // 4. Generación de imágenes propias (Web 1200x675 + Mobile 600x338 + FB 1080x1350)
      const media = await mediaGen.generateArticleMedia({
        slug,
        title: rewritten.title,
        summary: rewritten.summary,
        category: rewritten.category,
        categoryLabel,
        zone: rewritten.zone,
        sourceName: raw.sourceName,
        publishedLabel,
      });

      // 5. Publicación estática en apps/web/src/content/news/
      const frontmatter: ArticleFrontmatter = {
        id: hashUrl(raw.link),
        slug,
        title: rewritten.title,
        summary: rewritten.summary,
        keyPoints: rewritten.keyPoints,
        category: rewritten.category,
        zone: rewritten.zone,
        badge: rewritten.badge,
        publishedAt: raw.publishedAt,
        author: 'Redacción Cholofino',
        sourceName: raw.sourceName,
        sourceUrl: raw.link,
        sourceType: raw.sourceType,
        coverImage: media.webCoverRelativePath,
        coverImageSm: media.webCoverSmRelativePath,
        fbCardImage: media.fbCardRelativePath,
        imageCredit: `Gráfica editorial Cholofino · Fuente: ${raw.sourceName}`,
        tags: rewritten.tags,
        featured: publishedCount === 0,
        readingMinutes: 2,
      };

      const mdPath = writeArticleMarkdown({
        repoRoot: REPO_ROOT,
        frontmatter,
        paragraphs: rewritten.bodyParagraphs,
        siteUrl,
      });

      const articleUrl = `${siteUrl}/noticias/${slug}/`;
      await pingIndexNow(siteUrl, articleUrl);

      // 6. Publicación oficial en Facebook Page (si hay credenciales y no se pidió --skip-fb)
      let fbPostId: string | undefined;
      if (!args.skipFb) {
        const fbRes = await publishToFacebookPage({
          imagePath: media.fbCardAbsolutePath,
          caption: rewritten.fbCaption,
          articleUrl,
          tags: rewritten.tags,
          dryRun: false,
        });
        fbPostId = fbRes.postId;
        if (fbRes.published) {
          console.log(`[Facebook] Publicado post ${fbRes.postId} (comentario ${fbRes.commentId ?? 'N/A'})`);
        } else {
          console.log('[Facebook] Credenciales no configuradas; publicación social omitida.');
        }
      }

      store.recordPublished({
        urlHash: hashUrl(raw.link),
        sourceUrl: raw.link,
        slug,
        normalizedTitle: rewritten.title,
        publishedAt: raw.publishedAt,
        fbPostId,
      });

      console.log(`[Web] Publicada nota: ${mdPath}`);
      publishedCount++;
    } catch (err) {
      console.error(`[Error procesando "${raw.title}"]:`, (err as Error).message);
    }
  }

  if (!args.dryRun && publishedCount > 0) {
    store.save();
  }

  store.logRun({
    dryRun: args.dryRun,
    provider: llm.name,
    rawCount: rawPool.length,
    publishedCount,
    quarantinedCount,
    skippedDupCount,
  });

  console.log(
    `\nResumen: publicadas=${publishedCount}, duplicadas=${skippedDupCount}, cuarentena=${quarantinedCount}`
  );
}

main().catch((err) => {
  console.error('Fallo fatal del pipeline:', err);
  process.exit(1);
});
