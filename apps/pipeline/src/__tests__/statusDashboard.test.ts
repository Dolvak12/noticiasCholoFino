import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import {
  buildPipelineStatusSnapshot,
  formatOutboxReasonLabel,
} from '../../../web/src/lib/pipelineStatus.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PIPELINE_ROOT = resolve(__dirname, '../..');
const REPO_ROOT = resolve(PIPELINE_ROOT, '../..');

describe('Paso 3 · Panel operativo de estado (/estado/ y /estado-stats.json)', () => {
  it('mantiene /estado/ fuera de índices y sitemaps y sin atributos define:vars XSS', () => {
    const estadoAstro = readFileSync(
      resolve(REPO_ROOT, 'apps/web/src/pages/estado/index.astro'),
      'utf-8'
    );
    assert.ok(estadoAstro.includes('noindex={true}'));
    assert.equal(estadoAstro.includes('define:vars'), false);

    const robotsTs = readFileSync(
      resolve(REPO_ROOT, 'apps/web/src/pages/robots.txt.ts'),
      'utf-8'
    );
    assert.ok(robotsTs.includes('Disallow: /estado/'));

    const sitemapTs = readFileSync(
      resolve(REPO_ROOT, 'apps/web/src/pages/sitemap.xml.ts'),
      'utf-8'
    );
    assert.equal(sitemapTs.includes('/estado'), false);
  });

  it('construye snapshot sanitizado sin rutas locales ni secretos en /estado-stats.json', () => {
    const snapshot = buildPipelineStatusSnapshot(REPO_ROOT);
    const serialized = JSON.stringify(snapshot);

    assert.equal(snapshot.throughput7d.length, 7);
    assert.ok(snapshot.editorial.cuencaPhotosCount >= 45);
    assert.ok(snapshot.editorial.cuencaBrollCount >= 20);
    assert.ok(snapshot.recentOutbox.length <= 15);
    assert.equal(/fbCardPath|storyCardPath|videoPath|access_token/i.test(serialized), false);

    assert.equal(formatOutboxReasonLabel('pending', 'fb-daily-cap-6/5'), 'En espera (tope diario)');
    assert.equal(
      formatOutboxReasonLabel('failed', 'C:\\secret\\path\\file.jpg?access_token=ABC'),
      '[ruta]'
    );
  });
});
