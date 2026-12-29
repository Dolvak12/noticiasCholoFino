import type { APIRoute } from 'astro';
import { getCollection } from 'astro:content';
import { CategorySchema, getTagCounts, MIN_TAG_ARTICLES } from '@cholofino/shared';
import { historiasPublicadas } from '../lib/historias';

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
  const baseUrl = (site?.toString() || 'https://cholofino.com').replace(/\/$/, '');
  const entries = await getCollection('news');
  const sorted = entries
    .map((e) => e.data)
    .sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime());

  const staticPaths = [
    '/',
    '/cuenca-hoy/',
    '/guias/',
    '/guias/tranvia-cuenca/',
    '/guias/servicios-etapa-centrosur-cuenca/',
    '/guias/rutas-cuenca-guayaquil/',
    '/guias/telefonos-emergencia-cuenca/',
    '/guias/tramites-municipio-cuenca-azuay/',
    '/resumen-diario/',
    ...(historiasPublicadas(sorted).length > 0 ? ['/seguimiento/'] : []),
    '/promesas/',
    '/denuncias/',
    '/marca/',
    '/envivo/',
    '/videos/',
    '/sobre/',
    '/autor/antonio-alvarez/',
    '/autor/redaccion-cholofino/',
    '/contacto/',
    '/privacidad/',
    '/terminos/',
  ].concat(CategorySchema.options.map((c) => `/${c}/`));

  const tagCounts = getTagCounts(sorted);
  const qualifiedTagSlugs = Array.from(tagCounts.entries())
    .filter(([, count]) => count >= MIN_TAG_ARTICLES)
    .map(([slug]) => slug);

  const staticXml = staticPaths
    .map(
      (p) => `  <url>
    <loc>${escapeXml(`${baseUrl}${p}`)}</loc>
    <priority>${p === '/' ? '1.0' : p === '/cuenca-hoy/' ? '0.9' : p.startsWith('/guias/') ? '0.85' : '0.8'}</priority>
  </url>`
    )
    .join('\n');

  const tagXml = qualifiedTagSlugs
    .map(
      (tagSlug) => `  <url>
    <loc>${escapeXml(`${baseUrl}/tema/${tagSlug}/`)}</loc>
    <priority>0.6</priority>
  </url>`
    )
    .join('\n');

  const historias = historiasPublicadas(sorted);
  const historiasXml = historias
    .map(
      (h) => `  <url>
    <loc>${escapeXml(`${baseUrl}/seguimiento/${h.id}/`)}</loc>
    <lastmod>${escapeXml(h.ultima.publishedAt)}</lastmod>
    <priority>0.8</priority>
  </url>`
    )
    .join('\n');

  const newsXml = sorted
    .map((n) => {
      const lastmod = n.updatedAt || n.publishedAt;
      const imgUrl = resolveImageUrl(baseUrl, n.coverImage);
      return `  <url>
    <loc>${escapeXml(`${baseUrl}/noticias/${n.slug}/`)}</loc>
    <lastmod>${escapeXml(lastmod)}</lastmod>
    <priority>0.7</priority>
    <image:image>
      <image:loc>${escapeXml(imgUrl)}</image:loc>
      <image:title>${escapeXml(n.title)}</image:title>
    </image:image>
  </url>`;
    })
    .join('\n');

  const videoWatchXml = sorted
    .filter((n) => Boolean(n.nativeVideoUrl || n.facebookVideoUrl))
    .map((n) => {
      const lastmod = n.updatedAt || n.publishedAt;
      return `  <url>
    <loc>${escapeXml(`${baseUrl}/videos/${n.slug}/`)}</loc>
    <lastmod>${escapeXml(lastmod)}</lastmod>
    <priority>0.75</priority>
  </url>`;
    })
    .join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${staticXml}
${tagXml}
${historiasXml}
${videoWatchXml}
${newsXml}
</urlset>`;

  return new Response(xml, {
    headers: { 'Content-Type': 'application/xml; charset=utf-8' },
  });
};
