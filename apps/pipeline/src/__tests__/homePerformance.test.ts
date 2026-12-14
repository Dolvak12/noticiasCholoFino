import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../../..');

describe('T9 · 3G Homepage & WebP Compression Performance', () => {
  it('caps the homepage grid to 9 stories (12 total with hero) and links to the full archive', () => {
    const indexSrc = readFileSync(resolve(REPO_ROOT, 'apps/web/src/pages/index.astro'), 'utf-8');
    assert.ok(indexSrc.includes('const gridStories = gridStoriesAll.slice(0, 9);'));
    assert.ok(indexSrc.includes('href="/buscar/"'));
  });

  it('uses lightweight smCover defaults, eager hero images, lazy loading for below-the-fold cards, and trimmed search metadata', () => {
    const cardSrc = readFileSync(
      resolve(REPO_ROOT, 'apps/web/src/components/NewsCard.astro'),
      'utf-8'
    );
    assert.equal(cardSrc.includes('article.summary} ${article.sourceName}'), false);
    assert.equal((cardSrc.match(/loading="eager"/g) || []).length, 2);
    assert.ok((cardSrc.match(/loading="lazy"/g) || []).length >= 2);
  });

  it('compresses generated WebP covers at quality 76 with effort 5 for 3G speed', () => {
    const resolverSrc = readFileSync(
      resolve(REPO_ROOT, 'apps/pipeline/src/media/visualResolver.ts'),
      'utf-8'
    );
    const aiSrc = readFileSync(
      resolve(REPO_ROOT, 'apps/pipeline/src/media/aiEditorialImageGenerator.ts'),
      'utf-8'
    );
    assert.ok(resolverSrc.includes('.webp({ quality: 76, effort: 5 })'));
    assert.ok(aiSrc.includes('.webp({ quality: 76, effort: 5 })'));
  });
});
