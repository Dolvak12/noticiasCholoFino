export const DEFAULT_OUTBOX_GRACE_MS = 180 * 60 * 1000;
export const DEFAULT_VIDEO_OUTBOX_GRACE_MS = 360 * 60 * 1000;

export interface OutboxFallbackEntry {
  slug: string;
  status?: string;
  mode?: string;
  lastError?: string;
  createdAt?: string;
  updatedAt?: string;
}

/**
 * Evita que el lector RSS de respaldo (Nivel 2) republique una noticia ya despachada,
 * en proceso dentro de la ventana de gracia (3h posts / 6h videos) o marcada como duplicada.
 */
export function isSuppressedByActiveOutbox(
  slug: string,
  outboxItems: readonly OutboxFallbackEntry[],
  nowMs = Date.now(),
  graceMs = DEFAULT_OUTBOX_GRACE_MS
): boolean {
  const cleanSlug = String(slug || '').trim();
  if (!cleanSlug) return false;

  for (const item of outboxItems) {
    if (!item || item.slug !== cleanSlug) continue;
    const status = String(item.status || '').trim();
    if (
      status === 'done' ||
      status === 'posted_needs_story' ||
      status === 'posted_needs_comment'
    ) {
      return true;
    }
    if (status === 'failed' && /duplicate|already-posted/i.test(String(item.lastError || ''))) {
      return true;
    }
    if (status === 'pending') {
      const effectiveGraceMs =
        item.mode === 'video' ? Math.max(graceMs, DEFAULT_VIDEO_OUTBOX_GRACE_MS) : graceMs;
      const ts = Date.parse(String(item.createdAt || item.updatedAt || ''));
      if (Number.isFinite(ts) && nowMs - ts < effectiveGraceMs) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Recorta descripciones para RSS sin cortar palabras u oraciones a la mitad.
 */
export function truncateCleanSentence(text: string, maxLen = 360): string {
  const normalized = String(text || '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (normalized.length <= maxLen) return normalized;

  const slice = normalized.slice(0, maxLen).trimEnd();
  const minBoundary = Math.floor(maxLen * 0.55);

  let bestStop = -1;
  for (let i = slice.length - 1; i >= minBoundary; i--) {
    const ch = slice[i];
    if (ch === '.' || ch === '!' || ch === '?') {
      bestStop = i + 1;
      break;
    }
  }
  if (bestStop >= minBoundary) {
    return slice.slice(0, bestStop).trim();
  }

  const lastSpace = slice.lastIndexOf(' ');
  if (lastSpace >= Math.floor(maxLen * 0.4)) {
    return slice.slice(0, lastSpace).trim();
  }

  return slice;
}
