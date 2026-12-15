import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');

describe('PR #91 · iOS PWA status bar contrast y safe-area superior', () => {
  it('BaseLayout usa apple-mobile-web-app-status-bar-style default y sincroniza meta theme-color', () => {
    const layout = readFileSync(resolve(REPO_ROOT, 'apps/web/src/layouts/BaseLayout.astro'), 'utf-8');

    assert.ok(layout.includes('<meta name="apple-mobile-web-app-status-bar-style" content="default" />'));
    assert.equal(layout.includes('black-translucent'), false);
    assert.ok(layout.includes('meta[name="theme-color"]'));
    assert.ok(layout.includes('#121212'));
    assert.ok(layout.includes('#ffffff'));
    assert.ok(layout.includes('__cfSyncThemeColor'));
  });

  it('global.css protege header y barra de lectura con env(safe-area-inset-top) en standalone', () => {
    const css = readFileSync(resolve(REPO_ROOT, 'apps/web/src/styles/global.css'), 'utf-8');

    assert.ok(css.includes('@media (display-mode: standalone)'));
    assert.ok(css.includes('padding-left: env(safe-area-inset-left, 0px)'));
    assert.ok(css.includes('padding-right: env(safe-area-inset-right, 0px)'));
    assert.ok(css.includes('padding-top: env(safe-area-inset-top, 0px)'));
    assert.ok(css.includes('top: env(safe-area-inset-top, 0px)'));
  });
});
