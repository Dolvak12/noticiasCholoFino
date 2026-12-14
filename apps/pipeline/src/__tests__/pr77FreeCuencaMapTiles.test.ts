import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');

describe('PR #77 · Mapa de Cuenca 100% libre sin API key (OpenStreetMap + Esri Fallback)', () => {
  it('elimina cualquier referencia a cartocdn / carto.com y usa OpenStreetMap + Esri gratuito', () => {
    const src = readFileSync(resolve(REPO_ROOT, 'apps/web/src/pages/denuncias.astro'), 'utf-8');
    assert.equal(/cartocdn\.com|carto\.com/i.test(src), false);
    assert.ok(src.includes('https://tile.openstreetmap.org/{z}/{x}/{y}.png'));
    assert.ok(
      src.includes('https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}')
    );
    assert.ok(
      src.includes('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}')
    );
    assert.ok(
      src.includes(
        'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}'
      )
    );
    assert.ok(src.includes(':global(.leaflet-tile-pane)'));
  });
});
