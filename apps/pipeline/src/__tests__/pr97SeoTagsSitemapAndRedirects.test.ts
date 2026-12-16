import test from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getTagCounts, MIN_TAG_ARTICLES, slugify } from '@cholofino/shared';
import {
  loadExistingNewsTags,
  MAX_ARTICLE_TAGS,
  normalizeArticleTags,
} from '../editorial/tagNormalizer.js';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const WEB_DIST_DIR = resolve(REPO_ROOT, 'apps/web/dist');
const NEWS_CONTENT_DIR = resolve(REPO_ROOT, 'apps/web/src/content/news');

test('getTagCounts deduplicates tags per article and enforces MIN_TAG_ARTICLES = 2', () => {
  assert.equal(MIN_TAG_ARTICLES, 2);
  const counts = getTagCounts([
    { tags: ['Cuenca', 'cuenca', 'Tránsito', 'ETAPA'] },
    { tags: ['Cuenca', 'Seguridad'] },
    { tags: ['Turi'] },
  ]);

  assert.equal(counts.get('cuenca'), 2);
  assert.equal(counts.get('transito'), 1);
  assert.equal(counts.get('etapa'), 1);
  assert.equal(counts.get('seguridad'), 1);
  assert.equal(counts.get('turi'), 1);
});

test('normalizeArticleTags maps synonyms, reuses existing news tags, and caps at 5 tags', () => {
  assert.equal(MAX_ARTICLE_TAGS, 5);
  const normalized = normalizeArticleTags(
    [
      'Accidente de tránsito',
      'Alcaldía',
      'Agua potable',
      'Cuenca',
      'Seguridad ciudadana',
      'Movilidad urbana',
      'Azuay',
    ],
    {
      fallbackZone: 'Cuenca',
      fallbackCategory: 'cuenca',
      newsDir: NEWS_CONTENT_DIR,
    }
  );

  assert.ok(normalized.length <= MAX_ARTICLE_TAGS, `Expected <= 5 tags, got ${normalized.length}`);
  const slugs = normalized.map((t) => slugify(t));
  assert.ok(slugs.includes('transito'));
  assert.ok(slugs.includes('municipio-de-cuenca'));
  assert.ok(slugs.includes('etapa'));

  const existing = loadExistingNewsTags(NEWS_CONTENT_DIR);
  if (existing.has('cuenca')) {
    assert.ok(normalized.includes(existing.get('cuenca')!.label));
  }
});

test('anunciate redirect in vercel.json replaces deleted astro meta-refresh page', () => {
  assert.equal(
    existsSync(resolve(REPO_ROOT, 'apps/web/src/pages/anunciate/index.astro')),
    false
  );
  const vercelRaw = readFileSync(resolve(REPO_ROOT, 'vercel.json'), 'utf8');
  const vercelJson = JSON.parse(vercelRaw) as {
    redirects?: Array<{ source: string; destination: string; permanent?: boolean }>;
  };
  const redirect = vercelJson.redirects?.find((r) => r.source === '/anunciate/');
  assert.ok(redirect, 'Expected /anunciate/ redirect in vercel.json');
  assert.equal(redirect.destination, '/contacto/');
  assert.equal(redirect.permanent, true);
});

test('web build sitemap excludes every noindex page, opens /denuncias/, and skips links to thin tags', () => {
  execSync('npm --workspace @cholofino/web run build', {
    cwd: REPO_ROOT,
    stdio: 'pipe',
  });

  const sitemapPath = resolve(WEB_DIST_DIR, 'sitemap.xml');
  assert.ok(existsSync(sitemapPath), 'Expected built apps/web/dist/sitemap.xml');
  const sitemapXml = readFileSync(sitemapPath, 'utf8');

  const locs = Array.from(sitemapXml.matchAll(/<loc>(.*?)<\/loc>/g)).map((m) => m[1]);
  assert.ok(locs.length > 5, 'Expected multiple URLs in sitemap.xml');
  assert.ok(
    locs.includes('https://cholofino.com/denuncias/'),
    'Expected /denuncias/ to be listed in sitemap.xml'
  );

  const noindexViolations: string[] = [];
  for (const loc of locs) {
    const pathname = new URL(loc).pathname;
    const htmlPath = pathname.endsWith('/')
      ? resolve(WEB_DIST_DIR, `.${pathname}index.html`)
      : resolve(WEB_DIST_DIR, `.${pathname}`);
    assert.ok(existsSync(htmlPath), `Missing built HTML for sitemap URL ${loc}: ${htmlPath}`);

    const html = readFileSync(htmlPath, 'utf8');
    const hasNoindex = /<meta\b[^>]*name=["']robots["'][^>]*content=["'][^"']*noindex/i.test(html);
    if (hasNoindex) {
      noindexViolations.push(loc);
    }
  }
  assert.deepEqual(
    noindexViolations,
    [],
    `Sitemap must not include noindex pages: ${noindexViolations.join(', ')}`
  );

  // /denuncias/ static intro appears before "Ejemplo ilustrativo" and canonical is kept
  const denunciasHtml = readFileSync(resolve(WEB_DIST_DIR, 'denuncias/index.html'), 'utf8');
  assert.ok(
    denunciasHtml.includes('href="https://cholofino.com/denuncias/"'),
    'Expected canonical /denuncias/ link tag'
  );
  const guideIdx = denunciasHtml.indexOf('Cómo funciona el mapa vecinal de alertas en Cuenca');
  const exampleIdx = denunciasHtml.indexOf('Ejemplo ilustrativo');
  assert.ok(guideIdx !== -1, 'Expected static intro heading in built /denuncias/index.html');
  assert.ok(exampleIdx !== -1 && guideIdx < exampleIdx, 'Intro must appear before Ejemplo ilustrativo');
  assert.ok(
    /<details\b[^>]*id="denunciasGuiaGlobe"[^>]*>/i.test(denunciasHtml) &&
      !/<details\b[^>]*id="denunciasGuiaGlobe"[^>]*\bopen\b/i.test(denunciasHtml),
    'Expected /denuncias/ SEO guide to be wrapped in collapsed-by-default #denunciasGuiaGlobe <details>'
  );

  // Verify thin tag pages (< MIN_TAG_ARTICLES) still retain noindex and are omitted from sitemap
  const temaDir = resolve(WEB_DIST_DIR, 'tema');
  if (existsSync(temaDir)) {
    const thinTemaPages: string[] = [];
    for (const entry of readdirSync(temaDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const htmlPath = resolve(temaDir, entry.name, 'index.html');
      if (!existsSync(htmlPath)) continue;
      const html = readFileSync(htmlPath, 'utf8');
      if (/<meta\b[^>]*name=["']robots["'][^>]*noindex/i.test(html)) {
        thinTemaPages.push(entry.name);
        assert.equal(
          locs.includes(`https://cholofino.com/tema/${entry.name}/`),
          false,
          `Thin noindex tag /tema/${entry.name}/ must not be in sitemap.xml`
        );
      }
    }

    if (thinTemaPages.length > 0) {
      const thinSet = new Set(thinTemaPages);
      const noticiasDir = resolve(WEB_DIST_DIR, 'noticias');
      for (const entry of readdirSync(noticiasDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const articleHtml = readFileSync(resolve(noticiasDir, entry.name, 'index.html'), 'utf8');
        const temaLinks = Array.from(articleHtml.matchAll(/href="\/tema\/([^/"]+)\/"/g)).map(
          (m) => m[1]
        );
        for (const linkedSlug of temaLinks) {
          assert.equal(
            thinSet.has(linkedSlug),
            false,
            `Article /noticias/${entry.name}/ linked to thin noindex tag /tema/${linkedSlug}/`
          );
        }
      }
    }
  }
});
