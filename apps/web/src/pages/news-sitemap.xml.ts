import type { APIRoute } from 'astro';
import { getCollection } from 'astro:content';

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function resolveImageUrl(baseUrl: string, coverImage: string): string {
  const candidate =
    coverImage.startsWith('/images/fallbacks/') && coverImage.endsWith('.webp')
      ? coverImage.replace(/\.webp$/, '.jpg')
      : coverImage;
  if (candidate.startsWith('http')) {
    return candidate;
  }
  return `${baseUrl}${candidate.startsWith('/') ? candidate : `/${candidate}`}`;
}

export const GET: APIRoute = async ({ site }) => {
  const baseUrl = (site?.toString() || 'https://cholofino-noticias.vercel.app').replace(/\/$/, '');
  const entries = await getCollection('news');
  const cutoff = Date.now() - 1000 * 60 * 60 * 48;

  const recent = entries
    .map((e) => e.data)
    .filter((n) => new Date(n.publishedAt).getTime() >= cutoff)
    .sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime())
    .slice(0, 100);

  const itemsXml = recent
    .map((n) => {
      const imgUrl = resolveImageUrl(baseUrl, n.coverImage);
      return `  <url>
    <loc>${escapeXml(`${baseUrl}/noticias/${n.slug}/`)}</loc>
    <news:news>
      <news:publication>
        <news:name>Cholofino Noticias</news:name>
        <news:language>es</news:language>
      </news:publication>
      <news:publication_date>${escapeXml(n.publishedAt)}</news:publication_date>
      <news:title>${escapeXml(n.title)}</news:title>
    </news:news>
    <image:image>
      <image:loc>${escapeXml(imgUrl)}</image:loc>
      <image:title>${escapeXml(n.title)}</image:title>
    </image:image>
  </url>`;
    })
    .join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:news="http://www.google.com/schemas/sitemap-news/0.9"
        xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${itemsXml}
</urlset>`;

  return new Response(xml, {
    headers: { 'Content-Type': 'application/xml; charset=utf-8' },
  });
};
