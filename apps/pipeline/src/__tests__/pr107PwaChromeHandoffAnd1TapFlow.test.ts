import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import {
  buildChromeInstallIntentUrl,
  resolvePwaSheetTriggerAction,
} from '../../../web/src/lib/authHelpers.js';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');

describe('PR #107 · Flujo PWA 1-toque en Chrome y salto directo desde Brave/WebView', () => {
  it('resolvePwaSheetTriggerAction evita NotAllowedError abriendo el BottomSheet si no hubo gesto directo del usuario', () => {
    assert.equal(
      resolvePwaSheetTriggerAction({
        fromUserGesture: false,
        hasDeferredPrompt: true,
        isBraveAndroid: false,
        isStandalone: false,
      }),
      'open_sheet'
    );

    assert.equal(
      resolvePwaSheetTriggerAction({
        fromUserGesture: true,
        hasDeferredPrompt: true,
        isBraveAndroid: false,
        isStandalone: false,
      }),
      'prompt_native'
    );

    assert.equal(
      resolvePwaSheetTriggerAction({
        fromUserGesture: true,
        hasDeferredPrompt: true,
        isBraveAndroid: true,
        isStandalone: false,
      }),
      'open_sheet'
    );

    assert.equal(
      resolvePwaSheetTriggerAction({
        fromUserGesture: true,
        hasDeferredPrompt: true,
        isBraveAndroid: false,
        isStandalone: true,
      }),
      'none'
    );
  });

  it('BaseLayout enruta WebView TopStrip y #pwaOpenChromeLink a buildChromeHandoffIntent con ?install_pwa=1', () => {
    const layout = readFileSync(
      resolve(REPO_ROOT, 'apps/web/src/layouts/BaseLayout.astro'),
      'utf-8'
    );

    assert.ok(layout.includes('id="pwaHandoffBadge"'));
    assert.ok(layout.includes('id="pwaPreparingState"'));
    assert.ok(layout.includes('id="pwaInstalledToast"'));
    assert.ok(layout.includes('openBtn.href = buildChromeHandoffIntent(window.location.href)'));
    assert.ok(layout.includes('chromeBtn.href = buildChromeHandoffIntent(rawUrl)'));
    assert.ok(layout.includes('if (fromUserGesture && deferredInstallPrompt && !isBraveAndroidNow)'));
    assert.ok(layout.includes('openPwaInstallSheet({ fromUserGesture: true })'));
    assert.equal(layout.includes('data-pwa-fab'), false);
    assert.equal(/\balert\s*\(/.test(layout), false);
    assert.equal(/define:vars/.test(layout), false);

    const intent = buildChromeInstallIntentUrl('https://cholofino.com/denuncias/');
    assert.ok(intent.includes('install_pwa=1'));
    assert.ok(intent.includes('package=com.android.chrome;'));
    assert.ok(intent.includes('S.browser_fallback_url='));
  });

  it('Header mantiene [data-open-pwa] compacto con etiqueta visible App sin ocultar texto detrás de sr-only', () => {
    const header = readFileSync(
      resolve(REPO_ROOT, 'apps/web/src/components/Header.astro'),
      'utf-8'
    );
    assert.ok(header.includes('data-open-pwa'));
    assert.ok(header.includes('data-pwa-header-btn'));
    assert.ok(header.includes('data-pwa-ready-dot'));
    assert.ok(header.includes('<span class="leading-none">App</span>'));
    assert.equal(header.includes('<span class="sr-only">App</span>'), false);
    // PR #151 eliminó el azulado-negro (#0b1120) y fijó carbón neutro (#141413)
    assert.ok(header.includes('#141413'));
    assert.equal(header.includes('#0b1120'), false);
    assert.equal(header.includes('#090d16'), false);
  });
});
