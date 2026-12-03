import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import YAML from 'yaml';
import {
  ArticleFrontmatterSchema,
  estimateReadingMinutes,
  type ArticleFrontmatter,
} from '@cholofino/shared';

export interface PublishWebInput {
  repoRoot: string;
  frontmatter: ArticleFrontmatter;
  paragraphs: string[];
  siteUrl: string;
}

export function writeArticleMarkdown(input: PublishWebInput): string {
  const validated = ArticleFrontmatterSchema.parse({
    ...input.frontmatter,
    readingMinutes: estimateReadingMinutes(input.paragraphs.join(' ')),
  });

  const newsDir = resolve(input.repoRoot, 'apps/web/src/content/news');
  if (!existsSync(newsDir)) mkdirSync(newsDir, { recursive: true });

  const yamlText = YAML.stringify(validated, { lineWidth: 0 }).trim();
  const body = input.paragraphs.join('\n\n').trim();
  const content = `---\n${yamlText}\n---\n\n${body}\n`;

  const filePath = resolve(newsDir, `${validated.slug}.md`);
  writeFileSync(filePath, content, 'utf-8');
  return filePath;
}

export async function pingIndexNow(siteUrl: string, articleUrl: string): Promise<void> {
  if (process.env.INDEXNOW_ENABLED !== 'true') return;
  const key = process.env.INDEXNOW_KEY;
  if (!key) return;

  try {
    const host = new URL(siteUrl).hostname;
    const res = await fetch('https://api.indexnow.org/indexnow', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        host,
        key,
        keyLocation: `${siteUrl.replace(/\/$/, '')}/${key}.txt`,
        urlList: [articleUrl],
      }),
    });
    if (!res.ok) {
      console.warn(`[IndexNow] Respuesta HTTP ${res.status}`);
    } else {
      console.log(`[IndexNow] Ping enviado para ${articleUrl}`);
    }
  } catch (err) {
    console.warn('[IndexNow] Error enviando ping:', err);
  }
}
