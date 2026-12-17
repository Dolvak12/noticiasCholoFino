import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { buildEditorialPrompt, CUENCA_VISUAL_DNA } from '../media/aiEditorialImageGenerator.js';
import { buildKineticOpeningHook } from '../media/remotionBridge.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const PIPELINE_ROOT = resolve(__dirname, '../..');

test('PR #113 · CUENCA_VISUAL_DNA y buildEditorialPrompt exigen buses urbanos rojos y prohíben buses amarillos/naranjas/celestes', () => {
  const dna = CUENCA_VISUAL_DNA.toLowerCase();
  assert.ok(dna.includes('buses urbanos rojos de cuenca'));
  assert.ok(dna.includes('red urban city buses'));
  assert.ok(dna.includes('no yellow') && dna.includes('no orange') && dna.includes('no cyan'));

  const prompt = buildEditorialPrompt({
    title: 'Operativo de buses urbanos en Cuenca',
    category: 'Movilidad',
    zone: 'Cuenca',
  }).toLowerCase();
  assert.ok(prompt.includes('bus urbano rojo de cuenca'));
  assert.ok(prompt.includes('no yellow, orange, cyan, blue or multicolor buses'));
});

test('PR #113 · visionQa.ts rechaza cualquier bus que no sea rojo en Cuenca y lluvia nocturna irrelevante', () => {
  const src = readFileSync(resolve(PIPELINE_ROOT, 'src/media/visionQa.ts'), 'utf-8').toLowerCase();
  assert.ok(src.includes('buses urbanos que no sean rojos'));
  assert.ok(src.includes('buses que no sean rojos'));
  assert.ok(src.includes('amarillo, naranja, celeste, azul, verde o multicolor'));
  assert.ok(src.includes('lluvia en vidrio si la noticia no trata de lluvia'));
});

test('PR #113 · buildKineticOpeningHook evita cortes con número suelto o verbo colgante al final del subtítulo', () => {
  const hookRes = buildKineticOpeningHook({
    title: 'Operativo de tránsito en El Arenal dejó 18 conductores citados en Cuenca',
    hook: 'Dieciocho conductores sancionados tras operativo vial en El Arenal y Las Américas.',
    badge: 'Cuenca Hoy',
    locationLabel: 'El Arenal · Cuenca',
    factBox: [
      { label: 'Citaciones', value: '18 conductores' },
      { label: 'Retenidos', value: '4 vehículos' },
    ],
  });
  assert.ok(hookRes.subLine);
  assert.ok(hookRes.subLine!.length <= 54);
  assert.equal(/\s+\d+$/.test(hookRes.subLine!), false);
  assert.equal(/\s+(?:dejó|dejo|en|de|tras|por)$/i.test(hookRes.subLine!), false);
  assert.equal(hookRes.subLine, 'Operativo de tránsito en El Arenal');
});
