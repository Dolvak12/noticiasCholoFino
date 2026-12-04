import type { APIRoute } from 'astro';
import { getCollection } from 'astro:content';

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

export const GET: APIRoute = async ({ site }) => {
  const baseUrl = (site?.toString() || 'https://cholofino-noticias.vercel.app').replace(/\/$/, '');
  const entries = await getCollection('news');
  const sorted = entries
    .map((e) => e.data)
    .sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime())
    .slice(0, 50);

  const itemsXml = sorted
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
      const fullDesc = `${n.summary}${claves}`;
      return `  <item>
    <title><![CDATA[${safeCdata(n.title)}]]></title>
    <link>${escapeXml(url)}</link>
    <guid isPermaLink="true">${escapeXml(url)}</guid>
    <pubDate>${pubDate}</pubDate>
    <description><![CDATA[${safeCdata(fullDesc)}]]></description>
    <category>${escapeXml(n.category)}</category>
    <source url="${escapeXml(n.sourceUrl)}">${escapeXml(n.sourceName)}</source>
    <enclosure url="${escapeXml(img)}" length="0" type="${imgMime}" />
    <media:content url="${escapeXml(img)}" medium="image" type="${imgMime}" />
    <media:thumbnail url="${escapeXml(img)}" />
  </item>`;
    })
    .join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/" xmlns:atom="http://www.w3.org/2005/Atom">
<channel>
  <title>Cholofino Noticias</title>
  <link>${escapeXml(baseUrl)}/</link>
  <description>Noticias verificadas de Cuenca, Azuay y Ecuador.</description>
  <language>es-ec</language>
  <lastBuildDate>${new Date().toUTCString()}</lastBuildDate>
  <atom:link href="${escapeXml(baseUrl)}/rss.xml" rel="self" type="application/rss+xml" />
${itemsXml}
</channel>
</rss>`;

  return new Response(xml, {
    headers: { 'Content-Type': 'application/xml; charset=utf-8' },
  });
};
