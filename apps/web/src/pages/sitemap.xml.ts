import type { APIRoute } from 'astro';
import { getCollection } from 'astro:content';
import { CategorySchema, slugify } from '@cholofino/shared';

export const GET: APIRoute = async ({ site }) => {
  const baseUrl = (site?.toString() || 'https://cholofino.netlify.app').replace(/\/$/, '');
  const entries = await getCollection('news');
  const sorted = entries
    .map((e) => e.data)
    .sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime());

  const staticPaths = [
    '/',
    '/buscar/',
    '/resumen-diario/',
    '/marca/',
    '/envivo/',
    '/videos/',
    '/sobre/',
    '/contacto/',
    '/privacidad/',
    '/terminos/',
  ].concat(CategorySchema.options.map((c) => `/${c}/`));

  const uniqueTagSlugs = Array.from(
    new Set(sorted.flatMap((n) => n.tags.map((t) => slugify(t)).filter(Boolean)))
  );

  const staticXml = staticPaths
    .map(
      (p) => `  <url>
    <loc>${baseUrl}${p}</loc>
    <priority>${p === '/' ? '1.0' : '0.8'}</priority>
  </url>`
    )
    .join('\n');

  const tagXml = uniqueTagSlugs
    .map(
      (tagSlug) => `  <url>
    <loc>${baseUrl}/tema/${tagSlug}/</loc>
    <priority>0.6</priority>
  </url>`
    )
    .join('\n');

  const newsXml = sorted
    .map((n) => {
      const lastmod = (n.updatedAt || n.publishedAt).split('T')[0];
      return `  <url>
    <loc>${baseUrl}/noticias/${n.slug}/</loc>
    <lastmod>${lastmod}</lastmod>
    <priority>0.7</priority>
  </url>`;
    })
    .join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${staticXml}
${tagXml}
${newsXml}
</urlset>`;

  return new Response(xml, {
    headers: { 'Content-Type': 'application/xml; charset=utf-8' },
  });
};
