import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');
const read = (p: string) => readFileSync(resolve(REPO_ROOT, p), 'utf-8');

describe('Rediseño editorial de la web: menos aspecto de plantilla IA, más lectura de diario', () => {
  it('usa Newsreader para titulares y Figtree para interfaz, sin Playfair ni Outfit', () => {
    const layout = read('apps/web/src/layouts/BaseLayout.astro');
    const css = read('apps/web/src/styles/global.css');
    assert.ok(layout.includes("@fontsource-variable/newsreader/opsz.css"));
    assert.ok(layout.includes("@fontsource-variable/figtree/index.css"));
    assert.equal(/playfair|outfit/i.test(layout), false);
    assert.ok(css.includes("--font-serif: 'Newsreader Variable'"));
    assert.ok(css.includes("--font-sans: 'Figtree Variable'"));
  });

  it('papel blanco y modo oscuro neutro, sin fondos azul marino', () => {
    const css = read('apps/web/src/styles/global.css');
    assert.ok(css.includes('--bg: #ffffff;'));
    assert.ok(css.includes('--bg: #121212;'));
    assert.equal(css.includes('#0b1120'), false);
    assert.equal(css.includes('sponsorGlowFlow 4s linear infinite'), false);
  });

  it('cabecera y tarjetas sin azul marino, sin cápsulas en mayúsculas ni degradados sobre la foto', () => {
    const header = read('apps/web/src/components/Header.astro');
    const card = read('apps/web/src/components/NewsCard.astro');
    const home = read('apps/web/src/pages/index.astro');
    for (const src of [header, card, home]) {
      assert.equal(src.includes('#0b1120'), false);
      assert.equal(src.includes('#090d16'), false);
    }
    assert.equal(card.includes('uppercase'), false);
    assert.equal(card.includes('bg-gradient-to-t from-slate-950'), false);
    assert.ok(card.includes('class="kicker"'));
    assert.ok(home.includes('Lo más reciente'));
    assert.ok(home.includes('href="/denuncias/"'));
  });

  it('la publicidad de TecÑaño no promete "IA" ni muestra cifras de clientes sin respaldo', () => {
    const slot = read('apps/web/src/components/SponsorSlot.astro');
    const sponsors = read('apps/web/src/content/sponsors.json');
    assert.equal(/vendedor IA|Agentes IA|Voz IA|\+30 Clientes|\+50/.test(slot), false);
    assert.equal(sponsors.includes('vendedor IA'), false);
    assert.ok(slot.includes('Publicidad'));
  });
});
