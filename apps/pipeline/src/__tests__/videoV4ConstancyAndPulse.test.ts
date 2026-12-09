import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import sharp from 'sharp';
import type { RawNewsItem } from '../ingest/rssIngestor.js';
import {
  extractVideoEntityBadge,
  loadFonts,
  pickVideoTemplate,
  renderSafeZoneCoverOverlayPng,
  resolveVideoLocationBadge,
} from '../media/videoGenerator.js';
import { getVisionQaModels } from '../media/visionQa.js';
import {
  isInstitutionalJudicialStory,
  resolveVisualsForArticle,
} from '../media/visualResolver.js';
import {
  computeExpectedPublishedByHour,
  loadEditorialQueue,
  mergeFreshAndQueuedItems,
  saveEditorialQueue,
} from '../store/editorialQueue.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../../..');

async function makeColorfulPhotoJpeg(variant = 1): Promise<Buffer> {
  const width = 960;
  const height = 640;
  const raw = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 3;
      if (variant === 1) {
        raw[idx] = Math.max(0, Math.min(255, Math.round(130 + 110 * Math.sin(x / 45))));
        raw[idx + 1] = Math.max(0, Math.min(255, Math.round(120 + 100 * Math.cos(y / 55))));
        raw[idx + 2] = Math.max(0, Math.min(255, Math.round(115 + 105 * Math.sin((x - y) / 60))));
      } else {
        const halfY = y < height / 2 ? 1 : -1;
        const halfX = x < width / 2 ? 1 : -1;
        raw[idx] = Math.max(0, Math.min(255, Math.round(125 + 95 * halfY * Math.cos(x / 70))));
        raw[idx + 1] = Math.max(0, Math.min(255, Math.round(125 + 95 * halfX * Math.sin(y / 65))));
        raw[idx + 2] = Math.max(0, Math.min(255, Math.round(128 - 95 * halfX * halfY)));
      }
    }
  }
  return sharp(raw, { raw: { width, height, channels: 3 } }).jpeg({ quality: 92 }).toBuffer();
}

describe('Video Engine v4, Editorial Constancy Queue & Citizen Monitor', () => {
  it('enables verified thematic stock for institutional judicial news while keeping violent crime strict map-only', async () => {
    assert.equal(
      isInstitutionalJudicialStory(
        'Fiscalía allana el Cuerpo de Bomberos de Cañar por presunto peculado',
        'Dos personas fueron detenidas en allanamientos por informe de Contraloría.'
      ),
      true
    );
    assert.equal(
      isInstitutionalJudicialStory(
        'Choque múltiple en la Ordóñez Lasso deja tránsito bloqueado',
        'Policía reporta asalto previo en el sector.'
      ),
      false
    );
    assert.equal(
      isInstitutionalJudicialStory(
        'Aprehenden a presunto implicado en asesinato y extorsión',
        'Operativo policial dejó decomiso de armas.'
      ),
      false
    );

    const tmpRoot = join(tmpdir(), `cholofino-inst-jud-${Date.now()}`);
    const webPublicDir = resolve(tmpRoot, 'apps/web/public');
    mkdirSync(webPublicDir, { recursive: true });
    mkdirSync(resolve(tmpRoot, 'data'), { recursive: true });
    writeFileSync(resolve(tmpRoot, 'data/used-images.json'), '[]\n', 'utf-8');

    const tilePng = await sharp({
      create: { width: 256, height: 256, channels: 3, background: { r: 30, g: 58, b: 92 } },
    })
      .png()
      .toBuffer();
    const fireStationPhoto = await makeColorfulPhotoJpeg(1);
    const courthousePhoto = await makeColorfulPhotoJpeg(2);

    const origFetch = globalThis.fetch;
    const prevPix = process.env.PIXABAY_API_KEY;
    const prevGem = process.env.GEMINI_API_KEY;
    process.env.PIXABAY_API_KEY = 'test-pix-inst';
    process.env.GEMINI_API_KEY = 'test-gem-inst';

    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('nominatim.openstreetmap.org')) {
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
      if (url.includes('pixabay.com/api/?')) {
        return new Response(
          JSON.stringify({
            hits: [
              {
                id: 901,
                tags: 'fire station emergency truck building',
                webformatURL: 'https://cdn.example.test/fire-station.jpg',
                largeImageURL: 'https://cdn.example.test/fire-station.jpg',
                user: 'Tester',
              },
              {
                id: 902,
                tags: 'courthouse justice building architecture',
                webformatURL: 'https://cdn.example.test/courthouse.jpg',
                largeImageURL: 'https://cdn.example.test/courthouse.jpg',
                user: 'Tester',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url === 'https://cdn.example.test/fire-station.jpg') {
        return new Response(new Uint8Array(fireStationPhoto), {
          status: 200,
          headers: { 'content-type': 'image/jpeg' },
        });
      }
      if (url === 'https://cdn.example.test/courthouse.jpg') {
        return new Response(new Uint8Array(courthousePhoto), {
          status: 200,
          headers: { 'content-type': 'image/jpeg' },
        });
      }
      if (url.includes('generativelanguage.googleapis.com')) {
        return new Response(
          JSON.stringify({ candidates: [{ content: { parts: [{ text: 'SI' }] } }] }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response('', { status: 404 });
    }) as typeof fetch;

    try {
      const visuals = await resolveVisualsForArticle({
        slug: '2026-12-07-fiscalia-allana-bomberos-canar',
        category: 'actualidad',
        zone: 'Azuay',
        title: 'Fiscalía allana el Cuerpo de Bomberos de Cañar por presunto peculado',
        summary: 'Dos personas fueron detenidas tras allanamientos derivados de un informe de Contraloría.',
        sourceName: 'El Mercurio',
        tags: ['cañar', 'bomberos', 'peculado'],
        featuredPeople: ['Daniel Noboa'],
        officialImageUrl: 'https://www.policia.gob.ec/wp-content/uploads/detenido-sin-filtro.jpg',
        webPublicDir,
        repoRoot: tmpRoot,
        dryRun: true,
      });

      assert.equal(visuals.allowThematicBroll, true);
      assert.equal(visuals.featuredPerson, undefined);
      assert.ok(visuals.imageCredit.includes('Pixabay'));
      assert.ok(visuals.mapImageRelativePath?.endsWith('-map.webp'));
      assert.equal(existsSync(visuals.primaryPhotoPath), true);
      assert.equal(existsSync(visuals.secondaryPhotoPath), true);
      assert.equal(existsSync(visuals.tertiaryPhotoPath), true);
    } finally {
      globalThis.fetch = origFetch;
      if (prevPix === undefined) delete process.env.PIXABAY_API_KEY;
      else process.env.PIXABAY_API_KEY = prevPix;
      if (prevGem === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevGem;
      try {
        rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
      } catch {
        // Ignorar locks temporales en Windows
      }
    }
  });

  it('resolves exact local location badges, entity pills, and places gemini-2.5-flash last in Vision QA models', () => {
    assert.equal(
      resolveVideoLocationBadge(
        'Azuay',
        'Cañar, Ecuador',
        'Fiscalía allana el Cuerpo de Bomberos de Cañar'
      ),
      'CAÑAR'
    );
    assert.equal(
      resolveVideoLocationBadge(
        'Azuay',
        'Molleturo, Cuenca',
        'Prefectura declara en emergencia a Molleturo'
      ),
      'MOLLETURO'
    );
    assert.equal(
      resolveVideoLocationBadge(
        'Cuenca',
        'Alcaldía de Cuenca, Simón Bolívar',
        'Alcalde informa medidas'
      ),
      'CUENCA'
    );

    assert.equal(
      extractVideoEntityBadge(
        [{ label: 'Entidad implicada', value: 'Cuerpo de Bomberos de Cañar' }],
        'Fiscalía allana el Cuerpo de Bomberos de Cañar'
      ),
      'CUERPO DE BOMBEROS DE CAÑAR'
    );
    assert.equal(
      extractVideoEntityBadge(undefined, 'ETAPA EP ejecuta trabajos en Sayausí'),
      'ETAPA EP'
    );

    const models = getVisionQaModels();
    assert.equal(models[0], 'gemini-flash-lite-latest');
    assert.equal(models[models.length - 1], 'gemini-2.5-flash');
  });

  it('renders 1080x1920 Frame-0 covers with translucent real backdrop and entity badge without breaking gradient fallback', async () => {
    const tmp = join(tmpdir(), `cholofino-f0-${Date.now()}`);
    mkdirSync(tmp, { recursive: true });
    try {
      const fonts = loadFonts();
      const tpl = pickVideoTemplate('Actualidad', '2026-12-07-canar');
      const bgJpg = await makeColorfulPhotoJpeg(3);
      const resizedBg = await sharp(bgJpg).resize(1080, 1920, { fit: 'cover' }).jpeg({ quality: 75 }).toBuffer();
      const dataUri = `data:image/jpeg;base64,${resizedBg.toString('base64')}`;

      const photoCoverPath = join(tmp, 'cover-photo.png');
      await renderSafeZoneCoverOverlayPng({
        outPath: photoCoverPath,
        coverTitle: 'ALLANAN BOMBEROS DE CAÑAR',
        tagText: 'JUDICIAL · CAÑAR',
        entityTag: 'CUERPO DE BOMBEROS DE CAÑAR',
        coverBackdropDataUri: dataUri,
        tpl,
        fonts,
      });
      const meta1 = await sharp(readFileSync(photoCoverPath)).metadata();
      assert.equal(meta1.width, 1080);
      assert.equal(meta1.height, 1920);

      const fallbackPath = join(tmp, 'cover-fallback.png');
      await renderSafeZoneCoverOverlayPng({
        outPath: fallbackPath,
        coverTitle: 'ALERTA EN CUENCA',
        tagText: 'ACTUALIDAD · CUENCA',
        tpl,
        fonts,
      });
      const meta2 = await sharp(readFileSync(fallbackPath)).metadata();
      assert.equal(meta2.width, 1080);
      assert.equal(meta2.height, 1920);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('persists editorial constancy backlog, prunes >48h items, deduplicates fresh/queued, and checks adaptive cadence + home monitor', () => {
    const tmpRoot = join(tmpdir(), `cholofino-eq-${Date.now()}`);
    mkdirSync(tmpRoot, { recursive: true });
    const now = Date.parse('2026-12-07T18:00:00.000Z');

    const makeItem = (id: string, ageHours: number): RawNewsItem => ({
      sourceId: 'src',
      sourceName: 'Fuente',
      sourceType: 'official',
      defaultCategory: 'actualidad',
      defaultZone: 'Cuenca',
      title: `Noticia ${id}`,
      link: `https://ejemplo.gob.ec/${id}`,
      publishedAt: new Date(now - ageHours * 3600_000).toISOString(),
      rawSummary: 'Resumen de prueba en Cuenca.',
      publisherLabel: 'Fuente',
    });

    try {
      saveEditorialQueue(
        tmpRoot,
        [
          { item: makeItem('stale', 72), queuedAt: new Date(now).toISOString(), localScore: 5 },
          { item: makeItem('fresh-hi', 4), queuedAt: new Date(now).toISOString(), localScore: 5 },
          { item: makeItem('fresh-lo', 2), queuedAt: new Date(now).toISOString(), localScore: 2 },
          { item: makeItem('fresh-hi', 4), queuedAt: new Date(now).toISOString(), localScore: 5 },
        ],
        12,
        now
      );

      const loaded = loadEditorialQueue(tmpRoot, 48, now);
      assert.equal(loaded.length, 2);
      assert.equal(loaded[0].link, 'https://ejemplo.gob.ec/fresh-hi');
      assert.equal(loaded[1].link, 'https://ejemplo.gob.ec/fresh-lo');

      const merged = mergeFreshAndQueuedItems(
        [makeItem('fresh-hi', 1), makeItem('new-live', 0.2)],
        loaded
      );
      assert.equal(merged.length, 3);
      assert.equal(computeExpectedPublishedByHour(6, 9), 0);
      assert.ok(computeExpectedPublishedByHour(10, 9) >= 2);
      assert.ok(computeExpectedPublishedByHour(14, 9) >= 4);
      assert.equal(computeExpectedPublishedByHour(22, 9), 9);
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }

    const indexSrc = readFileSync(resolve(REPO_ROOT, 'apps/web/src/pages/index.astro'), 'utf-8');
    assert.ok(indexSrc.includes('latestRoadAlert'));
    assert.ok(indexSrc.includes('Servicios Cuenca'));
    assert.equal(indexSrc.includes('define:vars'), false);

    const loopSrc = readFileSync(resolve(REPO_ROOT, 'scripts/worker-loop.sh'), 'utf-8');
    assert.ok(loopSrc.includes('data/editorial-queue.json'));
    assert.ok(loopSrc.includes('STEP_BASE=5400'));
    assert.ok(loopSrc.includes('QUIET_UNTIL_HOUR:-6'));
    assert.ok(loopSrc.includes('"$HOUR" -lt "$QUIET_UNTIL"'));
    assert.ok(loopSrc.includes('"$HOUR" -le 23'));
  });
});
