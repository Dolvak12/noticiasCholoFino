import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { NewsSourceSchema, type NewsSource } from '@cholofino/shared';
import { OFFICIAL_SOURCES } from '../config/sources.js';
import { parseHtmlArticleListing } from '../ingest/rssIngestor.js';

describe('PR #71 · Fuentes de sucesos Cuenca/Azuay y extractor html-list', () => {
  it('valida todas las fuentes en OFFICIAL_SOURCES contra NewsSourceSchema y activa nuevas rutas de sucesos', () => {
    for (const source of OFFICIAL_SOURCES) {
      const parsed = NewsSourceSchema.safeParse(source);
      assert.ok(parsed.success, `Fuente inválida ${source.id}: ${JSON.stringify(parsed)}`);
    }

    const expectedActiveIds = [
      'lavoz-tomebamba',
      'telerama-noticias-austro',
      'telerama-noticias-general',
      'primicias-carcel-turi',
      'primicias-cuenca',
      'primicias-sucesos-azuay',
      'extra-cuenca',
      'extra-ponce-enriquez',
      'teleamazonas-carcel-turi',
      'teleamazonas-seguridad-azuay',
    ];

    for (const id of expectedActiveIds) {
      const found = OFFICIAL_SOURCES.find((s) => s.id === id);
      assert.ok(found, `Falta fuente ${id}`);
      assert.equal(found.active, true, `Fuente ${id} debe estar active: true`);
    }
  });

  it('parseHtmlArticleListing extrae notas de <article>, resuelve URLs relativas, deduplica y filtra hosts/etiquetas', () => {
    const source: NewsSource = {
      id: 'primicias-carcel-turi',
      name: 'Primicias · Cárcel de Turi',
      url: 'https://www.primicias.ec/tag/carcel-de-turi/',
      type: 'html-list',
      sourceType: 'verified-media',
      defaultCategory: 'actualidad',
      defaultZone: 'Cuenca',
      allowedHosts: ['www.primicias.ec', 'primicias.ec'],
      active: true,
      trustLevel: 4,
      maxItemsPerFetch: 8,
    };

    const html = `
      <main>
        <article>
          <h2><a href="/tag/ecuador/">Etiqueta Ecuador</a></h2>
        </article>
        <article>
          <h2><a href="https://evil.example.com/seguridad/fake-1/">Enlace externo no permitido</a></h2>
        </article>
        <article>
          <img data-src="https://www.primicias.ec/media/turi-1.jpg" />
          <h2><a href="/seguridad/snai-traslada-grupo-presos-carcel-turi-138705/">SNAI traslada a 160 presos a la cárcel de Turi en Cuenca</a></h2>
          <time datetime="2026-12-13T14:20:00Z">13 dic 2026</time>
          <p>El operativo contó con resguardo militar y policial en el cantón Cuenca.</p>
        </article>
        <article>
          <h2><a href="https://www.primicias.ec/seguridad/snai-traslada-grupo-presos-carcel-turi-138705/">SNAI traslada a 160 presos a la cárcel de Turi en Cuenca</a></h2>
        </article>
      </main>
    `;

    const items = parseHtmlArticleListing(html, source.url, source);
    assert.equal(items.length, 1);
    assert.equal(items[0]?.link, 'https://www.primicias.ec/seguridad/snai-traslada-grupo-presos-carcel-turi-138705/');
    assert.equal(items[0]?.publishedAt, '2026-12-13T14:20:00.000Z');
    assert.equal(items[0]?.imageUrl, 'https://www.primicias.ec/media/turi-1.jpg');
    assert.match(items[0]?.rawSummary || '', /resguardo militar/i);
  });

  it('parseHtmlArticleListing aplica requiredRegex normalizado (sin filtrar notas de Guayaquil en feeds nacionales)', () => {
    const source: NewsSource = {
      id: 'teleamazonas-seguridad-azuay',
      name: 'Teleamazonas · Seguridad Azuay',
      url: 'https://www.teleamazonas.com/actualidad/noticias/seguridad/',
      type: 'html-list',
      sourceType: 'verified-media',
      defaultCategory: 'actualidad',
      defaultZone: 'Azuay',
      allowedHosts: ['www.teleamazonas.com', 'teleamazonas.com'],
      active: true,
      trustLevel: 4,
      maxItemsPerFetch: 8,
      requiredRegex: '\\b(cuenca|azuay|turi|ponce enriquez|canar)\\b',
    };

    const html = `
      <section>
        <h2><a href="/actualidad/noticias/seguridad/balacera-guayaquil-1001/">Balacera deja heridos en el norte de Guayaquil</a></h2>
        <h2><a href="/actualidad/noticias/seguridad/fuga-presos-carcel-turi-cuenca-129040/">Operativos policiales en Cuenca tras fuga en la cárcel de Turi</a></h2>
      </section>
    `;

    const items = parseHtmlArticleListing(html, source.url, source);
    assert.equal(items.length, 1);
    assert.match(items[0]?.title || '', /Cuenca/i);
  });
});
