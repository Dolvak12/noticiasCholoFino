import {
  canonicalizeUrl,
  computeEventSimilarity,
  extractEventTokens,
  extractFactTokens,
  filterSpecificFactTokens,
  hasConflictingLocationAnchor,
} from '../store/stateStore.js';
import { HORAS_DEL_PASE, tienePase } from '../editorial/hechosDuros.js';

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

export type EditorialPriorityTier = 'P0' | 'P1' | 'P2' | 'P3';

const P0_URGENT_RE =
  /(arma de fuego|asesinat|sicariat|homicidi|\brobos?\b|asalto|hurto|incendio|deslizamiento|derrumbe|inundacion|emergencia|alerta roja|persecucion|aprehende|detenido.*arma)/i;
const P3_EVERGREEN_RE = /(reportaje|cronica|guia|analisis|receta|perfil)/i;

/**
 * Classifies news items into operational priority tiers P0-P3 for dispatch and Reel automation.
 */
export function classifyEditorialPriorityTier(input: {
  title: string;
  categoryLabel?: string;
  zone?: string;
  isBreaking?: boolean;
  breakingOverflowEligible?: boolean;
  videoOnly?: boolean;
  priorityScore?: number;
}): EditorialPriorityTier {
  const titleNorm = normalizeText(input.title);
  if (input.videoOnly || input.breakingOverflowEligible || P0_URGENT_RE.test(titleNorm)) {
    return 'P0';
  }
  const catNorm = normalizeText(input.categoryLabel || '');
  const zoneNorm = normalizeText(input.zone || '');
  const isLocal = zoneNorm === 'cuenca' || zoneNorm === 'azuay';
  if (
    input.isBreaking ||
    (input.priorityScore ?? 0) >= 14 ||
    (isLocal && /^(sucesos|actualidad|politica|servicios|movilidad)$/.test(catNorm))
  ) {
    return 'P1';
  }
  if (P3_EVERGREEN_RE.test(titleNorm) || catNorm === 'reportajes' || catNorm === 'opinion') {
    return 'P3';
  }
  return 'P2';
}

export function isAutoReelEligibleByPriority(tier: EditorialPriorityTier): {
  eligible: boolean;
  mode: 'priority_immediate' | 'standard_quota' | 'web_only';
  reason: string;
} {
  if (tier === 'P0') {
    return {
      eligible: true,
      mode: 'priority_immediate',
      reason: 'P0 (emergencia/seguridad/alerta crítica): elegible para generación automática prioritaria de Reel.',
    };
  }
  if (tier === 'P1') {
    return {
      eligible: true,
      mode: 'priority_immediate',
      reason: 'P1 (alto impacto local en Cuenca/Azuay): elegible para generación automática prioritaria de Reel.',
    };
  }
  if (tier === 'P2') {
    return {
      eligible: true,
      mode: 'standard_quota',
      reason: 'P2 (interés general): elegible según cupo diario disponible.',
    };
  }
  return {
    eligible: false,
    mode: 'web_only',
    reason: 'P3 (evergreen/crónica/guía): publicación web sin consumir cupo automático de Reels urgentes.',
  };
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
  // Lo de anoche alcanza a salir a la hora del desayuno; a las 9 ya es noticia de ayer.
  return getEcuadorHour(createdMs) < 19 || getEcuadorHour(nowMs) >= 9;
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
    caption?: string;
    zone?: string;
  },
  nowMs = Date.now()
): { stale: boolean; reason?: string } {
  if (tienePase({ title: item.title, summary: item.caption, zone: item.zone })) {
    return nowMs - Date.parse(item.createdAt || '') > HORAS_DEL_PASE * 3600_000
      ? { stale: true, reason: 'expired-pase-20h' }
      : { stale: false };
  }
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
  T extends { status?: string; dispatchedAt?: string; updatedAt?: string; createdAt?: string },
>(items: T[], nowMs = Date.now()): number | null {
  let latestMs = Number.NEGATIVE_INFINITY;
  for (const item of items) {
    if (!DISPATCHED_STATUSES.has(String(item.status || ''))) continue;
    const ms = Date.parse(item.dispatchedAt || item.updatedAt || item.createdAt || '');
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
  T extends { status?: string; dispatchedAt?: string; updatedAt?: string; createdAt?: string },
>(items: T[], nowMs = Date.now()): number {
  const todayEc = getEcuadorDateKey(nowMs);
  let count = 0;
  for (const item of items) {
    if (!DISPATCHED_STATUSES.has(String(item.status || ''))) continue;
    const ms = Date.parse(item.dispatchedAt || item.updatedAt || item.createdAt || '');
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
    dispatchedAt?: string;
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
    const ms = Date.parse(item.dispatchedAt || item.updatedAt || item.createdAt || '');
    if (!Number.isFinite(ms)) continue;
    if (getEcuadorDateKey(ms) === todayEc) count++;
  }
  return count;
}

/**
 * Counts emergency breaking overflow posts dispatched today in America/Guayaquil.
 */
export function countOverflowDispatchedFacebookTodayEc<
  T extends { status?: string; dispatchedAt?: string; updatedAt?: string; createdAt?: string; breakingOverflowEligible?: boolean },
>(items: T[], nowMs = Date.now()): number {
  const todayEc = getEcuadorDateKey(nowMs);
  let count = 0;
  for (const item of items) {
    if (!DISPATCHED_STATUSES.has(String(item.status || ''))) continue;
    if (!item.breakingOverflowEligible) continue;
    const ms = Date.parse(item.dispatchedAt || item.updatedAt || item.createdAt || '');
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
  /** Hecho violento del Austro: sale siempre, por decisión del dueño (25 dic 2026). */
  pase?: boolean;
}): { allowed: boolean; isOverflow: boolean; effectiveMax: number } {
  if (params.pase) return { allowed: true, isOverflow: true, effectiveMax: 0 };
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
 * `isBreaking` also marks a new mall or a tax calendar (words such as "operativo" or "emov"): on 28 Dec 2026 two photos
 * went out 30 minutes after the previous post. When it is not a critical alert, video waits this and photo waits its turn.
 */
export const MIN_GAP_DESTACADA = 60;

/**
 * Resolves the minimum cooldown gap in minutes before dispatching the next Facebook post.
 * Violent crimes (`videoOnly` / `strictViolenceCrime`) use the shortest window (default 5 min),
 * critical Austro alerts use `breakingMinGapMinutes` (default 30 min), other highlighted videos use `MIN_GAP_DESTACADA`,
 * and everything else uses `minFbGapMinutes` (default 120 min).
 */
export function resolveEffectiveFacebookGapMinutes(params: {
  minFbGapMinutes: number;
  breakingMinGapMinutes: number;
  violenceMinGapMinutes?: number;
  isBreaking?: boolean;
  breakingOverflowEligible?: boolean;
  videoOnly?: boolean;
  strictViolenceCrime?: boolean;
  mode?: string;
}): number {
  if (params.videoOnly || params.strictViolenceCrime) {
    return Math.max(0, Math.min(params.minFbGapMinutes, params.violenceMinGapMinutes ?? 5));
  }
  if (params.breakingOverflowEligible) {
    return Math.max(5, Math.min(params.minFbGapMinutes, params.breakingMinGapMinutes));
  }
  if (params.isBreaking && params.mode !== 'photo') {
    return Math.max(5, Math.min(params.minFbGapMinutes, Math.max(MIN_GAP_DESTACADA, params.breakingMinGapMinutes)));
  }
  return Math.max(15, params.minFbGapMinutes);
}

/** Con tres videos en las últimas seis horas, uno que no es suceso espera tres horas desde el último video. */
export const VIDEOS_SEGUIDOS = { cuantos: 3, enHoras: 6, espera: 180 };

/**
 * El 29 de diciembre de 2026 salieron cuatro videos en 77 minutos y Facebook casi no mostró ninguno (0 a 7 vistas en
 * cinco horas; lo normal pasa de 230). Devuelve los minutos que faltan. Los sucesos y las alertas no esperan nunca.
 */
export function minutosDeEsperaPorVideos<
  T extends { status?: string; mode?: string; dispatchedAt?: string; updatedAt?: string; createdAt?: string },
>(
  item: { mode?: string; title: string; caption?: string; zone?: string; videoOnly?: boolean; breakingOverflowEligible?: boolean },
  items: T[],
  nowMs = Date.now()
): number {
  if (item.mode !== 'video' || item.videoOnly || item.breakingOverflowEligible) return 0;
  if (isTimeSensitiveAlertTitle(item.title) || tienePase({ title: item.title, summary: item.caption, zone: item.zone })) return 0;
  const haceMin = items
    .filter((i) => i.mode === 'video' && DISPATCHED_STATUSES.has(String(i.status || '')))
    .map((i) => (nowMs - Date.parse(i.dispatchedAt || i.updatedAt || i.createdAt || '')) / 60_000)
    .filter((m) => m >= 0 && m <= VIDEOS_SEGUIDOS.enHoras * 60);
  if (haceMin.length < VIDEOS_SEGUIDOS.cuantos) return 0;
  return Math.max(0, Math.ceil(VIDEOS_SEGUIDOS.espera - Math.min(...haceMin)));
}

function stripCaptionBoilerplate(text?: string): string {
  return String(text || '')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/#[A-Za-z0-9_ÁÉÍÓÚÜÑáéíóúüñ]+/g, ' ')
    .replace(/📌\s*Fuente:[^\n]*/gi, ' ')
    .replace(/🔗\s*Lee esta y más noticias[^\n]*/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Checks whether a candidate outbox receipt duplicates the canonical URL, source URL, event headline,
 * or caption fact tokens of another non-failed item within `windowHours` (default 36h) in `outbox.json`.
 */
export function findOutboxDuplicateEvent<
  T extends {
    slug: string;
    articleUrl?: string;
    sourceUrl?: string;
    title?: string;
    caption?: string;
    status?: string;
    createdAt?: string;
    updatedAt?: string;
  },
>(
  candidate: { slug: string; articleUrl?: string; sourceUrl?: string; title?: string; caption?: string },
  existingItems: T[],
  options?: { windowHours?: number; nowMs?: number; onlyDispatched?: boolean }
): { duplicate: boolean; matchedSlug?: string; reason?: string } {
  const windowMs = Math.max(1, options?.windowHours ?? 36) * 3600_000;
  const nowMs = options?.nowMs ?? Date.now();
  const candUrl = candidate.articleUrl ? canonicalizeUrl(candidate.articleUrl) : '';
  const candSourceUrl = candidate.sourceUrl ? canonicalizeUrl(candidate.sourceUrl) : '';
  const candTitle = String(candidate.title || '').trim();
  const candCaptionClean = stripCaptionBoilerplate(candidate.caption);
  const candGeoText = `${candTitle} ${candCaptionClean}`.trim();
  const candFacts = candTitle || candCaptionClean ? filterSpecificFactTokens(extractFactTokens(candTitle, candCaptionClean)) : new Set<string>();
  const candSpecificTitleTokens = candTitle ? filterSpecificFactTokens(extractEventTokens(candTitle)) : new Set<string>();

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
    if (candSourceUrl && existing.sourceUrl && canonicalizeUrl(existing.sourceUrl) === candSourceUrl) {
      return { duplicate: true, matchedSlug: existing.slug, reason: 'duplicate-outbox-source-url' };
    }

    const existingTitle = String(existing.title || '').trim();
    const existingCaptionClean = stripCaptionBoilerplate(existing.caption);
    const existingGeoText = `${existingTitle} ${existingCaptionClean}`.trim();
    if (hasConflictingLocationAnchor(candGeoText, existingGeoText)) {
      continue;
    }

    if (candTitle && existingTitle) {
      const sim = computeEventSimilarity(candTitle, existingTitle);
      if ((sim.intersection >= 3 && sim.overlap >= 0.55) || (sim.intersection >= 3 && sim.jaccard >= 0.45)) {
        const existingSpecificTitleTokens = filterSpecificFactTokens(extractEventTokens(existingTitle));
        let specificShared = 0;
        for (const tok of candSpecificTitleTokens) if (existingSpecificTitleTokens.has(tok)) specificShared++;
        if (specificShared >= 2) {
          return { duplicate: true, matchedSlug: existing.slug, reason: 'duplicate-outbox-event' };
        }
      }
    }
    if (candFacts.size > 0 && (existingTitle || existingCaptionClean)) {
      const existingFacts = filterSpecificFactTokens(extractFactTokens(existingTitle, existingCaptionClean));
      const minFacts = Math.min(candFacts.size, existingFacts.size);
      if (minFacts > 0) {
        let shared = 0;
        for (const tok of candFacts) if (existingFacts.has(tok)) shared++;
        if ((shared >= 5 && shared / minFacts >= 0.45) || (shared >= 7 && shared / minFacts >= 0.28)) {
          return { duplicate: true, matchedSlug: existing.slug, reason: 'duplicate-outbox-event' };
        }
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

/**
 * Returns the UTC timestamp (ms) for `targetHourEc:00` in America/Guayaquil (UTC-5).
 * When `forceTomorrow` is false and the current Ecuador hour is already >= `targetHourEc`,
 * advances to tomorrow; when `forceTomorrow` is true, always returns tomorrow.
 */
export function getNextEcuadorHourTimestampMs(
  nowMs: number,
  targetHourEc: number,
  forceTomorrow = false
): number {
  const dateKey = getEcuadorDateKey(nowMs);
  const [y, m, d] = dateKey.split('-').map((n) => Number.parseInt(n, 10));
  const curHour = getEcuadorHour(nowMs);
  const dayOffset = forceTomorrow || curHour >= targetHourEc ? 1 : 0;
  // America/Guayaquil is permanently UTC-5 (no DST)
  return Date.UTC(y, m - 1, d + dayOffset, targetHourEc + 5, 0, 0, 0);
}

export interface VideoRenderFeasibilityInput {
  title: string;
  items: Array<{
    status?: string;
    mode?: string;
    createdAt?: string;
    updatedAt?: string;
    priorityScore?: number;
    isBreaking?: boolean;
    breakingOverflowEligible?: boolean;
    videoOnly?: boolean;
    title?: string;
  }>;
  nowMs?: number;
  fbMaxDaily: number;
  fbBreakingOverflowMax: number;
  minFbGapMinutes: number;
  breakingMinGapMinutes: number;
  violenceMinGapMinutes?: number;
  quietUntilHour?: number;
  renderOverheadMinutes?: number;
  isBreaking?: boolean;
  breakingOverflowEligible?: boolean;
  videoOnly?: boolean;
  strictViolenceCrime?: boolean;
  priorityScore?: number;
}

export interface VideoRenderFeasibilityResult {
  feasible: boolean;
  reason: string;
  projectedDispatchIso: string;
  estimatedWaitMinutes: number;
  stalenessMarginMinutes: number;
}

/**
 * Pre-render staleness/dispatch gate (#2): estimates when a candidate video could realistically
 * dispatch to Facebook considering daily cap, breaking-slot reservation before 18h ECT,
 * active cooldown, queued items ahead, and overnight quiet hours. Prevents spending AI/CPU
 * quota on MP4s that will expire before `flushOutbox` can publish them.
 */
export function evaluateVideoRenderFeasibility(
  params: VideoRenderFeasibilityInput
): VideoRenderFeasibilityResult {
  const nowMs = params.nowMs ?? Date.now();
  const quietUntilHour = Math.max(0, Math.min(12, params.quietUntilHour ?? 6));
  const renderOverheadMin = Math.max(1, params.renderOverheadMinutes ?? 8);
  const regularToday = countRegularDispatchedFacebookTodayEc(params.items, nowMs);
  const overflowToday = countOverflowDispatchedFacebookTodayEc(params.items, nowMs);
  const hourEc = getEcuadorHour(nowMs);

  const capEval = evaluateFacebookDailyCap({
    dispatchedToday: regularToday,
    fbMaxDaily: params.fbMaxDaily,
    breakingOverflowMax: params.fbBreakingOverflowMax,
    breakingOverflowEligible: params.breakingOverflowEligible,
    overflowDispatchedToday: overflowToday,
  });

  let projectedMs = nowMs;
  if (!capEval.allowed) {
    projectedMs = getNextEcuadorHourTimestampMs(nowMs, quietUntilHour, true);
  } else if (
    !capEval.isOverflow &&
    shouldReserveLastFacebookSlot({
      dispatchedToday: regularToday,
      fbMaxDaily: params.fbMaxDaily,
      hourEc,
      isBreaking: params.isBreaking,
      priorityScore: params.priorityScore,
    })
  ) {
    projectedMs = Math.max(projectedMs, getNextEcuadorHourTimestampMs(nowMs, 18, false));
  }

  const gapMin = resolveEffectiveFacebookGapMinutes({
    minFbGapMinutes: params.minFbGapMinutes,
    breakingMinGapMinutes: params.breakingMinGapMinutes,
    violenceMinGapMinutes: params.violenceMinGapMinutes,
    isBreaking: params.isBreaking,
    breakingOverflowEligible: params.breakingOverflowEligible,
    videoOnly: params.videoOnly,
    strictViolenceCrime: params.strictViolenceCrime,
  });

  const localGapMins = getMinutesSinceLastDispatchedOutbox(params.items, nowMs);
  const remainingCooldownMin =
    localGapMins !== null && localGapMins >= 0 && localGapMins < gapMin
      ? gapMin - localGapMins
      : 0;
  projectedMs = Math.max(
    projectedMs,
    nowMs + Math.max(renderOverheadMin, remainingCooldownMin) * 60_000
  );

  const isUrgentTier = Boolean(
    params.breakingOverflowEligible || params.videoOnly || params.strictViolenceCrime
  );
  const candPriority = params.priorityScore ?? 0;
  let pendingAhead = 0;
  for (const existing of params.items) {
    if (!existing || existing.status !== 'pending') continue;
    if (
      existing.createdAt &&
      evaluateOutboxStaleness(
        {
          title: existing.title || '',
          createdAt: existing.createdAt,
          isBreaking: existing.isBreaking,
          breakingOverflowEligible: existing.breakingOverflowEligible,
        },
        nowMs
      ).stale
    ) {
      continue;
    }
    if (isUrgentTier) {
      if (existing.breakingOverflowEligible || existing.videoOnly) pendingAhead++;
    } else if (
      existing.mode === 'video' ||
      existing.breakingOverflowEligible ||
      existing.isBreaking ||
      (existing.priorityScore ?? 0) >= candPriority
    ) {
      pendingAhead++;
    }
  }

  for (let slot = 0; slot <= pendingAhead; slot++) {
    if (getEcuadorHour(projectedMs) < quietUntilHour) {
      projectedMs = getNextEcuadorHourTimestampMs(projectedMs, quietUntilHour, false);
    }
    if (slot < pendingAhead) {
      projectedMs += gapMin * 60_000;
    }
  }

  const createdIso = new Date(nowMs).toISOString();
  const staleness = evaluateOutboxStaleness(
    {
      title: params.title,
      createdAt: createdIso,
      isBreaking: params.isBreaking,
      breakingOverflowEligible: params.breakingOverflowEligible,
    },
    projectedMs
  );

  const isAlert =
    isTimeSensitiveAlertTitle(params.title) ||
    Boolean(params.isBreaking) ||
    Boolean(params.breakingOverflowEligible);
  const maxAgeMs = isAlert ? OUTBOX_ALERT_MAX_AGE_MS : OUTBOX_GENERAL_MAX_AGE_MS;
  const estimatedWaitMinutes = Math.max(0, Math.round((projectedMs - nowMs) / 60_000));
  const stalenessMarginMinutes = Math.round((maxAgeMs - (projectedMs - nowMs)) / 60_000);

  if (staleness.stale || stalenessMarginMinutes < 30) {
    return {
      feasible: false,
      reason: !capEval.allowed
        ? 'daily-cap-exhausted-would-expire'
        : staleness.reason || 'projected-dispatch-exceeds-freshness',
      projectedDispatchIso: new Date(projectedMs).toISOString(),
      estimatedWaitMinutes,
      stalenessMarginMinutes,
    };
  }

  return {
    feasible: true,
    reason: 'ok',
    projectedDispatchIso: new Date(projectedMs).toISOString(),
    estimatedWaitMinutes,
    stalenessMarginMinutes,
  };
}
