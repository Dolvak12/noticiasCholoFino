export interface PublishedIndexLike {
  publishedAt?: string;
  /** Hora real de publicación en Cholofino (prioritaria sobre la fecha de la fuente). */
  firstPublishedAt?: string;
  /** Entrada que solo registra una actualización anexada a otra nota: no cuenta para el tope. */
  isUpdate?: boolean;
  slug?: string;
}

export interface PublicationPolicyInput {
  title: string;
  summary?: string;
  indexEntries: PublishedIndexLike[];
  maxDailyArticles?: number;
  allowAutoCrimePublish?: boolean;
  forceDailyLimit?: boolean;
  now?: Date;
}

export interface PublicationPolicyResult {
  allowed: boolean;
  reason?: 'crime_review_required' | 'daily_limit_reached';
  publishedToday: number;
  maxDaily: number;
}

/**
 * Matches sensitive crime, fatal accident, judicial, and police hard-news stories
 * that must undergo human review and must not use automated synthetic AI images or portraits.
 */
export const CRIME_OR_POLICE_SENSITIVE_RE =
  /(aprehend|prision preventiva|sentenci|\brobo[s]?\b|\brobaron\b|asalt|femicid|violac|\barma[sd]?\b|\barmad[oa]s?\b|atropell|homicid|asesin|sicariat|fallec|muert|\bmueren?\b|\bmuri(?:o|eron)\b|cadaver|detenid|captur|allanamiento|secuestr|extorsion|narcotraf|herid|victima|choque fatal|siniestro|balacera|crimen|delito|policia detiene|fiscalia investiga)/i;

function normalizeEditorialText(value: string): string {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Returns true when an article's title or summary deals with crime, violence,
 * police detention, judicial prosecution, or fatal incidents.
 */
export function isCrimeOrPoliceNews(title: string, summary = ''): boolean {
  const combined = normalizeEditorialText(`${title} ${summary}`);
  return CRIME_OR_POLICE_SENSITIVE_RE.test(combined);
}

/**
 * Returns the calendar date (YYYY-MM-DD) in America/Guayaquil timezone.
 */
export const DEFAULT_CURATED_DAILY_ARTICLES = 14;
export const BREAKING_DAILY_OVERFLOW_MAX = 3;

export function getEcuadorDateKey(date: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Guayaquil',
  }).format(date);
}

export function getEcuadorHour(date: Date = new Date()): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Guayaquil',
    hour: '2-digit',
    hour12: false,
  }).formatToParts(date);
  return (Number.parseInt(parts.find((p) => p.type === 'hour')?.value || '', 10) || 0) % 24;
}

/**
 * Distributes `baseDailyMax` smoothly across daytime hours in Ecuador (06:00-23:00 ECT),
 * holds routine filler overnight (`-1` between 00:00 and 05:59 ECT unless enabled),
 * and grants breaking/critical Cuenca stories overflow capacity immediately.
 */
export function computeHourlyPacedDailyCap(input: {
  baseDailyMax: number;
  now?: Date;
  isBreakingOrCritical?: boolean;
  allowNightRoutine?: boolean;
  breakingOverflowMax?: number;
}): number {
  if (input.baseDailyMax <= 0) return 0;
  const overflow = Math.max(0, input.breakingOverflowMax ?? BREAKING_DAILY_OVERFLOW_MAX);
  const hourEc = getEcuadorHour(input.now ?? new Date());

  if (hourEc < 6) {
    if (input.isBreakingOrCritical) {
      return Math.min(input.baseDailyMax + overflow, Math.max(1, overflow));
    }
    if (!input.allowNightRoutine) {
      return -1;
    }
    return Math.min(input.baseDailyMax, 2);
  }

  if (input.isBreakingOrCritical) {
    return input.baseDailyMax + overflow;
  }

  const progress = Math.min(1, Math.max(0, (hourEc - 5) / 17));
  return Math.min(input.baseDailyMax, Math.max(2, Math.ceil(progress * input.baseDailyMax)));
}

/**
 * Counts how many articles in `published-index.json` belong to today's Ecuador date.
 */
export function countPublishedTodayInIndex(
  entries: PublishedIndexLike[],
  now: Date = new Date()
): number {
  const todayEc = getEcuadorDateKey(now);
  let count = 0;

  for (const entry of entries) {
    if (!entry || entry.isUpdate) continue;
    const rawDate = (entry.firstPublishedAt || entry.publishedAt)?.trim();
    if (rawDate) {
      const parsed = new Date(rawDate);
      if (!Number.isNaN(parsed.getTime())) {
        if (getEcuadorDateKey(parsed) === todayEc) {
          count += 1;
        }
        continue;
      }
    }
    if (entry.slug?.startsWith(`${todayEc}-`)) {
      count += 1;
    }
  }

  return count;
}

/**
 * Unified publication policy shared by all pipeline entrypoints and serverless cron handlers.
 */
export function evaluatePublicationPolicy(
  input: PublicationPolicyInput
): PublicationPolicyResult {
  const rawMax = input.maxDailyArticles;
  const maxDaily = rawMax === 0 ? 0 : Math.max(1, Number(rawMax ?? 14) || 14);
  const publishedToday = countPublishedTodayInIndex(input.indexEntries, input.now);

  if (!input.forceDailyLimit && maxDaily > 0 && publishedToday >= maxDaily) {
    return {
      allowed: false,
      reason: 'daily_limit_reached',
      publishedToday,
      maxDaily,
    };
  }

  if (!input.allowAutoCrimePublish && isCrimeOrPoliceNews(input.title, input.summary || '')) {
    return {
      allowed: false,
      reason: 'crime_review_required',
      publishedToday,
      maxDaily,
    };
  }

  return {
    allowed: true,
    publishedToday,
    maxDaily,
  };
}
