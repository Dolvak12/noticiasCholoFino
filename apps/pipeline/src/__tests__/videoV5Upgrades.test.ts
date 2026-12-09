import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import sharp from 'sharp';
import { toDigestDateStr } from '../generateDigestVideo.js';
import {
  buildConciseKineticTitleLines,
  extractVideoEntityBadge,
  formatVideoCornerTag,
  generateSegmentedCaptionsAss,
  pickRotatedVideoVoice,
  VIDEO_VOICE_POOL,
} from '../media/videoGenerator.js';
import {
  isTrafficOrRoadIncidentStory,
  resolveVisualsForArticle,
} from '../media/visualResolver.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../../..');

async function makePhotoJpeg(seed = 1): Promise<Buffer> {
  const width = 960;
  const height = 640;
  const raw = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 3;
      if (seed === 1) {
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

describe('Video Engine v5 · Traffic Visuals, Non-Clipped Overlays, Voice Rotation & Pulse Lock', () => {
  it('enables verified thematic urban traffic visuals for non-crime road accidents while prioritizing photos before map', async () => {
    assert.equal(
      isTrafficOrRoadIncidentStory(
        'Cuenca: Vehículo pesado se estrella contra un autolavado en San Pedro del Cebollar y deja una víctima mortal',
        'Automotor perdió pista en vía a Racar.'
      ),
      true
    );
    assert.equal(
      isTrafficOrRoadIncidentStory(
        'Choque vehicular tras presunto asalto y robo armado en Cuenca',
        'Policía aprehende a sospechoso.'
      ),
      false
    );

    const tmpRoot = join(tmpdir(), `cholofino-traffic-v5-${Date.now()}`);
    const webPublicDir = resolve(tmpRoot, 'apps/web/public');
    mkdirSync(webPublicDir, { recursive: true });
    mkdirSync(resolve(tmpRoot, 'data'), { recursive: true });
    writeFileSync(resolve(tmpRoot, 'data/used-images.json'), '[]\n', 'utf-8');

    const tilePng = await sharp({
      create: { width: 256, height: 256, channels: 3, background: { r: 30, g: 58, b: 92 } },
    })
      .png()
      .toBuffer();
    const roadPhoto1 = await makePhotoJpeg(1);
    const roadPhoto2 = await makePhotoJpeg(2);

    const origFetch = globalThis.fetch;
    const prevPix = process.env.PIXABAY_API_KEY;
    const prevGem = process.env.GEMINI_API_KEY;
    process.env.PIXABAY_API_KEY = 'test-pix-traffic';
    process.env.GEMINI_API_KEY = 'test-gem-traffic';

    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('nominatim.openstreetmap.org')) {
        return new Response(
          JSON.stringify([{ lat: '-2.88', lon: '-79.02', display_name: 'San Pedro del Cebollar, Cuenca, Ecuador' }]),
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
                id: 501,
                tags: 'city street traffic road evening',
                webformatURL: 'https://cdn.example.test/traffic-1.jpg',
                largeImageURL: 'https://cdn.example.test/traffic-1.jpg',
                user: 'Tester',
              },
              {
                id: 502,
                tags: 'urban avenue intersection asphalt',
                webformatURL: 'https://cdn.example.test/traffic-2.jpg',
                largeImageURL: 'https://cdn.example.test/traffic-2.jpg',
                user: 'Tester',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url === 'https://cdn.example.test/traffic-1.jpg') {
        return new Response(new Uint8Array(roadPhoto1), {
          status: 200,
          headers: { 'content-type': 'image/jpeg' },
        });
      }
      if (url === 'https://cdn.example.test/traffic-2.jpg') {
        return new Response(new Uint8Array(roadPhoto2), {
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
        slug: '2026-12-07-san-pedro-cebollar-siniestro',
        category: 'actualidad',
        zone: 'Cuenca',
        title: 'Cuenca: Vehículo pesado se estrella contra un autolavado en San Pedro del Cebollar y deja una víctima mortal',
        summary: 'Automotor perdió pista y afectó el tendido eléctrico en vía a Racar.',
        sourceName: 'Metro Ecuador',
        tags: ['cuenca', 'seguridad vial'],
        featuredPeople: ['Cristian Zamora'],
        webPublicDir,
        repoRoot: tmpRoot,
        dryRun: true,
      });

      assert.equal(visuals.allowThematicBroll, true);
      assert.equal(visuals.featuredPerson, undefined);
      assert.ok(visuals.imageCredit.includes('Pixabay'));
      assert.ok(visuals.mapImageRelativePath?.endsWith('-map.webp'));
      assert.ok(visuals.tertiaryPhotoPath.endsWith('-map-9x16.jpg'));
      assert.equal(visuals.primaryPhotoPath.endsWith('-cover.webp'), true);
      assert.equal(visuals.secondaryPhotoPath.endsWith('-sec.webp'), true);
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

  it('prevents mid-word badge truncation, ellipsis entities, and 7-line kinetic title walls', () => {
    assert.equal(
      formatVideoCornerTag('Siniestro Vial', 'SAN PEDRO DEL CEBOLLAR', 34),
      'SAN PEDRO DEL CEBOLLAR'
    );
    assert.equal(
      formatVideoCornerTag('Siniestro Vial', 'SAN PEDRO DEL CEBOLLAR', 42),
      'SINIESTRO VIAL · SAN PEDRO DEL CEBOLLAR'
    );

    const entity = extractVideoEntityBadge(
      [{ label: 'Entidades de respuesta', value: 'ECU 911, Bomberos Cuenca, EMOV EP, Cruz Roja, Centrosur' }],
      'Cuenca: Vehículo pesado se estrella'
    );
    assert.equal(entity, 'ECU 911 · BOMBEROS CUENCA');
    assert.equal((entity || '').includes('...'), false);

    const lines = buildConciseKineticTitleLines(
      undefined,
      'Cuenca: Vehículo pesado se estrella contra un autolavado en San Pedro del Cebollar y deja una víctima mortal'
    );
    assert.ok(lines.length >= 2 && lines.length <= 3, `Expected 2-3 lines, got ${lines.length}: ${lines.join(' / ')}`);
    assert.ok(!lines.some((l) => /\b(SAN|DE|DEL|EN)$/i.test(l)), `Dangling stopword in line: ${lines.join(' / ')}`);
  });

  it('rotates narrators deterministically across videos and breaks ASS chunks at sentence endings', () => {
    const pickedVoices = new Set(
      [
        '2026-12-07-nota-uno',
        '2026-12-07-nota-dos',
        '2026-12-07-siniestro-cebollar',
        '2026-12-07-emergencia-molleturo',
        '2026-12-07-allanan-bomberos-canar',
        '2026-12-07-agua-etapa-sayausi',
        '2026-12-07-tranvia-cuenca-horarios',
        '2026-12-07-deportivo-cuenca-partido',
      ].map((slug) => pickRotatedVideoVoice(slug).geminiVoice)
    );
    assert.ok(pickedVoices.size >= 3, `Expected rotated pool >= 3 voices, got ${pickedVoices.size}`);
    assert.equal(VIDEO_VOICE_POOL.length, 4);
    assert.equal(pickRotatedVideoVoice('mi-slug', 'Kore').geminiVoice, 'Kore');

    const tmpDir = join(tmpdir(), `cholofino-ass-v5-${Date.now()}`);
    mkdirSync(tmpDir, { recursive: true });
    const assPath = join(tmpDir, 'subtitles.ass');
    try {
      generateSegmentedCaptionsAss(
        [
          {
            text: 'Cuenca. Revisa',
            start: 0,
            end: 2.0,
            wordTimings: [
              { word: 'Cuenca.', start: 0.1, end: 0.6 },
              { word: 'Revisa', start: 0.7, end: 1.2 },
            ],
          },
        ],
        assPath,
        2,
        'viral-clean',
        true
      );
      const ass = readFileSync(assPath, 'utf-8');
      assert.ok(ass.includes('CUENCA.\n') || ass.includes('CUENCA.'));
      assert.equal(ass.includes('CUENCA.{\\c&H00FFFFFF&} {\\c&H00FFFFFF&}REVISA'), false);
      assert.equal(ass.includes('CUENCA. {\\c&H0015CCFA&}REVISA'), false);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('persists data/pulse-state.json from worker-loop.sh and guards Facebook duplicate pulse posts', () => {
    const loopSrc = readFileSync(resolve(REPO_ROOT, 'scripts/worker-loop.sh'), 'utf-8');
    assert.ok(loopSrc.includes('git add data/pulse-state.json'));
    assert.ok(loopSrc.includes('chore(worker-l1): registrar pulso ciudadano'));

    const pulseSrc = readFileSync(resolve(REPO_ROOT, 'apps/pipeline/src/publishCommunityPulse.ts'), 'utf-8');
    assert.ok(pulseSrc.includes("process.env.MAX_DAILY_ARTICLES || '5'"));
    assert.ok(pulseSrc.includes('alreadyPostedToday'));
  });

  it('syncs and self-reloads worker-loop.sh before night sleep, rebases before pushing, and persists digest state', () => {
    const loopSrc = readFileSync(resolve(REPO_ROOT, 'scripts/worker-loop.sh'), 'utf-8');
    assert.ok(loopSrc.includes('push_main_safe()'));
    assert.ok(loopSrc.includes('pull --rebase --autostash origin main'));
    assert.ok(loopSrc.includes('git add data/digest-state.json'));

    const syncIdx = loopSrc.indexOf('OLD_LOOP_HASH=');
    const nightIdx = loopSrc.indexOf('if [ "$HOUR" -lt "$QUIET_UNTIL" ]');
    assert.ok(syncIdx !== -1 && nightIdx !== -1 && syncIdx < nightIdx);

    const digestSrc = readFileSync(resolve(REPO_ROOT, 'apps/pipeline/src/generateDigestVideo.ts'), 'utf-8');
    assert.ok(digestSrc.includes('data/digest-state.json'));
    assert.ok(digestSrc.includes('hasDigestPublishedOnFacebookToday'));
    assert.equal(toDigestDateStr(new Date('2026-12-08T02:00:00.000Z')), '2026-12-07');
  });
});
