export const GOOGLE_NEWS_WINDOW_HOURS = 48;

export interface GoogleNewsArticleCandidate {
  slug: string;
  title: string;
  publishedAt: string;
  coverImage: string;
  sourceType?: string;
  isOriginalInvestigation?: boolean;
  additionalSources?: Array<{ name: string; url: string }>;
}

/**
 * Determina si una nota es elegible para `<news:news>` en `news-sitemap.xml`.
 *
 * Política:
 * - NO elimina ninguna nota de la web, `sitemap.xml` ni `rss.xml`.
 * - En `news-sitemap.xml` se envían únicamente piezas con valor propio o primario:
 *   1) Investigaciones propias / `sourceType: 'original'`.
 *   2) Comunicados y boletines oficiales primarios (`sourceType: 'official' | 'bulletin'`).
 *   3) Síntesis multifuente verificada (`additionalSources.length >= 1`).
 * - Las reescrituras `verified-media` de una sola fuente quedan fuera de `news-sitemap.xml`
 *   para evitar que Google News clasifique el dominio como agregador derivado.
 */
export function isGoogleNewsSitemapEligible(article: GoogleNewsArticleCandidate): boolean {
  if (article.isOriginalInvestigation === true || article.sourceType === 'original') {
    return true;
  }
  if (article.sourceType === 'official' || article.sourceType === 'bulletin') {
    return true;
  }
  if (Array.isArray(article.additionalSources) && article.additionalSources.length >= 1) {
    return true;
  }
  return false;
}

export function filterGoogleNewsEntries<T extends GoogleNewsArticleCandidate>(
  articles: T[],
  nowMs: number = Date.now(),
  limit: number = 100
): T[] {
  const cutoff = nowMs - 1000 * 60 * 60 * GOOGLE_NEWS_WINDOW_HOURS;

  return articles
    .filter((article) => {
      const pubMs = new Date(article.publishedAt).getTime();
      if (!Number.isFinite(pubMs) || pubMs < cutoff) {
        return false;
      }
      return isGoogleNewsSitemapEligible(article);
    })
    .sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime())
    .slice(0, limit);
}
