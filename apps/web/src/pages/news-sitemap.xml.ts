import type { APIRoute } from 'astro';
import { getCollection } from 'astro:content';

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export const GET: APIRoute = async ({ site }) => {
  const baseUrl = (site?.toString() || 'https://cholofino.netlify.app').replace(/\/$/, '');
  const entries = await getCollection('news');
  const cutoff = Date.now() - 1000 * 60 * 60 * 48;

  const recent = entries
    .map((e) => e.data)
    .filter((n) => new Date(n.publishedAt).getTime() >= cutoff)
    .sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime())
    .slice(0, 100);

  const itemsXml = recent
    .map(
      (n) => `  <url>
    <loc>${baseUrl}/noticias/${n.slug}/</loc>
    <news:news>
      <news:publication>
        <news:name>Cholofino</news:name>
        <news:language>es</news:language>
      </news:publication>
      <news:publication_date>${n.publishedAt}</news:publication_date>
      <news:title>${escapeXml(n.title)}</news:title>
    </news:news>
  </url>`
    )
    .join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:news="http://www.google.com/schemas/sitemap-news/0.9">
${itemsXml}
</urlset>`;

  return new Response(xml, {
    headers: { 'Content-Type': 'application/xml; charset=utf-8' },
  });
};
