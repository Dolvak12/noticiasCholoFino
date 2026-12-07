import dotenv from 'dotenv';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import {
  ArticleFrontmatterSchema,
  CATEGORY_LABELS,
  formatDateEc,
  type ArticleFrontmatter,
} from '@cholofino/shared';
import { politeFetch } from './ingest/fetcher.js';
import { extractArticleTextAndImage } from './ingest/enricher.js';
import { EditorialCardGenerator } from './media/cardGenerator.js';
import { resolveVisualsForArticle } from './media/visualResolver.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../..');
dotenv.config({ path: resolve(REPO_ROOT, '.env') });
dotenv.config();

const NEWS_DIR = resolve(REPO_ROOT, 'apps/web/src/content/news');
const WEB_PUBLIC_DIR = resolve(REPO_ROOT, 'apps/web/public');

interface ParsedArticleFile {
  file: string;
  fullPath: string;
  frontmatter: ArticleFrontmatter;
  body: string;
}

function md5File(path: string): string {
  return createHash('md5').update(readFileSync(path)).digest('hex');
}

function isOfficialDomain(urlStr: string): boolean {
  try {
    const host = new URL(urlStr).hostname.toLowerCase();
    return host.endsWith('.gob.ec') || host.endsWith('.net.ec');
  } catch {
    return false;
  }
}

function loadAllArticles(): ParsedArticleFile[] {
  const files = readdirSync(NEWS_DIR).filter((f) => f.endsWith('.md')).sort();
  const out: ParsedArticleFile[] = [];

  for (const file of files) {
    const fullPath = resolve(NEWS_DIR, file);
    const raw = readFileSync(fullPath, 'utf-8');
    const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
    if (!match?.[1]) continue;
    const fm = ArticleFrontmatterSchema.parse(YAML.parse(match[1]));
    out.push({
      file,
      fullPath,
      frontmatter: fm,
      body: (match[2] || '').trim(),
    });
  }
  return out;
}

function buildHashGroups(articles: ParsedArticleFile[]): Map<string, ParsedArticleFile[]> {
  const groups = new Map<string, ParsedArticleFile[]>();
  for (const item of articles) {
    const rel = item.frontmatter.coverImage;
    if (!rel.startsWith('/')) continue;
    const abs = resolve(WEB_PUBLIC_DIR, rel.slice(1));
    if (!existsSync(abs)) continue;
    const hash = md5File(abs);
    const arr = groups.get(hash) || [];
    arr.push(item);
    groups.set(hash, arr);
  }
  return groups;
}

async function resolveOfficialImage(sourceUrl: string): Promise<string | undefined> {
  if (!isOfficialDomain(sourceUrl)) return undefined;
  try {
    const res = await politeFetch(sourceUrl, 1);
    const extracted = extractArticleTextAndImage(res.body, sourceUrl);
    return extracted.imageUrl;
  } catch {
    return undefined;
  }
}

async function main() {
  const articles = loadAllArticles();
  const groups = buildHashGroups(articles);
  const usedHashes = new Set<string>(groups.keys());
  const cardGen = new EditorialCardGenerator(WEB_PUBLIC_DIR);

  const dupGroups = Array.from(groups.entries()).filter(([, list]) => list.length > 1);
  if (dupGroups.length === 0) {
    console.log('✅ No se encontraron portadas duplicadas.');
    return;
  }

  console.log(`Detectados ${dupGroups.length} grupos con portadas duplicadas. Regenerando...`);

  for (const [hash, group] of dupGroups) {
    const sorted = [...group].sort(
      (a, b) => Date.parse(a.frontmatter.publishedAt) - Date.parse(b.frontmatter.publishedAt)
    );
    const keeper = sorted[0];
    console.log(`\n[Grupo ${hash.slice(0, 8)}] Conservando: ${keeper.frontmatter.slug}`);

    for (const item of sorted.slice(1)) {
      const fm = item.frontmatter;
      const officialImageUrl = await resolveOfficialImage(fm.sourceUrl);
      const publishedLabel = formatDateEc(fm.publishedAt);
      const categoryLabel = CATEGORY_LABELS[fm.category];

      let visuals = await resolveVisualsForArticle({
        slug: fm.slug,
        category: fm.category,
        zone: fm.zone,
        title: fm.title,
        sourceName: fm.sourceName,
        tags: fm.tags,
        officialImageUrl,
        webPublicDir: WEB_PUBLIC_DIR,
        repoRoot: REPO_ROOT,
        dryRun: false,
      });

      let assets = await cardGen.generateArticleMedia({
        slug: fm.slug,
        title: fm.title,
        summary: fm.summary,
        category: fm.category,
        categoryLabel,
        zone: fm.zone,
        sourceName: fm.sourceName,
        publishedLabel,
        sourcePhotoOverride: visuals.primaryPhotoPath,
        isTextPlateCover: visuals.primaryIsTextPlate,
        cardBackdropOverride: visuals.videoPrimaryPhotoPath,
        preserveExistingCover: false,
      });

      let newHash = md5File(assets.webCoverAbsolutePath);

      if (usedHashes.has(newHash)) {
        console.warn(`  ! Colisión en primer intento (${newHash.slice(0, 8)}), reintentando con consultas ampliadas...`);
        visuals = await resolveVisualsForArticle({
          slug: fm.slug,
          category: fm.category,
          zone: fm.zone,
          title: fm.title,
          sourceName: fm.sourceName,
          tags: fm.tags,
          visualQueries: [fm.title, `${fm.zone} ecuador`, `${fm.category} news ecuador`],
          webPublicDir: WEB_PUBLIC_DIR,
          repoRoot: REPO_ROOT,
          dryRun: false,
        });

        assets = await cardGen.generateArticleMedia({
          slug: fm.slug,
          title: fm.title,
          summary: fm.summary,
          category: fm.category,
          categoryLabel,
          zone: fm.zone,
          sourceName: fm.sourceName,
          publishedLabel,
          sourcePhotoOverride: visuals.primaryPhotoPath,
          isTextPlateCover: visuals.primaryIsTextPlate,
          cardBackdropOverride: visuals.videoPrimaryPhotoPath,
          preserveExistingCover: false,
        });

        newHash = md5File(assets.webCoverAbsolutePath);
      }

      if (usedHashes.has(newHash)) {
        console.warn(`  ! Advertencia: ${fm.slug} todavía coincide con hash ${newHash.slice(0, 8)}`);
      } else {
        usedHashes.add(newHash);
      }

      const updatedFm: ArticleFrontmatter = ArticleFrontmatterSchema.parse({
        ...fm,
        coverImage: assets.webCoverRelativePath,
        coverImageSm: assets.webCoverSmRelativePath,
        fbCardImage: assets.fbCardRelativePath,
        storyCardImage: assets.storyCardRelativePath,
        imageCredit: visuals.imageCredit,
      });
      const yamlText = YAML.stringify(updatedFm, { lineWidth: 0 }).trim();
      writeFileSync(item.fullPath, `---\n${yamlText}\n---\n\n${item.body}\n`, 'utf-8');
      console.log(`  OK -> ${fm.slug} | MD5=${newHash.slice(0, 8)} | ${visuals.imageCredit}`);
    }
  }

  const finalArticles = loadAllArticles();
  const finalGroups = buildHashGroups(finalArticles);
  const remainingDupes = Array.from(finalGroups.entries()).filter(([, list]) => list.length > 1);
  console.log(
    `\nResultado final: ${finalArticles.length} noticias, grupos duplicados restantes=${remainingDupes.length}`
  );
  if (remainingDupes.length > 0) {
    for (const [h, list] of remainingDupes) {
      console.warn(` - MD5 ${h.slice(0, 8)}: ${list.map((i) => i.file).join(', ')}`);
    }
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('Error en dedupCovers:', err);
  process.exit(1);
});
