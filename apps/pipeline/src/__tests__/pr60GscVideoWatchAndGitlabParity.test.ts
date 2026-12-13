import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../../..');

function readRepoFile(relPath: string): string {
  return readFileSync(resolve(REPO_ROOT, relPath), 'utf8');
}

describe('PR #60 · Páginas dedicadas /videos/[slug]/, video-sitemap.xml para GSC y paridad GitLab L2', () => {
  it('mueve VideoObject a /videos/[slug]/ y declara /video-sitemap.xml en sitemap y robots.txt', () => {
    const watchPagePath = resolve(REPO_ROOT, 'apps/web/src/pages/videos/[slug].astro');
    const videoSitemapPath = resolve(REPO_ROOT, 'apps/web/src/pages/video-sitemap.xml.ts');
    assert.equal(existsSync(watchPagePath), true, 'Debe existir /videos/[slug].astro');
    assert.equal(existsSync(videoSitemapPath), true, 'Debe existir /video-sitemap.xml.ts');

    const watchSrc = readRepoFile('apps/web/src/pages/videos/[slug].astro');
    assert.ok(watchSrc.includes("'@type': 'VideoObject'"));
    assert.ok(watchSrc.includes('/videos/${article.slug}/'));
    assert.ok(watchSrc.includes('Leer noticia completa en texto'));

    const articleSrc = readRepoFile('apps/web/src/pages/noticias/[slug].astro');
    assert.equal(articleSrc.includes("'@type': 'VideoObject'"), false);
    assert.ok(articleSrc.includes('/videos/${article.slug}/'));

    const robotsSrc = readRepoFile('apps/web/src/pages/robots.txt.ts');
    assert.ok(robotsSrc.includes('${baseUrl}/video-sitemap.xml'));

    const sitemapSrc = readRepoFile('apps/web/src/pages/sitemap.xml.ts');
    assert.ok(sitemapSrc.includes('/videos/${n.slug}/'));

    const videoSitemapSrc = readRepoFile('apps/web/src/pages/video-sitemap.xml.ts');
    assert.ok(videoSitemapSrc.includes('xmlns:video="http://www.google.com/schemas/sitemap-video/1.1"'));
    assert.ok(videoSitemapSrc.includes('<video:video>'));
  });

  it('.gitlab-ci.yml fuerza VIDEO_ENGINE=editorial, edge-tts>=7.4.2, yt-dlp y respeta quiet hours + publishedTodayEc', () => {
    const ci = readRepoFile('.gitlab-ci.yml');
    assert.ok(ci.includes('export VIDEO_ENGINE="${VIDEO_ENGINE:-editorial}"'));
    assert.ok(ci.includes('"edge-tts>=7.4.2"'));
    assert.ok(ci.includes('yt-dlp'));
    assert.ok(ci.includes('ecMins < 6 * 60'));
    assert.ok(ci.includes('publishedToday >= 1'));
  });
});
