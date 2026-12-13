import type { APIRoute } from 'astro';
import { getCollection } from 'astro:content';

function escapeXml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function resolveAbsUrl(baseUrl: string, rawPath: string): string {
  const candidate =
    rawPath.startsWith('/images/fallbacks/') && rawPath.endsWith('.webp')
      ? rawPath.replace(/\.webp$/, '.jpg')
      : rawPath;
  if (candidate.startsWith('http')) return candidate;
  return `${baseUrl}${candidate.startsWith('/') ? candidate : `/${candidate}`}`;
}

export const GET: APIRoute = async ({ site }) => {
  const baseUrl = (site?.toString() || 'https://cholofino.com').replace(/\/$/, '');
  const entries = await getCollection('news');
  const videoArticles = entries
    .map((e) => e.data)
    .filter((a) => Boolean(a.nativeVideoUrl || a.facebookVideoUrl))
    .sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime());

  const urlNodes = videoArticles
    .map((n) => {
      const watchLoc = `${baseUrl}/videos/${n.slug}/`;
      const thumbLoc = resolveAbsUrl(baseUrl, n.coverImage);
      const cleanNative = n.nativeVideoUrl?.startsWith('https://') ? n.nativeVideoUrl : undefined;
      const cleanFb = n.facebookVideoUrl?.startsWith('https://') ? n.facebookVideoUrl : undefined;
      const mediaTag = cleanNative
        ? `<video:content_loc>${escapeXml(cleanNative)}</video:content_loc>`
        : cleanFb
          ? `<video:player_loc>${escapeXml(cleanFb)}</video:player_loc>`
          : '';
      if (!mediaTag) return '';
      return `  <url>
    <loc>${escapeXml(watchLoc)}</loc>
    <video:video>
      <video:thumbnail_loc>${escapeXml(thumbLoc)}</video:thumbnail_loc>
      <video:title>${escapeXml(n.title.slice(0, 100))}</video:title>
      <video:description>${escapeXml(n.summary.slice(0, 2048))}</video:description>
      ${mediaTag}
      <video:publication_date>${escapeXml(n.publishedAt)}</video:publication_date>
      <video:family_friendly>yes</video:family_friendly>
      <video:live>no</video:live>
    </video:video>
  </url>`;
    })
    .filter(Boolean)
    .join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:video="http://www.google.com/schemas/sitemap-video/1.1">
${urlNodes}
</urlset>`;

  return new Response(xml, {
    headers: { 'Content-Type': 'application/xml; charset=utf-8' },
  });
};
