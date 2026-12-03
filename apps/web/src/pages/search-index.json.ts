import type { APIRoute } from 'astro';
import { getCollection } from 'astro:content';
import { CATEGORY_LABELS, formatDateEc } from '@cholofino/shared';

export const GET: APIRoute = async () => {
  const allEntries = await getCollection('news');
  const sorted = allEntries
    .map((e) => e.data)
    .sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime());

  const payload = sorted.map((a) => ({
    slug: a.slug,
    title: a.title,
    summary: a.summary,
    category: a.category,
    categoryLabel: CATEGORY_LABELS[a.category],
    zone: a.zone,
    badge: a.badge,
    sourceName: a.sourceName,
    publishedAt: a.publishedAt,
    publishedLabel: formatDateEc(a.publishedAt),
    tags: a.tags,
    coverImageSm:
      a.coverImageSm ||
      (a.coverImage.endsWith('-cover.webp')
        ? a.coverImage.replace('-cover.webp', '-cover-sm.webp')
        : a.coverImage),
    keyPoints: a.keyPoints || [],
  }));

  return new Response(JSON.stringify(payload), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
    },
  });
};
