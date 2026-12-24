import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isDuplicateAgainstLiveFacebookPosts } from '../publish/fbPublisher.js';
import { findOutboxDuplicateEvent } from '../publish/outboxPolicy.js';
import { extractCantonAnchors, hasConflictingLocationAnchor } from '../store/stateStore.js';

describe('Deduplicación por cantón y palabras genéricas de sucesos', () => {
  const nowMs = Date.parse('2026-12-24T17:30:00.000Z');

  it('no marca como duplicados dos hechos distintos de La Troncal (Cañar) y Cuenca (dos policías)', () => {
    const existing = [
      {
        slug: '2026-12-23-dos-policias-detenidos-por-presunto-asalto-y-robo-a-mano-armada-en-cuenca',
        articleUrl:
          'https://cholofino.com/noticias/2026-12-23-dos-policias-detenidos-por-presunto-asalto-y-robo-a-mano-armada-en-cuenca/',
        sourceUrl: 'https://cronicacuenca.ec/2026/12/23/dos-policias-detenidos-cuenca/',
        title: 'Dos policías detenidos por presunto asalto y robo a mano armada en Cuenca',
        caption:
          '🚨 Dos policías en servicio activo fueron detenidos tras un presunto asalto a mano armada en el Paseo Tres de Noviembre, en Cuenca. 🚔 El atraco ocurrió la madrugada del 22 de diciembre de 2026, cuando cuatro sujetos ingresaron a un departamento y huyeron en un vehículo similar a un patrullero.',
        status: 'done',
        createdAt: '2026-12-23T14:07:55.198Z',
        updatedAt: '2026-12-23T14:48:45.191Z',
      },
    ];

    const candidate = {
      slug: '2026-12-24-cinco-presuntos-implicados-en-extorsion-y-robo-son-detenidos-en-la-troncal',
      articleUrl:
        'https://cholofino.com/noticias/2026-12-24-cinco-presuntos-implicados-en-extorsion-y-robo-son-detenidos-en-la-troncal/',
      sourceUrl:
        'https://elmercurio.com.ec/ultimas-noticias/2026/12/24/cinco-presuntos-extorsionadores-detenidos-latroncal/',
      title: 'Cinco presuntos implicados en extorsión y robo son detenidos en La Troncal',
      caption:
        'Cinco personas fueron aprehendidas en el cantón La Troncal, provincia de Cañar, tras un presunto asalto armado a un local de comida que dejó un panfleto extorsivo.',
    };

    assert.equal(hasConflictingLocationAnchor(candidate.title, existing[0]!.title), true);
    assert.deepEqual([...extractCantonAnchors(candidate.caption)], ['la troncal']);
    assert.deepEqual([...extractCantonAnchors('Azogues, Cañar')], ['azogues']);
    assert.equal(hasConflictingLocationAnchor('La Troncal, Cañar', 'Azogues, Cañar'), true);

    const outboxRes = findOutboxDuplicateEvent(candidate, existing, { nowMs });
    assert.equal(outboxRes.duplicate, false);

    const fbRes = isDuplicateAgainstLiveFacebookPosts(
      candidate.articleUrl,
      candidate.title,
      [
        {
          id: '1540779625777323_cuenca',
          created_time: '2026-12-23T14:20:39+0000',
          message: existing[0]!.caption,
        },
      ],
      nowMs,
      36,
      candidate.caption
    );
    assert.equal(fbRes.duplicate, false);
  });

  it('sigue bloqueando notas de cantones distintos si comparten el mismo enlace o la misma fuente', () => {
    const existing = [
      {
        slug: '2026-12-24-operativo-en-cuenca',
        articleUrl: 'https://cholofino.com/noticias/2026-12-24-operativo-en-cuenca/',
        sourceUrl: 'https://ejemplo.ec/noticia/compartida-123',
        title: 'Operativo policial en Cuenca deja tres aprehendidos',
        caption: 'Reporte inicial desde Cuenca.',
        status: 'done',
        createdAt: '2026-12-24T12:00:00.000Z',
        updatedAt: '2026-12-24T12:15:00.000Z',
      },
    ];

    const sameUrl = findOutboxDuplicateEvent(
      {
        slug: '2026-12-24-operativo-en-la-troncal-misma-url',
        articleUrl: 'https://www.cholofino.com/noticias/2026-12-24-operativo-en-cuenca/?utm_source=fb',
        sourceUrl: 'https://otro.ec/distinto',
        title: 'Operativo policial en La Troncal deja tres aprehendidos',
        caption: 'Reporte actualizado en La Troncal.',
      },
      existing,
      { nowMs }
    );
    assert.equal(sameUrl.duplicate, true);
    assert.equal(sameUrl.reason, 'duplicate-outbox-url');

    const sameSource = findOutboxDuplicateEvent(
      {
        slug: '2026-12-24-operativo-en-azogues-misma-fuente',
        articleUrl: 'https://cholofino.com/noticias/2026-12-24-operativo-en-azogues-misma-fuente/',
        sourceUrl: 'https://www.ejemplo.ec/noticia/compartida-123?fbclid=xyz',
        title: 'Operativo policial en Azogues deja tres aprehendidos',
        caption: 'Versión reescrita en Azogues.',
      },
      existing,
      { nowMs }
    );
    assert.equal(sameSource.duplicate, true);
    assert.equal(sameSource.reason, 'duplicate-outbox-source-url');
  });

  it('no marca como duplicadas dos notas de sucesos sin cantón que solo comparten palabras genéricas', () => {
    const existing = [
      {
        slug: '2026-12-24-suceso-a',
        articleUrl: 'https://cholofino.com/noticias/2026-12-24-suceso-a/',
        sourceUrl: 'https://medio-a.ec/nota-1',
        title: 'Detenidos por presunto robo y asalto armado',
        caption: 'Sospechosos detenidos tras un presunto asalto y robo a mano armada en operativo policial.',
        status: 'done',
        createdAt: '2026-12-24T13:00:00.000Z',
        updatedAt: '2026-12-24T13:00:00.000Z',
      },
    ];

    const res = findOutboxDuplicateEvent(
      {
        slug: '2026-12-24-suceso-b',
        articleUrl: 'https://cholofino.com/noticias/2026-12-24-suceso-b/',
        sourceUrl: 'https://medio-b.ec/nota-2',
        title: 'Presunto asalto armado y robo deja detenidos',
        caption: 'Personas aprehendidas por presunto delito de robo y asalto a mano armada durante operativo.',
      },
      existing,
      { nowMs }
    );
    assert.equal(res.duplicate, false);

    const fbRes = isDuplicateAgainstLiveFacebookPosts(
      'https://cholofino.com/noticias/2026-12-24-suceso-b/',
      'Presunto asalto armado y robo deja detenidos',
      [
        {
          id: '1540779625777323_suceso_a',
          created_time: '2026-12-24T13:00:00+0000',
          message: existing[0]!.caption,
        },
      ],
      nowMs,
      36,
      'Personas aprehendidas por presunto delito de robo y asalto a mano armada durante operativo.'
    );
    assert.equal(fbRes.duplicate, false);
  });

  it('mantiene bloqueado un duplicado real en el mismo cantón con datos específicos', () => {
    const existing = [
      {
        slug: '2026-12-24-detenidos-panfleto-extorsivo-local-comida-la-troncal',
        articleUrl: 'https://cholofino.com/noticias/2026-12-24-detenidos-panfleto-extorsivo-local-comida-la-troncal/',
        sourceUrl: 'https://medio-a.ec/troncal-1',
        title: 'Cinco implicados en extorsión con panfleto detenidos en local de comida en La Troncal',
        caption:
          'Cinco personas fueron aprehendidas en La Troncal tras dejar un panfleto extorsivo en un local de comidas y recuperar una motocicleta.',
        status: 'done',
        createdAt: '2026-12-24T15:00:00.000Z',
        updatedAt: '2026-12-24T15:00:00.000Z',
      },
    ];

    const sameEvent = findOutboxDuplicateEvent(
      {
        slug: '2026-12-24-la-troncal-captura-extorsionadores-panfleto',
        articleUrl: 'https://cholofino.com/noticias/2026-12-24-la-troncal-captura-extorsionadores-panfleto/',
        sourceUrl: 'https://medio-b.ec/troncal-2',
        title: 'Capturan en La Troncal a cinco por extorsión con panfleto en local de comida',
        caption:
          'La Policía interceptó una motocicleta y aprehendió a cinco implicados por extorsión y panfleto en un local de comidas de La Troncal.',
      },
      existing,
      { nowMs }
    );
    assert.equal(sameEvent.duplicate, true);
    assert.equal(sameEvent.reason, 'duplicate-outbox-event');
  });

  it('ignora "cuenca hidrográfica" al detectar anclas de cantón', () => {
    assert.deepEqual([...extractCantonAnchors('Monitoreo en la cuenca hidrográfica del río Paute')], ['paute']);
    assert.equal(
      hasConflictingLocationAnchor(
        'Lluvias en la cuenca hidrográfica del río Paute',
        'Crecida del río en Paute'
      ),
      false
    );
  });
});
