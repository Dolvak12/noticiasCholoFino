import type { APIRoute } from 'astro';
import { getCollection } from 'astro:content';
import { CategorySchema, getTagCounts, MIN_TAG_ARTICLES, slugify } from '@cholofino/shared';
import { CONTRATOS } from '../lib/contratos';
import { historiasPublicadas } from '../lib/historias';
import { fechaDeLaGuia, LOCAL_GUIDES } from '../lib/guides';
import { noticiasDelEnfoque } from '../lib/noticias';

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
    ...LOCAL_GUIDES.map((g) => g.href),
    '/resumen-diario/',
    ...(historiasPublicadas(sorted).length > 0 ? ['/seguimiento/'] : []),
    '/promesas/',
    ...(CONTRATOS?.contratos.length ? ['/contratos/', '/obras/'] : []),
    '/denuncias/',
    '/marca/',
    '/envivo/',
    '/videos/',
    '/sobre/',
    '/autor/redaccion-cholofino/',
    '/contacto/',
    '/privacidad/',
    '/terminos/',
  ].concat(CategorySchema.options.map((c) => `/${c}/`));

  const tagCounts = getTagCounts(sorted);
  const qualifiedTagSlugs = Array.from(tagCounts.entries())
    .filter(([, count]) => count >= MIN_TAG_ARTICLES)
    .map(([slug]) => slug);

  // Google usa <lastmod> solo si es verdad: aquí sale de la nota más nueva que muestra cada página.
  const delEnfoque = (await noticiasDelEnfoque()).map((e) => e.data);
  const masNueva = (notas: typeof delEnfoque): string | undefined =>
    notas.reduce<string | undefined>((max, n) => {
      const fecha = new Date(n.updatedAt || n.publishedAt).toISOString();
      return !max || fecha > max ? fecha : max;
    }, undefined);
  const lastmodDe = new Map<string, string | undefined>([
    ['/', masNueva(delEnfoque)],
    ['/cuenca-hoy/', masNueva(delEnfoque)],
    ...(CONTRATOS?.actualizado ? [['/obras/', `${CONTRATOS.actualizado}T12:00:00.000Z`] as [string, string]] : []),
    ...LOCAL_GUIDES.map((g) => [g.href, fechaDeLaGuia(delEnfoque, g.id)] as [string, string]),
    ...CategorySchema.options.map(
      (c) => [`/${c}/`, masNueva(delEnfoque.filter((n) => n.category === c))] as [string, string | undefined]
    ),
  ]);
  const lastmodXml = (fecha: string | undefined) => (fecha ? `\n    <lastmod>${escapeXml(fecha)}</lastmod>` : '');

  const lastmodDeTema = new Map<string, string>();
  for (const n of sorted) {
    const fecha = new Date(n.updatedAt || n.publishedAt).toISOString();
    for (const tema of n.tags) {
      const slug = slugify(tema);
      if (fecha > (lastmodDeTema.get(slug) ?? '')) lastmodDeTema.set(slug, fecha);
    }
  }

  const staticXml = staticPaths
    .map(
      (p) => `  <url>
    <loc>${escapeXml(`${baseUrl}${p}`)}</loc>${lastmodXml(lastmodDe.get(p))}
    <priority>${p === '/' ? '1.0' : p === '/cuenca-hoy/' ? '0.9' : p.startsWith('/guias/') ? '0.85' : '0.8'}</priority>
  </url>`
    )
    .join('\n');

  const tagXml = qualifiedTagSlugs
    .map(
      (tagSlug) => `  <url>
    <loc>${escapeXml(`${baseUrl}/tema/${tagSlug}/`)}</loc>${lastmodXml(lastmodDeTema.get(tagSlug))}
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
