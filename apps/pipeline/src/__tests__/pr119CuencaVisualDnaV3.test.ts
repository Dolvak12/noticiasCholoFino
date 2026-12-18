import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { buildEditorialPrompt, CUENCA_VISUAL_DNA } from '../media/aiEditorialImageGenerator.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const PIPELINE_ROOT = resolve(__dirname, '../..');

test('PR #119 · CUENCA_VISUAL_DNA y buildEditorialPrompt describen buses rojos con franja blanca, 2 puertas traseras y vibra nublada andina', () => {
  const dna = CUENCA_VISUAL_DNA.toLowerCase();
  assert.ok(dna.includes('white lateral stripe'));
  assert.ok(dna.includes('two rear right-side passenger doors'));
  assert.ok(dna.includes('overcast highland daylight'));
  assert.ok(dna.includes('yellow-painted curbs'));
  assert.ok(dna.includes('terracotta diamond-tile sidewalks'));
  assert.ok(dna.includes('buses urbanos rojos de cuenca'));

  const primaryPrompt = buildEditorialPrompt({
    title: 'Control de buses urbanos en el Centro Histórico de Cuenca',
    category: 'Movilidad',
    zone: 'Cuenca',
  }).toLowerCase();
  assert.ok(primaryPrompt.includes('bus urbano rojo de cuenca'));
  assert.ok(primaryPrompt.includes('white diagonal lateral stripe'));
  assert.ok(primaryPrompt.includes('two rear right-side passenger doors'));
  assert.ok(primaryPrompt.includes('overcast'));

  const secondaryPrompt = buildEditorialPrompt({
    title: 'Control de buses urbanos en el Centro Histórico de Cuenca',
    category: 'Movilidad',
    zone: 'Cuenca',
    variantAngle: 'secondary',
  }).toLowerCase();
  assert.equal(secondaryPrompt.includes('warm golden-hour'), false);
  assert.ok(secondaryPrompt.includes('crisp overcast andean daylight documentary contrast'));
});

test('PR #119 · buildDynamicEditorialPrompt inyecta ADN de Cuenca y visionQa permite el detalle blanco de buses cuencanos', () => {
  const aiSrc = readFileSync(
    resolve(PIPELINE_ROOT, 'src/media/aiEditorialImageGenerator.ts'),
    'utf-8'
  );
  assert.ok(aiSrc.includes('Local Cuenca Street DNA'));
  assert.ok(aiSrc.includes('no orange sunset tint'));

  const visionSrc = readFileSync(resolve(PIPELINE_ROOT, 'src/media/visionQa.ts'), 'utf-8');
  assert.ok(visionSrc.includes('franja lateral/trasera blanca típica de los buses rojos de Cuenca'));
});
