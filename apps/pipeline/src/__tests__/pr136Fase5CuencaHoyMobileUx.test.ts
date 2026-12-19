import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');

describe('PR #136 — Fase 5: Cuenca Hoy móvil, metodología del semáforo y autonomía del lector', () => {
  it('CuencaHeatmapRadar incluye metodología transparente del semáforo sin falsa precisión', () => {
    const radar = readFileSync(
      resolve(REPO_ROOT, 'apps/web/src/components/CuencaHeatmapRadar.astro'),
      'utf-8'
    );
    assert.ok(radar.includes('Metodología del semáforo'));
    assert.ok(radar.includes('índice delictivo oficial'));
    assert.equal(radar.includes('define:vars'), false);
  });

  it('cuenca-hoy ofrece controles locales de autonomía (seguir/silenciar tableros) y enlace a Crónica Cuenca', () => {
    const page = readFileSync(
      resolve(REPO_ROOT, 'apps/web/src/pages/cuenca-hoy/index.astro'),
      'utf-8'
    );
    assert.ok(page.includes('id="cuencaHoyPrefsBar"'));
    assert.ok(page.includes('data-board-toggle'));
    assert.ok(page.includes('data-board-card'));
    assert.ok(page.includes('cholofino_cuenca_hoy_muted_boards_v1'));
    assert.ok(page.includes('/cronica-cuenca/'));
    assert.equal(page.includes('define:vars'), false);
  });
});
