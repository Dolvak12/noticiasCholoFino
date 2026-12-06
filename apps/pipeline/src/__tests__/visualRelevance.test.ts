import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import sharp from 'sharp';
import { isOffTopicStockCandidate } from '../media/pixabayClient.js';
import { getVisionQaModels, verifyImageRelevanceWithVision } from '../media/visionQa.js';
import { buildSmartVisualQueries } from '../media/visualResolver.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../../..');

async function makeDummyPng(): Promise<Buffer> {
  return sharp({
    create: { width: 120, height: 80, channels: 3, background: { r: 80, g: 120, b: 160 } },
  })
    .png()
    .toBuffer();
}

describe('Visual Relevance, Vision QA & No Cron Image Recycling', () => {
  it('rejects off-topic wildlife, horse, church altar, and museum tags unless article topic matches', () => {
    assert.equal(
      isOffTopicStockCandidate(
        'hummingbird, bird, nature, feather',
        'Vía Cuenca-Molleturo-El Empalme cerrada por deslizamiento en el kilómetro 90'
      ),
      true
    );
    assert.equal(
      isOffTopicStockCandidate(
        'horse, white horse, pasture, animal',
        'Vía Cuenca-Molleturo parcialmente habilitada en el kilómetro 92 por lluvias'
      ),
      true
    );
    assert.equal(
      isOffTopicStockCandidate(
        'church, altar, cathedral, interior',
        'Matcha y champagne: alternativas en repostería para las reuniones de fin de año'
      ),
      true
    );
    assert.equal(
      isOffTopicStockCandidate(
        'antique, candlestick, museum, silver',
        'Neumonía en Cuenca: La infección respiratoria que también eleva el riesgo cardíaco'
      ),
      true
    );

    assert.equal(
      isOffTopicStockCandidate(
        'mountain road, highway, rain, asphalt',
        'Vía Cuenca-Molleturo cerrada por deslizamiento en el kilómetro 90'
      ),
      false
    );
    assert.equal(
      isOffTopicStockCandidate(
        'hummingbird, bird, wildlife',
        'Avistamiento de colibríes en reserva ecológica de Cuenca'
      ),
      false
    );
  });

  it('builds thematic Pixabay stock queries without generic Ecuador city terms', () => {
    const road = buildSmartVisualQueries({
      title: 'Vía Cuenca-Molleturo cerrada por deslizamiento en el kilómetro 90',
      category: 'actualidad',
      zone: 'Cuenca',
    });
    assert.ok(road.stockQueries[0].includes('highway') || road.stockQueries[0].includes('road'));
    assert.equal(
      road.stockQueries.some((q) => /\b(cuenca|ecuador|azuay)\b/i.test(q)),
      false
    );

    const pastry = buildSmartVisualQueries({
      title: 'Matcha y champagne: alternativas en repostería para fin de año',
      category: 'cultura',
      zone: 'Cuenca',
    });
    assert.ok(pastry.stockQueries[0].includes('pastry'));
  });

  it('uses valid Gemini Vision fallback models and fails closed on stock when all models fail', async () => {
    const models = getVisionQaModels();
    assert.ok(models.indexOf('gemini-flash-lite-latest') >= 0);
    assert.ok(models.indexOf('gemini-2.5-flash') >= 0);

    const img = await makeDummyPng();
    const origFetch = globalThis.fetch;
    const prevKey = process.env.GEMINI_API_KEY;
    const prevModel = process.env.GEMINI_MODEL;

    globalThis.fetch = (async () =>
      new Response('not found', { status: 404 })) as typeof fetch;

    try {
      process.env.GEMINI_API_KEY = 'test_key_vision_fail_closed';
      process.env.GEMINI_MODEL = 'gemini-3.5-flash-lite';

      const stockRes = await verifyImageRelevanceWithVision(img, {
        title: 'Cierre vial en Molleturo',
        category: 'actualidad',
        mode: 'stock',
      });
      assert.equal(stockRes.ok, false);
      assert.equal(stockRes.reason, 'vision_unavailable');
    } finally {
      globalThis.fetch = origFetch;
      if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevKey;
      if (prevModel === undefined) delete process.env.GEMINI_MODEL;
      else process.env.GEMINI_MODEL = prevModel;
    }
  });

  it('never recycles existing article covers or fbCardImage in api/cron-news.ts', () => {
    const cronSrc = readFileSync(resolve(REPO_ROOT, 'api/cron-news.ts'), 'utf-8');
    assert.equal(cronSrc.includes('findRotatedCronFallback'), false);
    assert.equal(cronSrc.includes('deportivo-cuenca'), false);
    assert.ok(cronSrc.includes('generateUniqueCronCover'));
  });
});
