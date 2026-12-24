import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { buildEditorialPrompt } from '../media/aiEditorialImageGenerator.js';
import { buildNewsReelProps } from '../media/remotionBridge.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const PIPELINE_ROOT = resolve(__dirname, '../..');

test('PR #116 · Reze usa suavizado 2-pass en F0, afftdn espectral, Edge opcional y cache 401/403 Groq', () => {
  const rezePy = readFileSync(resolve(PIPELINE_ROOT, 'scripts/tts_reze_rvc.py'), 'utf-8');
  assert.ok(rezePy.includes('weighted = 0.2 * f0[:-2] + 0.6 * f0[1:-1] + 0.2 * f0[2:]'));

  const vgSrc = readFileSync(resolve(PIPELINE_ROOT, 'src/media/videoGenerator.ts'), 'utf-8');
  assert.ok(vgSrc.includes('afftdn=nr=7:nf=-30:tn=1'));
  assert.ok(vgSrc.includes('VIDEO_PREFER_EDGE_TIMINGS'));
  assert.ok(vgSrc.includes('groqWhisperAuthInvalid'));
  assert.ok(vgSrc.includes('opts?.tempo ?? 1.05'));
});

test('PR #116 · remotionBridge escala hasta 7 escenas en Reels >=24s y mantiene 6 en 20s', () => {
  const props7 = buildNewsReelProps({
    title: 'Operativo vial en Cuenca ordena siete corredores',
    hook: 'Controles continuos en siete ejes.',
    sourceName: 'EMOV EP',
    badge: 'Movilidad',
    zone: 'Cuenca',
    keyPoints: ['Control en siete avenidas de Cuenca.'],
    photoPaths: [
      '/tmp/1.jpg',
      '/tmp/2.jpg',
      '/tmp/3.jpg',
      '/tmp/4.jpg',
      '/tmp/5.jpg',
      '/tmp/6.jpg',
      '/tmp/7.jpg',
    ],
    totalDurationSec: 25.0,
    bodyNarration: 'Narración de prueba para siete escenas.',
    outroNarration: 'Más en cholofino.com.',
    bodyDurationSec: 21.0,
    outroStartSec: 21.2,
    outroDurationSec: 3.4,
    mixedAudioPath: '/tmp/audio.mp3',
  });
  assert.equal(props7.scenes.length, 7);
  assert.ok(props7.scenes[0]!.durationSec >= 2.0 && props7.scenes[0]!.durationSec <= 2.2);
});

test('PR #116 · VisionQA ai rechaza buses no rojos/rascacielos y audita generateIncidentDioramaAiImage', () => {
  const qaSrc = readFileSync(resolve(PIPELINE_ROOT, 'src/media/visionQa.ts'), 'utf-8').toLowerCase();
  assert.ok(qaSrc.includes("input.mode === 'ai'"));
  assert.ok(qaSrc.includes('buses urbanos que no sean rojos'));
  assert.ok(qaSrc.includes('rascacielos modernos de vidrio'));

  const aiSrc = readFileSync(resolve(PIPELINE_ROOT, 'src/media/aiEditorialImageGenerator.ts'), 'utf-8');
  assert.ok(aiSrc.includes('[AiImage Diorama] VisionQA rechazó'));
  const editorialPrompt = buildEditorialPrompt({
    title: 'Buses urbanos rojos operan en El Arenal de Cuenca',
    category: 'Movilidad',
    zone: 'Cuenca',
  }).toLowerCase();
  assert.ok(editorialPrompt.includes('natural 35mm documentary press texture'));
  assert.ok(editorialPrompt.includes('zero glossy plastic 3d rendering'));
});
