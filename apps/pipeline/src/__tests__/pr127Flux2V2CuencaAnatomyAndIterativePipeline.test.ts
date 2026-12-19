import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  buildEditorialPrompt,
  compactPromptForFastDiffusion,
  CUENCA_VISUAL_DNA,
} from '../media/aiEditorialImageGenerator.js';
import { routeCuencaVisualExperts } from '../media/cuencaMoeVisualRouter.js';
import { pickCuencaBankReferencePhotos } from '../media/cuencaPhotoBank.js';
import { hasSecondaryOpenAiVisionConfig } from '../media/visionQa.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const PIPELINE_ROOT = resolve(__dirname, '../..');
const REPO_ROOT = resolve(PIPELINE_ROOT, '../..');
const WEB_PUBLIC_DIR = resolve(REPO_ROOT, 'apps/web/public');
const LORA_KIT_DIR = resolve(REPO_ROOT, 'training/cuenca-lora');

test('PR #127 · routeCuencaVisualExperts separa cuencabus de cuencatram y elimina cañón musgoso y negaciones en cuencario', () => {
  const busRoute = routeCuencaVisualExperts({
    title: 'Operativo en buses urbanos de la avenida Remigio Crespo en Cuenca',
    category: 'Movilidad',
    zone: 'Cuenca',
  });
  assert.equal(busRoute.domain, 'cuenca_transit');
  assert.ok(busRoute.trigger.includes('cuencabus'));
  assert.equal(busRoute.trigger.includes('cuencatram'), false);
  assert.ok(busRoute.promptMicroDirective.includes('solid crimson-red front 70%'));
  assert.ok(busRoute.promptMicroDirective.includes('rubber tires'));
  assert.ok(busRoute.promptMicroDirective.includes('slanted grey diagonal'));
  assert.ok(busRoute.promptMicroDirective.includes('solid white rear 30%'));
  assert.ok(busRoute.promptMicroDirective.includes('open visible wheel arches'));
  assert.equal(busRoute.promptMicroDirective.toLowerCase().includes('tram'), false);
  assert.equal(
    busRoute.promptMicroDirective.toLowerCase().includes('prominent horizontal white stripe across the middle'),
    false
  );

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

test('PR #127 · CUENCA_VISUAL_DNA y buildEditorialPrompt exigen bloque blanco trasero real (sin franja horizontal media), guardabarros abiertos y Tomebamba abierto', () => {
  const dnaLower = CUENCA_VISUAL_DNA.toLowerCase();
  assert.ok(dnaLower.includes('front 70%'));
  assert.ok(dnaLower.includes('no horizontal stripe along the red midsection'));
  assert.ok(dnaLower.includes('slanted grey-and-white lateral stripe'));
  assert.ok(dnaLower.includes('solid white rear panel'));
  assert.ok(dnaLower.includes('open visible wheel arches'));
  assert.ok(dnaLower.includes('wide green grassy linear park riverbanks'));

  const busPrompt = buildEditorialPrompt({
    title: 'Control a buses urbanos rojos en avenida de Cuenca',
    category: 'Movilidad',
    zone: 'Cuenca',
  }).toLowerCase();
  assert.ok(busPrompt.includes('solid crimson-red front 70%'));
  assert.ok(busPrompt.includes('no horizontal white stripe across the red midsection'));
  assert.ok(busPrompt.includes('slanted grey-silver and white diagonal lateral stripe'));
  assert.ok(busPrompt.includes('solid white rear body panel'));
  assert.ok(busPrompt.includes('open visible wheel arches'));
  assert.equal(busPrompt.includes('prominent horizontal white stripe across the middle'), false);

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
  assert.ok(yamlText.includes('solid red front 70%'));
  assert.ok(yamlText.includes('solid white rear 30%'));
  assert.ok(yamlText.includes('cuencavibes, cuencario,'));
  assert.equal(yamlText.toLowerCase().includes('prominent horizontal white stripe across the middle'), false);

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
  assert.ok(nbRaw.includes('solid red front 70%'));
  assert.ok(nbRaw.includes('solid white rear 30%'));
  assert.ok(nbRaw.includes('cuencavibes, cuencario,'));
  assert.equal(nbRaw.toLowerCase().includes('prominent horizontal white stripe across the middle'), false);

  const readme = readFileSync(resolve(LORA_KIT_DIR, 'README.md'), 'utf-8');
  assert.ok(readme.includes('cuenca_flux2_klein_4b_v2.safetensors'));
  assert.ok(readme.includes('DATASET_MODE'));
});

test('PR #129 · pickCuencaBankReferencePhotos bloquea Tranvía en notas de bus y prompts de ríos no mencionan buses ni tranvía', () => {
  const busRefs = pickCuencaBankReferencePhotos({
    title: 'Operativo municipal de control y frecuencias en buses urbanos de Cuenca',
    summary: 'La EMOV revisa frecuencias de buses urbanos rojos en avenidas de Cuenca.',
    category: 'Movilidad',
    zone: 'Cuenca',
    slug: 'pr129-bus-ref-isolation',
    webPublicDir: WEB_PUBLIC_DIR,
    maxRefs: 2,
  });
  assert.ok(busRefs.length >= 1);
  assert.equal(
    busRefs.some((r) => r.id.includes('tranvia')),
    false,
    `Expected no tranvia ref for bus-only story, got: ${busRefs.map((r) => r.id).join(', ')}`
  );

  const rioRoute = routeCuencaVisualExperts({
    title: 'Monitoreo preventivo del caudal del río Tomebamba y El Barranco en Cuenca',
    summary: 'ETAPA vigila las orillas y parques lineales del río Tomebamba.',
    category: 'Actualidad',
    zone: 'Cuenca',
  });
  assert.equal(/\bbus(?:es)?\b|\btranvia\b|\btram\b/i.test(rioRoute.promptMicroDirective), false);

  const rioPrompt = buildEditorialPrompt({
    title: 'Monitoreo preventivo del caudal del río Tomebamba y El Barranco en Cuenca',
    category: 'Actualidad',
    zone: 'Cuenca',
  });
  assert.equal(/\bbus(?:es)?\b|\btranvia\b|\btram\b/i.test(rioPrompt), false);
});

test('PR #130 · ríos sin referencias de bus/tranvía, compactador FLUX rápido y fallback OpenRouter VisionQA', () => {
  const rioRefs = pickCuencaBankReferencePhotos({
    title: 'Monitoreo preventivo del caudal del río Tomebamba y El Barranco en Cuenca',
    summary: 'ETAPA vigila las orillas y parques lineales del río Tomebamba.',
    category: 'Actualidad',
    zone: 'Cuenca',
    slug: 'pr130-river-ref-no-transit',
    webPublicDir: WEB_PUBLIC_DIR,
    maxRefs: 2,
  });
  assert.ok(rioRefs.length >= 1);
  assert.equal(
    rioRefs.some((r) => /tranvia|bus/i.test(`${r.id} ${r.visualCue}`)),
    false,
    `Expected zero bus/tram refs for river story, got: ${rioRefs.map((r) => r.id).join(', ')}`
  );

  const verboseBusPrompt = buildEditorialPrompt({
    title: 'Operativo municipal de control y frecuencias en buses urbanos de Cuenca',
    category: 'Movilidad',
    zone: 'Cuenca',
  });
  const compact = compactPromptForFastDiffusion(verboseBusPrompt);
  assert.ok(compact.length <= 530, `Expected compact prompt <= 530 chars, got ${compact.length}`);
  assert.equal(/no text|no letters|no numbers|Sparse MoE expert/i.test(compact), false);
  assert.equal(/#[0-9a-f]{3,8}\b/i.test(compact), false);
  assert.equal(/\b\d{1,3}%/.test(compact), false);
  assert.ok(/rubber tires/i.test(compact) && /wheel arches/i.test(compact));
  assert.ok(/blank clean painted surfaces/i.test(compact));

  const saved = {
    NVIDIA_API_KEY: process.env.NVIDIA_API_KEY,
    MISTRAL_API_KEY: process.env.MISTRAL_API_KEY,
    DEEPSEEK_API_KEY: process.env.DEEPSEEK_API_KEY,
    OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY,
  };
  try {
    delete process.env.NVIDIA_API_KEY;
    delete process.env.MISTRAL_API_KEY;
    delete process.env.DEEPSEEK_API_KEY;
    process.env.OPENROUTER_API_KEY = 'sk-or-test';
    assert.equal(hasSecondaryOpenAiVisionConfig(), true);
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});
