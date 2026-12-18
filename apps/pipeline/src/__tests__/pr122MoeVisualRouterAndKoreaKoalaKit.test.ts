import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { partitionCuencaMoeDatasets } from '../buildCuencaLoraDataset.js';
import {
  resetImageProviderCooldownsForTest,
  tryCustomCloudLoraApi,
} from '../media/aiEditorialImageGenerator.js';
import { routeCuencaVisualExperts } from '../media/cuencaMoeVisualRouter.js';
import type { CuencaBankPhotoEntry } from '../media/cuencaPhotoBank.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const PIPELINE_ROOT = resolve(__dirname, '../..');
const REPO_ROOT = resolve(PIPELINE_ROOT, '../..');
const WEB_PUBLIC_DIR = resolve(REPO_ROOT, 'apps/web/public');

test('PR #122 · routeCuencaVisualExperts aplica patrón Sparse MoE (cuenca_base compartido + experto top-1)', () => {
  const transit = routeCuencaVisualExperts({
    title: 'Control de buses urbanos de la EMOV en la avenida Remigio Crespo de Cuenca',
    category: 'Movilidad',
    zone: 'Cuenca',
  });
  assert.equal(transit.domain, 'cuenca_transit');
  assert.equal(transit.experts[0]!.name, 'cuenca_base');
  assert.equal(transit.experts[0]!.role, 'shared');
  assert.equal(transit.experts[1]!.name, 'cuenca_transit');
  assert.equal(transit.experts[1]!.role, 'routed');

  const rios = routeCuencaVisualExperts({
    title: 'ETAPA vigila crecida del río Tomebamba y quebradas tras lluvias en Cuenca',
    category: 'Actualidad',
    zone: 'Cuenca',
  });
  assert.equal(rios.domain, 'cuenca_rios');
  assert.equal(rios.experts[1]!.name, 'cuenca_rios');
  assert.ok(rios.promptMicroDirective.includes('Tomebamba'));

  const centro = routeCuencaVisualExperts({
    title: 'Obras patrimoniales en calles de adoquín del Centro Histórico y Parque Calderón',
    category: 'Cultura',
    zone: 'Cuenca',
  });
  assert.equal(centro.domain, 'cuenca_centro');
  assert.equal(centro.experts[1]!.name, 'cuenca_centro');

  const barrios = routeCuencaVisualExperts({
    title: 'Comerciantes de Totoracocha impulsan feria barrial de fin de semana',
    category: 'Negocios',
    zone: 'Cuenca',
  });
  assert.equal(barrios.domain, 'cuenca_barrios');
  assert.equal(barrios.experts[1]!.name, 'cuenca_barrios');
});

test('PR #122 · tryCustomCloudLoraApi envía routing_domain y pesos de expertos MoLE en JSON', async () => {
  const prevUrl = process.env.CUSTOM_LORA_API_URL;
  const origFetch = globalThis.fetch;
  let capturedBody: Record<string, unknown> = {};

  try {
    resetImageProviderCooldownsForTest();
    process.env.CUSTOM_LORA_API_URL = 'https://example-modal-mole.invalid/generate';
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      capturedBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
      return new Response(new Uint8Array([0x52, 0x49, 0x46, 0x46]), {
        status: 200,
        headers: { 'content-type': 'image/webp' },
      });
    }) as typeof fetch;

    const moeRoute = routeCuencaVisualExperts({
      title: 'Río Tomebamba registra incremento de caudal en El Barranco',
      category: 'Actualidad',
      zone: 'Cuenca',
    });
    const res = await tryCustomCloudLoraApi('Cuenca Tomebamba river shoreline', '16:9', true, moeRoute);
    assert.ok(res && res.byteLength === 4);
    assert.equal(capturedBody.routing_domain, 'cuenca_rios');
    assert.ok(Array.isArray(capturedBody.experts));
    assert.equal((capturedBody.experts as Array<{ name: string }>)[0]!.name, 'cuenca_base');
    assert.equal((capturedBody.experts as Array<{ name: string }>)[1]!.name, 'cuenca_rios');
  } finally {
    globalThis.fetch = origFetch;
    if (prevUrl === undefined) delete process.env.CUSTOM_LORA_API_URL;
    else process.env.CUSTOM_LORA_API_URL = prevUrl;
    resetImageProviderCooldownsForTest();
  }
});

test('PR #122 · partitionCuencaMoeDatasets particiona fotos limpias en experto base + dominios sin fugas', () => {
  const manifest = JSON.parse(
    readFileSync(resolve(WEB_PUBLIC_DIR, 'images/cuenca-bank/manifest.json'), 'utf-8')
  ) as CuencaBankPhotoEntry[];
  const partitioned = partitionCuencaMoeDatasets(manifest);

  assert.ok(partitioned.cuenca_base.length >= 45);
  assert.ok(partitioned.experts.cuenca_transit.length >= 5);
  assert.ok(partitioned.experts.cuenca_centro.length >= 10);
  const sum =
    partitioned.experts.cuenca_transit.length +
    partitioned.experts.cuenca_rios.length +
    partitioned.experts.cuenca_centro.length +
    partitioned.experts.cuenca_barrios.length;
  assert.equal(sum, partitioned.cuenca_base.length);
});

test('PR #122 · Kit nube incluye Corea KOALA-700M + Japón LoKr + China Z-Image + Modal MoLE dinámico', () => {
  const kitDir = resolve(REPO_ROOT, 'training/cuenca-lora');
  assert.ok(existsSync(resolve(kitDir, 'koala_korea_lokr_1024.yaml')));

  const koalaYaml = readFileSync(resolve(kitDir, 'koala_korea_lokr_1024.yaml'), 'utf-8');
  assert.ok(koalaYaml.includes('etri-vilab/koala-700m'));
  assert.ok(koalaYaml.includes('alg=lokr'));

  const modalSrc = readFileSync(resolve(kitDir, 'modal_cuencavibes_server.py'), 'utf-8');
  assert.ok(modalSrc.includes('koala_700m'));
  assert.ok(modalSrc.includes('z_image_turbo'));
  assert.ok(modalSrc.includes('flux2_klein_4b'));
  assert.ok(modalSrc.includes('set_adapters'));

  const nb = JSON.parse(
    readFileSync(resolve(kitDir, 'train_cuencavibes_cloud.ipynb'), 'utf-8')
  ) as { nbformat?: number; cells?: unknown[] };
  assert.equal(nb.nbformat, 4);
  assert.ok(Array.isArray(nb.cells) && nb.cells.length >= 5);
});
