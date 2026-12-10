import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { clampFacebookCaption } from '../ai/paraphraser.js';
import { StateStore } from '../store/stateStore.js';

describe('Dedup morfológico del mismo hecho y recorte de caption FB sin cortar frases', () => {
  it('detecta como mismo hecho variantes Gobernación/Gobernador y sentencia del TCE sobre Zamora', () => {
    const root = mkdtempSync(join(tmpdir(), `cholofino-dedup-zamora-${Date.now()}-`));
    try {
      const store = new StateStore(root);
      store.recordPublished({
        urlHash: '12bd19abe687230d',
        sourceUrl: 'https://www.youtube.com/watch?v=xQGDExuiioY',
        slug: '2026-12-10-gobernacion-del-azuay-afirma-que-sancion-del-tce-a-cristian-zamora-sigue-vigen',
        normalizedTitle: 'Gobernación del Azuay afirma que sanción del TCE a Cristian Zamora sigue vigente',
        publishedAt: '2026-12-10T16:32:46.000Z',
        firstPublishedAt: '2026-12-10T17:03:35.356Z',
        summary:
          'El gobernador Xavier Bermúdez sostuvo que la suspensión del alcalde de Cuenca concluye a mediados de diciembre y requiere la certificación oficial del TCE.',
      });

      const dupRewritten = store.isDuplicate(
        'https://unsion.tv/noticias/gobernador-del-azuay-cuestiona-a-zamora-por-cumplimiento-de-sentencia-del-tce/',
        'Gobernador del Azuay señala que sanción contra el alcalde Cristian Zamora aún no está cumplida',
        new Date('2026-12-10T19:07:00.000Z'),
        '2026-12-10T17:59:29.000Z',
        'Xavier Bermúdez indicó que el organismo electoral debe certificar el cumplimiento de la sentencia por violencia política de género y que el proceso continuará en el Ministerio de Trabajo.'
      );
      assert.equal(dupRewritten.duplicate, true);
      assert.equal(dupRewritten.kind, 'event');

      const dupRawIncoming = store.isDuplicate(
        'https://unsion.tv/noticias/gobernador-del-azuay-cuestiona-a-zamora-por-cumplimiento-de-sentencia-del-tce/',
        'Gobernador del Azuay cuestiona a Zamora por cumplimiento de sentencia del TCE',
        new Date('2026-12-10T19:07:00.000Z'),
        '2026-12-10T17:59:29.000Z',
        'Bermúdez advirtió que el cumplimiento debe ser verificado por el tribunal electoral.'
      );
      assert.equal(dupRawIncoming.duplicate, true);
      assert.equal(dupRawIncoming.kind, 'event');

      const distinct = store.isDuplicate(
        'https://elmercurio.example/presupuesto-2027',
        'Concejo Cantonal aprueba presupuesto participativo para parroquias rurales de Cuenca en 2027',
        new Date('2026-12-10T19:07:00.000Z'),
        '2026-12-10T18:10:00.000Z',
        'Los concejales asignaron 12 millones de dólares para asfaltado y alcantarillado rural.'
      );
      assert.equal(distinct.duplicate, false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('recorta captions largos cerrando oraciones completas y conservando la pregunta final sin "…"', () => {
    const longCaption = [
      '🏛️ Sanción al alcalde de Cuenca: Gobernador aclara que el proceso sigue en trámite ante instancias electorales.',
      '📌 Xavier Bermúdez indicó que el plazo de suspensión concluye a mediados de diciembre y que el TCE debe certificar el cumplimiento formal antes de cualquier reincorporación administrativa en la ciudad.',
      '📌 Además explicó que los antecedentes documentales serán remitidos al Ministerio de Trabajo para el trámite de control correspondiente durante esta semana.',
      '📌 También reiteró el llamado a mantener estabilidad administrativa mientras concluyen los plazos legales en el cantón Cuenca y la provincia.',
      '¿Consideras que debería pronunciarse el tribunal antes del 17 de diciembre?',
    ].join('\n\n');

    const clamped = clampFacebookCaption(longCaption, 600);
    assert.ok(clamped.length <= 600, `Excede 600: ${clamped.length}`);
    assert.equal(clamped.endsWith('…'), false, 'No debe terminar truncado con puntos suspensivos');
    assert.ok(
      clamped.includes('¿Consideras que debería pronunciarse el tribunal antes del 17 de diciembre?'),
      'Debe conservar la pregunta de cierre para generar interacción'
    );
    assert.equal(
      clampFacebookCaption('🚨 Cierre puntual en el km 92 de la Cuenca-Molleturo.\n\n¿Qué ruta utilizas?', 600),
      '🚨 Cierre puntual en el km 92 de la Cuenca-Molleturo.\n\n¿Qué ruta utilizas?'
    );
  });
});
