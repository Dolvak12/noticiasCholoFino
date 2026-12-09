const TIME_SENSITIVE_ALERT_RE =
  /(cierre vial|cerrad[oa]|parcialmente habilitad[oa]|corte de agua|corte de luz|deslizamiento|derrumbe|inundacion|desbordamiento|alerta|lluvias)/i;

const OUTBOX_ALERT_MAX_AGE_MS = 18 * 60 * 60 * 1000;
const OUTBOX_GENERAL_MAX_AGE_MS = 36 * 60 * 60 * 1000;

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
export function selectOutboxDispatchOrder<
  T extends {
    createdAt: string;
    updatedAt?: string;
    status?: string;
    mode?: string;
    priorityScore?: number;
    isBreaking?: boolean;
  },
>(items: T[]): T[] {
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
    const brk = (b.isBreaking ? 1 : 0) - (a.isBreaking ? 1 : 0);
    if (brk !== 0) return brk;
    const prio = (b.priorityScore ?? 0) - (a.priorityScore ?? 0);
    if (prio !== 0) return prio;
    return (Date.parse(b.createdAt || '') || 0) - (Date.parse(a.createdAt || '') || 0);
  });

  if (pending.length <= 1) {
    return [...inFlight, ...pending, ...rest];
  }

  const breakingPending = pending.filter((p) => p.isBreaking);
  const routinePending = pending.filter((p) => !p.isBreaking);

  const pendingVideos = routinePending.filter((p) => p.mode === 'video');
  const pendingPosts = routinePending.filter((p) => p.mode !== 'video');
  if (pendingVideos.length === 0 || pendingPosts.length === 0) {
    return [...inFlight, ...breakingPending, ...routinePending, ...rest];
  }

  const latestDispatched = [...items]
    .filter((i) => DISPATCHED_STATUSES.has(String(i.status || '')))
    .sort((a, b) => {
      const msA = Date.parse(a.updatedAt || a.createdAt || '') || 0;
      const msB = Date.parse(b.updatedAt || b.createdAt || '') || 0;
      return msB - msA;
    })[0];

  const lastDispatchedWasVideo = latestDispatched?.mode === 'video';
  const orderedRoutine = lastDispatchedWasVideo
    ? [...pendingPosts, ...pendingVideos]
    : [...pendingVideos, ...pendingPosts];

  return [...inFlight, ...breakingPending, ...orderedRoutine, ...rest];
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
