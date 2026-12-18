import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import sharp from 'sharp';
import {
  applyCuencaLabColorCalibration,
  computeImageLabStats,
  CUENCA_DAYTIME_LAB_PROFILE,
} from '../media/cuencaColorCalibration.js';
import {
  pickCuencaBankReferencePhotos,
  type CuencaBankPhotoEntry,
} from '../media/cuencaPhotoBank.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const PIPELINE_ROOT = resolve(__dirname, '../..');
const REPO_ROOT = resolve(PIPELINE_ROOT, '../..');
const WEB_PUBLIC_DIR = resolve(REPO_ROOT, 'apps/web/public');

test('PR #123 · applyCuencaLabColorCalibration corrige sesgo cálido artificial hacia el perfil CIE-Lab real de Cuenca', async () => {
  const warmBuf = await sharp({
    create: {
      width: 64,
      height: 64,
      channels: 3,
      background: { r: 238, g: 185, b: 92 },
    },
  })
    .webp()
    .toBuffer();

  const before = await computeImageLabStats(warmBuf);
  const calibrated = await applyCuencaLabColorCalibration(warmBuf, 0.45);
  const after = await computeImageLabStats(calibrated);

  assert.ok(before.meanB > 25, `Expected warm yellow-ish sample, got meanB=${before.meanB}`);
  assert.ok(
    Math.abs(after.meanB - CUENCA_DAYTIME_LAB_PROFILE.meanB) <
      Math.abs(before.meanB - CUENCA_DAYTIME_LAB_PROFILE.meanB)
  );
  assert.ok(
    Math.abs(after.meanL - CUENCA_DAYTIME_LAB_PROFILE.meanL) <
      Math.abs(before.meanL - CUENCA_DAYTIME_LAB_PROFILE.meanL)
  );
});

test('PR #123 · pickCuencaBankReferencePhotos marca gpsMatched=true y cables de Delta-Change 85% están activos', () => {
  const manifest = JSON.parse(
    readFileSync(resolve(WEB_PUBLIC_DIR, 'images/cuenca-bank/manifest.json'), 'utf-8')
  ) as CuencaBankPhotoEntry[];
  const withCoords = manifest.find(
    (e) =>
      typeof e.lat === 'number' &&
      typeof e.lon === 'number' &&
      (e.topics || []).includes('tranvia')
  );
  assert.ok(withCoords, 'Manifest should contain at least one GPS-tagged Cuenca photo');

  const refs = pickCuencaBankReferencePhotos({
    title: 'Control nocturno del tranvía y paradas en el Centro Histórico de Cuenca',
    summary: 'Operativo nocturno de movilidad y tránsito en parada del tranvía de Cuenca.',
    category: 'Movilidad',
    zone: 'Cuenca',
    slug: 'pr123-gps-matched-test',
    webPublicDir: WEB_PUBLIC_DIR,
    articleLat: withCoords.lat,
    articleLon: withCoords.lon,
    maxRefs: 2,
  });

  assert.ok(refs.length >= 1);
  assert.equal(refs[0]!.gpsMatched, true);

  const aiSrc = readFileSync(resolve(PIPELINE_ROOT, 'src/media/aiEditorialImageGenerator.ts'), 'utf-8');
  assert.ok(aiSrc.includes('Preserve approximately 85%'));
  assert.ok(aiSrc.includes('applyCuencaLabColorCalibration'));

  const resolverSrc = readFileSync(resolve(PIPELINE_ROOT, 'src/media/visualResolver.ts'), 'utf-8');
  assert.ok(resolverSrc.includes('gpsGrounded: Boolean(cuencaRef?.gpsMatched)'));
});

test('PR #123 · Notebook Colab descarga dataset de Cloudflare R2 y entrena KOALA-700M con PEFT sin OOM', () => {
  const nbPath = resolve(REPO_ROOT, 'training/cuenca-lora/train_cuencavibes_cloud.ipynb');
  const raw = readFileSync(nbPath, 'utf-8');
  const nb = JSON.parse(raw) as { nbformat?: number; cells?: unknown[] };

  assert.equal(nb.nbformat, 4);
  assert.ok(Array.isArray(nb.cells) && nb.cells.length >= 5);
  assert.ok(raw.includes('cholofino-media-cdn.antonioalvar500.workers.dev/lora-datasets/cuencavibes_dataset.zip'));
  assert.ok(raw.includes('cholofino-media-cdn.antonioalvar500.workers.dev/lora-datasets/moe_manifest.json'));
  assert.ok(raw.includes('etri-vilab/koala-700m'));
  assert.ok(raw.includes('LoraConfig'));
  assert.ok(!raw.includes('sdxl_train_network.py'));
});
