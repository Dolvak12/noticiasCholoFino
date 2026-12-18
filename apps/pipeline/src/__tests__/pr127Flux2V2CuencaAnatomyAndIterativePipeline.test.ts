import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { buildEditorialPrompt, CUENCA_VISUAL_DNA } from '../media/aiEditorialImageGenerator.js';
import { routeCuencaVisualExperts } from '../media/cuencaMoeVisualRouter.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const PIPELINE_ROOT = resolve(__dirname, '../..');
const REPO_ROOT = resolve(PIPELINE_ROOT, '../..');
const LORA_KIT_DIR = resolve(REPO_ROOT, 'training/cuenca-lora');

test('PR #127 · routeCuencaVisualExperts separa cuencabus de cuencatram y elimina cañón musgoso en cuencario', () => {
  const busRoute = routeCuencaVisualExperts({
    title: 'Operativo en buses urbanos de la avenida Remigio Crespo en Cuenca',
    category: 'Movilidad',
    zone: 'Cuenca',
  });
  assert.equal(busRoute.domain, 'cuenca_transit');
  assert.ok(busRoute.trigger.includes('cuencabus'));
  assert.equal(busRoute.trigger.includes('cuencatram'), false);
  assert.ok(busRoute.promptMicroDirective.includes('horizontal white stripe across the middle'));
  assert.ok(busRoute.promptMicroDirective.includes('open visible wheel arches'));
  assert.ok(busRoute.promptMicroDirective.includes('zero tram roof-stripe bleed'));

  const tramRoute = routeCuencaVisualExperts({
    title: 'Tranvía de Cuenca opera con frecuencias regulares en horario matutino',
    category: 'Movilidad',
    zone: 'Cuenca',
  });
  assert.equal(tramRoute.domain, 'cuenca_transit');
  assert.ok(tramRoute.trigger.includes('cuencatram'));
  assert.equal(tramRoute.trigger.includes('cuencabus'), false);

  const riosRoute = routeCuencaVisualExperts({
    title: 'Monitoreo del río Tomebamba y Parque Lineal tras lluvias en Cuenca',
    category: 'Actualidad',
    zone: 'Cuenca',
  });
  assert.equal(riosRoute.domain, 'cuenca_rios');
  assert.ok(riosRoute.trigger.includes('cuencario'));
  assert.ok(riosRoute.promptMicroDirective.includes('wide open green grassy linear park riverbanks'));
  assert.ok(riosRoute.promptMicroDirective.includes('El Barranco'));
  assert.equal(riosRoute.promptMicroDirective.toLowerCase().includes('mossy stone'), false);
});

test('PR #127 · CUENCA_VISUAL_DNA y buildEditorialPrompt exigen franja central horizontal, guardabarros abiertos y Tomebamba abierto', () => {
  const dnaLower = CUENCA_VISUAL_DNA.toLowerCase();
  assert.ok(dnaLower.includes('running horizontally across the middle of the red side body'));
  assert.ok(dnaLower.includes('open visible wheel arches'));
  assert.ok(dnaLower.includes('wide green grassy linear park riverbanks'));

  const busPrompt = buildEditorialPrompt({
    title: 'Control a buses urbanos rojos en avenida de Cuenca',
    category: 'Movilidad',
    zone: 'Cuenca',
  }).toLowerCase();
  assert.ok(busPrompt.includes('prominent white horizontal stripe running across the middle'));
  assert.ok(busPrompt.includes('open visible wheel arches'));

  const riverPrompt = buildEditorialPrompt({
    title: 'Crecida del río Tomebamba mantiene alerta preventiva en Cuenca',
    category: 'Actualidad',
    zone: 'Cuenca',
  }).toLowerCase();
  assert.ok(riverPrompt.includes('tomebamba river'));
  assert.ok(riverPrompt.includes('green grassy linear park riverbanks'));
  assert.ok(riverPrompt.includes('el barranco'));
  assert.equal(riverPrompt.includes('stone embankments and rain-soaked'), false);
});

test('PR #127 · YAML y notebook Colab v2 usan dataset balanced_v2, 800 pasos LR constant, tokens desacoplados y hook custom v3', () => {
  const yamlText = readFileSync(resolve(LORA_KIT_DIR, 'flux2_klein_4b_t4.yaml'), 'utf-8');
  assert.ok(yamlText.includes('cuencavibes_flux2_klein_4b_v2'));
  assert.ok(yamlText.includes('steps: 800'));
  assert.ok(yamlText.includes('lr_scheduler: "constant"'));
  assert.ok(yamlText.includes('cuencavibes, cuencabus,'));
  assert.ok(yamlText.includes('cuencavibes, cuencario,'));

  const nbRaw = readFileSync(resolve(LORA_KIT_DIR, 'train_cuencavibes_cloud.ipynb'), 'utf-8');
  const nb = JSON.parse(nbRaw) as { nbformat?: number; cells?: Array<{ cell_type?: string }> };
  assert.equal(nb.nbformat, 4);
  assert.ok(Array.isArray(nb.cells) && nb.cells.length >= 6);
  assert.ok(nbRaw.includes("DATASET_MODE = 'balanced_v2'"));
  assert.ok(nbRaw.includes('cuencavibes_balanced_v2_dataset.zip'));
  assert.ok(nbRaw.includes('moe_balanced_v2_manifest.json'));
  assert.ok(nbRaw.includes('CUSTOM_R2_ZIP_URL'));
  assert.ok(nbRaw.includes('CUSTOM_R2_MANIFEST_URL'));
  assert.ok(nbRaw.includes('lr_scheduler: \\"constant\\"'));
  assert.ok(nbRaw.includes('steps = 800'));
  assert.ok(nbRaw.includes('cuencavibes, cuencabus,'));
  assert.ok(nbRaw.includes('cuencavibes, cuencario,'));

  const readme = readFileSync(resolve(LORA_KIT_DIR, 'README.md'), 'utf-8');
  assert.ok(readme.includes('cuenca_flux2_klein_4b_v2.safetensors'));
  assert.ok(readme.includes('DATASET_MODE'));
});
