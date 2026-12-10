const FACEBOOK_ALLOWED_HOSTS = new Set([
  'www.facebook.com',
  'facebook.com',
  'm.facebook.com',
  'web.facebook.com',
  'fb.watch',
]);

export interface ParsedFacebookVideo {
  canonicalUrl: string;
  embedUrl: string;
  isReel: boolean;
}

/**
 * Elimina HTML crudo, scripts y espacios redundantes sin usar DOM inseguro.
 */
export function sanitizeText(input: unknown): string {
  const raw = String(input ?? '');
  return raw
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Valida que una URL externa sea HTTPS segura sin credenciales embebidas.
 */
export function assertSafeHttpsUrl(rawUrl: string): string {
  const parsed = new URL(rawUrl.trim());
  if (parsed.protocol !== 'https:') {
    throw new Error(`Protocolo no permitido (se requiere https): ${parsed.protocol}`);
  }
  if (parsed.username || parsed.password) {
    throw new Error('URL con credenciales embebidas no permitida');
  }
  return parsed.toString();
}

/**
 * Permite únicamente rutas locales bajo /images/ o URLs HTTPS externas limpias.
 */
export function isSafeHttpOrLocalImage(value: string): boolean {
  const v = String(value || '').trim();
  if (!v) return false;
  if (v.startsWith('/images/') && !v.includes('..')) {
    return /^\/images\/[a-zA-Z0-9/_.-]+$/.test(v);
  }
  try {
    assertSafeHttpsUrl(v);
    return true;
  } catch {
    return false;
  }
}

/**
 * Valida una URL de video o Reel de Facebook y construye su URL oficial de embed.
 * Rechaza cualquier dominio fuera de la allowlist oficial de Meta.
 */
export function parseFacebookVideoUrl(rawUrl: string): ParsedFacebookVideo | null {
  try {
    const u = new URL(String(rawUrl || '').trim());
    if (u.protocol !== 'https:') return null;
    const host = u.hostname.toLowerCase();
    if (!FACEBOOK_ALLOWED_HOSTS.has(host)) return null;
    if (u.username || u.password) return null;

    const path = u.pathname;
    const isReel = /\/reel\//i.test(path);
    const isVideo =
      isReel ||
      /\/videos\//i.test(path) ||
      /^\/watch\/?$/i.test(path) ||
      host === 'fb.watch' ||
      u.searchParams.has('v');

    if (!isVideo) return null;

    const canonicalUrl = u.toString();
    const sizeParams = isReel ? '&width=360&height=640' : '';
    const embedUrl = `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(canonicalUrl)}&show_text=false${sizeParams}&t=0`;

    return {
      canonicalUrl,
      embedUrl,
      isReel,
    };
  } catch {
    return null;
  }
}

/**
 * Convierte un titular en un slug URL limpio en español.
 */
export function slugify(text: string, maxLength = 78): string {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLength)
    .replace(/-+$/g, '');
}
