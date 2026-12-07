import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import sharp from 'sharp';
import { EditorialCardGenerator } from '../media/cardGenerator.js';
import {
  generateCleanEditorialBackdrop,
  generateUniqueEditorialCover,
} from '../media/editorialFallbackCover.js';
import { buildGeocodeQueryCandidates, geocodeCuencaLocation } from '../media/osmMapGenerator.js';
import { parseVideoQaVerdict, verifyImageRelevanceWithVision } from '../media/visionQa.js';
import {
  extractSpecificEcuadorLocation,
  resolveVisualsForArticle,
} from '../media/visualResolver.js';

describe('Autonomous Visual QA, Nationwide Geocoder & No-Text-Plate Video Guard', () => {
  it('builds Ecuador-wide geocoding candidates without hardcoding Cuenca on Cañar queries and falls back offline', async () => {
    const canarCandidates = buildGeocodeQueryCandidates('Cuerpo de Bomberos de Cañar');
    assert.ok(canarCandidates.length >= 2);
    assert.equal(canarCandidates[0], 'Cuerpo de Bomberos de Cañar, Ecuador');
    assert.equal(canarCandidates[1], 'Cañar, Ecuador');
    assert.equal(
      canarCandidates.some((c) => /Cuenca,\s*Azuay/i.test(c)),
      false,
      'No debe encadenar Cuenca, Azuay a ubicaciones de Cañar'
    );

    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;

    try {
      const geoCanar = await geocodeCuencaLocation('Cuerpo de Bomberos de Cañar');
      assert.ok(geoCanar);
      assert.ok(Math.abs(geoCanar.lat - -2.5597) < 0.05);
      assert.ok(geoCanar.shortLabel.includes('Cañar'));
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('extracts specific cantons/cities like Cañar from news text and keeps video slots free of text plates', async () => {
    const extracted = extractSpecificEcuadorLocation(
      'Fiscalía allana el Cuerpo de Bomberos de Cañar por presunto peculado. Dos personas fueron detenidas.'
    );
    assert.equal(extracted, 'Cañar, Ecuador');

    const tmpRoot = join(tmpdir(), `cholofino-vis-noplate-${Date.now()}`);
    const webPublicDir = resolve(tmpRoot, 'apps/web/public');
    mkdirSync(webPublicDir, { recursive: true });
    mkdirSync(resolve(tmpRoot, 'data'), { recursive: true });
    writeFileSync(resolve(tmpRoot, 'data/used-images.json'), '[]\n', 'utf-8');

    const tilePng = await sharp({
      create: { width: 256, height: 256, channels: 3, background: { r: 28, g: 58, b: 92 } },
    })
      .png()
      .toBuffer();

    const queriedNomUrls: string[] = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('nominatim.openstreetmap.org')) {
        queriedNomUrls.push(url);
        return new Response(
          JSON.stringify([{ lat: '-2.5597', lon: '-78.9383', display_name: 'Cañar, Ecuador' }]),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.includes('arcgisonline.com') || url.includes('tile.openstreetmap.org')) {
        return new Response(new Uint8Array(tilePng), {
          status: 200,
          headers: { 'content-type': 'image/png' },
        });
      }
      return new Response('unexpected call', { status: 500 });
    }) as typeof fetch;

    try {
      const visuals = await resolveVisualsForArticle({
        slug: '2026-12-07-canar-test-bomberos',
        category: 'actualidad',
        zone: 'Azuay',
        title: 'Fiscalía allana el Cuerpo de Bomberos de Cañar por presunto peculado',
        summary: 'Dos personas fueron detenidas en el cantón Cañar.',
        sourceName: 'El Mercurio / Metro Ecuador',
        tags: ['cañar', 'fiscalia'],
        webPublicDir,
        repoRoot: tmpRoot,
        dryRun: true,
      });

      assert.ok(queriedNomUrls.some((u) => decodeURIComponent(u).includes('Cañar, Ecuador')));
      assert.ok(visuals.locationLabel?.includes('Cañar'));
      assert.ok(visuals.videoPrimaryPhotoPath?.endsWith('-map-9x16.jpg'));
      assert.notEqual(visuals.tertiaryPhotoPath, visuals.primaryPhotoPath);
      assert.ok(existsSync(visuals.tertiaryPhotoPath));
      const tertMeta = await sharp(readFileSync(visuals.tertiaryPhotoPath)).metadata();
      assert.equal(tertMeta.width, 1080);
      assert.equal(tertMeta.height, 1920);
      assert.notEqual(visuals.primaryIsTextPlate, true);

      const cardGen = new EditorialCardGenerator(webPublicDir);
      const mapMedia = await cardGen.generateArticleMedia({
        slug: '2026-12-07-canar-test-bomberos',
        title: 'Fiscalía allana el Cuerpo de Bomberos de Cañar por presunto peculado',
        summary: 'Dos personas fueron detenidas en el cantón Cañar.',
        category: 'actualidad',
        categoryLabel: 'Actualidad',
        zone: 'Azuay',
        sourceName: 'El Mercurio / Metro Ecuador',
        publishedLabel: '7 dic 2026',
        preserveExistingCover: true,
        sourcePhotoOverride: visuals.primaryPhotoPath,
        cardBackdropOverride: visuals.videoPrimaryPhotoPath,
      });
      assert.ok(existsSync(mapMedia.fbCardAbsolutePath));
      assert.ok(existsSync(mapMedia.storyCardAbsolutePath));
    } finally {
      globalThis.fetch = origFetch;
      try {
        rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
      } catch {
        // Mejor esfuerzo en limpieza Windows TMP
      }
    }
  });

  it('uses clean text-free 9:16 video backdrops and clean card backdrops even if map tiles fail completely', async () => {
    const tmpRoot = join(tmpdir(), `cholofino-tilefail-${Date.now()}`);
    const webPublicDir = resolve(tmpRoot, 'apps/web/public');
    mkdirSync(webPublicDir, { recursive: true });
    mkdirSync(resolve(tmpRoot, 'data'), { recursive: true });
    writeFileSync(resolve(tmpRoot, 'data/used-images.json'), '[]\n', 'utf-8');

    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () => new Response('upstream error', { status: 500 })) as typeof fetch;

    try {
      const visuals = await resolveVisualsForArticle({
        slug: '2026-12-07-canar-tile-fail',
        category: 'actualidad',
        zone: 'Azuay',
        title: 'Fiscalía allana el Cuerpo de Bomberos de Cañar por presunto peculado',
        summary: 'Dos personas fueron detenidas en el operativo.',
        sourceName: 'El Mercurio',
        tags: ['cañar'],
        webPublicDir,
        repoRoot: tmpRoot,
        dryRun: true,
      });

      assert.equal(visuals.primaryIsTextPlate, true);
      assert.ok(existsSync(visuals.primaryPhotoPath));
      assert.ok(visuals.videoPrimaryPhotoPath && existsSync(visuals.videoPrimaryPhotoPath));
      assert.notEqual(visuals.videoPrimaryPhotoPath, visuals.primaryPhotoPath);
      assert.notEqual(visuals.secondaryPhotoPath, visuals.primaryPhotoPath);
      assert.notEqual(visuals.tertiaryPhotoPath, visuals.primaryPhotoPath);

      const fbBuf = await sharp(readFileSync(visuals.videoPrimaryPhotoPath!)).metadata();
      assert.equal(fbBuf.width, 1080);
      assert.equal(fbBuf.height, 1920);

      const cardGen = new EditorialCardGenerator(webPublicDir);
      const media = await cardGen.generateArticleMedia({
        slug: '2026-12-07-canar-tile-fail',
        title: 'Fiscalía allana el Cuerpo de Bomberos de Cañar por presunto peculado',
        summary: 'Dos personas fueron detenidas en el operativo por presunto perjuicio de 300.000 dólares.',
        category: 'actualidad',
        categoryLabel: 'Actualidad',
        zone: 'Azuay',
        sourceName: 'El Mercurio',
        publishedLabel: '7 dic 2026',
        preserveExistingCover: true,
        sourcePhotoOverride: visuals.primaryPhotoPath,
        isTextPlateCover: visuals.primaryIsTextPlate,
        cardBackdropOverride: visuals.videoPrimaryPhotoPath,
      });

      assert.ok(existsSync(media.fbCardAbsolutePath));
      assert.ok(existsSync(media.storyCardAbsolutePath));
      const fbStats = readFileSync(media.fbCardAbsolutePath);
      assert.ok(fbStats.byteLength > 15_000);
    } finally {
      globalThis.fetch = origFetch;
      try {
        rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
      } catch {
        // Mejor esfuerzo en limpieza Windows TMP
      }
    }
  });

  it('generates clean text-free backdrops and non-clipping 1200x675 editorial plates', async () => {
    const work = join(tmpdir(), `cholofino-backdrop-${Date.now()}`);
    mkdirSync(work, { recursive: true });
    try {
      const coverPath = join(work, 'cover.webp');
      await generateUniqueEditorialCover({
        outPath: coverPath,
        title: 'Fiscalía allana el Cuerpo de Bomberos de Cañar por presunto peculado y retiene documentos oficiales',
        category: 'actualidad',
        zone: 'Azuay',
        sourceName: 'El Mercurio / Metro Ecuador',
      });
      const coverMeta = await sharp(readFileSync(coverPath)).metadata();
      assert.equal(coverMeta.width, 1200);
      assert.equal(coverMeta.height, 675);

      const backdropPath = join(work, 'backdrop-9x16.jpg');
      await generateCleanEditorialBackdrop({
        outPath: backdropPath,
        category: 'actualidad',
        width: 1080,
        height: 1920,
        variant: 'radar',
      });
      const bdMeta = await sharp(readFileSync(backdropPath)).metadata();
      assert.equal(bdMeta.width, 1080);
      assert.equal(bdMeta.height, 1920);
    } finally {
      try {
        rmSync(work, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
      } catch {
        // Mejor esfuerzo en limpieza Windows TMP
      }
    }
  });

  it('parses post-render VideoQA verdicts and fails-open for official mode when Vision is unavailable', async () => {
    assert.deepEqual(parseVideoQaVerdict('OK', 'gemini-flash-lite-latest'), {
      ok: true,
      model: 'gemini-flash-lite-latest',
    });
    assert.deepEqual(
      parseVideoQaVerdict('FAIL:TEXT_BG:Texto grande recortado detrás de los subtítulos', 'gemini-2.5-flash'),
      {
        ok: false,
        defect: 'TEXT_BG',
        reason: 'Texto grande recortado detrás de los subtítulos',
        model: 'gemini-2.5-flash',
      }
    );
    assert.deepEqual(parseVideoQaVerdict('FAIL:BAD_MAP:Mapa muestra otra región'), {
      ok: false,
      defect: 'BAD_MAP',
      reason: 'Mapa muestra otra región',
      model: undefined,
    });
    assert.deepEqual(parseVideoQaVerdict('FAIL:BAD_CROP:Rostro cortado arriba'), {
      ok: false,
      defect: 'BAD_CROP',
      reason: 'Rostro cortado arriba',
      model: undefined,
    });

    const png = await sharp({
      create: { width: 120, height: 80, channels: 3, background: { r: 20, g: 40, b: 80 } },
    })
      .png()
      .toBuffer();

    const origFetch = globalThis.fetch;
    const prevKey = process.env.GEMINI_API_KEY;
    globalThis.fetch = (async () => new Response('unavailable', { status: 503 })) as typeof fetch;

    try {
      process.env.GEMINI_API_KEY = 'test-key-official-vs-stock';
      const offRes = await verifyImageRelevanceWithVision(png, {
        title: 'Fiscalía realiza diligencias',
        category: 'actualidad',
        mode: 'official',
      });
      assert.equal(offRes.ok, true);

      const stockRes = await verifyImageRelevanceWithVision(png, {
        title: 'Fiscalía realiza diligencias',
        category: 'actualidad',
        mode: 'stock',
      });
      assert.equal(stockRes.ok, false);
    } finally {
      globalThis.fetch = origFetch;
      if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevKey;
    }
  });
});
