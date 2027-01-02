import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import sharp from 'sharp';
import {
  CUENCA_MAPILLARY_SECTORS,
  CUENCA_WIKIMEDIA_CATEGORIES,
  harvestCuencaOpenPhotos,
  harvestMapillaryCuencaPhotos,
  type CuencaOpenPhotosManifest,
} from '../intelligence/cuencaOpenPhotosHarvester.js';

const ORIGINAL_MAPILLARY_TOKEN = process.env.MAPILLARY_ACCESS_TOKEN;

afterEach(() => {
  if (ORIGINAL_MAPILLARY_TOKEN === undefined) delete process.env.MAPILLARY_ACCESS_TOKEN;
  else process.env.MAPILLARY_ACCESS_TOKEN = ORIGINAL_MAPILLARY_TOKEN;
});

describe('PR #254 — Mapillary Street-Level CC BY-SA 4.0 y categorías Wikimedia Cuenca', () => {
  it('harvestCuencaOpenPhotos también consulta Category:Streets_in_Cuenca,_Ecuador vía categorymembers', async () => {
    const tmpRoot = mkdtempSync(resolve(tmpdir(), 'cholofino-pr254-cat-'));
    try {
      const validJpg = await sharp({
        create: { width: 1200, height: 800, channels: 3, background: { r: 90, g: 110, b: 130 } },
      })
        .jpeg({ quality: 90 })
        .toBuffer();

      const seenUrls: string[] = [];
      const report = await harvestCuencaOpenPhotos({
        repoRoot: tmpRoot,
        queries: [],
        categories: ['Category:Streets_in_Cuenca,_Ecuador'],
        maxPhotos: 3,
        fetchImpl: (async (url: string | URL | Request) => {
          const s = String(url);
          seenUrls.push(s);
          if (s.includes('generator=categorymembers')) {
            return new Response(
              JSON.stringify({
                query: {
                  pages: {
                    '1': {
                      title: 'File:Avenida 12 de Abril Cuenca.jpg',
                      imageinfo: [
                        {
                          url: 'https://upload.wikimedia.org/av12.jpg',
                          width: 1200,
                          height: 800,
                          mime: 'image/jpeg',
                          extmetadata: { LicenseShortName: { value: 'CC BY-SA 4.0' } },
                        },
                      ],
                    },
                  },
                },
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } }
            );
          }
          return new Response(validJpg, { status: 200 });
        }) as typeof fetch,
        uploadImpl: async () => null,
      });

      assert.ok(CUENCA_WIKIMEDIA_CATEGORIES.includes('Category:Streets_in_Cuenca,_Ecuador'));
      assert.equal(seenUrls.some((u) => u.includes('generator=categorymembers')), true);
      assert.equal(report.added, 1);
      const manifest = JSON.parse(
        readFileSync(resolve(tmpRoot, 'data/cuenca-open-photos-manifest.json'), 'utf-8')
      ) as CuencaOpenPhotosManifest;
      assert.equal(manifest.photos[0]!.provider, 'wikimedia');
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('harvestMapillaryCuencaPhotos hace 0 fetch cuando falta MAPILLARY_ACCESS_TOKEN (fail-open)', async () => {
    const tmpRoot = mkdtempSync(resolve(tmpdir(), 'cholofino-pr254-notok-'));
    try {
      delete process.env.MAPILLARY_ACCESS_TOKEN;
      let calls = 0;
      const report = await harvestMapillaryCuencaPhotos({
        repoRoot: tmpRoot,
        fetchImpl: (async () => {
          calls += 1;
          return new Response('{}', { status: 200 });
        }) as typeof fetch,
      });
      assert.equal(report.ok, true);
      assert.equal(report.skippedReason, 'mapillary_token_missing');
      assert.equal(report.added, 0);
      assert.equal(calls, 0);
      assert.ok(CUENCA_MAPILLARY_SECTORS.length >= 6);
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('harvestMapillaryCuencaPhotos envía token solo en header, filtra pano/<1024px, sube a R2 y deduplica sin fugas', async () => {
    const tmpRoot = mkdtempSync(resolve(tmpdir(), 'cholofino-pr254-mly-'));
    const secretToken = 'MLY|test_secret_token_never_leak_254';
    try {
      const validJpg = await sharp({
        create: { width: 1280, height: 720, channels: 3, background: { r: 100, g: 120, b: 140 } },
      })
        .jpeg({ quality: 90 })
        .toBuffer();

      const requestUrls: string[] = [];
      const authHeaders: string[] = [];
      const uploadedKeys: string[] = [];

      const mockFetch = (async (url: string | URL | Request, init?: RequestInit) => {
        const s = String(url);
        requestUrls.push(s);
        const hdrs = new Headers(init?.headers);
        if (hdrs.get('authorization')) authHeaders.push(hdrs.get('authorization')!);

        if (s.includes('graph.mapillary.com/images')) {
          return new Response(
            JSON.stringify({
              data: [
                {
                  id: '99887766',
                  thumb_2048_url: 'https://scontent.mapillary.test/street1.jpg',
                  computed_geometry: { coordinates: [-79.0059, -2.9001] },
                  captured_at: 1735689600000,
                  is_pano: false,
                  width: 1280,
                  height: 720,
                },
                {
                  id: '11223344',
                  thumb_2048_url: 'https://scontent.mapillary.test/pano.jpg',
                  is_pano: true,
                  width: 4096,
                  height: 2048,
                },
                {
                  id: '55667788',
                  thumb_1024_url: 'https://scontent.mapillary.test/small.jpg',
                  is_pano: false,
                  width: 640,
                  height: 480,
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(validJpg, { status: 200 });
      }) as typeof fetch;

      const rep1 = await harvestMapillaryCuencaPhotos({
        repoRoot: tmpRoot,
        token: secretToken,
        maxPhotos: 4,
        sectors: [CUENCA_MAPILLARY_SECTORS[0]!],
        fetchImpl: mockFetch,
        uploadImpl: async (_buf, key) => {
          uploadedKeys.push(key);
          return `https://cdn.example.test/${key}`;
        },
      });

      assert.equal(rep1.ok, true);
      assert.equal(rep1.added, 1);
      assert.equal(rep1.uploadedToR2, 1);
      assert.equal(requestUrls.some((u) => u.includes(secretToken)), false, 'Token jamás debe ir en URL');
      assert.ok(authHeaders.some((h) => h === `OAuth ${secretToken}`));
      assert.deepEqual(uploadedKeys, ['cuenca-open-bank/mapillary-99887766.webp']);
      assert.equal(JSON.stringify(rep1).includes(secretToken), false);

      const rawManifest = readFileSync(
        resolve(tmpRoot, 'data/cuenca-open-photos-manifest.json'),
        'utf-8'
      );
      assert.equal(rawManifest.includes(secretToken), false);
      const manifest = JSON.parse(rawManifest) as CuencaOpenPhotosManifest;
      assert.equal(manifest.photos.length, 1);
      assert.equal(manifest.photos[0]!.provider, 'mapillary');
      assert.equal(manifest.photos[0]!.license, 'CC BY-SA 4.0 (Mapillary)');
      assert.equal(manifest.photos[0]!.lat, -2.9001);
      assert.equal(manifest.photos[0]!.lon, -79.0059);
      assert.equal(existsSync(resolve(tmpRoot, manifest.photos[0]!.localFile)), true);

      // Deduplicación en segunda corrida
      const rep2 = await harvestMapillaryCuencaPhotos({
        repoRoot: tmpRoot,
        token: secretToken,
        maxPhotos: 4,
        sectors: [CUENCA_MAPILLARY_SECTORS[0]!],
        fetchImpl: mockFetch,
        uploadImpl: async () => null,
      });
      assert.equal(rep2.added, 0);
      assert.equal(rep2.totalPhotos, 1);
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
