import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');

describe('PR #88 · Denuncias destaca estilo red social silenciosa en web y móvil', () => {
  it('Header.astro destaca la pestaña Denuncias como píldora viva sobre el masthead histórico', () => {
    const header = readFileSync(resolve(REPO_ROOT, 'apps/web/src/components/Header.astro'), 'utf-8');
    // PR #151 eliminó el azulado-negro (#0b1120) y fijó carbón neutro (#141413)
    assert.ok(header.toLowerCase().includes('#141413'));
    assert.equal(header.toLowerCase().includes('#0b1120'), false);
    assert.equal(header.toLowerCase().includes('#090d16'), false);
    assert.ok(header.includes("if (item.key === 'denuncias')"));
    assert.ok(header.includes('animate-ping'));
  });

  it('MobileBottomNav.astro centra Denuncias como acción protagonista en la posición 3 de 5', () => {
    const nav = readFileSync(
      resolve(REPO_ROOT, 'apps/web/src/components/MobileBottomNav.astro'),
      'utf-8'
    );
    const hrefs = [...nav.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(hrefs.length, 5);
    assert.equal(hrefs[2], '/denuncias/');
    assert.ok(nav.includes('-mt-4 flex h-11 w-11'));
  });

  it('index.astro ofrece bloque tipo compositor hacia Denuncias con atajos por categoría', () => {
    const home = readFileSync(resolve(REPO_ROOT, 'apps/web/src/pages/index.astro'), 'utf-8');
    assert.ok(home.includes('id="homeDenunciasComposer"'));
    assert.ok(home.includes('¿Qué está pasando ahora en tu sector de Cuenca?'));
    assert.ok(home.includes('/denuncias/?cat=robo_asalto'));
    assert.ok(home.includes('/denuncias/?cat=transito_vias'));
    assert.ok(home.includes('/denuncias/?cat=servicios_basicos'));
    assert.equal(home.includes('#0b1120'), false);
  });

  it('denuncias.astro reemplaza texto "Red vecinal" por muro visual previo atractivo manteniendo reglas de seguridad', () => {
    const src = readFileSync(resolve(REPO_ROOT, 'apps/web/src/pages/denuncias.astro'), 'utf-8');
    assert.equal(/red vecinal/i.test(src), false);
    assert.equal(/red social/i.test(src), false);
    assert.equal(src.includes('#0b1120'), false);
    assert.equal(src.includes('#090f1d'), false);
    assert.equal(src.includes('font-extrabold'), false);
    assert.ok(src.includes('data-focus-login'));
    assert.ok(src.includes('/images/cuenca-bank/parque-calderon-cuenca.jpg'));
    assert.ok(src.includes('Entra y mira lo que pasa en tu barrio'));
    assert.ok(src.includes('order-2 lg:order-1 lg:col-span-7 min-w-0'));
    assert.ok(src.includes('order-1 lg:order-2 lg:col-span-5 min-w-0'));
    assert.ok(src.includes('Evita incluir números de teléfono o cédulas'));
  });
});
