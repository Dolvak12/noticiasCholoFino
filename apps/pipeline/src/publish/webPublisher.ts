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

const DEFAULT_INDEXNOW_KEY = '4de76885df404c009951119532889243';

export async function pingIndexNow(siteUrl: string, urls: string | string[]): Promise<void> {
  if (process.env.INDEXNOW_ENABLED === 'false') return;
  const key = (process.env.INDEXNOW_KEY || DEFAULT_INDEXNOW_KEY).trim();
  if (!key) return;

  const base = siteUrl.replace(/\/$/, '');
  const list = Array.isArray(urls) ? urls : [urls];
  const urlList = Array.from(new Set(list.filter(Boolean)));
  if (urlList.length === 0) return;

  try {
    const host = new URL(base).hostname;
    const res = await fetch('https://api.indexnow.org/indexnow', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({
        host,
        key,
        keyLocation: `${base}/${key}.txt`,
        urlList,
      }),
    });
    if (!res.ok) {
      console.warn(`[IndexNow] Respuesta HTTP ${res.status}`);
    } else {
      console.log(`[IndexNow] Ping enviado para ${urlList.length} URL(s)`);
    }
  } catch (err) {
    console.warn('[IndexNow] Error enviando ping:', err);
  }
}

export async function pingWebSubHub(siteUrl: string): Promise<void> {
  if (process.env.WEBSUB_ENABLED === 'false') return;
  const base = siteUrl.replace(/\/$/, '');
  const feedUrl = `${base}/rss.xml`;

  try {
    const res = await fetch('https://pubsubhubbub.appspot.com/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal: AbortSignal.timeout(8000),
      body: `hub.mode=publish&hub.url=${encodeURIComponent(feedUrl)}`,
    });
    if (!res.ok) {
      console.warn(`[WebSub] Respuesta HTTP ${res.status} para ${feedUrl}`);
    } else {
      console.log(`[WebSub] Ping enviado a Google Hub (${res.status}) para ${feedUrl}`);
    }
  } catch (err) {
    console.warn('[WebSub] Error enviando ping:', err);
  }
}
