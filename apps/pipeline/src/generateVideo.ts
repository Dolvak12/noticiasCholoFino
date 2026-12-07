import dotenv from 'dotenv';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { ArticleFrontmatterSchema, CATEGORY_LABELS } from '@cholofino/shared';
import { isSafeIncidentMapOnlyStory, resolveVisualsForArticle } from './media/visualResolver.js';
import { generateNewsVideo } from './media/videoGenerator.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../..');
dotenv.config({ path: resolve(REPO_ROOT, '.env') });
dotenv.config();
const NEWS_DIR = resolve(REPO_ROOT, 'apps/web/src/content/news');
const WEB_PUBLIC_DIR = resolve(REPO_ROOT, 'apps/web/public');

function parseArgs(argv: string[]) {
  const slugArg = argv.find((a) => a.startsWith('--slug='));
  const voiceArg = argv.find((a) => a.startsWith('--voice='));
  return {
    slug: slugArg ? slugArg.split('=')[1] : process.env.npm_config_slug,
    voice: voiceArg ? voiceArg.split('=')[1] : process.env.npm_config_voice,
  };
}

function parseArticleMarkdown(raw: string) {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
  if (!match?.[1]) throw new Error('Frontmatter YAML faltante');
  const fm = ArticleFrontmatterSchema.parse(YAML.parse(match[1]));
  const body = (match[2] || '').trim();
  return { fm, body };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const files = readdirSync(NEWS_DIR)
    .filter((f) => f.endsWith('.md'))
    .map((f) => ({
      file: f,
      mtime: statSync(resolve(NEWS_DIR, f)).mtimeMs,
    }))
    .sort((a, b) => b.mtime - a.mtime);

  if (files.length === 0) {
    throw new Error('No hay noticias en apps/web/src/content/news');
  }

  const targetFile = args.slug
    ? files.find((f) => f.file === `${args.slug}.md` || f.file.includes(args.slug!))
    : files[0];

  if (!targetFile) {
    throw new Error(`No se encontró noticia para slug: ${args.slug}`);
  }

  const rawMd = readFileSync(resolve(NEWS_DIR, targetFile.file), 'utf-8');
  const { fm, body } = parseArticleMarkdown(rawMd);
  const categoryLabel = CATEGORY_LABELS[fm.category];
  const keyPoints = fm.keyPoints?.length ? fm.keyPoints : [fm.title, fm.summary];

  const bodyParagraphs = body
    .split(/\r?\n\r?\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  const p1 = bodyParagraphs[0] || fm.summary;
  const p2 = bodyParagraphs[1] || '';
  const summaryRedundant = p1.toLowerCase().includes(fm.summary.slice(0, 30).toLowerCase());
  const narrationParts = [
    fm.title.endsWith('.') ? fm.title : `${fm.title}.`,
    summaryRedundant ? '' : fm.summary,
    p1,
    p2,
    `Información confirmada por ${fm.sourceName}.`,
  ].filter(Boolean);
  const narration = narrationParts.join(' ').slice(0, 820);

  const visuals = await resolveVisualsForArticle({
    slug: fm.slug,
    category: fm.category,
    zone: fm.zone,
    title: fm.title,
    summary: fm.summary,
    sourceName: fm.sourceName,
    tags: fm.tags,
    locationQuery: fm.locationLabel,
    webPublicDir: WEB_PUBLIC_DIR,
    repoRoot: REPO_ROOT,
    dryRun: true,
  });

  const coverFromFm =
    fm.coverImage.startsWith('/images/') && !/Placa/i.test(fm.imageCredit || '')
      ? resolve(WEB_PUBLIC_DIR, fm.coverImage.slice(1))
      : '';
  const primary =
    coverFromFm && existsSync(coverFromFm)
      ? coverFromFm
      : visuals.videoPrimaryPhotoPath || visuals.primaryPhotoPath;

  console.log(`Generando video broadcast 9:16 para: ${fm.slug}`);
  const result = await generateNewsVideo({
    repoRoot: REPO_ROOT,
    webPublicDir: WEB_PUBLIC_DIR,
    slug: fm.slug,
    title: fm.title,
    hook: fm.summary,
    narration: narration.slice(0, 920),
    keyPoints,
    factBox: fm.factBox,
    categoryLabel,
    zone: fm.zone,
    badge: fm.badge,
    sourceName: fm.sourceName,
    primaryPhotoPath: primary,
    secondaryPhotoPath: visuals.secondaryPhotoPath,
    tertiaryPhotoPath: visuals.tertiaryPhotoPath,
    featuredPerson: visuals.featuredPerson,
    locationLabel: visuals.locationLabel || fm.locationLabel,
    allowThematicBroll: visuals.allowThematicBroll,
    safeIncidentMode: isSafeIncidentMapOnlyStory(fm.title, fm.category, fm.summary),
    primaryIsTextPlate: visuals.primaryIsTextPlate,
    voice: args.voice,
  });

  console.log(
    `✅ Video listo (${result.durationSeconds}s, voz=${result.voice}): ${result.videoAbsolutePath}`
  );
}

main().catch((err) => {
  console.error('Error generando video:', err);
  process.exit(1);
});
