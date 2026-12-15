import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import {
  buildAndroidBrowserIntentUrl,
  buildBraveIntentUrl,
  detectInAppBrowser,
  detectPwaBrowserContext,
} from '../../../web/src/lib/authHelpers.js';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');

describe('PR #87 · Ergonomía móvil, Brave y navegadores embebidos WebView', () => {
  it('detectInAppBrowser identifica Facebook, Instagram, TikTok, WhatsApp, Telegram, X, LinkedIn y WebViews Android', () => {
    const url = 'https://cholofino.com/denuncias/';
    const cases: Array<[string, string]> = [
      ['Mozilla/5.0 (Linux; Android 14; Pixel 8) [FBAN/FB4A;FBAV/450.0;]', 'Facebook'],
      ['Mozilla/5.0 (iPhone; CPU iPhone OS 17_4) Instagram 321.0', 'Instagram'],
      ['Mozilla/5.0 (Linux; Android 14; BytedanceWebview/d8a) TikTok 33.1', 'TikTok'],
      ['Mozilla/5.0 (Linux; Android 14) WhatsApp/2.24.5', 'WhatsApp'],
      ['Mozilla/5.0 (Linux; Android 14; Telegram Android)', 'Telegram'],
      ['Mozilla/5.0 (iPhone; CPU iPhone OS 17_4) Twitter for iPhone', 'X'],
      ['Mozilla/5.0 (Linux; Android 14) LinkedInApp', 'LinkedIn'],
    ];

    for (const [ua, expectedApp] of cases) {
      const info = detectInAppBrowser(ua, url);
      assert.equal(info.isInApp, true, `Debe detectar WebView para ${expectedApp}`);
      assert.equal(info.appName, expectedApp);
      if (info.platform === 'android') {
        assert.equal(info.externalIntentUrl, buildAndroidBrowserIntentUrl(url));
        assert.equal(info.braveIntentUrl, buildBraveIntentUrl(url));
      }
    }

    const normalBraveAndroid =
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/124.0.0.0 Mobile Safari/537.36';
    assert.equal(detectInAppBrowser(normalBraveAndroid, url).isInApp, false);
  });

  it('buildAndroidBrowserIntentUrl y buildBraveIntentUrl generan intents con fallback seguro', () => {
    const url = 'https://cholofino.com/actualidad/nota/?a=1';
    const ext = buildAndroidBrowserIntentUrl(url);
    assert.ok(ext.startsWith('intent://cholofino.com/actualidad/nota/?a=1#Intent;scheme=https;'));
    assert.ok(ext.includes('action=android.intent.action.VIEW'));
    assert.ok(ext.includes('S.browser_fallback_url='));

    const brave = buildBraveIntentUrl(url);
    assert.ok(brave.includes('package=com.brave.browser;'));
    assert.ok(brave.includes('S.browser_fallback_url='));
  });

  it('detectPwaBrowserContext clasifica los 8 modos reales sin mostrar guía desktop en móvil ni Brave', () => {
    const androidUa =
      'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 Chrome/124.0.0.0 Mobile Safari/537.36';
    const iosSafariUa =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
    const iosCriOsUa =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 CriOS/124.0.6367.88 Mobile/15E148 Safari/604.1';
    const desktopUa =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36';

    assert.equal(
      detectPwaBrowserContext({ userAgent: androidUa, hasDeferredPrompt: true }).mode,
      'native'
    );
    assert.equal(
      detectPwaBrowserContext({
        userAgent: `${androidUa} [FBAN/FB4A;FBAV/450.0;]`,
        hasDeferredPrompt: false,
      }).mode,
      'inapp'
    );
    assert.equal(
      detectPwaBrowserContext({ userAgent: androidUa, isBrave: true }).mode,
      'brave_android'
    );
    assert.equal(
      detectPwaBrowserContext({ userAgent: androidUa, isBrave: false }).mode,
      'android_browser'
    );
    assert.equal(detectPwaBrowserContext({ userAgent: iosSafariUa }).mode, 'ios_safari');
    assert.equal(
      detectPwaBrowserContext({ userAgent: iosCriOsUa, isBrave: true }).mode,
      'ios_other'
    );
    assert.equal(
      detectPwaBrowserContext({ userAgent: desktopUa, isBrave: true }).mode,
      'brave_desktop'
    );
    assert.equal(
      detectPwaBrowserContext({ userAgent: desktopUa, isBrave: false }).mode,
      'desktop'
    );
  });

  it('BaseLayout, denuncias, MobileBottomNav y global.css incluyen franja WebView, z-60 y soporte Brave', () => {
    const layout = readFileSync(
      resolve(REPO_ROOT, 'apps/web/src/layouts/BaseLayout.astro'),
      'utf-8'
    );
    assert.ok(layout.includes('id="inAppTopStrip"'));
    assert.ok(layout.includes('id="pwaBraveAndroidGuide"'));
    assert.ok(layout.includes('id="pwaAndroidGuide"'));
    assert.ok(layout.includes('id="pwaInAppCopyBtn"'));
    assert.ok(layout.includes('z-[60] max-h-[85dvh] overflow-y-auto'));
    assert.ok(layout.includes('navigator.brave'));
    assert.equal(/\balert\s*\(/.test(layout), false);

    const denuncias = readFileSync(
      resolve(REPO_ROOT, 'apps/web/src/pages/denuncias.astro'),
      'utf-8'
    );
    assert.ok(denuncias.includes('id="inAppOpenExternalLink"'));
    assert.ok(denuncias.includes('id="inAppOpenBraveLink"'));
    assert.ok(denuncias.includes('id="inAppOpenChromeLink"'));

    const css = readFileSync(resolve(REPO_ROOT, 'apps/web/src/styles/global.css'), 'utf-8');
    assert.ok(css.includes(':root:not([data-inapp="true"]) #inAppTopStrip'));
    assert.ok(css.includes('overscroll-behavior-y: contain'));

    const nav = readFileSync(
      resolve(REPO_ROOT, 'apps/web/src/components/MobileBottomNav.astro'),
      'utf-8'
    );
    assert.ok(nav.includes('touch-manipulation select-none'));
  });
});
