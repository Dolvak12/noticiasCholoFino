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
 * Evita inanición de videos en corridas `--limit=2` (donde el carrusel se encola 3-4 min después del video)
 * y garantiza alternancia 1:1 (Video -> Post/Carrusel -> Video) al despachar `outbox.json`.
 */
export function selectOutboxDispatchOrder<
  T extends { createdAt: string; updatedAt?: string; status?: string; mode?: string },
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

  if (pending.length <= 1) {
    return [...inFlight, ...pending, ...rest];
  }

  const pendingVideos = pending.filter((p) => p.mode === 'video');
  const pendingPosts = pending.filter((p) => p.mode !== 'video');
  if (pendingVideos.length === 0 || pendingPosts.length === 0) {
    return [...inFlight, ...pending, ...rest];
  }

  const latestDispatched = [...items]
    .filter((i) => DISPATCHED_STATUSES.has(String(i.status || '')))
    .sort((a, b) => {
      const msA = Date.parse(a.updatedAt || a.createdAt || '') || 0;
      const msB = Date.parse(b.updatedAt || b.createdAt || '') || 0;
      return msB - msA;
    })[0];

  const lastDispatchedWasVideo = latestDispatched?.mode === 'video';
  const orderedPending = lastDispatchedWasVideo
    ? [...pendingPosts, ...pendingVideos]
    : [...pendingVideos, ...pendingPosts];

  return [...inFlight, ...orderedPending, ...rest];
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
