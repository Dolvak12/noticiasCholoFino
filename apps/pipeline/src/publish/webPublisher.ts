import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import YAML from 'yaml';
import {
  ArticleFrontmatterSchema,
  estimateReadingMinutes,
  type ArticleFrontmatter,
} from '@cholofino/shared';

export interface ArticleSectionInput {
  heading: string;
  paragraphs: string[];
}

export interface PublishWebInput {
  repoRoot: string;
  frontmatter: ArticleFrontmatter;
  paragraphs: string[];
  sections?: ArticleSectionInput[];
  siteUrl: string;
}

function buildMarkdownBody(paragraphs: string[], sections?: ArticleSectionInput[]): string {
  if (!sections || sections.length === 0) {
    return paragraphs.join('\n\n').trim();
  }

  const lead = paragraphs[0]?.trim();
  const leadKey = lead ? lead.slice(0, 60).toLowerCase() : '';
  const blocks: string[] = [];

  if (lead) {
    blocks.push(lead);
  }

  for (const sec of sections) {
    const cleanHeading = sec.heading.replace(/^#+\s*/, '').trim();
    const filteredParas = sec.paragraphs
      .map((p) => p.trim())
      .filter((p) => p.length > 0 && (!leadKey || !p.toLowerCase().startsWith(leadKey)));
    if (cleanHeading && filteredParas.length > 0) {
      blocks.push(`## ${cleanHeading}`);
      blocks.push(...filteredParas);
    }
  }

  if (blocks.length <= 1) {
    return paragraphs.join('\n\n').trim();
  }

  return blocks.join('\n\n').trim();
}

export function writeArticleMarkdown(input: PublishWebInput): string {
  const body = buildMarkdownBody(input.paragraphs, input.sections);
  const validated = ArticleFrontmatterSchema.parse({
    ...input.frontmatter,
    readingMinutes: estimateReadingMinutes(body),
  });

  const newsDir = resolve(input.repoRoot, 'apps/web/src/content/news');
  if (!existsSync(newsDir)) mkdirSync(newsDir, { recursive: true });

  const yamlText = YAML.stringify(validated, { lineWidth: 0 }).trim();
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
