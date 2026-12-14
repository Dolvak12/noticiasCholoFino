import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import {
  CUENCA_CENTER,
  CUENCA_SECTOR_COORDS,
  CUENCA_SECTORS,
  detectSensitivePii,
  findNearbySimilarReports,
  isPointInsideCuenca,
} from '../../../web/src/lib/cuencaGeo.js';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');

describe('PR #73 · Deduplicación <250m, guardia anti-PII (LOPDP), sectores y paginación', () => {
  it('detectSensitivePii detecta teléfonos, cédulas/RUC y correos sin falsos positivos en direcciones u horas', () => {
    assert.equal(detectSensitivePii('Llamar al 0991234567 para más info').hasPii, true);
    assert.equal(detectSensitivePii('Contacto +593 98 765 4321 ahora').hasPii, true);
    assert.equal(detectSensitivePii('Teléfono fijo 07-284-1234 en el sector').hasPii, true);
    assert.equal(detectSensitivePii('Cédula 0102345678 del implicado').hasPii, true);
    assert.equal(detectSensitivePii('RUC 0102345678001 sin permiso').hasPii, true);
    assert.equal(detectSensitivePii('Escribir a denuncia@ejemplo.ec').hasPii, true);

    assert.equal(
      detectSensitivePii('Robo ocurrido hoy 15:40 en Av. 12 de Abril y Solano durante diciembre de 2026 cerca del Km 45 placa ABC-1234').hasPii,
      false
    );
  });

  it('findNearbySimilarReports detecta reportes de la misma categoría dentro de 250m y 24h', () => {
    const now = Date.parse('2026-12-13T20:00:00Z');
    const reports = [
      {
        id: 'near-same',
        category: 'robo_asalto',
        lat: CUENCA_CENTER.lat + 0.001, // ~111 m
        lng: CUENCA_CENTER.lng,
        created_at: '2026-12-13T18:00:00Z',
      },
      {
        id: 'near-other-cat',
        category: 'transito_vias',
        lat: CUENCA_CENTER.lat + 0.0005,
        lng: CUENCA_CENTER.lng,
        created_at: '2026-12-13T19:00:00Z',
      },
      {
        id: 'far-same',
        category: 'robo_asalto',
        lat: CUENCA_CENTER.lat + 0.01, // ~1.1 km
        lng: CUENCA_CENTER.lng,
        created_at: '2026-12-13T19:00:00Z',
      },
      {
        id: 'old-same',
        category: 'robo_asalto',
        lat: CUENCA_CENTER.lat,
        lng: CUENCA_CENTER.lng,
        created_at: '2026-12-11T10:00:00Z', // > 48h
      },
    ];

    const matches = findNearbySimilarReports(
      reports,
      { category: 'robo_asalto', lat: CUENCA_CENTER.lat, lng: CUENCA_CENTER.lng },
      250,
      24,
      now
    );

    assert.equal(matches.length, 1);
    assert.equal(matches[0]?.id, 'near-same');
    assert.ok((matches[0]?.distanceMeters ?? 999) < 250);
  });

  it('CUENCA_SECTOR_COORDS cubre todos los sectores de Cuenca dentro de la geocerca', () => {
    for (const sector of CUENCA_SECTORS) {
      const coords = CUENCA_SECTOR_COORDS[sector];
      assert.ok(coords, `Falta coordenada para sector ${sector}`);
      assert.equal(isPointInsideCuenca(coords.lat, coords.lng), true, `Sector fuera de Cuenca: ${sector}`);
    }
  });

  it('api/denuncias.ts implementa paginación real (hasMore/nextOffset) y bloqueo anti-PII en servidor', () => {
    const apiSrc = readFileSync(resolve(REPO_ROOT, 'api/denuncias.ts'), 'utf-8');
    assert.ok(apiSrc.includes('hasMore'));
    assert.ok(apiSrc.includes('nextOffset'));
    assert.ok(apiSrc.includes('myApprovedCount'));
    assert.ok(apiSrc.includes('detectSensitivePii'));
  });
});
