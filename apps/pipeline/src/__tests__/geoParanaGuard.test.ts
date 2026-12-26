import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isCuencaAzuayOrHighImpact, isForeignNonEcuadorStory } from '@cholofino/shared';

test('bloquea nota de Paraná / elonce.com aunque mencione Policía o Fiscalía genéricas', () => {
  const title = 'Detenido en Paraná tras intentar vender un arma de fuego por WhatsApp';
  const summary =
    'El procedimiento ocurrió en el barrio Lomas del Mirador. La Policía simuló una compra y el sospechoso quedó a disposición de la Fiscalía.';
  const link =
    'https://www.elonce.com/policiales/ofrecia-un-arma-de-fuego-por-whatsapp-y-fue-detenido-tras-simular-una-compra.htm';

  assert.equal(isForeignNonEcuadorStory(title, summary, link), true);
  assert.equal(isForeignNonEcuadorStory(title, summary, ''), true);

  const policy = isCuencaAzuayOrHighImpact({
    title,
    rawSummary: summary,
    defaultZone: 'Ecuador',
    sourceType: 'verified-media',
    link,
  });
  assert.equal(policy.accepted, false);
});

test('mantiene válidas notas reales de Cuenca y Ecuador con Policía Nacional y Fiscalía', () => {
  const localTitle = 'Dos policías detenidos por presunto asalto y robo a mano armada en Cuenca';
  const localSummary =
    'La Policía Nacional del Ecuador y la Fiscalía del Azuay ejecutaron el operativo esta madrugada.';
  const localLink = 'https://cronicacuenca.com/policial/detenidos-cuenca';

  assert.equal(isForeignNonEcuadorStory(localTitle, localSummary, localLink), false);
  const policy = isCuencaAzuayOrHighImpact({
    title: localTitle,
    rawSummary: localSummary,
    defaultZone: 'Cuenca',
    sourceType: 'verified-media',
    link: localLink,
  });
  assert.equal(policy.accepted, true);
});
