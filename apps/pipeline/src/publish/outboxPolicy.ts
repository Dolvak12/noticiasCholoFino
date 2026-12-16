import { canonicalizeUrl, computeEventSimilarity } from '../store/stateStore.js';

const TIME_SENSITIVE_ALERT_RE =
  /(cierre vial|cerrad[oa]|parcialmente habilitad[oa]|corte de agua|corte de luz|deslizamiento|derrumbe|inundacion|desbordamiento|alerta|lluvias)/i;

const OUTBOX_ALERT_MAX_AGE_MS = 8 * 60 * 60 * 1000;
const OUTBOX_GENERAL_MAX_AGE_MS = 12 * 60 * 60 * 1000;

function normalizeText(value: string): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function isTimeSensitiveAlertTitle(title: string): boolean {
  return TIME_SENSITIVE_ALERT_RE.test(normalizeText(title));
}

export function getOutboxMaxAgeMs(title: string): number {
  return isTimeSensitiveAlertTitle(title) ? OUTBOX_ALERT_MAX_AGE_MS : OUTBOX_GENERAL_MAX_AGE_MS;
}

export function isDeferralReason(reason?: string): boolean {
  if (!reason) return false;
  return (
    reason.startsWith('cooldown-fb-') ||
    reason.startsWith('cooldown-local-') ||
    reason.startsWith('fb-daily-cap-') ||
    reason.startsWith('fb-reserved-breaking-slot') ||
    reason === 'waiting-vercel-200'
  );
}

export function sortOutboxForDispatch<T extends { createdAt: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const msA = Date.parse(a.createdAt || '') || 0;
    const msB = Date.parse(b.createdAt || '') || 0;
    return msB - msA;
  });
}

const IN_FLIGHT_STATUSES = new Set(['posted_needs_comment', 'posted_needs_story']);
const DISPATCHED_STATUSES = new Set(['done', 'posted_needs_comment', 'posted_needs_story']);

/**
 * Prioritizes breaking alerts first, then higher editorial priority score, while preserving
 * 1:1 Video/Post alternation for routine queued items so no format starves in `outbox.json`.
 */
/**
 * Returns true if an outbox item belongs to a previous Ecuador calendar day and was created
 * before 19:00 ECT (so old daytime news expires automatically overnight instead of spilling over).
 */
export function isStaleFromPreviousEcuadorDay(createdAtIso: string, nowMs = Date.now()): boolean {
  const createdMs = Date.parse(createdAtIso || '');
  if (!Number.isFinite(createdMs)) return false;
  const itemDate = getEcuadorDateKey(createdMs);
  const todayDate = getEcuadorDateKey(nowMs);
  if (itemDate >= todayDate) return false;
  const [iy, im, id] = itemDate.split('-').map((n) => Number.parseInt(n, 10));
  const [ty, tm, td] = todayDate.split('-').map((n) => Number.parseInt(n, 10));
  const diffDays = Math.round(
    (Date.UTC(ty, tm - 1, td) - Date.UTC(iy, im - 1, id)) / (24 * 60 * 60 * 1000)
  );
  if (diffDays >= 2) return true;
  return getEcuadorHour(createdMs) < 19;
}

/**
 * Evaluates daily freshness for queued outbox items (previous-day pre-19h items and >8h alerts / >12h general expire).
 */
export function evaluateOutboxStaleness(
  item: {
    title: string;
    createdAt: string;
    isBreaking?: boolean;
    breakingOverflowEligible?: boolean;
  },
  nowMs = Date.now()
): { stale: boolean; reason?: string } {
  if (isStaleFromPreviousEcuadorDay(item.createdAt, nowMs)) {
    return { stale: true, reason: 'expired-stale-prev-day' };
  }
  const isAlert =
    isTimeSensitiveAlertTitle(item.title) ||
    Boolean(item.isBreaking) ||
    Boolean(item.breakingOverflowEligible);
  const maxAgeMs = isAlert ? OUTBOX_ALERT_MAX_AGE_MS : OUTBOX_GENERAL_MAX_AGE_MS;
  const ageMs = nowMs - Date.parse(item.createdAt || '');
  if (Number.isFinite(ageMs) && ageMs > maxAgeMs) {
    return { stale: true, reason: isAlert ? 'expired-stale-alert-8h' : 'expired-over-12h' };
  }
  return { stale: false };
}

/**
 * Computes effective outbox dispatch priority combining editorial score, recency bonus (<2h: +4, <4h: +2, >=8h: -4),
 * and local hard-news vs. soft-culture editorial weight when `categoryLabel` is supplied.
 */
export function computeEffectiveOutboxPriority(
  item: {
    createdAt: string;
    priorityScore?: number;
    categoryLabel?: string;
    zone?: string;
    isBreaking?: boolean;
    breakingOverflowEligible?: boolean;
  },
  nowMs = Date.now()
): number {
  const base = item.priorityScore ?? 0;
  const createdMs = Date.parse(item.createdAt || '');
  const ageHours = Number.isFinite(createdMs) ? Math.max(0, (nowMs - createdMs) / 3600_000) : 999;
  const freshnessBonus = ageHours < 2 ? 4 : ageHours < 4 ? 2 : ageHours < 8 ? 0 : -4;
  const catNorm = normalizeText(item.categoryLabel || '');
  const zoneNorm = normalizeText(item.zone || '');
  const isLocalAzuay = zoneNorm === 'cuenca' || zoneNorm === 'azuay';
  const isHardCategory =
    catNorm === 'sucesos' ||
    catNorm === 'actualidad' ||
    catNorm === 'politica' ||
    catNorm === 'economia' ||
    catNorm === 'servicios';
  const isSoftCategory = catNorm === 'cultura' || catNorm === 'deportes';
  const editorialBoost =
    catNorm === 'sucesos' || (isHardCategory && isLocalAzuay)
      ? 2
      : isSoftCategory && !item.isBreaking && !item.breakingOverflowEligible
        ? -3
        : 0;
  return base + freshnessBonus + editorialBoost;
}

export function selectOutboxDispatchOrder<
  T extends {
    createdAt: string;
    updatedAt?: string;
    status?: string;
    mode?: string;
    priorityScore?: number;
    categoryLabel?: string;
    zone?: string;
    isBreaking?: boolean;
    breakingOverflowEligible?: boolean;
    videoOnly?: boolean;
  },
>(items: T[], nowMs = Date.now()): T[] {
  const byNewest = sortOutboxForDispatch(items);
  const inFlight: T[] = [];
  const pending: T[] = [];
  const rest: T[] = [];

  for (const item of byNewest) {
    const st = String(item.status || '');
    if (IN_FLIGHT_STATUSES.has(st)) {
      inFlight.push(item);
    } else if (st === 'pending') {
      pending.push(item);
    } else {
      rest.push(item);
    }
  }

  pending.sort((a, b) => {
    const ovf =
      (b.breakingOverflowEligible || b.videoOnly ? 1 : 0) -
      (a.breakingOverflowEligible || a.videoOnly ? 1 : 0);
    if (ovf !== 0) return ovf;
    const brk = (b.isBreaking ? 1 : 0) - (a.isBreaking ? 1 : 0);
    if (brk !== 0) return brk;
    const prio =
      computeEffectiveOutboxPriority(b, nowMs) - computeEffectiveOutboxPriority(a, nowMs);
    if (prio !== 0) return prio;
    return (Date.parse(b.createdAt || '') || 0) - (Date.parse(a.createdAt || '') || 0);
  });

  if (pending.length <= 1) {
    return [...inFlight, ...pending, ...rest];
  }

  const dispatchedSorted = [...items]
    .filter((i) => DISPATCHED_STATUSES.has(String(i.status || '')))
    .sort((a, b) => {
      const msA = Date.parse(a.updatedAt || a.createdAt || '') || 0;
      const msB = Date.parse(b.updatedAt || b.createdAt || '') || 0;
      return msB - msA;
    });

  // Si las últimas 2 publicaciones seguidas fueron tarjetas/carruseles (no video) y hay un Reel listo,
  // promover ese Reel justo después de emergencias críticas de última hora para no dejar sin video al feed.
  const consecutiveNonVideo =
    dispatchedSorted.length >= 2 &&
    dispatchedSorted[0]?.mode !== 'video' &&
    dispatchedSorted[1]?.mode !== 'video';

  const overflowPending = pending.filter((p) => p.breakingOverflowEligible || p.videoOnly);
  const regularPending = pending.filter((p) => !p.breakingOverflowEligible && !p.videoOnly);

  if (consecutiveNonVideo) {
    const regularVideos = regularPending.filter((p) => p.mode === 'video');
    const regularNonVideos = regularPending.filter((p) => p.mode !== 'video');
    if (regularVideos.length > 0) {
      return [...inFlight, ...overflowPending, ...regularVideos, ...regularNonVideos, ...rest];
    }
  }

  const breakingPending = regularPending.filter((p) => p.isBreaking);
  const routinePending = regularPending.filter((p) => !p.isBreaking);

  const pendingVideos = routinePending.filter((p) => p.mode === 'video');
  const pendingPosts = routinePending.filter((p) => p.mode !== 'video');
  if (pendingVideos.length === 0 || pendingPosts.length === 0) {
    return [...inFlight, ...overflowPending, ...breakingPending, ...routinePending, ...rest];
  }

  const lastDispatchedWasVideo = dispatchedSorted[0]?.mode === 'video';
  const orderedRoutine = lastDispatchedWasVideo
    ? [...pendingPosts, ...pendingVideos]
    : [...pendingVideos, ...pendingPosts];

  return [...inFlight, ...overflowPending, ...breakingPending, ...orderedRoutine, ...rest];
}

function getEcuadorDateKey(ms: number): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Guayaquil' }).format(new Date(ms));
}

/**
 * Returns minutes elapsed since the most recent locally dispatched outbox item
 * (`done`, `posted_needs_comment`, or `posted_needs_story`), or null if none exist.
 */
export function getMinutesSinceLastDispatchedOutbox<
  T extends { status?: string; updatedAt?: string; createdAt?: string },
>(items: T[], nowMs = Date.now()): number | null {
  let latestMs = Number.NEGATIVE_INFINITY;
  for (const item of items) {
    if (!DISPATCHED_STATUSES.has(String(item.status || ''))) continue;
    const ms = Date.parse(item.updatedAt || item.createdAt || '');
    if (Number.isFinite(ms) && ms <= nowMs && ms > latestMs) {
      latestMs = ms;
    }
  }
  if (!Number.isFinite(latestMs)) return null;
  return Number(((nowMs - latestMs) / 60000).toFixed(1));
}

/**
 * Counts outbox items already dispatched to Facebook during the current America/Guayaquil day.
 */
export function countDispatchedFacebookTodayEc<
  T extends { status?: string; updatedAt?: string; createdAt?: string },
>(items: T[], nowMs = Date.now()): number {
  const todayEc = getEcuadorDateKey(nowMs);
  let count = 0;
  for (const item of items) {
    if (!DISPATCHED_STATUSES.has(String(item.status || ''))) continue;
    const ms = Date.parse(item.updatedAt || item.createdAt || '');
    if (!Number.isFinite(ms)) continue;
    if (getEcuadorDateKey(ms) === todayEc) count++;
  }
  return count;
}

/**
 * Counts routine (non-overflow) Facebook posts dispatched today in America/Guayaquil so
 * emergency breaking overflow posts never eat regular daily quota slots.
 */
export function countRegularDispatchedFacebookTodayEc<
  T extends {
    status?: string;
    updatedAt?: string;
    createdAt?: string;
    breakingOverflowEligible?: boolean;
    videoOnly?: boolean;
  },
>(items: T[], nowMs = Date.now()): number {
  const todayEc = getEcuadorDateKey(nowMs);
  let count = 0;
  for (const item of items) {
    if (!DISPATCHED_STATUSES.has(String(item.status || ''))) continue;
    if (item.breakingOverflowEligible || item.videoOnly) continue;
    const ms = Date.parse(item.updatedAt || item.createdAt || '');
    if (!Number.isFinite(ms)) continue;
    if (getEcuadorDateKey(ms) === todayEc) count++;
  }
  return count;
}

/**
 * Counts emergency breaking overflow posts dispatched today in America/Guayaquil.
 */
export function countOverflowDispatchedFacebookTodayEc<
  T extends { status?: string; updatedAt?: string; createdAt?: string; breakingOverflowEligible?: boolean },
>(items: T[], nowMs = Date.now()): number {
  const todayEc = getEcuadorDateKey(nowMs);
  let count = 0;
  for (const item of items) {
    if (!DISPATCHED_STATUSES.has(String(item.status || ''))) continue;
    if (!item.breakingOverflowEligible) continue;
    const ms = Date.parse(item.updatedAt || item.createdAt || '');
    if (!Number.isFinite(ms)) continue;
    if (getEcuadorDateKey(ms) === todayEc) count++;
  }
  return count;
}

/**
 * Returns the current hour of the day (0-23) in America/Guayaquil timezone.
 */
export function getEcuadorHour(nowMs = Date.now()): number {
  const raw = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Guayaquil',
    hour: '2-digit',
    hour12: false,
  }).format(new Date(nowMs));
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed % 24 : 0;
}

/**
 * Reserves the final daily Facebook slot prior to 18:00 ECT exclusively for breaking/viral
 * high-impact stories (`isBreaking` or `priorityScore >= 13`) instead of burning it early on routine news.
 */
export function shouldReserveLastFacebookSlot(params: {
  dispatchedToday: number;
  fbMaxDaily: number;
  hourEc: number;
  isBreaking?: boolean;
  priorityScore?: number;
}): boolean {
  const { dispatchedToday, fbMaxDaily, hourEc, isBreaking, priorityScore } = params;
  if (fbMaxDaily < 3) return false;
  if (dispatchedToday !== fbMaxDaily - 1) return false;
  if (hourEc >= 18) return false;
  return !isBreaking && (priorityScore ?? 0) < 13;
}

/**
 * Evaluates Facebook daily cap with a tightly bounded overflow (+2 max) exclusively for
 * local Cuenca/Azuay critical breaking alerts (DINASED, robberies, deaths, urgent emergencies).
 */
export function evaluateFacebookDailyCap(params: {
  dispatchedToday: number;
  fbMaxDaily: number;
  breakingOverflowMax: number;
  breakingOverflowEligible?: boolean;
  overflowDispatchedToday?: number;
}): { allowed: boolean; isOverflow: boolean; effectiveMax: number } {
  const {
    dispatchedToday,
    fbMaxDaily,
    breakingOverflowMax,
    breakingOverflowEligible,
    overflowDispatchedToday,
  } = params;
  if (fbMaxDaily <= 0) {
    return { allowed: true, isOverflow: false, effectiveMax: 0 };
  }
  const safeOverflow = Math.max(0, breakingOverflowMax);
  if (overflowDispatchedToday !== undefined) {
    if (breakingOverflowEligible) {
      if (safeOverflow > 0 && overflowDispatchedToday < safeOverflow) {
        return { allowed: true, isOverflow: true, effectiveMax: fbMaxDaily + safeOverflow };
      }
      if (dispatchedToday < fbMaxDaily) {
        return { allowed: true, isOverflow: false, effectiveMax: fbMaxDaily };
      }
      return { allowed: false, isOverflow: false, effectiveMax: fbMaxDaily };
    }
    if (dispatchedToday < fbMaxDaily) {
      return { allowed: true, isOverflow: false, effectiveMax: fbMaxDaily };
    }
    return { allowed: false, isOverflow: false, effectiveMax: fbMaxDaily };
  }
  if (dispatchedToday < fbMaxDaily) {
    return { allowed: true, isOverflow: false, effectiveMax: fbMaxDaily };
  }
  if (breakingOverflowEligible && safeOverflow > 0 && dispatchedToday < fbMaxDaily + safeOverflow) {
    return { allowed: true, isOverflow: true, effectiveMax: fbMaxDaily + safeOverflow };
  }
  return { allowed: false, isOverflow: false, effectiveMax: fbMaxDaily };
}

/**
 * Counts Facebook Stories (`storyId`) published during the current America/Guayaquil day.
 */
export function countStoriesPublishedTodayEc<
  T extends { storyId?: string; updatedAt?: string; createdAt?: string },
>(items: T[], nowMs = Date.now()): number {
  const todayEc = getEcuadorDateKey(nowMs);
  let count = 0;
  for (const item of items) {
    if (!item.storyId) continue;
    const ms = Date.parse(item.updatedAt || item.createdAt || '');
    if (!Number.isFinite(ms)) continue;
    if (getEcuadorDateKey(ms) === todayEc) count++;
  }
  return count;
}

/**
 * Enforces daily Story cap (max 2-3/day) and reserves the final Story slot for high-impact news.
 */
export function shouldPublishFacebookStory(params: {
  storiesToday: number;
  maxDailyStories: number;
  isBreaking?: boolean;
  breakingOverflowEligible?: boolean;
  priorityScore?: number;
}): boolean {
  const {
    storiesToday,
    maxDailyStories,
    isBreaking,
    breakingOverflowEligible,
    priorityScore,
  } = params;
  if (maxDailyStories <= 0) return false;
  if (storiesToday >= maxDailyStories) return false;
  if (maxDailyStories >= 2 && storiesToday === maxDailyStories - 1) {
    return Boolean(isBreaking || breakingOverflowEligible || (priorityScore ?? 0) >= 10);
  }
  return true;
}

export type OutboxVideoDispatchDecision =
  | 'publish_local_video'
  | 'download_and_publish_video'
  | 'block_photo_fallback'
  | 'publish_photo';

/**
 * Prevents silent photo fallback when dispatching strict violent/property-crime items or videoOnly
 * items whose local MP4 is missing (e.g., cross-runner GitLab->Oracle dispatches).
 */
export function resolveOutboxVideoDispatchDecision(params: {
  mode: string;
  videoOnly?: boolean;
  strictViolenceCrime: boolean;
  localVideoExists: boolean;
  remoteVideoUrl?: string;
}): OutboxVideoDispatchDecision {
  const mustBeVideo = params.videoOnly || params.strictViolenceCrime;
  if (params.mode === 'video' || mustBeVideo) {
    if (params.localVideoExists) return 'publish_local_video';
    if (params.remoteVideoUrl && /^https:\/\//i.test(params.remoteVideoUrl)) {
      return 'download_and_publish_video';
    }
    if (mustBeVideo) return 'block_photo_fallback';
  }
  return 'publish_photo';
}

/**
 * Counts Telegram Channel alerts sent during the current America/Guayaquil day.
 */
export function countTelegramSentTodayEc<
  T extends { telegramSent?: boolean; telegramSentAt?: string; updatedAt?: string; createdAt?: string },
>(items: T[], nowMs = Date.now()): number {
  const todayEc = getEcuadorDateKey(nowMs);
  let count = 0;
  for (const item of items) {
    if (!item.telegramSent) continue;
    const ms = Date.parse(item.telegramSentAt || item.updatedAt || item.createdAt || '');
    if (!Number.isFinite(ms)) continue;
    if (getEcuadorDateKey(ms) === todayEc) count++;
  }
  return count;
}

/**
 * Resolves the minimum cooldown gap in minutes before dispatching the next Facebook post.
 * Violent crimes (`videoOnly` / `strictViolenceCrime`) use the shortest window (default 5 min),
 * breaking news uses `breakingMinGapMinutes` (default 30 min), and routine posts use `minFbGapMinutes` (default 90 min).
 */
export function resolveEffectiveFacebookGapMinutes(params: {
  minFbGapMinutes: number;
  breakingMinGapMinutes: number;
  violenceMinGapMinutes?: number;
  isBreaking?: boolean;
  breakingOverflowEligible?: boolean;
  videoOnly?: boolean;
  strictViolenceCrime?: boolean;
}): number {
  if (params.videoOnly || params.strictViolenceCrime) {
    return Math.max(0, Math.min(params.minFbGapMinutes, params.violenceMinGapMinutes ?? 5));
  }
  if (params.breakingOverflowEligible || params.isBreaking) {
    return Math.max(5, Math.min(params.minFbGapMinutes, params.breakingMinGapMinutes));
  }
  return Math.max(15, params.minFbGapMinutes);
}

/**
 * Checks whether a candidate outbox receipt duplicates the canonical URL or event headline
 * of another non-failed item within `windowHours` (default 36h) in `outbox.json`.
 */
export function findOutboxDuplicateEvent<
  T extends {
    slug: string;
    articleUrl?: string;
    title?: string;
    status?: string;
    createdAt?: string;
    updatedAt?: string;
  },
>(
  candidate: { slug: string; articleUrl?: string; title?: string },
  existingItems: T[],
  options?: { windowHours?: number; nowMs?: number; onlyDispatched?: boolean }
): { duplicate: boolean; matchedSlug?: string; reason?: string } {
  const windowMs = Math.max(1, options?.windowHours ?? 36) * 3600_000;
  const nowMs = options?.nowMs ?? Date.now();
  const candUrl = candidate.articleUrl ? canonicalizeUrl(candidate.articleUrl) : '';
  const candTitle = String(candidate.title || '').trim();

  for (const existing of existingItems) {
    if (!existing || existing.slug === candidate.slug || existing.status === 'failed') continue;
    if (options?.onlyDispatched && !DISPATCHED_STATUSES.has(String(existing.status || ''))) {
      continue;
    }
    const refMs = Date.parse(existing.updatedAt || existing.createdAt || '');
    if (Number.isFinite(refMs) && nowMs - refMs > windowMs) continue;

    if (candUrl && existing.articleUrl && canonicalizeUrl(existing.articleUrl) === candUrl) {
      return { duplicate: true, matchedSlug: existing.slug, reason: 'duplicate-outbox-url' };
    }
    if (candTitle && existing.title) {
      const sim = computeEventSimilarity(candTitle, existing.title);
      if ((sim.intersection >= 3 && sim.overlap >= 0.55) || (sim.intersection >= 3 && sim.jaccard >= 0.45)) {
        return { duplicate: true, matchedSlug: existing.slug, reason: 'duplicate-outbox-event' };
      }
    }
  }
  return { duplicate: false };
}

/**
 * Updates `lastError` and `updatedAt` only when the deferred reason actually changed
 * (or differs outside an optional `stablePrefix` such as `cooldown-`), avoiding
 * 15-minute `data/outbox.json` timestamp churn commits when nothing materially changed.
 */
export function markOutboxDeferredReason(
  item: { lastError?: string; updatedAt?: string },
  reason: string,
  options?: { stablePrefix?: string; nowIso?: string }
): boolean {
  const current = typeof item.lastError === 'string' ? item.lastError.trim() : '';
  const next = reason.trim();
  const prefix = options?.stablePrefix?.trim();
  if (prefix && current.startsWith(prefix)) {
    return false;
  }
  if (current === next) {
    return false;
  }
  item.lastError = next;
  item.updatedAt = options?.nowIso ?? new Date().toISOString();
  return true;
}
