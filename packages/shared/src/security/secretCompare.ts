import { timingSafeEqual } from 'node:crypto';

/**
 * Compares an incoming secret string against an expected secret in constant time.
 * Always fails closed when the expected secret is empty or byte lengths differ.
 */
export function safeCompareSecret(actual: string, expected: string): boolean {
  if (!expected || !actual) return false;
  const a = Buffer.from(actual, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Validates an HTTP `Authorization: Bearer <secret>` header using constant-time comparison.
 */
export function isAuthorizedBearerSecret(
  authHeader: string | string[] | undefined,
  expectedSecret: string | undefined
): boolean {
  const expected = expectedSecret?.trim() || '';
  if (!expected) return false;
  const rawHeader = Array.isArray(authHeader) ? authHeader[0] : authHeader;
  const incoming = String(rawHeader || '').trim();
  return safeCompareSecret(incoming, `Bearer ${expected}`);
}
