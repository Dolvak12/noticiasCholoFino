export interface MailProviderLink {
  name: string;
  url: string;
}

export interface InAppBrowserInfo {
  isInApp: boolean;
  platform: 'android' | 'ios' | 'other';
  chromeIntentUrl?: string;
}

/**
 * Detecta el proveedor web de correo a partir de la dirección ingresada
 * para ofrecer un atajo directo en 1 clic tras solicitar el enlace mágico.
 */
export function detectMailProvider(email: string): MailProviderLink | null {
  const domain = String(email || '').trim().split('@')[1]?.toLowerCase() || '';
  if (!domain) return null;

  if (domain === 'gmail.com' || domain === 'googlemail.com') {
    return { name: 'Abrir Gmail', url: 'https://mail.google.com' };
  }
  if (
    domain === 'outlook.com' ||
    domain === 'hotmail.com' ||
    domain === 'live.com' ||
    domain === 'msn.com'
  ) {
    return { name: 'Abrir Outlook', url: 'https://outlook.live.com' };
  }
  if (domain === 'yahoo.com' || domain === 'yahoo.es') {
    return { name: 'Abrir Yahoo', url: 'https://mail.yahoo.com' };
  }
  if (domain === 'zoho.com') {
    return { name: 'Abrir Zoho Mail', url: 'https://mail.zoho.com' };
  }
  if (domain === 'icloud.com' || domain === 'me.com') {
    return { name: 'Abrir iCloud Mail', url: 'https://www.icloud.com/mail' };
  }
  return null;
}

/**
 * Construye una URL intent:// para abrir el enlace actual directamente en Chrome Android
 * cuando el usuario llega desde un WebView embebido (Facebook, Instagram, Messenger).
 */
export function buildChromeIntentUrl(rawUrl: string): string {
  const clean = String(rawUrl || '').trim();
  const withoutProto = clean.replace(/^https?:\/\//i, '');
  if (!withoutProto) return '';
  return `intent://${withoutProto}#Intent;scheme=https;package=com.android.chrome;end`;
}

/**
 * Identifica si la página corre dentro de un navegador embebido (Facebook/Instagram/etc.)
 * donde Google OAuth está restringido y no aparece el diálogo nativo de PWA.
 */
export function detectInAppBrowser(
  userAgent: string,
  currentUrl?: string
): InAppBrowserInfo {
  const ua = String(userAgent || '');
  const isInApp =
    /(FBAN|FBAV|FB_IAB|FBIOS|Instagram|Line\/|MicroMessenger|LinkedInApp|\bwv\b)/i.test(ua);

  let platform: 'android' | 'ios' | 'other' = 'other';
  if (/Android/i.test(ua)) {
    platform = 'android';
  } else if (/iPhone|iPad|iPod/i.test(ua)) {
    platform = 'ios';
  }

  const info: InAppBrowserInfo = { isInApp, platform };
  if (isInApp && platform === 'android' && currentUrl) {
    const intentUrl = buildChromeIntentUrl(currentUrl);
    if (intentUrl) info.chromeIntentUrl = intentUrl;
  }
  return info;
}
