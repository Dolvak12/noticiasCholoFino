import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import {
  AUTH_NEXT_ALLOWED,
  ZONE_TO_HEAT_SECTORS,
  buildMiZonaPayload,
  buildZoneBrief,
  nearestZone,
  readSafeAuthNext,
} from '../../../web/src/lib/miZona.js';
import { CUENCA_HEATMAP_SECTORS } from '../../../web/src/lib/cuencaHeatmap.js';
import { CUENCA_SECTORS } from '../../../web/src/lib/cuencaGeo.js';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');
const NOW = Date.parse('2026-12-20T15:00:00Z');
const hAgo = (h: number) => new Date(NOW - h * 3600000).toISOString();

describe('Mi zona · login como premio, no como peaje', () => {
  it('cada zona de Denuncias apunta a sectores reales del mapa de calor', () => {
    const heatIds = new Set(CUENCA_HEATMAP_SECTORS.map((s) => s.id));
    for (const zone of CUENCA_SECTORS) {
      assert.ok(zone in ZONE_TO_HEAT_SECTORS, `falta mapear «${zone}»`);
      for (const id of ZONE_TO_HEAT_SECTORS[zone]!) assert.ok(heatIds.has(id), `${zone} → ${id} no existe`);
    }
  });

  it('arma el parte de la zona: hoy por tema, historias, relleno de ciudad y nuevas desde la última visita', () => {
    const payload = buildMiZonaPayload(
      [
        { slug: 'arenal-vias', title: 'Cierre vial en la Feria Libre por obras', category: 'Actualidad', zone: 'Cuenca', publishedAt: hAgo(3) },
        { slug: 'arenal-robo', title: 'Asalto a tienda en El Arenal', category: 'Actualidad', zone: 'Cuenca', publishedAt: hAgo(30) },
        { slug: 'arenal-vieja', title: 'Operativo de tránsito en El Arenal', category: 'Actualidad', zone: 'Cuenca', publishedAt: hAgo(100) },
        { slug: 'general', title: 'Municipio de Cuenca aprueba ordenanza', category: 'Política', zone: 'Cuenca', publishedAt: hAgo(5) },
        { slug: 'quito', title: 'Tráfico en Quito', category: 'Actualidad', zone: 'Quito', publishedAt: hAgo(2) },
      ],
      NOW
    );
    assert.equal(payload.items.some((i) => i.slug === 'quito'), false);

    // El Arenal no es zona de Denuncias; "Barrial Blanco / Miraflores" incluye el sector el-arenal.
    const brief = buildZoneBrief(payload.items, 'Barrial Blanco / Miraflores', NOW, Date.parse(hAgo(10)));
    assert.equal(brief.today.vias?.slug, 'arenal-vias');
    assert.equal(brief.today.seguridad?.slug, 'arenal-robo');
    assert.equal(brief.today.servicios, null, 'sin novedades = null, nunca inventado');
    assert.deepEqual(brief.stories.map((s) => s.slug), ['arenal-vias', 'arenal-robo', 'arenal-vieja']);
    assert.equal(brief.cityFill.length, 0, 'con 3+ historias no hace falta relleno');
    assert.equal(brief.newSinceLastVisit, 1);

    const empty = buildZoneBrief(payload.items, 'Turi', NOW, 0);
    assert.equal(empty.stories.length, 0);
    assert.deepEqual(empty.cityFill.map((s) => s.slug), ['general'], 'zona sin notas se rellena con toda la ciudad');
    assert.equal(empty.newSinceLastVisit, 0, 'primera visita: sin globito');
  });

  it('la ubicación solo elige zona; lejos de Cuenca cae en "Otro sector"', () => {
    assert.equal(nearestZone(-2.9188, -79.0205), 'Yanuncay');
    assert.equal(nearestZone(-0.18, -78.47), 'Otro sector de Cuenca');
  });

  it('volver tras el login solo a rutas permitidas y recientes (sin redirección abierta)', () => {
    assert.deepEqual([...AUTH_NEXT_ALLOWED], ['/mi-zona/']);
    assert.equal(readSafeAuthNext(JSON.stringify({ path: '/mi-zona/', t: NOW - 60000 }), NOW), '/mi-zona/');
    assert.equal(readSafeAuthNext(JSON.stringify({ path: 'https://evil.example/', t: NOW }), NOW), null);
    assert.equal(readSafeAuthNext(JSON.stringify({ path: '//evil.example/', t: NOW }), NOW), null);
    assert.equal(readSafeAuthNext(JSON.stringify({ path: '/mi-zona/', t: NOW - 2 * 3600000 }), NOW), null);
    assert.equal(readSafeAuthNext('no-json', NOW), null);
  });

  it('la pestaña de la barra pasa a «Mi zona» con globito, sin cambiar las 5 posiciones ni Denuncias al centro', () => {
    const nav = readFileSync(resolve(REPO_ROOT, 'apps/web/src/components/MobileBottomNav.astro'), 'utf-8');
    const hrefs = [...nav.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(hrefs.length, 5);
    assert.equal(hrefs[1], '/mi-zona/');
    assert.equal(hrefs[2], '/denuncias/');
    assert.ok(nav.includes('data-mi-zona-badge'));
  });

  it('la página muestra valor sin cuenta y deja los reportes de vecinos como premio del login', () => {
    const page = readFileSync(resolve(REPO_ROOT, 'apps/web/src/pages/mi-zona/index.astro'), 'utf-8');
    assert.ok(page.includes('id="mzVecinosLocked"'));
    assert.ok(page.includes('id="mzVecinosLive"'));
    assert.ok(page.includes('Ya estás al día'));
    assert.ok(page.includes('/denuncias/?mi-barrio=1'));
    assert.ok(page.includes('set_neighborhood'));
    assert.equal(page.includes('define:vars'), false);
    const den = readFileSync(resolve(REPO_ROOT, 'apps/web/src/pages/denuncias.astro'), 'utf-8');
    assert.ok(den.includes('readSafeAuthNext('));
    assert.ok(den.includes("get('mi-barrio') === '1'"));
  });
});
