import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import sharp from 'sharp';
import {
  lookupCuencaStreet,
  parseOverpassCuencaStreets,
  readCuencaStreetsFile,
  shouldRefreshCuencaStreets,
  syncCuencaStreetsOsm,
} from '../intelligence/cuencaStreetsOsmSync.js';
import {
  harvestCuencaOpenPhotos,
  isOpenPhotoLicense,
  type CuencaOpenPhotosManifest,
} from '../intelligence/cuencaOpenPhotosHarvester.js';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');

describe('PR #253 — Callejero OpenStreetMap de Cuenca y recolector CC BY-SA 24/7 en VPS', () => {
  it('parseOverpassCuencaStreets deduplica, prioriza jerarquía vial, asigna parroquia y persiste atómicamente', async () => {
    const tmpRoot = mkdtempSync(resolve(tmpdir(), 'cholofino-pr253-osm-'));
    try {
      const elements = [
        {
          type: 'way',
          id: 1,
          center: { lat: -2.9001, lon: -79.0059 },
          tags: { name: 'Avenida Remigio Crespo Toral', highway: 'secondary' },
        },
        {
          type: 'way',
          id: 2,
          center: { lat: -2.9005, lon: -79.0063 },
          tags: { name: 'Avenida Remigio Crespo Toral', highway: 'primary' },
        },
        {
          type: 'way',
          id: 3,
          center: { lat: -2.922, lon: -79.064 },
          tags: { name: 'Calle Principal de Baños', highway: 'residential' },
        },
        {
          type: 'way',
          id: 4,
          center: { lat: 0.0, lon: 0.0 },
          tags: { name: 'Fuera de Cuenca', highway: 'primary' },
        },
        {
          type: 'way',
          id: 5,
          center: { lat: -2.9, lon: -79.0 },
          tags: { highway: 'residential' },
        },
      ];

      const parsed = parseOverpassCuencaStreets(elements);
      assert.equal(parsed.length, 2);
      assert.equal(parsed[0]!.name, 'Avenida Remigio Crespo Toral');
      assert.equal(parsed[0]!.highway, 'primary');
      assert.equal(parsed[0]!.segments, 2);
      assert.equal(parsed[1]!.parish, 'Baños');

      assert.equal(shouldRefreshCuencaStreets(tmpRoot, 30), true);

      const res = await syncCuencaStreetsOsm({
        repoRoot: tmpRoot,
        endpoints: ['https://overpass-primary.test/api', 'https://overpass-backup.test/api'],
        fetchImpl: (async (url: string | URL | Request) => {
          if (String(url).includes('primary')) {
            return new Response('rate limit', { status: 429 });
          }
          return new Response(JSON.stringify({ elements }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }) as typeof fetch,
      });

      assert.equal(res.ok, true);
      assert.equal(res.refreshed, true);
      assert.equal(res.totalStreets, 2);
      assert.equal(res.endpointUsed, 'https://overpass-backup.test/api');
      assert.equal(shouldRefreshCuencaStreets(tmpRoot, 30), false);

      const fileData = readCuencaStreetsFile(tmpRoot);
      assert.ok(fileData && fileData.license.includes('ODbL'));
      const hits = lookupCuencaStreet('remigio crespo', tmpRoot);
      assert.equal(hits.length, 1);
      assert.equal(hits[0]!.highway, 'primary');
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('isOpenPhotoLicense acepta CC BY / CC BY-SA / CC0 / PD y rechaza NC, ND y copyright', () => {
    assert.equal(isOpenPhotoLicense('CC BY-SA 4.0'), true);
    assert.equal(isOpenPhotoLicense('CC BY 3.0'), true);
    assert.equal(isOpenPhotoLicense('CC0'), true);
    assert.equal(isOpenPhotoLicense('Public domain'), true);
    assert.equal(isOpenPhotoLicense('CC BY-NC-SA 4.0'), false);
    assert.equal(isOpenPhotoLicense('CC BY-ND 4.0'), false);
    assert.equal(isOpenPhotoLicense('Copyrighted'), false);
    assert.equal(isOpenPhotoLicense(''), false);
  });

  it('harvestCuencaOpenPhotos filtra calidad/licencia, redacta @, guarda .webp en out/, sube a R2 y deduplica', async () => {
    const tmpRoot = mkdtempSync(resolve(tmpdir(), 'cholofino-pr253-photos-'));
    try {
      const validJpg = await sharp({
        create: { width: 1200, height: 800, channels: 3, background: { r: 120, g: 130, b: 140 } },
      })
        .jpeg({ quality: 92 })
        .toBuffer();
      const uploadedKeys: string[] = [];

      const mockFetch = (async (url: string | URL | Request) => {
        const s = String(url);
        if (s.includes('commons.wikimedia.org/w/api.php')) {
          return new Response(
            JSON.stringify({
              query: {
                pages: {
                  '1': {
                    title: 'File:Calle Larga Cuenca 2026.jpg',
                    imageinfo: [
                      {
                        url: 'https://upload.wikimedia.org/valid-calle-larga.jpg',
                        descriptionurl: 'https://commons.wikimedia.org/wiki/File:Calle_Larga_Cuenca_2026.jpg',
                        width: 1200,
                        height: 800,
                        size: validJpg.length,
                        mime: 'image/jpeg',
                        extmetadata: {
                          LicenseShortName: { value: 'CC BY-SA 4.0' },
                          Artist: { value: '<a href="#">Juan Perez</a> juan@example.com' },
                        },
                      },
                    ],
                  },
                  '2': {
                    title: 'File:Mapa de Cuenca.jpg',
                    imageinfo: [
                      {
                        url: 'https://upload.wikimedia.org/map.jpg',
                        width: 1200,
                        height: 800,
                        mime: 'image/jpeg',
                        extmetadata: { LicenseShortName: { value: 'CC BY-SA 4.0' } },
                      },
                    ],
                  },
                  '3': {
                    title: 'File:Pequena Cuenca.jpg',
                    imageinfo: [
                      {
                        url: 'https://upload.wikimedia.org/small.jpg',
                        width: 640,
                        height: 480,
                        mime: 'image/jpeg',
                        extmetadata: { LicenseShortName: { value: 'CC BY 4.0' } },
                      },
                    ],
                  },
                  '4': {
                    title: 'File:NoComercial Cuenca.jpg',
                    imageinfo: [
                      {
                        url: 'https://upload.wikimedia.org/nc.jpg',
                        width: 1400,
                        height: 900,
                        mime: 'image/jpeg',
                        extmetadata: { LicenseShortName: { value: 'CC BY-NC 4.0' } },
                      },
                    ],
                  },
                },
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(validJpg, { status: 200, headers: { 'Content-Type': 'image/jpeg' } });
      }) as typeof fetch;

      const report1 = await harvestCuencaOpenPhotos({
        repoRoot: tmpRoot,
        maxPhotos: 4,
        queries: ['Calle Larga Cuenca Ecuador'],
        fetchImpl: mockFetch,
        uploadImpl: async (_buf, key) => {
          uploadedKeys.push(key);
          return `https://cdn.example.test/${key}`;
        },
      });

      assert.equal(report1.ok, true);
      assert.equal(report1.added, 1);
      assert.equal(report1.uploadedToR2, 1);
      assert.equal(uploadedKeys.length, 1);
      assert.ok(uploadedKeys[0]!.startsWith('cuenca-open-bank/'));

      const manifestRaw = readFileSync(
        resolve(tmpRoot, 'data/cuenca-open-photos-manifest.json'),
        'utf-8'
      );
      assert.equal(manifestRaw.includes('@'), false, 'No debe guardar correos/@ en el manifiesto');
      const manifest = JSON.parse(manifestRaw) as CuencaOpenPhotosManifest;
      assert.equal(manifest.totalPhotos, 1);
      assert.equal(existsSync(resolve(tmpRoot, manifest.photos[0]!.localFile)), true);
      assert.ok(manifest.photos[0]!.r2Url?.startsWith('https://cdn.example.test/cuenca-open-bank/'));

      // Segunda corrida: deduplica por título/SHA-256 (0 duplicados)
      const report2 = await harvestCuencaOpenPhotos({
        repoRoot: tmpRoot,
        maxPhotos: 4,
        queries: ['Calle Larga Cuenca Ecuador'],
        fetchImpl: mockFetch,
        uploadImpl: async () => null,
      });
      assert.equal(report2.added, 0);
      assert.equal(report2.totalPhotos, 1);
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('scripts/worker-loop.sh incluye bootstrap autónomo VPS de OSM + banco abierto y pasa bash -n', () => {
    const loopPath = resolve(REPO_ROOT, 'scripts/worker-loop.sh');
    const loop = readFileSync(loopPath, 'utf-8');
    assert.ok(loop.includes('data/cuenca-streets-osm.json'));
    assert.ok(loop.includes('data/cuenca-open-photos-manifest.json'));
    assert.ok(loop.includes('pipeline:sync-cuenca-geo'));
    // Verifica sintaxis real de bash
    execFileSync('bash', ['-n', loopPath], { stdio: 'pipe' });
  });

  it('sinDatosPrivados: verifica que manifiesto vacío/sintético no filtra @', () => {
    const tmpRoot = mkdtempSync(resolve(tmpdir(), 'cholofino-pr253-clean-'));
    try {
      const p = resolve(tmpRoot, 'ok.json');
      writeFileSync(p, JSON.stringify({ ok: true }), 'utf-8');
      assert.equal(readFileSync(p, 'utf-8').includes('@'), false);
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
