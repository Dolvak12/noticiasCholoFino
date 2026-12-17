import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { isCuencaAzuayOrHighImpact, isNonNewsUtilityPage } from '@cholofino/shared';
import { cleanTtsInput } from '../../../../api/tts.js';
import { buildKineticOpeningHook } from '../media/remotionBridge.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const PIPELINE_ROOT = resolve(__dirname, '../..');
const REPO_ROOT = resolve(PIPELINE_ROOT, '../..');

test('PR #112 · cleanTtsInput eleva su límite por defecto a 2400 chars manteniendo cortes explícitos cortos', () => {
  const longText = Array.from({ length: 12 }, (_, idx) =>
    `Oración número ${idx + 1} con detalles completos sobre obras hidráulicas y transporte público en el cantón Cuenca para garantizar la cobertura informativa completa.`
  ).join(' ');
  const defaultClean = cleanTtsInput(longText);
  assert.ok(defaultClean.length > 1400 && defaultClean.length <= 2400);

  const shortClean = cleanTtsInput(longText, 180);
  assert.ok(shortClean.length <= 180);
});

test('PR #112 · [slug].astro expone #cholofinoAudioBar visible por defecto y narra la nota completa por bloques', () => {
  const slugSrc = readFileSync(resolve(REPO_ROOT, 'apps/web/src/pages/noticias/[slug].astro'), 'utf-8');
  assert.equal(slugSrc.includes('id="cholofinoAudioBar"\n            class="hidden'), false);
  assert.ok(slugSrc.includes('Audio completo · Voz Cholofino Ecuador'));
  assert.ok(slugSrc.includes('splitSpeechChunks'));
  assert.ok(slugSrc.includes('buildSpeechText(6000)'));
  assert.ok(slugSrc.includes('var isLoading = false;'));
  assert.ok(slugSrc.includes('var requestSeq = 0;'));
  assert.ok(slugSrc.includes('var hardStopAudio = function'));
});

test('PR #112 · run.ts y videoGenerator.ts generan MP3 del artículo completo (4800 chars, Edge + Reze opcional)', () => {
  const runSrc = readFileSync(resolve(PIPELINE_ROOT, 'src/run.ts'), 'utf-8');
  const vgSrc = readFileSync(resolve(PIPELINE_ROOT, 'src/media/videoGenerator.ts'), 'utf-8');

  assert.equal(runSrc.includes('bodyText: rewritten.bodyParagraphs.slice(0, 3)'), false);
  assert.ok(runSrc.includes('fullAudioBody'));
  assert.ok(runSrc.includes('rewritten.citizenImpact'));

  assert.ok(vgSrc.includes('4800'));
  assert.ok(vgSrc.includes("preferredEngine: 'edge'"));
  assert.ok(vgSrc.includes("'--rate'"));
  assert.ok(vgSrc.includes('REZE_RVC_MODULO'));
});

test('PR #112 · visionQa prohíbe rascacielos/palmeras en B-Roll y buildKineticOpeningHook evita cortes con "..."', () => {
  const qaSrc = readFileSync(resolve(PIPELINE_ROOT, 'src/media/visionQa.ts'), 'utf-8').toLowerCase();
  assert.ok(qaSrc.includes('rascacielos'));
  assert.ok(qaSrc.includes('palmeras'));

  const hookRes = buildKineticOpeningHook({
    title: 'Operativo de seguridad en Machángara dejó 14 vehículos retenidos en la vía principal',
    hook: 'Catorce vehículos retenidos tras operativo de control nocturno en el norte de Cuenca.',
    badge: 'Seguridad',
    zone: 'Cuenca',
    isUrgent: true,
  });
  assert.ok(hookRes.subLine && hookRes.subLine.length <= 54);
  assert.equal(hookRes.subLine!.endsWith('...'), false);
  assert.equal(hookRes.subLine!.endsWith('…'), false);
});

test('PR #112 · editorialLiteRenderer usa subtítulos con píldora activa sin caja oscura pesada ni azul residual', () => {
  const edSrc = readFileSync(resolve(PIPELINE_ROOT, 'src/media/editorialLiteRenderer.ts'), 'utf-8');
  assert.equal(edSrc.includes('rgba(6, 9, 15, 0.52)'), false);
  assert.ok(edSrc.includes("backgroundColor: isActive"));
  for (const banned of ['#132038', '#0f2626', '#0f172a', '#0b1120', '#111827', '#1c2434']) {
    assert.equal(edSrc.toLowerCase().includes(banned), false);
  }
});

test('PR #112 · docker-compose.worker.yml fija MAX_DAILY_ARTICLES=14 y policy bloquea promos de informativos TV', () => {
  const composeSrc = readFileSync(resolve(REPO_ROOT, 'docker-compose.worker.yml'), 'utf-8');
  assert.ok(composeSrc.includes('MAX_DAILY_ARTICLES: "${MAX_DAILY_ARTICLES:-14}"'));
  assert.ok(composeSrc.includes('ENABLE_HOURLY_PACING'));

  assert.equal(
    isNonNewsUtilityPage('Unsión TV emite su informativo matutino de Cuenca y el sur del país'),
    true
  );
  assert.equal(
    isCuencaAzuayOrHighImpact({
      title: 'Unsión TV emite su informativo matutino de Cuenca y el sur del país',
      rawSummary: 'Espacio informativo con enlaces desde distintos sectores.',
      defaultZone: 'Cuenca',
      sourceType: 'youtube',
    }).accepted,
    false
  );
});
