import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import {
  buildCuencaHeatmapDataset,
  resolveSpecificCuencaSector,
} from '../../../web/src/lib/cuencaHeatmap.js';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');
const NOW = Date.parse('2026-12-20T13:00:00Z');

describe('Cuenca Hoy · mapa de calor claro + invitación a entrar en Denuncias', () => {
  it('las noticias de Cuenca sin barrio ya no inflan el Centro Histórico: van a "Toda la ciudad"', () => {
    const ds = buildCuencaHeatmapDataset(
      [
        { slug: 'general-1', title: 'Municipio de Cuenca aprueba presupuesto 2027', category: 'Política', zone: 'Cuenca', publishedAt: '2026-12-20T10:00:00Z' },
        { slug: 'general-2', title: 'Orquesta juvenil se presenta en Cuenca', category: 'Cultura', zone: 'Cuenca', publishedAt: '2026-12-19T10:00:00Z' },
        { slug: 'centroide', title: 'Alcaldía anuncia feria', category: 'Actualidad', zone: 'Cuenca', publishedAt: '2026-12-19T10:00:00Z', mapLat: -2.8974072, mapLon: -79.0041726 },
        { slug: 'centro-real', title: 'Cierre de la calle Bolívar en el Centro Histórico', category: 'Actualidad', zone: 'Cuenca', publishedAt: '2026-12-20T09:00:00Z' },
        { slug: 'quito', title: 'Tráfico en el norte de Quito', category: 'Actualidad', zone: 'Quito', publishedAt: '2026-12-20T09:00:00Z' },
      ],
      NOW
    );
    const centro = ds.sectors.find((s) => s.id === 'centro-historico');
    assert.equal(centro?.totalCount, 1, 'Solo la nota que nombra el Centro suma calor');
    assert.deepEqual(
      ds.citywide.map((c) => c.slug).sort(),
      ['centroide', 'general-1', 'general-2']
    );
    assert.equal(ds.points.some((p) => p.slug === 'quito'), false);
    assert.equal(ds.citywide.some((p) => p.slug === 'quito'), false);
  });

  it('palabras ambiguas ya no ubican mal: fechas "1 de mayo", "cajas" sueltas o el río/radio Tomebamba', () => {
    assert.equal(resolveSpecificCuencaSector('Feriado del 1 de mayo en Ecuador'), null);
    assert.equal(resolveSpecificCuencaSector('Entregan cajas navideñas en Cuenca'), null);
    assert.equal(resolveSpecificCuencaSector('La Voz del Tomebamba informa sobre Cuenca'), null);
    assert.equal(resolveSpecificCuencaSector('Neblina en la vía al Cajas')?.id, 'via-molleturo');
    assert.equal(resolveSpecificCuencaSector('Choque en la Av. 1 de Mayo')?.id, 'el-batan');
  });

  it('el radar explica cómo leerse, usa íconos SVG (no emojis) y mantiene metodología y controles', () => {
    const radar = readFileSync(resolve(REPO_ROOT, 'apps/web/src/components/CuencaHeatmapRadar.astro'), 'utf-8');
    assert.ok(radar.includes('Más grande y más rojo = más noticias y alertas recientes'));
    assert.ok(radar.includes('Toda la ciudad'));
    for (const id of ['heatmapWindowControl', 'heatmapMyZoneBtn', 'heatmapCatBar', 'heatmapSectorStrip', 'heatmapSectorDetail', 'heatmapSectorCta', 'heatmapGpsHint']) {
      assert.ok(radar.includes(`id="${id}"`), `falta #${id}`);
    }
    assert.equal(/🗺️|🔥|🚧|🚨|💧|🌧️|📍/.test(radar), false);
    assert.ok(radar.includes('Metodología del semáforo'));
  });

  it('en celular: resumen del sector encima del mapa, mapa que no atrapa el dedo y pistas de desplazamiento', () => {
    const radar = readFileSync(resolve(REPO_ROOT, 'apps/web/src/components/CuencaHeatmapRadar.astro'), 'utf-8');
    assert.ok(radar.includes('id="heatmapMiniCard"'));
    assert.ok(radar.includes('id="heatmapDragToggle"'));
    assert.ok(radar.includes('dragging: !isSmallTouch'));
    assert.ok(radar.includes('cf-fade-x'));
  });

  it('/denuncias/ invita a entrar con una ventana contextual, tarjeta en el muro y barra en celular', () => {
    const src = readFileSync(resolve(REPO_ROOT, 'apps/web/src/pages/denuncias.astro'), 'utf-8');
    assert.ok(src.includes('id="loginInviteDialog"'));
    assert.ok(src.includes('id="loginInviteBar"'));
    assert.ok(src.includes('Esto es solo un ejemplo'));
    for (const ctx of ['publicar', 'confirmar', 'mapa', 'compartir', 'ver']) {
      assert.ok(src.includes(`data-invite="${ctx}"`), `falta data-invite="${ctx}"`);
    }
    // Se conserva lo anterior: la tarjeta de acceso y el atajo de foco.
    assert.ok(src.includes('Entra y mira lo que pasa en tu barrio'));
    assert.ok(src.includes('data-focus-login'));
    assert.ok(src.includes('function focusLogin()'));
  });
});
