import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import YAML from 'yaml';
import {
  ArticleFrontmatterSchema,
  estimateReadingMinutes,
  type ArticleFrontmatter,
} from '@cholofino/shared';
import { normalizeArticleTags } from '../editorial/tagNormalizer.js';
import { dicenLoMismo } from '../editorial/redaccion.js';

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

export function buildMarkdownBody(paragraphs: string[], sections?: ArticleSectionInput[]): string {
  if (!sections || sections.length === 0) {
    return paragraphs.join('\n\n').trim();
  }

  const lead = paragraphs[0]?.trim();
  const leadKey = lead ? lead.slice(0, 60).toLowerCase() : '';
  const blocks: string[] = [];

  if (lead) {
    blocks.push(lead);
  }

  // Los párrafos 2 en adelante traen los datos principales: antes se perdían cuando había secciones.
  const enSecciones = sections.flatMap((s) => s.paragraphs);
  const vistos = lead ? [lead] : [];
  for (const p of paragraphs.slice(1).map((x) => x.trim()).filter(Boolean)) {
    if ([...vistos, ...enSecciones].some((otro) => dicenLoMismo(p, otro))) continue;
    vistos.push(p);
    blocks.push(p);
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

/** Quita los últimos tramos completos hasta que quepa: "A / B / C" queda en "A / B", nunca a media palabra. */
export function recortarPorTramos(texto: string, max: number, separador: string): string {
  const partes = texto.trim().split(separador);
  while (partes.length > 1 && partes.join(separador).length > max) partes.pop();
  const r = partes.join(separador);
  return r.length <= max ? r : r.slice(0, max).replace(/\s+\S*$/, '');
}

export function writeArticleMarkdown(input: PublishWebInput): string {
  const body = buildMarkdownBody(input.paragraphs, input.sections);
  const newsDir = resolve(input.repoRoot, 'apps/web/src/content/news');
  const validated = ArticleFrontmatterSchema.parse({
    ...input.frontmatter,
    // Un rótulo largo no puede botar la nota: el incendio de Mollobamba se perdió dos veces porque el crédito del
    // mapa (atribución + aviso + varias fuentes) pasaba de 160 letras. Las fuentes ya se listan al pie.
    sourceName: recortarPorTramos(input.frontmatter.sourceName, 120, ' / '),
    ...(input.frontmatter.imageCredit ? { imageCredit: recortarPorTramos(input.frontmatter.imageCredit, 160, ' · ') } : {}),
    ...(input.frontmatter.locationLabel ? { locationLabel: recortarPorTramos(input.frontmatter.locationLabel, 120, ', ') } : {}),
    tags: normalizeArticleTags(input.frontmatter.tags, {
      fallbackZone: input.frontmatter.zone,
      fallbackCategory: input.frontmatter.category,
      newsDir,
    }),
    readingMinutes: estimateReadingMinutes(body),
  });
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

const MAX_UPDATES_PER_ARTICLE = 6;

/**
 * Anexa un bloque "Actualización" a una nota ya publicada (mismo hecho, datos nuevos) en vez de
 * crear una nota duplicada. Marca `updatedAt` para que la web muestre "Actualizado".
 * Devuelve false si la nota no existe, ya tiene demasiadas actualizaciones o el texto ya estaba.
 */
export function appendArticleUpdate(input: {
  repoRoot: string;
  slug: string;
  updateText: string;
  sourceName: string;
  sourceUrl: string;
  at?: Date;
}): boolean {
  const mdPath = resolve(input.repoRoot, 'apps/web/src/content/news', `${input.slug}.md`);
  if (!existsSync(mdPath)) return false;
  const raw = readFileSync(mdPath, 'utf-8');
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
  if (!m?.[1]) return false;

  const body = (m[2] || '').trim();
  const updateCount = (body.match(/^## Actualización/gm) || []).length;
  const text = input.updateText.replace(/\s+/g, ' ').trim();
  if (!text || updateCount >= MAX_UPDATES_PER_ARTICLE) return false;
  if (body.toLowerCase().includes(text.slice(0, 80).toLowerCase())) return false;

  const at = input.at || new Date();
  const hhmm = new Intl.DateTimeFormat('es-EC', {
    timeZone: 'America/Guayaquil',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(at);

  const fm = YAML.parse(m[1]) as Record<string, unknown>;
  const validated = ArticleFrontmatterSchema.parse({ ...fm, updatedAt: at.toISOString() });
  const yamlText = YAML.stringify(validated, { lineWidth: 0 }).trim();
  const safeSource = input.sourceName.replace(/[[\]]/g, '');
  const block = `## Actualización · ${hhmm}\n\n${text} (Fuente: [${safeSource}](${input.sourceUrl}))`;
  writeFileSync(mdPath, `---\n${yamlText}\n---\n\n${body}\n\n${block}\n`, 'utf-8');
  return true;
}
