import 'dotenv/config';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { ArticleFrontmatterSchema, CATEGORY_LABELS } from '@cholofino/shared';
import { resolveVisualsForArticle } from './media/visualResolver.js';
import { generateNewsVideo } from './media/videoGenerator.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../..');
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

  const firstParagraph = body.split(/\r?\n\r?\n/)[0] || fm.summary;
  const narration = `${fm.title}. ${fm.summary} ${firstParagraph} Información confirmada por ${fm.sourceName}. Esto fue Cholofino Noticias Cuenca. Lee la nota completa y verifica la fuente en el primer comentario.`;

  const visuals = await resolveVisualsForArticle({
    slug: fm.slug,
    category: fm.category,
    title: fm.title,
    sourceName: fm.sourceName,
    tags: fm.tags,
    webPublicDir: WEB_PUBLIC_DIR,
    repoRoot: REPO_ROOT,
  });

  const primary = fm.coverImage.startsWith('/images/')
    ? resolve(WEB_PUBLIC_DIR, fm.coverImage.slice(1))
    : visuals.primaryPhotoPath;

  console.log(`Generando video broadcast 9:16 para: ${fm.slug}`);
  const result = await generateNewsVideo({
    repoRoot: REPO_ROOT,
    webPublicDir: WEB_PUBLIC_DIR,
    slug: fm.slug,
    title: fm.title,
    hook: fm.summary,
    narration: narration.slice(0, 920),
    keyPoints,
    categoryLabel,
    zone: fm.zone,
    badge: fm.badge,
    sourceName: fm.sourceName,
    primaryPhotoPath: primary,
    secondaryPhotoPath: visuals.secondaryPhotoPath,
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
