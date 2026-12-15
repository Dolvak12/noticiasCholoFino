import { slugify } from './security/sanitize.js';

export const MIN_TAG_ARTICLES = 2;

/**
 * Counts how many distinct articles carry each normalized tag slug.
 * Deduplicates tags within each article so repeated variants count once per article.
 */
export function getTagCounts(
  articles: ReadonlyArray<{ tags?: readonly string[] }>
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const item of articles) {
    const seenInItem = new Set<string>();
    for (const rawTag of item.tags ?? []) {
      const slug = slugify(rawTag);
      if (!slug || seenInItem.has(slug)) continue;
      seenInItem.add(slug);
      counts.set(slug, (counts.get(slug) || 0) + 1);
    }
  }
  return counts;
}
