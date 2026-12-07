export const DEFAULT_OUTBOX_GRACE_MS = 45 * 60 * 1000;

export interface OutboxFallbackEntry {
  slug: string;
  status?: string;
  createdAt?: string;
  updatedAt?: string;
}

/**
 * Evita que el lector RSS de respaldo (Nivel 2) republica una noticia ya despachada
 * o en proceso reciente dentro del outbox de Nivel 1 (evita duplicados a los ~80s).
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
    if (status === 'pending') {
      const ts = Date.parse(String(item.createdAt || item.updatedAt || ''));
      if (Number.isFinite(ts) && nowMs - ts < graceMs) {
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
