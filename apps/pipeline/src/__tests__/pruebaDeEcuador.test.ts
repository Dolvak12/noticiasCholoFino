import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { alcanceDe, isCuencaAzuayOrHighImpact, tieneSenasDelEcuador } from '@cholofino/shared';
import { evaluateEditorialGuard } from '../ai/guard.js';
import type { RewrittenArticle } from '../ai/paraphraser.js';
import { tienePase } from '../editorial/hechosDuros.js';
import type { RawNewsItem } from '../ingest/rssIngestor.js';

const OAXACA = {
  title: 'Fiscalía de Oaxaca vigilará tres regiones por riesgo de injerencia criminal en elecciones de 2027',
  summary: 'La Fiscalía General del Estado fijó vigilancia especial en el Istmo, la Costa y la Cuenca del Papaloapan ante amenazas a aspirantes y antecedentes de violencia.',
};
const NVI = 'https://www.nvinoticias.com/oaxaca/politica/el-crimen-organizado-buscara-candidaturas/198160';

describe('La noticia tiene que probar que es del Ecuador (Oaxaca, 26 dic 2026)', () => {
  it('la de Oaxaca no entra al leerla, ni ya escrita, ni en Facebook', () => {
    assert.equal(isCuencaAzuayOrHighImpact({ title: OAXACA.title, rawSummary: OAXACA.summary, defaultZone: 'Cuenca', link: NVI }).accepted, false);
    assert.equal(isCuencaAzuayOrHighImpact({ title: 'El crimen organizado buscará candidaturas: Fiscalía lanza alerta', rawSummary: 'Vigilancia en la Costa y la Cuenca para las elecciones.', defaultZone: 'Cuenca', link: NVI }).accepted, false);
    assert.equal(alcanceDe({ ...OAXACA, zone: 'Ecuador', enlace: NVI }).alcance, 'fuera');
    // Aunque la trajera un medio de aquí, ya escrita no nombra al Ecuador.
    assert.equal(alcanceDe({ ...OAXACA, zone: 'Ecuador', texto: 'La Marina y la Guardia Nacional participarán.', enlace: 'https://www.elcomercio.com/x/' }).alcance, 'fuera');
    const nota = { ...OAXACA, zone: 'Ecuador', bodyParagraphs: ['La Fiscalía informó del operativo. '.repeat(50)], fbCaption: '', tags: [] } as unknown as RewrittenArticle;
    const guard = evaluateEditorialGuard({ link: NVI, sourceType: 'verified-media' } as RawNewsItem, nota);
    assert.equal(guard.approved, false);
    assert.match(guard.reason ?? '', /nada prueba que sea del Ecuador/);
  });

  it('funciona con lugares que no están en ninguna lista', () => {
    for (const title of [
      'Fiscalía de Tegucigalpa investiga amenazas antes de las elecciones',
      'Balacera en la Cuenca deja dos muertos, informa la Policía',
      'Reforma a la ley de tránsito sube las multas en Zacatecas',
      'Incendio en Cuenca deja un herido',
    ]) {
      const enlace = 'https://www.diariodeotraparte.com/nota';
      assert.equal(alcanceDe({ title, zone: 'Cuenca', enlace }).alcance, 'fuera', title);
      assert.equal(tienePase({ title, link: enlace }), false, title);
    }
    // La sentencia de la Audiencia Provincial de Cuenca, España, que se publicó el 15 de diciembre desde MSN.
    assert.equal(alcanceDe({ title: 'Audiencia Provincial de Cuenca dicta sentencia absolutoria por falsificación documental', enlace: 'https://www.msn.com/es-es/noticias/otras/la-audiencia' }).alcance, 'fuera');
  });

  it('lo de aquí sigue entrando, también desde un medio desconocido si nombra el lugar', () => {
    for (const [title, enlace] of [
      ['Incendio en Cuenca deja un herido', 'https://www.eluniverso.com/noticias/incendio'],
      ['Choque en Cuenca deja dos heridos', 'https://www.facebook.com/cronicacuenca/posts/1'],
      ['Joven asesinado a tiros en Azogues', 'https://prensamercosur.org/nota'],
      ['Concejo Cantonal de Cuenca aprueba ordenanza de reciclaje', 'https://elmercurio.com.ec/nota'],
    ] as const) assert.equal(alcanceDe({ title, enlace }).alcance, 'austro', title);
    assert.ok(tienePase({ title: 'Joven asesinado a tiros en Azogues', link: 'https://prensamercosur.org/nota' }));
    assert.equal(alcanceDe({ title: 'Ecuador registra 106 fallecidos por lluvias de El Niño', texto: 'x', enlace: 'https://www.infobae.com/x' }).alcance, 'pais');
    assert.ok(!tieneSenasDelEcuador('La Fiscalía y la Policía Nacional vigilan la Costa y la Cuenca'));
  });
});
