import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isCuencaAzuayOrHighImpact } from '@cholofino/shared';
import { OFFICIAL_SOURCES } from '../config/sources.js';

describe('PR #13 · Option A Geo Filter & Verified Official Government Feeds', () => {
  it('blocks hyperlocal Quito and Manabí events while keeping Cuenca and national Ecuador impact allowed', () => {
    const quitoParade = isCuencaAzuayOrHighImpact({
      title: 'Desfile de la Confraternidad Norte llena de música y color a Quito',
      rawSummary: 'Familias disfrutaron de comparsas tradicionales durante las festividades capitalinas.',
      defaultZone: 'Ecuador',
      sourceType: 'verified-media',
    });
    assert.equal(quitoParade.accepted, false);

    const manabiRoad = isCuencaAzuayOrHighImpact({
      title: 'Prefectura de Manabí inaugura vía rural en Chone',
      rawSummary: 'La obra mejora el traslado agrícola en el cantón manabita.',
      defaultZone: 'Ecuador',
      sourceType: 'verified-media',
    });
    assert.equal(manabiRoad.accepted, false);

    const gironAzuay = isCuencaAzuayOrHighImpact({
      title: 'Inversión vial de USD 5,5 millones avanza en Cuenca y Girón',
      rawSummary: 'La Prefectura del Azuay supervisó el mantenimiento vial.',
      defaultZone: 'Azuay',
      sourceType: 'official',
    });
    assert.equal(gironAzuay.accepted, true);

    const nationalLaborLaw = isCuencaAzuayOrHighImpact({
      title: 'Asamblea Nacional aprueba reforma laboral y salario básico para Ecuador',
      rawSummary: 'La normativa regirá a escala nacional tras el debate legislativo.',
      defaultZone: 'Ecuador',
      sourceType: 'official',
    });
    assert.equal(nationalLaborLaw.accepted, true);
  });

  it('includes the 7 new .gob.ec official feeds and valid HTTPS source allowlists', () => {
    const newOfficialIds = [
      'asamblea-nacional',
      'ministerio-gobierno',
      'ministerio-finanzas',
      'ministerio-trabajo',
      'ministerio-produccion',
      'ministerio-educacion',
      'ministerio-agricultura',
    ];

    const byId = new Map(OFFICIAL_SOURCES.map((s) => [s.id, s]));
    for (const id of newOfficialIds) {
      const src = byId.get(id);
      assert.ok(src, `Falta fuente oficial ${id}`);
      assert.equal(src.sourceType, 'official');
      assert.equal(src.active, true);
      assert.ok(src.url.startsWith('https://'));
      assert.ok(src.allowedHosts.some((h) => h.endsWith('.gob.ec')));
    }

    for (const src of OFFICIAL_SOURCES) {
      assert.ok(src.url.startsWith('https://'), `URL inválida en ${src.id}`);
      assert.ok(Array.isArray(src.allowedHosts) && src.allowedHosts.length > 0, `Sin allowedHosts en ${src.id}`);
    }
  });
});
