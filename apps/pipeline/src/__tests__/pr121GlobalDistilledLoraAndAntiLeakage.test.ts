import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  buildDisentangledCuencaCaption,
  filterCleanCuencaLoraEntries,
} from '../buildCuencaLoraDataset.js';
import {
  resetImageProviderCooldownsForTest,
  tryCustomCloudLoraApi,
} from '../media/aiEditorialImageGenerator.js';
import {
  computeSubjectReferenceCleanliness,
  pickCuencaBankReferencePhotos,
  type CuencaBankPhotoEntry,
} from '../media/cuencaPhotoBank.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const PIPELINE_ROOT = resolve(__dirname, '../..');
const REPO_ROOT = resolve(PIPELINE_ROOT, '../..');
const WEB_PUBLIC_DIR = resolve(REPO_ROOT, 'apps/web/public');

test('PR #121 · computeSubjectReferenceCleanliness prioriza buses rojos exteriores sobre buses blancos o interiores', () => {
  const redSideBus: CuencaBankPhotoEntry = {
    id: 'bus-red-side',
    file: 'red.webp',
    topics: ['dia', 'bus urbano', 'bus rojo', 'calle'],
    creditLabel: 'Archivo propio · Cholofino Cuenca',
    timeOfDay: 'day',
    visualCue:
      'A side view of a red and white public bus driving on an asphalt road under a bright daylight sky.',
  };
  const whiteBus: CuencaBankPhotoEntry = {
    id: 'bus-white',
    file: 'white.webp',
    topics: ['dia', 'bus urbano', 'calle'],
    creditLabel: 'Archivo propio · Cholofino Cuenca',
    timeOfDay: 'day',
    visualCue: 'A street scene featuring a large white city bus on the left.',
  };
  const interiorWindow: CuencaBankPhotoEntry = {
    id: 'bus-interior',
    file: 'interior.webp',
    topics: ['dia', 'bus urbano', 'interior', 'ventana'],
    creditLabel: 'Archivo propio · Cholofino Cuenca',
    timeOfDay: 'day',
    visualCue: 'Interior view from a public bus window looking out at traffic.',
  };

  assert.ok(computeSubjectReferenceCleanliness(redSideBus) > computeSubjectReferenceCleanliness(whiteBus));
  assert.ok(
    computeSubjectReferenceCleanliness(redSideBus) > computeSubjectReferenceCleanliness(interiorWindow)
  );

  const refs = pickCuencaBankReferencePhotos({
    title: 'Control y frecuencias de buses urbanos en avenidas de Cuenca',
    summary: 'Operativo municipal sobre buses urbanos rojos en calles de Cuenca.',
    category: 'Movilidad',
    zone: 'Cuenca',
    slug: 'pr121-clean-subject-test',
    webPublicDir: WEB_PUBLIC_DIR,
    maxRefs: 2,
  });
  assert.equal(refs.length, 2);
  assert.equal(refs[0]!.role, 'subject');
  assert.equal(refs[1]!.role, 'streetscape');
  assert.notEqual(refs[0]!.id, 'cuenca-20261217_145414');
  assert.ok(!/interior view|from inside|white city bus/i.test(refs[0]!.visualCue));
});

test('PR #121 · USO/RB-Modulation anti-leakage, VisionQA anti-garabatos y tryCustomCloudLoraApi en la nube', async () => {
  const aiSrc = readFileSync(
    resolve(PIPELINE_ROOT, 'src/media/aiEditorialImageGenerator.ts'),
    'utf-8'
  );
  assert.ok(aiSrc.includes('stripping all text, logos, route numbers, and decals'));
  assert.ok(aiSrc.includes('three-quarter front-right camera angle'));

  const vqaSrc = readFileSync(resolve(PIPELINE_ROOT, 'src/media/visionQa.ts'), 'utf-8').toLowerCase();
  assert.ok(vqaSrc.includes('texto ilegible o garabatos pintados en los costados del bus'));

  const prevUrl = process.env.CUSTOM_LORA_API_URL;
  const prevKey = process.env.CUSTOM_LORA_API_KEY;
  const origFetch = globalThis.fetch;
  let capturedAuth = '';
  let capturedPrompt = '';

  try {
    resetImageProviderCooldownsForTest();
    process.env.CUSTOM_LORA_API_URL = 'https://example-modal.invalid/generate';
    process.env.CUSTOM_LORA_API_KEY = 'secret-lora-key';
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      const headers = (init?.headers || {}) as Record<string, string>;
      capturedAuth = headers.Authorization || '';
      const body = JSON.parse(String(init?.body || '{}')) as { prompt?: string };
      capturedPrompt = body.prompt || '';
      return new Response(new Uint8Array([0x52, 0x49, 0x46, 0x46]), {
        status: 200,
        headers: { 'content-type': 'image/webp' },
      });
    }) as typeof fetch;

    const buf = await tryCustomCloudLoraApi('red bus in Cuenca Ecuador', '16:9', true);
    assert.ok(buf && buf.byteLength === 4);
    assert.equal(capturedAuth, 'Bearer secret-lora-key');
    assert.ok(capturedPrompt.startsWith('cuencavibes, '));
  } finally {
    globalThis.fetch = origFetch;
    if (prevUrl === undefined) delete process.env.CUSTOM_LORA_API_URL;
    else process.env.CUSTOM_LORA_API_URL = prevUrl;
    if (prevKey === undefined) delete process.env.CUSTOM_LORA_API_KEY;
    else process.env.CUSTOM_LORA_API_KEY = prevKey;
    resetImageProviderCooldownsForTest();
  }
});

test('PR #121 · buildCuencaLoraDataset filtra exteriores diurnos limpios y genera captions disentangled', () => {
  const manifest = JSON.parse(
    readFileSync(resolve(WEB_PUBLIC_DIR, 'images/cuenca-bank/manifest.json'), 'utf-8')
  ) as CuencaBankPhotoEntry[];
  const { clean, excluded } = filterCleanCuencaLoraEntries(manifest);

  assert.ok(clean.length >= 45, `Expected at least 45 clean photos, got ${clean.length}`);
  assert.ok(excluded.length >= 15, `Expected exclusions (interiors/night/stock), got ${excluded.length}`);

  const sampleCaption = buildDisentangledCuencaCaption(clean[0]!, 'cuencavibes');
  assert.ok(sampleCaption.startsWith('cuencavibes, everyday candid street photograph in Cuenca Ecuador'));
  assert.ok(sampleCaption.includes('overcast Andean highland daylight'));
});

test('PR #121 · Kit 100% en la nube (Colab/Kaggle notebook, Z-Image China, FLUX.2, Modal server) es válido', () => {
  const kitDir = resolve(REPO_ROOT, 'training/cuenca-lora');
  for (const file of [
    'flux2_klein_4b_t4.yaml',
    'z_image_turbo_china.yaml',
    'train_cuencavibes_cloud.ipynb',
    'modal_cuencavibes_server.py',
    'README.md',
  ]) {
    assert.ok(existsSync(resolve(kitDir, file)), `Missing cloud training kit file: ${file}`);
  }

  const nb = JSON.parse(
    readFileSync(resolve(kitDir, 'train_cuencavibes_cloud.ipynb'), 'utf-8')
  ) as { nbformat?: number; cells?: unknown[] };
  assert.equal(nb.nbformat, 4);
  assert.ok(Array.isArray(nb.cells) && nb.cells.length >= 5);
});
