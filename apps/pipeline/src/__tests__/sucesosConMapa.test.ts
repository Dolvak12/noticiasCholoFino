import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import type { ArticleFrontmatter } from '@cholofino/shared';
import { isStrictVideoOnlyCrimeStory } from '../ingest/enricher.js';
import { resolveEditorialVisualGenre } from '../media/aiEditorialImageGenerator.js';
import { recortarPorTramos, writeArticleMarkdown } from '../publish/webPublisher.js';

describe('Lo que perdía notas el 22 de diciembre', () => {
  it('un suceso con mapa y varias fuentes se publica con el crédito recortado y la atribución del mapa intacta', () => {
    const raiz = mkdtempSync(join(tmpdir(), 'cholofino-mapa-'));
    const fuentes = ['W Radio Cuenca (API)', 'La Voz del Tomebamba (YouTube)', 'Unsión TV Cuenca', 'Telerama Digital (YouTube)', 'El Mercurio', 'Diario El Nuevo Tiempo (Cuenca)'].join(' / ');
    try {
      const ruta = writeArticleMarkdown({
        repoRoot: raiz,
        siteUrl: 'https://cholofino.com',
        paragraphs: ['Un incendio destruyó tres talleres en Mollobamba.', 'Bomberos de Cuenca controló el fuego.'],
        frontmatter: {
          id: 'abc123', slug: '2026-12-22-incendio-mollobamba',
          title: 'Incendio destruyó tres talleres y un inmueble en Mollobamba',
          summary: 'El fuego consumió tres talleres y un inmueble; Bomberos lo controló en la madrugada.',
          category: 'actualidad', zone: 'Cuenca', badge: 'Emergencia', publishedAt: '2026-12-22T15:00:00.000Z', author: 'Redacción Cholofino',
          sourceName: fuentes, sourceUrl: 'https://example.com/nota', sourceType: 'verified-media', coverImage: '/images/news/x.webp',
          imageCredit: `Mapa sectorial: Mollobamba, Cuenca (© Esri · World Imagery) · Cobertura preventiva sin imágenes sensibles · Fuente: ${fuentes}`,
          tags: ['cuenca', 'bomberos'], featured: false, readingMinutes: 1,
        } as ArticleFrontmatter,
      });
      const md = readFileSync(ruta, 'utf8');
      const credito = md.match(/^imageCredit: (.+)$/m)![1]!;
      assert.ok(credito.length <= 162);
      assert.ok(credito.includes('© Esri · World Imagery'));
      assert.match(md, /^sourceName: W Radio Cuenca \(API\) \/ La Voz del Tomebamba/m);
    } finally {
      rmSync(raiz, { recursive: true, force: true });
    }
  });

  it('recorta por tramos completos', () => {
    assert.equal(recortarPorTramos('uno / dos / tres', 10, ' / '), 'uno / dos');
    assert.equal(recortarPorTramos('uno / dos', 50, ' / '), 'uno / dos');
  });

  it('"aprobó" no es un robo', () => {
    assert.equal(isStrictVideoOnlyCrimeStory('Santa Isabel tendrá consulta popular', 'La Corte Constitucional aprobó el proceso.'), false);
    assert.equal(isStrictVideoOnlyCrimeStory('Concejo aprobará la ordenanza', 'Tras probar el sistema.'), false);
    assert.equal(isStrictVideoOnlyCrimeStory('Robo a una farmacia en Totoracocha', ''), true);
    assert.equal(isStrictVideoOnlyCrimeStory('Dos hombres armados', 'Los sujetos robaron un vehículo.'), true);
  });

  it('una nota de salud no lleva la foto de una calle cualquiera', () => {
    const g = (title: string) => resolveEditorialVisualGenre({ title, category: 'actualidad' });
    assert.equal(g('Cuenca: excesos en cenas navideñas disparan las consultas por problemas digestivos'), 'ink_watercolor_editorial');
    assert.equal(g('Vía Cuenca-Molleturo opera con paso parcial'), 'andean_documentary');
  });
});
