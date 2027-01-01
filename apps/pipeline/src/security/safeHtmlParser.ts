import { parseHTML } from 'linkedom';

/**
 * Capa defensiva de tamaño y profundidad antes de invocar `linkedom`/`parseHTML()`
 * para mitigar riesgos de DoS / stack-overflow en `domutils <= 4.0.2`.
 */

export const MAX_RAW_HTML_BYTES = 2 * 1024 * 1024; // 2 MB
export const MAX_STRIPPED_HTML_BYTES = 512 * 1024; // 512 KB
export const MAX_SAFE_HTML_TAG_DEPTH = 96;
export const MAX_SAFE_HTML_OPEN_TAGS = 12_000;

export type SafeHtmlRejectReason =
  | 'empty_html'
  | 'raw_html_too_large'
  | 'stripped_html_too_large'
  | 'html_nesting_too_deep'
  | 'html_too_many_tags';

export interface SafeHtmlPrepResult {
  safe: boolean;
  html: string;
  reason?: SafeHtmlRejectReason;
  maxDepthObserved: number;
  openTagsCount: number;
}

export interface SafeHtmlOptions {
  maxRawBytes?: number;
  maxStrippedBytes?: number;
  maxDepth?: number;
  maxOpenTags?: number;
}

const VOID_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);

function stripNoisyBlocks(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<svg\b[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<iframe\b[\s\S]*?<\/iframe>/gi, ' ')
    .replace(/<template\b[\s\S]*?<\/template>/gi, ' ');
}

/**
 * Valida y limpia HTML externo en tiempo lineal O(n) antes de construir el DOM.
 */
export function prepareSafeHtmlInput(
  html: string,
  options: SafeHtmlOptions = {}
): SafeHtmlPrepResult {
  const maxRawBytes = options.maxRawBytes ?? MAX_RAW_HTML_BYTES;
  const maxStrippedBytes = options.maxStrippedBytes ?? MAX_STRIPPED_HTML_BYTES;
  const maxDepth = options.maxDepth ?? MAX_SAFE_HTML_TAG_DEPTH;
  const maxOpenTags = options.maxOpenTags ?? MAX_SAFE_HTML_OPEN_TAGS;

  if (!html || !html.trim()) {
    return {
      safe: false,
      html: '',
      reason: 'empty_html',
      maxDepthObserved: 0,
      openTagsCount: 0,
    };
  }

  if (Buffer.byteLength(html, 'utf8') > maxRawBytes) {
    return {
      safe: false,
      html: '',
      reason: 'raw_html_too_large',
      maxDepthObserved: 0,
      openTagsCount: 0,
    };
  }

  const stripped = stripNoisyBlocks(html);
  if (Buffer.byteLength(stripped, 'utf8') > maxStrippedBytes) {
    return {
      safe: false,
      html: '',
      reason: 'stripped_html_too_large',
      maxDepthObserved: 0,
      openTagsCount: 0,
    };
  }

  let depth = 0;
  let maxDepthObserved = 0;
  let openTagsCount = 0;
  const len = stripped.length;
  let i = 0;

  while (i < len) {
    const lt = stripped.indexOf('<', i);
    if (lt === -1) break;
    const gt = stripped.indexOf('>', lt + 1);
    if (gt === -1) break;

    const inner = stripped.slice(lt + 1, gt);
    i = gt + 1;

    if (!inner) continue;
    const first = inner[0]!;
    if (first === '!' || first === '?') continue;

    const isClosing = first === '/';
    const nameStart = isClosing ? 1 : 0;
    let nameEnd = nameStart;
    while (nameEnd < inner.length) {
      const ch = inner.charCodeAt(nameEnd);
      const isAlphaNum =
        (ch >= 65 && ch <= 90) ||
        (ch >= 97 && ch <= 122) ||
        (ch >= 48 && ch <= 57) ||
        ch === 45;
      if (!isAlphaNum) break;
      nameEnd += 1;
    }

    if (nameEnd === nameStart) continue;
    const tagName = inner.slice(nameStart, nameEnd).toLowerCase();
    if (VOID_TAGS.has(tagName)) continue;

    if (isClosing) {
      if (depth > 0) depth -= 1;
      continue;
    }

    const trimmedEnd = inner.trimEnd();
    if (trimmedEnd.endsWith('/')) continue;

    openTagsCount += 1;
    depth += 1;
    if (depth > maxDepthObserved) maxDepthObserved = depth;

    if (maxDepthObserved > maxDepth) {
      return {
        safe: false,
        html: '',
        reason: 'html_nesting_too_deep',
        maxDepthObserved,
        openTagsCount,
      };
    }

    if (openTagsCount > maxOpenTags) {
      return {
        safe: false,
        html: '',
        reason: 'html_too_many_tags',
        maxDepthObserved,
        openTagsCount,
      };
    }
  }

  return {
    safe: true,
    html: stripped,
    maxDepthObserved,
    openTagsCount,
  };
}

export type SafeParseHtmlResult =
  | { ok: true; document: ReturnType<typeof parseHTML>['document'] }
  | { ok: false; reason: string };

/**
 * Único punto de entrada autorizado a `linkedom.parseHTML()` en `apps/pipeline/src/`.
 */
export function safeParseHtml(
  html: string,
  options: SafeHtmlOptions = {}
): SafeParseHtmlResult {
  const prep = prepareSafeHtmlInput(html, options);
  if (!prep.safe) {
    return { ok: false, reason: prep.reason ?? 'rejected' };
  }
  try {
    const { document } = parseHTML(prep.html);
    return { ok: true, document };
  } catch (err) {
    return {
      ok: false,
      reason: err instanceof Error ? err.name || 'parse_error' : 'parse_error',
    };
  }
}
