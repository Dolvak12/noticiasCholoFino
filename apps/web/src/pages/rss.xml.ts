import type { APIRoute } from 'astro';
import { getCollection } from 'astro:content';

export const GET: APIRoute = async ({ site }) => {
  const baseUrl = (site?.toString() || 'https://cholofino.netlify.app').replace(/\/$/, '');
  const entries = await getCollection('news');
  const sorted = entries
    .map((e) => e.data)
    .sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime())
    .slice(0, 50);

  const itemsXml = sorted
    .map((n) => {
      const url = `${baseUrl}/noticias/${n.slug}/`;
      const pubDate = new Date(n.publishedAt).toUTCString();
      const img = n.coverImage.startsWith('http') ? n.coverImage : `${baseUrl}${n.coverImage}`;
      return `  <item>
    <title><![CDATA[${n.title}]]></title>
    <link>${url}</link>
    <guid isPermaLink="true">${url}</guid>
    <pubDate>${pubDate}</pubDate>
    <description><![CDATA[${n.summary}]]></description>
    <category>${n.category}</category>
    <media:content url="${img}" medium="image" />
  </item>`;
    })
    .join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/" xmlns:atom="http://www.w3.org/2005/Atom">
<channel>
  <title>Cholofino Noticias</title>
  <link>${baseUrl}/</link>
  <description>Noticias verificadas de Cuenca, Azuay y Ecuador.</description>
  <language>es-ec</language>
  <lastBuildDate>${new Date().toUTCString()}</lastBuildDate>
  <atom:link href="${baseUrl}/rss.xml" rel="self" type="application/rss+xml" />
${itemsXml}
</channel>
</rss>`;

  return new Response(xml, {
    headers: { 'Content-Type': 'application/xml; charset=utf-8' },
  });
};
