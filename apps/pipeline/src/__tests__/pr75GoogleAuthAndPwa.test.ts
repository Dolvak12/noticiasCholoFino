import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import {
  buildChromeIntentUrl,
  detectInAppBrowser,
  detectMailProvider,
} from '../../../web/src/lib/authHelpers.js';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');

describe('PR #75 · Login Google 1-Tap, Escape WebView y PWA sin fricción', () => {
  it('detectMailProvider identifica Gmail, Outlook, Yahoo, Zoho e iCloud y retorna null en dominios privados', () => {
    assert.deepEqual(detectMailProvider('vecino@gmail.com'), {
      name: 'Abrir Gmail',
      url: 'https://mail.google.com',
    });
    assert.deepEqual(detectMailProvider('cuenca@outlook.com'), {
      name: 'Abrir Outlook',
      url: 'https://outlook.live.com',
    });
    assert.deepEqual(detectMailProvider('lector@hotmail.com'), {
      name: 'Abrir Outlook',
      url: 'https://outlook.live.com',
    });
    assert.deepEqual(detectMailProvider('reporte@yahoo.es'), {
      name: 'Abrir Yahoo',
      url: 'https://mail.yahoo.com',
    });
    assert.deepEqual(detectMailProvider('info@zoho.com'), {
      name: 'Abrir Zoho Mail',
      url: 'https://mail.zoho.com',
    });
    assert.deepEqual(detectMailProvider('user@icloud.com'), {
      name: 'Abrir iCloud Mail',
      url: 'https://www.icloud.com/mail',
    });
    assert.equal(detectMailProvider('ciudadano@municipio.gob.ec'), null);
    assert.equal(detectMailProvider(''), null);
  });

  it('detectInAppBrowser y buildChromeIntentUrl detectan Facebook/Instagram en Android e iOS', () => {
    const androidFbUa =
      'Mozilla/5.0 (Linux; Android 14; SM-S918B wv) AppleWebKit/537.36 [FBAN/FB4A;FBAV/440.0;FBIOS;]';
    const androidInfo = detectInAppBrowser(androidFbUa, 'https://cholofino.com/denuncias/');
    assert.equal(androidInfo.isInApp, true);
    assert.equal(androidInfo.platform, 'android');
    assert.equal(
      androidInfo.chromeIntentUrl,
      'intent://cholofino.com/denuncias/#Intent;scheme=https;package=com.android.chrome;end'
    );
    assert.equal(
      buildChromeIntentUrl('https://cholofino.com/denuncias/'),
      'intent://cholofino.com/denuncias/#Intent;scheme=https;package=com.android.chrome;end'
    );

    const iosIgUa =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Instagram 321.0';
    const iosInfo = detectInAppBrowser(iosIgUa, 'https://cholofino.com/denuncias/');
    assert.equal(iosInfo.isInApp, true);
    assert.equal(iosInfo.platform, 'ios');
    assert.equal(iosInfo.chromeIntentUrl, undefined);

    const chromeUa =
      'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Mobile Safari/537.36';
    assert.equal(detectInAppBrowser(chromeUa, 'https://cholofino.com/denuncias/').isInApp, false);
  });

  it('denuncias.astro prioriza Google OAuth arriba, panel móvil primero, escape WebView y atajo a correo', () => {
    const src = readFileSync(resolve(REPO_ROOT, 'apps/web/src/pages/denuncias.astro'), 'utf-8');
    assert.ok(src.includes('id="googleSignInBtn"'));
    assert.ok(src.includes("provider: 'google'"));
    assert.ok(src.includes('signInWithOAuth'));
    assert.ok(src.includes('id="inAppAuthBanner"'));
    assert.ok(src.includes('id="magicSentPanel"'));
    assert.ok(src.includes('id="openMailProviderBtn"'));
    assert.ok(src.includes('order-1 lg:order-2 lg:col-span-5'));
  });

  it('manifest.webmanifest y sw.js cumplen instalación rica, screenshots existentes y cache offline de /denuncias/', () => {
    const manifestRaw = readFileSync(resolve(REPO_ROOT, 'apps/web/public/manifest.webmanifest'), 'utf-8');
    const manifest = JSON.parse(manifestRaw) as {
      id?: string;
      screenshots?: Array<{ src: string; form_factor?: string }>;
      icons?: Array<{ src: string }>;
      shortcuts?: Array<{ url: string }>;
    };

    assert.equal(manifest.id, '/');
    assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 2);
    assert.ok(Array.isArray(manifest.shortcuts) && manifest.shortcuts.some((s) => s.url === '/denuncias/'));
    assert.ok(Array.isArray(manifest.screenshots) && manifest.screenshots.length >= 2);
    assert.ok(manifest.screenshots.some((s) => s.form_factor === 'narrow'));
    assert.ok(manifest.screenshots.some((s) => s.form_factor === 'wide'));
    for (const shot of manifest.screenshots) {
      const cleanPath = shot.src.replace(/^\//, '').replace(/\?.*$/, '');
      assert.equal(
        existsSync(resolve(REPO_ROOT, 'apps/web/public', cleanPath)),
        true,
        `Falta archivo screenshot PWA: ${cleanPath}`
      );
    }

    const swSrc = readFileSync(resolve(REPO_ROOT, 'apps/web/public/sw.js'), 'utf-8');
    assert.ok(swSrc.includes("const CACHE_NAME = 'cholofino-v6'"));
    assert.ok(swSrc.includes("'/denuncias/'"));
    assert.ok(swSrc.includes("url.pathname.startsWith('/api/')"));
  });

  it('Header y BaseLayout ofrecen botón App en 1 toque y BottomSheet PWA sin alert() nativo', () => {
    const headerSrc = readFileSync(resolve(REPO_ROOT, 'apps/web/src/components/Header.astro'), 'utf-8');
    const layoutSrc = readFileSync(resolve(REPO_ROOT, 'apps/web/src/layouts/BaseLayout.astro'), 'utf-8');
    assert.ok(headerSrc.includes('data-open-pwa'));
    assert.ok(headerSrc.includes('data-pwa-header-btn'));
    assert.ok(layoutSrc.includes('id="pwaBackdrop"'));
    assert.ok(layoutSrc.includes('id="pwaInAppGuide"'));
    assert.ok(layoutSrc.includes('id="pwaIosGuide"'));
    assert.equal(/\balert\s*\(/.test(layoutSrc), false);
  });
});
