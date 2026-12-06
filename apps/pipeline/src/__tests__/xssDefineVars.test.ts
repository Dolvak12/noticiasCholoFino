import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { parseHTML } from 'linkedom';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../../..');

function collectAstroFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectAstroFiles(abs));
    else if (entry.name.endsWith('.astro')) out.push(abs);
  }
  return out;
}

describe('T4 · Mitigate define:vars XSS in Astro templates', () => {
  it('contains zero define:vars attributes across all .astro files', () => {
    const webSrc = resolve(REPO_ROOT, 'apps/web/src');
    const astroFiles = collectAstroFiles(webSrc);
    assert.ok(astroFiles.length > 0);
    for (const file of astroFiles) {
      const content = readFileSync(file, 'utf-8');
      assert.equal(
        /define:vars/i.test(content),
        false,
        `Se encontró define:vars prohibido en ${file}`
      );
    }
  });

  it('builds safely when article title contains </script><script>alert(1)</script>', () => {
    const slug = '2099-01-01-xss-define-vars-test';
    const mdPath = resolve(REPO_ROOT, `apps/web/src/content/news/${slug}.md`);
    const tmpDistDir = mkdtempSync(join(tmpdir(), 'cholofino-xss-dist-'));
    const webDir = resolve(REPO_ROOT, 'apps/web');
    const xssTitle = 'Prueba XSS </script><script>alert(1)</script> en Cuenca';
    const xssSummary = 'Resumen de prueba XSS </script><script>alert(2)</script> para validar atributos data-*.';

    const mdContent = [
      '---',
      'id: xss_test_00000001',
      `slug: ${slug}`,
      `title: "${xssTitle}"`,
      `summary: "${xssSummary}"`,
      'category: actualidad',
      'zone: Cuenca',
      'badge: Prueba',
      'publishedAt: 2026-12-05T18:00:00.000Z',
      'author: Redacción Cholofino',
      'sourceName: ETAPA EP Cuenca',
      'sourceUrl: https://www.etapa.net.ec/feed',
      'sourceType: official',
      'coverImage: /images/fallbacks/actualidad.webp',
      'keyPoints:',
      '  - Punto de verificación 1 para Cuenca.',
      '  - Punto de verificación 2 para Azuay.',
      'tags:',
      '  - cuenca',
      '  - ecuador',
      'featured: false',
      'readingMinutes: 1',
      '---',
      '',
      'Cuerpo de prueba técnica para verificar que los títulos con etiquetas de cierre de script se escapan en atributos HTML y JSON-LD sin romper la página compilada.',
      '',
    ].join('\n');

    try {
      writeFileSync(mdPath, mdContent, 'utf-8');
      execFileSync(
        process.execPath,
        [resolve(webDir, 'scripts/run-astro.mjs'), 'build', '--outDir', tmpDistDir],
        { cwd: webDir, stdio: 'pipe' }
      );

      const builtHtml = readFileSync(join(tmpDistDir, 'noticias', slug, 'index.html'), 'utf-8');
      const { document } = parseHTML(builtHtml);
      const scripts = Array.from(document.querySelectorAll('script'));

      for (const s of scripts) {
        const typeAttr = (s.getAttribute('type') || '').toLowerCase();
        const body = s.textContent || '';
        if (typeAttr === 'application/ld+json') {
          assert.doesNotThrow(() => JSON.parse(body), 'JSON-LD debe permanecer válido tras escape <');
        } else {
          assert.equal(body.includes('alert(1)'), false, 'No debe inyectarse alert(1) en script');
          assert.equal(body.includes('alert(2)'), false, 'No debe inyectarse alert(2) en script');
        }
      }

      const ttsBtn = document.getElementById('ttsToggleBtn');
      assert.ok(ttsBtn);
      assert.equal(ttsBtn.getAttribute('data-article-title'), xssTitle);
      assert.equal(ttsBtn.getAttribute('data-article-summary'), xssSummary);
      assert.ok(builtHtml.includes('\\u003c/script>'));
    } finally {
      rmSync(mdPath, { force: true });
      rmSync(tmpDistDir, { recursive: true, force: true });
    }
  });
});
