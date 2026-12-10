import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildGuideArticleSchema,
  filterArticlesForGuide,
  getOtherGuides,
  matchContextualGuides,
  normalizeForMatch,
} from '../../../web/src/lib/guides.js';

describe('T20 · Bidirectional Guide Linking & Guide JSON-LD Enrichments', () => {
  it('normalizes Spanish diacritics so accented headlines match guide patterns', () => {
    assert.equal(normalizeForMatch('Tranvía, Tránsito, Girón, Policía y Alcaldía'), 'tranvia, transito, giron, policia y alcaldia');
  });

  it('matches up to 2 contextual guides for multi-topic Cuenca investigations', () => {
    const matched = matchContextualGuides(
      {
        title: 'Tranvía de Cuenca y Terminal Sur: buses eléctricos y laudos municipales',
        summary: 'Análisis del tránsito en Control Sur y arbitrajes del Municipio de Cuenca.',
        tags: ['tranvía', 'movilidad', 'cuenca'],
      },
      2
    );

    assert.equal(matched.length, 2);
    assert.equal(matched[0].href, '/guias/tranvia-cuenca/');
    assert.equal(matched[1].href, '/guias/tramites-municipio-cuenca-azuay/');
  });

  it('matches safety/DINASED alerts to the emergency guide and falls back to Cuenca Hoy cleanly', () => {
    const emergency = matchContextualGuides(
      {
        title: 'DINASED investiga robo y fallecimiento reportado al ECU 911 en Cuenca',
        summary: 'La Policía Nacional realizó el levantamiento tras alerta ciudadana.',
        tags: ['dinased', 'policía'],
      },
      2
    );
    assert.equal(emergency[0].href, '/guias/telefonos-emergencia-cuenca/');

    const unrelated = matchContextualGuides({
      title: 'Agenda cultural del fin de semana en bibliotecas municipales',
      summary: 'Exposición literaria abierta al público en el Centro.',
      tags: ['cultura', 'libros'],
    });
    assert.equal(unrelated[0].href, '/cuenca-hoy/');
  });

  it('prioritizes original investigations ahead of regular news inside guide lists', () => {
    const list = filterArticlesForGuide(
      [
        {
          slug: 'regular-tranvia',
          title: 'Tranvía ajusta horarios por feriado en Cuenca',
          summary: 'Operación normal con frecuencia reducida.',
          tags: ['tranvía'],
          publishedAt: '2026-12-10T16:00:00.000Z',
          sourceType: 'official',
        },
        {
          slug: 'investigacion-tranvia',
          title: 'Tranvía de Cuenca en cifras: Quitumbe y Terminal Sur',
          summary: 'Reportaje de datos sobre buses eléctricos alimentadores.',
          tags: ['tranvía'],
          publishedAt: '2026-12-10T14:30:00.000Z',
          sourceType: 'original',
          isOriginalInvestigation: true,
        },
      ],
      'tranvia-cuenca',
      5
    );

    assert.equal(list.length, 2);
    assert.equal(list[0].slug, 'investigacion-tranvia');
    assert.equal(list[1].slug, 'regular-tranvia');
    assert.equal(getOtherGuides('tranvia-cuenca').length, 4);
  });

  it('builds complete Article JSON-LD with image, dates, and NewsMediaOrganization logo', () => {
    const schema = buildGuideArticleSchema({
      siteBase: 'https://cholofino.com',
      pageUrl: 'https://cholofino.com/guias/tranvia-cuenca/',
      headline: 'Guía del Tranvía de Cuenca',
      description: 'Horarios y uso del Tranvía Cuatro Ríos.',
      datePublished: '2026-12-07T12:00:00.000Z',
      dateModified: '2026-12-10T15:10:00.000Z',
      imagePath: '/images/cuenca-bank/tranvia-cuenca.jpg',
    });

    assert.equal(schema['@type'], 'Article');
    assert.equal(schema.datePublished, '2026-12-07T12:00:00.000Z');
    assert.equal(schema.dateModified, '2026-12-10T15:10:00.000Z');
    const images = schema.image as Array<{ url: string }>;
    assert.equal(images[0].url, 'https://cholofino.com/images/cuenca-bank/tranvia-cuenca.jpg');
    const pub = schema.publisher as { logo?: { url?: string } };
    assert.equal(pub.logo?.url, 'https://cholofino.com/images/cholofino-logo-512.png');
  });
});
