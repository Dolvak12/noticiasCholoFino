import type { APIRoute } from 'astro';
import { getCollection } from 'astro:content';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  isSuppressedByActiveOutbox,
  truncateCleanSentence,
  type OutboxFallbackEntry,
} from '@cholofino/shared';

const FALLBACK_CUTOFF_MS = Date.parse('2026-12-05T16:15:00Z');

function loadOutboxEntries(): OutboxFallbackEntry[] {
  const candidates = [
    resolve(process.cwd(), '../../data/outbox.json'),
    resolve(process.cwd(), 'data/outbox.json'),
  ];
  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue;
    try {
      const parsed = JSON.parse(readFileSync(candidate, 'utf-8'));
      if (Array.isArray(parsed)) return parsed as OutboxFallbackEntry[];
    } catch {
      return [];
    }
  }
  return [];
}

function safeCdata(str: string): string {
  return String(str || '').replace(/\]\]>/g, ']]]]><![CDATA[>');
}

function escapeXml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildRssHashtags(tags: string[], category: string, zone: string): string {
  const seen = new Set<string>();
  const out: string[] = [];
  const push = (raw: string) => {
    const clean = String(raw || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9]/g, '');
    if (clean.length < 2) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(`#${clean}`);
  };
  push(zone);
  push(category);
  for (const t of tags) push(t);
  push('Cuenca');
  push('Ecuador');
  push('CholofinoNoticias');
  return out.slice(0, 3).join(' ');
}

export const GET: APIRoute = async ({ site }) => {
  const baseUrl = (site?.toString() || 'https://cholofino-noticias.vercel.app').replace(/\/$/, '');
  const entries = await getCollection('news');
  const outboxEntries = loadOutboxEntries();
  const nowMs = Date.now();
  const pending = entries
    .map((e) => e.data)
    .filter((n) => {
      const ts = new Date(n.publishedAt).getTime();
      return (
        Number.isFinite(ts) &&
        ts >= FALLBACK_CUTOFF_MS &&
        !n.fbPublished &&
        !n.videoPublished &&
        !n.facebookVideoUrl &&
        !isSuppressedByActiveOutbox(n.slug, outboxEntries, nowMs)
      );
    })
    .sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime())
    .slice(0, 20);

  const itemsXml = pending
    .map((n) => {
      const url = `${baseUrl}/noticias/${n.slug}/`;
      const pubDate = new Date(n.publishedAt).toUTCString();
      let rawImg = n.fbCardImage || n.coverImage;
      if (rawImg.startsWith('/images/fallbacks/') && rawImg.endsWith('.webp')) {
        rawImg = rawImg.replace(/\.webp$/, '.jpg');
      } else if (rawImg.startsWith('/images/news/') && rawImg.endsWith('-fb.png')) {
        rawImg = rawImg.replace(/-fb\.png$/, '-fb.jpg');
      }
      const img = rawImg.startsWith('http') ? rawImg : `${baseUrl}${rawImg}`;
      const imgMime = img.toLowerCase().endsWith('.png')
        ? 'image/png'
        : img.toLowerCase().endsWith('.jpg') || img.toLowerCase().endsWith('.jpeg')
        ? 'image/jpeg'
        : 'image/webp';
      const claves =
        n.keyPoints && n.keyPoints.length > 0
          ? `\n\nEn 3 claves:\n${n.keyPoints.map((k) => `• ${k}`).join('\n')}`
          : '';
      const fullDesc = truncateCleanSentence(`${n.summary}${claves}`, 360);
      const hashtags = buildRssHashtags(n.tags || [], n.category, n.zone);
      const storyTag = n.storyCardImage
        ? `\n    <cholofino:story>${escapeXml(
            n.storyCardImage.startsWith('http') ? n.storyCardImage : `${baseUrl}${n.storyCardImage}`
          )}</cholofino:story>`
        : '';
      const extraCategories = Array.from(new Set([n.category, n.zone, ...(n.tags || []).slice(0, 4)]))
        .filter(Boolean)
        .map((c) => `<category>${escapeXml(c)}</category>`)
        .join('\n    ');
      return `  <item>
    <title><![CDATA[${safeCdata(n.title)}]]></title>
    <link>${escapeXml(url)}</link>
    <guid isPermaLink="true">${escapeXml(url)}</guid>
    <pubDate>${pubDate}</pubDate>
    <description><![CDATA[${safeCdata(fullDesc)}]]></description>
    ${extraCategories}
    <source url="${escapeXml(n.sourceUrl)}">${escapeXml(n.sourceName)}</source>
    <enclosure url="${escapeXml(img)}" length="0" type="${imgMime}" />
    <media:content url="${escapeXml(img)}" medium="image" type="${imgMime}" />
    <media:thumbnail url="${escapeXml(img)}" />${storyTag}
    <cholofino:hashtags>${escapeXml(hashtags)}</cholofino:hashtags>
  </item>`;
    })
    .join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:cholofino="https://cholofino-noticias.vercel.app/ns">
<channel>
  <title>Cholofino Noticias — Cola de Respaldo Social (Nivel 2)</title>
  <link>${escapeXml(baseUrl)}/</link>
  <description>Solo notas pendientes de publicación directa en Facebook (respaldo automático sin duplicados).</description>
  <language>es-ec</language>
  <lastBuildDate>${new Date().toUTCString()}</lastBuildDate>
  <atom:link href="${escapeXml(baseUrl)}/rss-fallback.xml" rel="self" type="application/rss+xml" />
${itemsXml}
</channel>
</rss>`;

  return new Response(xml, {
    headers: { 'Content-Type': 'application/xml; charset=utf-8' },
  });
};
