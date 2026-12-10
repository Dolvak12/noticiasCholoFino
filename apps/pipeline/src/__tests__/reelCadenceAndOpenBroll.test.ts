import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { fetchPixabayVideoClip, fetchWikimediaVideoClip } from '../media/pixabayClient.js';
import { isSafeIncidentMapOnlyStory } from '../media/visualResolver.js';
import { selectOutboxDispatchOrder } from '../publish/outboxPolicy.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PIPELINE_ROOT = resolve(__dirname, '../..');

describe('Tarjeta única por defecto, filtro electoral/TCE, cadencia de Reels y B-roll open source', () => {
  it('impide que carruseles consecutivos dejen en espera al Reel y conserva emergencias overflow arriba', () => {
    const order = selectOutboxDispatchOrder([
      {
        id: 'done-1',
        status: 'done',
        mode: 'carousel',
        createdAt: '2026-12-10T17:00:00Z',
        updatedAt: '2026-12-10T17:07:00Z',
      },
      {
        id: 'done-2',
        status: 'done',
        mode: 'carousel',
        createdAt: '2026-12-10T19:00:00Z',
        updatedAt: '2026-12-10T19:07:00Z',
      },
      {
        id: 'breaking-photo',
        status: 'pending',
        mode: 'photo',
        isBreaking: true,
        breakingOverflowEligible: false,
        priorityScore: 15,
        createdAt: '2026-12-10T16:00:00Z',
      },
      {
        id: 'queued-reel',
        status: 'pending',
        mode: 'video',
        isBreaking: false,
        priorityScore: 11,
        createdAt: '2026-12-10T14:45:00Z',
      },
      {
        id: 'dinased-overflow',
        status: 'pending',
        mode: 'photo',
        isBreaking: true,
        breakingOverflowEligible: true,
        priorityScore: 16,
        createdAt: '2026-12-10T19:10:00Z',
      },
    ]);

    assert.equal(order[0]?.id, 'dinased-overflow');
    assert.equal(order[1]?.id, 'queued-reel');
    assert.equal(order[2]?.id, 'breaking-photo');
  });

  it('no marca como mapa policial de calle notas electorales/TCE sobre violencia política de género', () => {
    assert.equal(
      isSafeIncidentMapOnlyStory(
        'Gobernador del Azuay señala que sanción contra el alcalde Cristian Zamora aún no está cumplida',
        'actualidad',
        'El organismo electoral debe certificar la sentencia por violencia política de género en el TCE.'
      ),
      false
    );

    assert.equal(
      isSafeIncidentMapOnlyStory(
        'Asalto armado y detenido en operativo policial en el centro de Cuenca',
        'actualidad',
        'Agentes trasladaron al sospechoso tras el reporte.'
      ),
      true
    );
  });

  it('usa tarjeta única por defecto en run.ts, runYoutube.ts y flushOutbox salvo opt-in FB_ENABLE_CAROUSEL', () => {
    for (const rel of ['src/run.ts', 'src/runYoutube.ts', 'src/flushOutbox.ts']) {
      const src = readFileSync(resolve(PIPELINE_ROOT, rel), 'utf-8');
      assert.ok(src.includes("process.env.FB_ENABLE_CAROUSEL === 'true'"), `Falta opt-in carrusel en ${rel}`);
    }
  });

  it('prioriza videos verticales nativos de Pixabay (720x1280) sobre horizontales', async () => {
    const tmpDir = join(tmpdir(), `cholofino-pixvert-${Date.now()}`);
    mkdirSync(tmpDir, { recursive: true });
    const origFetch = globalThis.fetch;

    try {
      const downloadedUrls: string[] = [];
      globalThis.fetch = (async (input: string | URL | Request) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.startsWith('https://pixabay.com/api/videos/')) {
          return new Response(
            JSON.stringify({
              hits: [
                {
                  id: 101,
                  duration: 12,
                  tags: 'city, street, landscape',
                  pageURL: 'https://pixabay.com/videos/id-101/',
                  videos: {
                    medium: { url: 'https://cdn.pixabay.com/horiz.mp4', width: 1920, height: 1080, size: 120_000 },
                    small: { url: 'https://cdn.pixabay.com/horiz-sm.mp4', width: 960, height: 540, size: 60_000 },
                  },
                },
                {
                  id: 202,
                  duration: 9,
                  tags: 'city, rain, vertical',
                  pageURL: 'https://pixabay.com/videos/id-202/',
                  videos: {
                    medium: { url: 'https://cdn.pixabay.com/vert.mp4', width: 720, height: 1280, size: 150_000 },
                    small: { url: 'https://cdn.pixabay.com/vert-sm.mp4', width: 360, height: 640, size: 70_000 },
                  },
                },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        downloadedUrls.push(url);
        return new Response(Buffer.alloc(60_000, 1), { status: 200 });
      }) as typeof fetch;

      const outMp4 = resolve(tmpDir, 'pix.mp4');
      const clip = await fetchPixabayVideoClip({
        apiKey: 'test-pixabay-key',
        query: 'city rain street',
        articleTitle: 'Lluvias en Cuenca mojan calles del centro',
        outMp4Path: outMp4,
        skipVisionQa: true,
      });

      assert.ok(clip);
      assert.equal(clip.dedupKey, 'pixabay-vid:202');
      assert.equal(downloadedUrls[0], 'https://cdn.pixabay.com/vert.mp4');
      assert.ok(existsSync(outMp4));
    } finally {
      globalThis.fetch = origFetch;
      rmSync(tmpDir, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
    }
  });

  it('descarga B-roll open source de Wikimedia Commons (sin API key), filtra protestas y respeta dedup', async () => {
    const tmpDir = join(tmpdir(), `cholofino-wikimedia-${Date.now()}`);
    mkdirSync(tmpDir, { recursive: true });
    const origFetch = globalThis.fetch;

    try {
      const validMp4 = resolve(tmpDir, 'synthetic-wikimedia.mp4');
      execFileSync(
        'ffmpeg',
        ['-y', '-f', 'lavfi', '-i', 'testsrc=duration=6:size=720x1280:rate=25', '-pix_fmt', 'yuv420p', validMp4],
        { stdio: 'pipe' }
      );
      const validBytes = readFileSync(validMp4);
      const paddedBytes =
        validBytes.byteLength >= 42_000
          ? validBytes
          : Buffer.concat([validBytes, Buffer.alloc(42_000 - validBytes.byteLength)]);

      globalThis.fetch = (async (input: string | URL | Request) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.startsWith('https://commons.wikimedia.org/w/api.php')) {
          return new Response(
            JSON.stringify({
              query: {
                pages: {
                  '1': {
                    title: 'File:Scenes of clashes and protesters street.webm',
                    imageinfo: [
                      {
                        url: 'https://upload.wikimedia.org/clash.webm',
                        mime: 'video/webm',
                        size: 500_000,
                        width: 1080,
                        height: 1920,
                        duration: 10,
                      },
                    ],
                  },
                  '2': {
                    title: 'File:Already_Used_Vertical_Clip.webm',
                    imageinfo: [
                      {
                        url: 'https://upload.wikimedia.org/used.webm',
                        mime: 'video/webm',
                        size: 500_000,
                        width: 1080,
                        height: 1920,
                        duration: 10,
                      },
                    ],
                  },
                  '3': {
                    title: 'File:Cuenca_Urban_Traffic_Clean.mp4',
                    imageinfo: [
                      {
                        url: 'https://upload.wikimedia.org/clean-cuenca.mp4',
                        mime: 'video/mp4',
                        size: Math.max(45_000, paddedBytes.byteLength),
                        width: 720,
                        height: 1280,
                        duration: 6,
                      },
                    ],
                  },
                },
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        return new Response(paddedBytes, { status: 200 });
      }) as typeof fetch;

      const outPath = resolve(tmpDir, 'broll.mp4');
      const exclude = new Set(['wikimedia-vid:File:Already_Used_Vertical_Clip.webm']);
      const clip = await fetchWikimediaVideoClip({
        query: 'city traffic',
        articleTitle: 'Plan de movilidad mejora corredores en Cuenca',
        outMp4Path: outPath,
        excludeUrls: exclude,
        skipVisionQa: true,
      });

      assert.ok(clip);
      assert.equal(clip.dedupKey, 'wikimedia-vid:File:Cuenca_Urban_Traffic_Clean.mp4');
      assert.ok(clip.duration >= 5.5);
      assert.ok(existsSync(clip.path));
    } finally {
      globalThis.fetch = origFetch;
      rmSync(tmpDir, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
    }
  });
});
