import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import { buildChromeInstallIntentUrl } from '../../../web/src/lib/authHelpers.js';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');

describe('PR #90 · Íconos PWA a color para accesos directos, Brave → Chrome, auto-actualización y reinstalación', () => {
  it('manifest.webmanifest define íconos PNG 96x96 y 192x192 en todos los accesos directos, maskable 512 y related_applications', () => {
    const raw = readFileSync(resolve(REPO_ROOT, 'apps/web/public/manifest.webmanifest'), 'utf-8');
    const manifest = JSON.parse(raw) as {
      background_color?: string;
      theme_color?: string;
      icons?: Array<{ src: string; purpose?: string }>;
      shortcuts?: Array<{ name: string; icons?: Array<{ src: string; sizes?: string }> }>;
      related_applications?: Array<{ platform: string; url: string }>;
    };

    assert.equal(manifest.background_color, '#040C1B');
    assert.equal(manifest.theme_color, '#040C1B');
    const maskable = manifest.icons?.find((i) => i.purpose === 'maskable');
    assert.ok(maskable && maskable.src.includes('cholofino-logo-maskable-512.png'));
    assert.equal(
      existsSync(resolve(REPO_ROOT, 'apps/web/public', maskable.src.replace(/^\//, '').replace(/\?.*$/, ''))),
      true
    );

    assert.ok(Array.isArray(manifest.shortcuts) && manifest.shortcuts.length >= 5);
    for (const sc of manifest.shortcuts) {
      assert.ok(Array.isArray(sc.icons) && sc.icons.length >= 2, `Faltan íconos en shortcut ${sc.name}`);
      assert.ok(sc.icons.some((i) => i.sizes === '96x96'));
      assert.ok(sc.icons.some((i) => i.sizes === '192x192'));
      for (const ic of sc.icons) {
        const diskPath = resolve(REPO_ROOT, 'apps/web/public', ic.src.replace(/^\//, '').replace(/\?.*$/, ''));
        assert.equal(existsSync(diskPath), true, `Falta archivo de shortcut: ${diskPath}`);
      }
    }

    assert.ok(
      manifest.related_applications?.some(
        (r) => r.platform === 'webapp' && r.url === 'https://cholofino.com/manifest.webmanifest'
      )
    );
  });

  it('buildChromeInstallIntentUrl genera salto Brave → Chrome con ?install_pwa=1 y fallback', () => {
    const intent = buildChromeInstallIntentUrl('https://cholofino.com/cuenca-hoy/');
    assert.ok(intent.startsWith('intent://cholofino.com/cuenca-hoy/?install_pwa=1#Intent;scheme=https;'));
    assert.ok(intent.includes('package=com.android.chrome;'));
    assert.ok(intent.includes('S.browser_fallback_url='));
  });

  it('BaseLayout y sw.js incluyen apple-touch-icon-180, Brave→Chrome, auto-actualización y detección de desinstalación', () => {
    assert.equal(
      existsSync(resolve(REPO_ROOT, 'apps/web/public/images/pwa/apple-touch-icon-180.png')),
      true
    );

    const layout = readFileSync(resolve(REPO_ROOT, 'apps/web/src/layouts/BaseLayout.astro'), 'utf-8');
    assert.ok(layout.includes('apple-touch-icon-180.png?v=3'));
    assert.ok(layout.includes('name="apple-mobile-web-app-capable" content="yes"'));
    assert.ok(layout.includes('id="pwaBraveOpenChromeLink"'));
    assert.ok(layout.includes('id="pwaUpdateToast"'));
    assert.ok(layout.includes("updateViaCache: 'none'"));
    assert.ok(layout.includes('getInstalledRelatedApps'));
    assert.ok(layout.includes('cholofino.pwa_was_installed'));
    assert.ok(layout.includes("install_pwa"));
    assert.equal(/\balert\s*\(/.test(layout), false);

    const sw = readFileSync(resolve(REPO_ROOT, 'apps/web/public/sw.js'), 'utf-8');
    assert.ok(sw.includes("const CACHE_NAME = 'cholofino-v6'"));
    assert.ok(sw.includes("SKIP_WAITING"));
    assert.ok(sw.includes("'/manifest.webmanifest'"));
  });
});
