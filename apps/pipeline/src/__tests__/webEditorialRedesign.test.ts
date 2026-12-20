import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');
const read = (p: string) => readFileSync(resolve(REPO_ROOT, p), 'utf-8');

describe('Recuperación editorial histórica (referencia fb5df334) manteniendo honestidad y funciones nuevas', () => {
  it('usa Playfair Display para titulares y Outfit para interfaz', () => {
    const layout = read('apps/web/src/layouts/BaseLayout.astro');
    const css = read('apps/web/src/styles/global.css');
    assert.ok(layout.includes("@fontsource/playfair-display/700.css"));
    assert.ok(layout.includes("@fontsource/outfit/400.css"));
    assert.ok(css.includes("--font-serif: 'Playfair Display'"));
    assert.ok(css.includes("--font-sans: 'Outfit'"));
  });

  it('recupera papel crema cálido, acento izquierdo en H2 y modo oscuro carbón neutro (#141413) sin azul marino', () => {
    const css = read('apps/web/src/styles/global.css');
    assert.ok(css.includes('--bg: #f8f7f4;'));
    assert.ok(css.includes('--bg: #141413;'));
    assert.equal(css.includes('#0b1120'), false);
    assert.ok(css.includes('border-left: 4px solid var(--accent);'));
    assert.equal(css.includes('sponsorGlowFlow 4s linear infinite'), false);
  });

  it('restaura masthead oscuro carbón neutro y tarjetas editoriales con overlay en hero, preservando Denuncias y Lo más reciente', () => {
    const header = read('apps/web/src/components/Header.astro');
    const card = read('apps/web/src/components/NewsCard.astro');
    const home = read('apps/web/src/pages/index.astro');
    assert.ok(header.includes('bg-[#141413]'));
    assert.equal(header.includes('#0b1120'), false);
    assert.ok(header.includes('cholofino-logo.svg?v=2'));
    assert.ok(header.includes("href: '/denuncias/'"));
    assert.ok(card.includes('from-[#141413]/95'));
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
