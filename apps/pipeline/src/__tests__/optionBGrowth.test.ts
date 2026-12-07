import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { resolveActiveDigestSponsor } from '../generateDigestVideo.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../../..');

describe('Growth Kit · Cuenca Alerts, Monetization, Digest Sponsor & Migrants Fix', () => {
  it('resolves active digest sponsor preferring paid local tier over house fallback', () => {
    const prodSponsor = resolveActiveDigestSponsor(REPO_ROOT);
    assert.ok(prodSponsor);
    assert.equal(prodSponsor.name, 'Tecñaño Solutions');

    const tmpRoot = mkdtempSync(join(tmpdir(), 'cholofino-sponsor-test-'));
    try {
      const contentDir = join(tmpRoot, 'apps/web/src/content');
      mkdirSync(contentDir, { recursive: true });
      const file = join(contentDir, 'sponsors.json');

      writeFileSync(file, JSON.stringify({ enabled: false, sponsors: [{ id: 'x', name: 'X', tier: 'house', active: true }] }));
      assert.equal(resolveActiveDigestSponsor(tmpRoot), null);

      writeFileSync(
        file,
        JSON.stringify({
          enabled: true,
          sponsors: [
            { id: 'house-tecnano', name: 'Tecñaño', tier: 'house', active: true },
            { id: 'local-pauta-cuenca', name: 'Pauta Local', tier: 'local', active: true },
            { id: 'local-ferreteria', name: 'Ferretería Cuenca', tier: 'local', active: true, headline: 'Promo' },
          ],
        })
      );
      const localChosen = resolveActiveDigestSponsor(tmpRoot);
      assert.equal(localChosen?.name, 'Ferretería Cuenca');
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('ships CuencaAlertsBar, /anunciate alias, /contacto/#reporta, and zero define:vars', () => {
    const alertsBar = readFileSync(resolve(REPO_ROOT, 'apps/web/src/components/CuencaAlertsBar.astro'), 'utf-8');
    const anunciate = readFileSync(resolve(REPO_ROOT, 'apps/web/src/pages/anunciate/index.astro'), 'utf-8');
    const contacto = readFileSync(resolve(REPO_ROOT, 'apps/web/src/pages/contacto.astro'), 'utf-8');
    const articleTpl = readFileSync(resolve(REPO_ROOT, 'apps/web/src/pages/noticias/[slug].astro'), 'utf-8');
    const footer = readFileSync(resolve(REPO_ROOT, 'apps/web/src/components/Footer.astro'), 'utf-8');

    for (const src of [alertsBar, anunciate, contacto, articleTpl, footer]) {
      assert.equal(src.includes('define:vars'), false);
    }

    assert.ok(alertsBar.includes('PUBLIC_WHATSAPP_CHANNEL_URL'));
    assert.ok(alertsBar.includes('/contacto/#reporta'));
    assert.ok(anunciate.includes('url=/contacto/'));
    assert.ok(contacto.includes('id="reporta"'));
    assert.ok(contacto.includes('Impulso Cuenca'));
    assert.ok(articleTpl.includes('<CuencaAlertsBar />'));
    assert.ok(footer.includes('/contacto/#reporta'));
  });

  it('replaces the mismatched Gualaceo map on the migrants article with airport visuals', () => {
    const md = readFileSync(
      resolve(
        REPO_ROOT,
        'apps/web/src/content/news/2026-12-07-azuay-recibe-a-migrantes-y-estudiantes-que-retornan-al-pais-para-las-festivida.md'
      ),
      'utf-8'
    );
    assert.equal(md.includes('mapImage:'), false);
    assert.equal(md.includes('Gualaceo, Azuay'), false);
    assert.ok(md.includes('Foto: 652234 (Pixabay)'));
  });
});
