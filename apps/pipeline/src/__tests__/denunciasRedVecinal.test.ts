import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');
const src = readFileSync(resolve(REPO_ROOT, 'apps/web/src/pages/denuncias.astro'), 'utf-8');

describe('Denuncias Cuenca como muro de red vecinal', () => {
  it('tiene caja para publicar, pestañas de orden y publicaciones con acciones sociales', () => {
    assert.ok(src.includes('¿Qué está pasando en tu barrio?'));
    assert.ok(src.includes('data-open-composer'));
    assert.ok(src.includes('Yo también lo vi'));
    assert.ok(src.includes('https://wa.me/?text='));
    assert.ok(src.includes('function timeAgo('));
    assert.ok(src.includes('Verificado'));
  });

  it('mantiene los ganchos que usa el script (confirmar, mapa, filtros, asistente)', () => {
    for (const hook of [
      'data-confirm-id=',
      'data-focus-lat=',
      'data-filter-cat=',
      'data-sort-mode="recent"',
      'id="wizardContainer"',
      'id="cuencaLeafletMap"',
      'id="approvedReportsList"',
      'id="mobileFloatingReportBtn"',
    ]) {
      assert.ok(src.includes(hook), hook);
    }
    assert.equal((src.match(/id="denunciasLoading"/g) || []).length, 1);
  });

  it('sin fondo azul marino, brillos ni emojis en botones', () => {
    assert.equal(src.includes('#090f1d'), false);
    assert.equal(src.includes('#0b1120'), false);
    assert.equal(/🛰|📍|📷|⚠️|📲/.test(src), false);
    assert.equal(src.includes('font-extrabold'), false);
  });

  it('la caja "¿Qué está pasando?" abre una ventana para crear el reporte (hoja en móvil, ventana en PC)', () => {
    assert.ok(src.includes('<dialog id="composerDialog"'));
    assert.ok(src.includes('function openComposer('));
    assert.ok(src.includes('composerDialog.showModal()'));
    // el atajo por categoría salta al paso 2 en lugar de volver al paso 1
    assert.ok(src.includes('if (pickBtn) pickBtn.click();\n      else goToWizardStep(1);'));
    // el mapa vuelve a su lugar al cerrar
    assert.ok(src.includes("mapHomeEl.appendChild(mapCardEl)"));
  });

  it('muestra una guía en carrusel a los usuarios nuevos, una sola vez, y se puede reabrir', () => {
    assert.ok(src.includes('<dialog id="onboardingDialog"'));
    assert.ok(src.includes("const ONBOARDING_KEY = 'cholofino.denuncias.guia.v1';"));
    assert.ok(src.includes('scroll-snap-type: x mandatory'));
    assert.ok(src.includes('data-open-onboarding'));
    assert.equal((src.match(/class="cf-slide"/g) || []).length, 4);
    assert.ok(src.includes('Ejemplo ilustrativo'));
  });

  it('el filtro por categoría se ve como historias con contador', () => {
    assert.ok(src.includes('class="cf-story group"'));
    assert.ok(src.includes('data-story-count'));
  });
});
