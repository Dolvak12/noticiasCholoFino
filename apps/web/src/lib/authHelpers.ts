export interface MailProviderLink {
  name: string;
  url: string;
}

export type InAppAppName =
  | 'Facebook'
  | 'Instagram'
  | 'TikTok'
  | 'WhatsApp'
  | 'Telegram'
  | 'X'
  | 'LinkedIn'
  | 'app';

export interface InAppBrowserInfo {
  isInApp: boolean;
  platform: 'android' | 'ios' | 'other';
  appName?: InAppAppName;
  chromeIntentUrl?: string;
  externalIntentUrl?: string;
  braveIntentUrl?: string;
}

export type PwaInstallMode =
  | 'native'
  | 'inapp'
  | 'brave_android'
  | 'android_browser'
  | 'ios_safari'
  | 'ios_other'
  | 'brave_desktop'
  | 'desktop';

export interface PwaBrowserContext {
  mode: PwaInstallMode;
  isInApp: boolean;
  appName: InAppAppName;
  platform: 'android' | 'ios' | 'other';
  browserFamily: 'brave' | 'samsung' | 'firefox' | 'chrome' | 'safari' | 'other';
}

const IN_APP_WEBVIEW_RE =
  /(FBAN|FBAV|FB_IAB|FBIOS|Instagram|TikTok|BytedanceWebview|musical_ly|WhatsApp|Snapchat|Twitter|Telegram|Threads|Line\/|MicroMessenger|LinkedInApp|\bwv\b)/i;

function detectInAppAppName(ua: string): InAppAppName {
  if (/FBAN|FBAV|FB_IAB|FBIOS/i.test(ua)) return 'Facebook';
  if (/Instagram/i.test(ua)) return 'Instagram';
  if (/TikTok|BytedanceWebview|musical_ly/i.test(ua)) return 'TikTok';
  if (/WhatsApp/i.test(ua)) return 'WhatsApp';
  if (/Telegram/i.test(ua)) return 'Telegram';
  if (/Twitter/i.test(ua)) return 'X';
  if (/LinkedInApp/i.test(ua)) return 'LinkedIn';
  return 'app';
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
 * Construye una URL intent:// para saltar de Brave Android hacia Chrome añadiendo ?install_pwa=1
 * y conservar fallback seguro si Chrome no está instalado.
 */
export function buildChromeInstallIntentUrl(rawUrl: string): string {
  const clean = String(rawUrl || '').trim();
  if (!clean) return '';
  let withParam = clean;
  try {
    const parsed = new URL(clean);
    parsed.searchParams.set('install_pwa', '1');
    withParam = parsed.toString();
  } catch {
    withParam = clean.includes('install_pwa=')
      ? clean
      : `${clean}${clean.includes('?') ? '&' : '?'}install_pwa=1`;
  }
  const withoutProto = withParam.replace(/^https?:\/\//i, '');
  if (!withoutProto) return '';
  return `intent://${withoutProto}#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(withParam)};end`;
}

/**
 * Construye una URL intent:// genérica que abre el enlace en el navegador externo
 * predeterminado de Android (Brave, Chrome, Samsung Internet, Firefox) con fallback seguro.
 */
export function buildAndroidBrowserIntentUrl(rawUrl: string): string {
  const clean = String(rawUrl || '').trim();
  const withoutProto = clean.replace(/^https?:\/\//i, '');
  if (!withoutProto) return '';
  return `intent://${withoutProto}#Intent;scheme=https;action=android.intent.action.VIEW;category=android.intent.category.BROWSABLE;S.browser_fallback_url=${encodeURIComponent(clean)};end`;
}

/**
 * Construye una URL intent:// específica para abrir el enlace actual en Brave para Android.
 */
export function buildBraveIntentUrl(rawUrl: string): string {
  const clean = String(rawUrl || '').trim();
  const withoutProto = clean.replace(/^https?:\/\//i, '');
  if (!withoutProto) return '';
  return `intent://${withoutProto}#Intent;scheme=https;package=com.brave.browser;S.browser_fallback_url=${encodeURIComponent(clean)};end`;
}

/**
 * Identifica si la página corre dentro de un navegador embebido (Facebook/Instagram/TikTok/etc.)
 * donde Google OAuth está restringido y no aparece el diálogo nativo de PWA.
 */
export function detectInAppBrowser(
  userAgent: string,
  currentUrl?: string
): InAppBrowserInfo {
  const ua = String(userAgent || '');
  const isInApp = IN_APP_WEBVIEW_RE.test(ua);

  let platform: 'android' | 'ios' | 'other' = 'other';
  if (/Android/i.test(ua)) {
    platform = 'android';
  } else if (/iPhone|iPad|iPod/i.test(ua)) {
    platform = 'ios';
  }

  const info: InAppBrowserInfo = { isInApp, platform };
  if (isInApp) {
    info.appName = detectInAppAppName(ua);
  }
  if (isInApp && platform === 'android' && currentUrl) {
    const intentUrl = buildChromeIntentUrl(currentUrl);
    if (intentUrl) info.chromeIntentUrl = intentUrl;
    const extIntent = buildAndroidBrowserIntentUrl(currentUrl);
    if (extIntent) info.externalIntentUrl = extIntent;
    const braveIntent = buildBraveIntentUrl(currentUrl);
    if (braveIntent) info.braveIntentUrl = braveIntent;
  }
  return info;
}

/**
 * Clasifica el entorno real del teléfono o navegador (WebView embebido, Brave Android/Desktop/iOS,
 * Samsung Internet, Firefox, Safari o Chromium nativo) para mostrar la guía de instalación exacta.
 */
export function detectPwaBrowserContext(input: {
  userAgent: string;
  isBrave?: boolean;
  isStandalone?: boolean;
  hasDeferredPrompt?: boolean;
}): PwaBrowserContext {
  const ua = String(input.userAgent || '');
  const isBrave = Boolean(input.isBrave || /\bBrave\b/i.test(ua));
  const inAppInfo = detectInAppBrowser(ua);
  const appName = inAppInfo.appName || 'app';
  const platform = inAppInfo.platform;

  let browserFamily: PwaBrowserContext['browserFamily'] = 'other';
  if (isBrave) {
    browserFamily = 'brave';
  } else if (/SamsungBrowser/i.test(ua)) {
    browserFamily = 'samsung';
  } else if (/Firefox|FxiOS/i.test(ua)) {
    browserFamily = 'firefox';
  } else if (/CriOS|Chrome|Chromium|Edg/i.test(ua)) {
    browserFamily = 'chrome';
  } else if (/Safari/i.test(ua)) {
    browserFamily = 'safari';
  }

  if (input.hasDeferredPrompt) {
    return { mode: 'native', isInApp: inAppInfo.isInApp, appName, platform, browserFamily };
  }
  if (inAppInfo.isInApp) {
    return { mode: 'inapp', isInApp: true, appName, platform, browserFamily };
  }
  if (platform === 'android') {
    return {
      mode: isBrave ? 'brave_android' : 'android_browser',
      isInApp: false,
      appName,
      platform,
      browserFamily,
    };
  }
  if (platform === 'ios') {
    const isRealSafari =
      /Safari/i.test(ua) && !isBrave && !/CriOS|FxiOS|EdgiOS|OPiOS/i.test(ua);
    return {
      mode: isRealSafari ? 'ios_safari' : 'ios_other',
      isInApp: false,
      appName,
      platform,
      browserFamily,
    };
  }
  return {
    mode: isBrave ? 'brave_desktop' : 'desktop',
    isInApp: false,
    appName,
    platform,
    browserFamily,
  };
}

export type PwaSheetTriggerAction = 'none' | 'prompt_native' | 'open_sheet';

/**
 * Evita NotAllowedError en Chrome: deferredInstallPrompt.prompt() solo se invoca tras gesto directo
 * del usuario; si se abre automáticamente (ej. llegada con ?install_pwa=1), muestra el BottomSheet.
 */
export function resolvePwaSheetTriggerAction(input: {
  fromUserGesture: boolean;
  hasDeferredPrompt: boolean;
  isBraveAndroid: boolean;
  isStandalone: boolean;
}): PwaSheetTriggerAction {
  if (input.isStandalone) return 'none';
  if (input.fromUserGesture && input.hasDeferredPrompt && !input.isBraveAndroid) {
    return 'prompt_native';
  }
  return 'open_sheet';
}
