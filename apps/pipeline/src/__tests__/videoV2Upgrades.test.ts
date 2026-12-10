import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import sharp from 'sharp';
import { VideoScriptSchema } from '../ai/paraphraser.js';
import { fetchPixabayVideoClip } from '../media/pixabayClient.js';
import { formatEditorialCoverBuffer } from '../media/visualResolver.js';
import { generateSegmentedCaptionsAss, pickMusicTone } from '../media/videoGenerator.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../../..');

describe('PR #18 · Video Engine v2 (B-Roll, Word Captions, Tonal Beds & Digest Migration)', () => {
  it('supports optional coverTitle and closingQuestion in VideoScriptSchema with full backwards compatibility', () => {
    const legacy = VideoScriptSchema.parse({
      hook: 'Cierre total en la vía Cuenca-Molleturo desde este domingo',
      narration:
        'La vía Cuenca-Molleturo permanece cerrada en el kilómetro 96 por deslizamientos de tierra. Toma vías alternas por Zhud. Esto fue Cholofino Noticias Cuenca.',
      visualQueries: ['cuenca highway closure', 'mountain road ecuador'],
    });
    assert.equal(legacy.coverTitle, undefined);

    const v2 = VideoScriptSchema.parse({
      hook: '¿Viajas hoy a la Costa? Cerraron el km 96 en Molleturo',
      coverTitle: 'CIERRE EN MOLLETURO KM 96',
      closingQuestion: '¿Te afectó este cierre vial en tu ruta de hoy?',
      narration:
        'Atención viajeros en Cuenca. Cerraron el kilómetro 96 de la vía a Molleturo y la maquinaria evalúa el talud desde las seis de la mañana. Esto fue Cholofino Noticias Cuenca.',
      visualQueries: ['mountain road landslide', 'ecuador highway traffic', 'road crew truck'],
    });
    assert.equal(v2.coverTitle, 'CIERRE EN MOLLETURO KM 96');
    assert.equal(v2.closingQuestion, '¿Te afectó este cierre vial en tu ruta de hoy?');
  });

  it('rejects off-topic Pixabay video clips and downloads lightweight verified B-Roll MP4s', async () => {
    const origFetch = globalThis.fetch;
    const work = join(tmpdir(), `cholofino-broll-test-${Date.now()}`);
    mkdirSync(work, { recursive: true });
    const outMp4 = join(work, 'broll.mp4');

    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('pixabay.com/api/videos')) {
        return new Response(
          JSON.stringify({
            hits: [
              {
                id: 101,
                tags: 'cute cat sleeping sofa',
                duration: 8,
                videos: { small: { url: 'https://cdn.pixabay.com/bad-cat.mp4', size: 120000 } },
              },
              {
                id: 202,
                tags: 'rain highway asphalt traffic mountain',
                duration: 9,
                pageURL: 'https://pixabay.com/videos/id-202/',
                videos: {
                  small: { url: 'https://cdn.pixabay.com/valid-road.mp4', size: 55000 },
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === 'https://cdn.pixabay.com/valid-road.mp4') {
        return new Response(Buffer.alloc(50_000, 0x41), { status: 200 });
      }
      return new Response('', { status: 404 });
    }) as typeof fetch;

    try {
      const clip = await fetchPixabayVideoClip({
        apiKey: 'test-key-v2',
        query: 'rain mountain road',
        articleTitle: 'Cierre vial en Molleturo por deslizamiento',
        outMp4Path: outMp4,
      });
      assert.ok(clip);
      assert.equal(clip.tags, 'rain highway asphalt traffic mountain');
      assert.ok(existsSync(outMp4));
      assert.ok(statSync(outMp4).size >= 40_000);
    } finally {
      globalThis.fetch = origFetch;
      rmSync(work, { recursive: true, force: true });
    }
  });

  it('selects distinct tonal music beds for breaking alerts, sports, culture, and city news', () => {
    assert.equal(pickMusicTone('Actualidad', 'Choque múltiple en la Ordóñez Lasso', true), 'breaking');
    assert.equal(pickMusicTone('Actualidad', 'Cierre vial por deslizamiento en Molleturo'), 'breaking');
    assert.equal(pickMusicTone('Deportes', 'Deportivo Cuenca enfrenta a Delfín en la LigaPro'), 'sports');
    assert.equal(pickMusicTone('Cultura', 'Bienal de Cuenca abre programación cultural'), 'culture');
    assert.equal(pickMusicTone('Negocios', 'SRI actualiza calendario tributario mensual'), 'city');
  });

  it('emits word-boundary captions with gold active-word highlights in viral-clean ASS subtitles', () => {
    const work = join(tmpdir(), `cholofino-ass-test-${Date.now()}`);
    mkdirSync(work, { recursive: true });
    const assPath = join(work, 'subtitles.ass');

    try {
      generateSegmentedCaptionsAss(
        [
          {
            text: 'Cierran Molleturo hoy',
            start: 0.1,
            end: 2.1,
            wordTimings: [
              { word: 'Cierran', start: 0.0, end: 0.45 },
              { word: 'Molleturo', start: 0.5, end: 1.05 },
              { word: 'hoy', start: 1.1, end: 1.5 },
            ],
          },
        ],
        assPath,
        2,
        'viral-clean',
        true
      );

      const ass = readFileSync(assPath, 'utf-8');
      assert.ok(ass.includes('0:00:00.10,0:00:00.60,Default,,0,0,0,,{\\c&H0015CCFA&}CIERRAN{\\c&H00FFFFFF&} {\\c&H00FFFFFF&}MOLLETURO'));
      assert.ok(ass.includes('0:00:00.60,0:00:01.15,Default,,0,0,0,,{\\c&H00FFFFFF&}CIERRAN {\\c&H0015CCFA&}MOLLETURO{\\c&H00FFFFFF&}'));
      assert.ok(ass.includes('0:00:01.20,0:00:01.60,Default,,0,0,0,,HOY'));
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });

  it('migrates generateDigestVideo.ts to dynamic viral engine with R2 remote support and quotes GitLab flush-outbox', () => {
    const digestSrc = readFileSync(resolve(REPO_ROOT, 'apps/pipeline/src/generateDigestVideo.ts'), 'utf-8');
    assert.ok(digestSrc.includes('composeDynamicBeatsMp4'));
    assert.ok(digestSrc.includes('resolveDigestPhotoPath'));
    assert.ok(digestSrc.includes('renderSafeZoneCoverOverlayPng'));
    assert.equal(digestSrc.includes('composeBroadcastMp4'), false);
    assert.equal(digestSrc.includes('renderTickerStripPng'), false);

    const gitlabCi = readFileSync(resolve(REPO_ROOT, '.gitlab-ci.yml'), 'utf-8');
    assert.ok(gitlabCi.includes(`- 'npm run pipeline:flush-outbox || echo "WARN: flush-outbox devolvio error"'`));

    const directorSrc = readFileSync(resolve(REPO_ROOT, 'apps/pipeline/src/media/videoDirector.ts'), 'utf-8');
    assert.ok(directorSrc.includes('exp(-16*max(0,t-'));
    assert.ok(directorSrc.includes('loudnorm=I=-14:TP=-1.2:LRA=7,aresample=48000[aout]'));
  });

  it('uses an opaque Frame-0 cover backdrop, masks baked map headers, and prioritizes coverImage over mapImage in digest video', () => {
    const videoGenSrc = readFileSync(resolve(REPO_ROOT, 'apps/pipeline/src/media/videoGenerator.ts'), 'utf-8');
    assert.ok(videoGenSrc.includes('radial-gradient(circle at 50% 44%, rgba(18,28,50,1) 0%, rgba(5,8,17,1) 76%)'));
    assert.ok(videoGenSrc.includes('rgba(4,6,10,1) 0%, rgba(4,6,10,0.98) 8.2%'));
    assert.equal(videoGenSrc.includes('rgba(8,13,26,0.62)'), false);
    assert.equal(videoGenSrc.includes('rgba(4,6,10,0.82)'), false);

    const digestSrc = readFileSync(resolve(REPO_ROOT, 'apps/pipeline/src/generateDigestVideo.ts'), 'utf-8');
    assert.ok(digestSrc.includes('art.coverImage || art.mapImage'));
    assert.equal(digestSrc.includes('art.mapImage || art.coverImage'), false);
  });

  it('preserves full centered faces on vertical portraits and removes baked map headers from vertical videos', async () => {
    // 735x1022 synthetic vertical portrait: top 40% blue (hair/bg), middle 40% red (face), bottom 20% green (jacket)
    const width = 735;
    const height = 1022;
    const topBand = await sharp({
      create: { width, height: 409, channels: 3, background: { r: 0, g: 40, b: 230 } },
    })
      .png()
      .toBuffer();
    const faceBand = await sharp({
      create: { width, height: 409, channels: 3, background: { r: 235, g: 25, b: 25 } },
    })
      .png()
      .toBuffer();
    const bottomBand = await sharp({
      create: { width, height: 204, channels: 3, background: { r: 20, g: 180, b: 40 } },
    })
      .png()
      .toBuffer();

    const syntheticPortrait = await sharp({
      create: { width, height, channels: 3, background: { r: 0, g: 0, b: 0 } },
    })
      .composite([
        { input: topBand, left: 0, top: 0 },
        { input: faceBand, left: 0, top: 409 },
        { input: bottomBand, left: 0, top: 818 },
      ])
      .jpeg({ quality: 95 })
      .toBuffer();

    const outBuf = await formatEditorialCoverBuffer(syntheticPortrait, true);
    const meta = await sharp(outBuf).metadata();
    assert.equal(meta.width, 1200);
    assert.equal(meta.height, 675);
    assert.equal(meta.format, 'webp');

    const { data, info } = await sharp(outBuf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const pxIdx = (337 * info.width + 600) * info.channels;
    assert.ok(data[pxIdx] > 180, `Expected preserved face pixel red > 180 at center, got ${data[pxIdx]}`);

    const mapGenSrc = readFileSync(resolve(REPO_ROOT, 'apps/pipeline/src/media/osmMapGenerator.ts'), 'utf-8');
    assert.match(mapGenSrc, /buildFramedBadgeOverlay\(1240,\s*2200,[^)]+,\s*false\)/);

    const videoGenSrc = readFileSync(resolve(REPO_ROOT, 'apps/pipeline/src/media/videoGenerator.ts'), 'utf-8');
    assert.ok(videoGenSrc.includes('cropTopMapHeaderIfNeeded(srcPhoto, stripTopMapHeader)'));
    assert.match(videoGenSrc, /input\.featuredPerson && b\.sourcePhotoSlot === 1\s*\?\s*'centre'/);

    const digestSrc = readFileSync(resolve(REPO_ROOT, 'apps/pipeline/src/generateDigestVideo.ts'), 'utf-8');
    assert.ok(digestSrc.includes('cropTopMapHeaderIfNeeded(resolvedPhotos[i], stripTopMapHeader)'));

    const cardGenSrc = readFileSync(resolve(REPO_ROOT, 'apps/pipeline/src/media/cardGenerator.ts'), 'utf-8');
    assert.equal(cardGenSrc.includes("resize(1080, targetHeight, { fit: 'cover', position: 'centre' })"), true);
    assert.equal(cardGenSrc.includes("resize(1080, 1920, { fit: 'cover', position: 'centre' })"), true);
  });
});
