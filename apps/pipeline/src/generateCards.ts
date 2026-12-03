import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import {
  ArticleFrontmatterSchema,
  CATEGORY_LABELS,
  formatDateEc,
} from '@cholofino/shared';
import { EditorialCardGenerator } from './media/cardGenerator.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../..');
const NEWS_DIR = resolve(REPO_ROOT, 'apps/web/src/content/news');
const WEB_PUBLIC_DIR = resolve(REPO_ROOT, 'apps/web/public');

function parseFrontmatter(raw: string): Record<string, unknown> {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match?.[1]) throw new Error('Frontmatter YAML faltante');
  return YAML.parse(match[1]) as Record<string, unknown>;
}

async function main() {
  const generator = new EditorialCardGenerator(WEB_PUBLIC_DIR);
  const files = readdirSync(NEWS_DIR).filter((f) => f.endsWith('.md'));

  console.log(`Generando portadas editoriales para ${files.length} noticias...`);

  for (const file of files) {
    const raw = readFileSync(resolve(NEWS_DIR, file), 'utf-8');
    const fm = ArticleFrontmatterSchema.parse(parseFrontmatter(raw));

    const assets = await generator.generateArticleMedia({
      slug: fm.slug,
      title: fm.title,
      summary: fm.summary,
      category: fm.category,
      categoryLabel: CATEGORY_LABELS[fm.category],
      zone: fm.zone,
      sourceName: fm.sourceName,
      publishedLabel: formatDateEc(fm.publishedAt),
      preserveExistingCover: true,
    });

    console.log(`  OK -> ${assets.webCoverRelativePath} & ${assets.fbCardRelativePath}`);
  }

  console.log('Tarjetas generadas correctamente.');
}

main().catch((err) => {
  console.error('Error generando tarjetas:', err);
  process.exit(1);
});
