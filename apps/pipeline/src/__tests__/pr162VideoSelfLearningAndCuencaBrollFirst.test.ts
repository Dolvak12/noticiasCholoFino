import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  clipNarrationAtBoundary,
  readLearnedMaxNarrationChars,
  syncVideoBrandMemoryFromInsights,
} from '../media/videoLearningSummary.js';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');

test('syncVideoBrandMemoryFromInsights lowers maxNarrationChars toward 320 floor when avgDurationSec > 24', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cholofino-vmem-'));
  try {
    mkdirSync(join(dir, 'data'), { recursive: true });
    writeFileSync(
      join(dir, 'data/video-insights.json'),
      JSON.stringify({
        updatedAt: '2026-12-20T12:00:00.000Z',
        summary: {
          reelsAnalyzed: 34,
          avgDurationSec: 31.7,
          avgWatchSec: 4.96,
          avgRetention3sPct: 99.4,
          avgRetention10sPct: 28.3,
          avgCompletionPct: 13.9,
          avgReplayRatePct: 8.9,
        },
      })
    );
    writeFileSync(
      join(dir, 'data/video-brand-memory.json'),
      JSON.stringify({
        pacing: { scene2Ratio: 0.36, hookMaxSec: 2.8, maxNarrationChars: 560 },
        audio: {},
        feedbackLog: [],
      })
    );

    const r1 = syncVideoBrandMemoryFromInsights(dir, { nowIso: '2026-12-20T13:00:00.000Z' });
    assert.equal(r1.updated, true);
    // Se guardan 480 caracteres, pero 480 dan unos 34 s: manda el objetivo de 22 s.
    const guardada = JSON.parse(readFileSync(join(dir, 'data/video-brand-memory.json'), 'utf-8'));
    assert.equal(guardada.pacing.maxNarrationChars, 480);
    assert.equal(readLearnedMaxNarrationChars(dir, 560), 293);
    assert.ok(r1.appliedAdjustments.some((a) => a.includes('pacing.maxNarrationChars:560->480')));
    assert.ok(r1.appliedAdjustments.includes('pacing.targetMaxDurationSec=22'));

    // Si bajamos el valor cerca del piso, no debe bajar de 320
    writeFileSync(
      join(dir, 'data/video-brand-memory.json'),
      JSON.stringify({
        pacing: { scene2Ratio: 0.32, maxNarrationChars: 340 },
        audio: { enableJCutOverlap: true },
        feedbackLog: [],
      })
    );
    const r2 = syncVideoBrandMemoryFromInsights(dir, { nowIso: '2026-12-20T14:00:00.000Z' });
    assert.equal(r2.updated, true);
    assert.equal(JSON.parse(readFileSync(join(dir, 'data/video-brand-memory.json'), 'utf-8')).pacing.maxNarrationChars, 320);
    assert.equal(readLearnedMaxNarrationChars(dir, 560), 293);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('readLearnedMaxNarrationChars clamps out-of-range values safely and clipNarrationAtBoundary cuts cleanly', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cholofino-vclamp-'));
  try {
    mkdirSync(join(dir, 'data'), { recursive: true });
    writeFileSync(join(dir, 'data/video-brand-memory.json'), JSON.stringify({ pacing: { maxNarrationChars: 9999 } }));
    assert.equal(readLearnedMaxNarrationChars(dir, 560), 600);
    writeFileSync(join(dir, 'data/video-brand-memory.json'), JSON.stringify({ pacing: { maxNarrationChars: 100 } }));
    assert.equal(readLearnedMaxNarrationChars(dir, 560), 260);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  const clipped = clipNarrationAtBoundary(
    'Desde este lunes rige la ordenanza en Cuenca. La sanción equivale al quince por ciento del salario básico. Hay excepciones para familiares directos.',
    95
  );
  assert.ok(clipped.length <= 95);
  assert.ok(clipped.endsWith('.'));
});

test('videoGenerator.ts prefers daytime Cuenca B-roll first with a second relaxed Cuenca pass before Pixabay', () => {
  const src = readFileSync(resolve(REPO_ROOT, 'apps/pipeline/src/media/videoGenerator.ts'), 'utf8');
  assert.ok(src.includes('const preferDaytime = !isExplicitlyNight;'));
  assert.ok(src.includes('await collectLocalCuenca(true);'));
  assert.ok(src.includes('await collectLocalCuenca(false);'));
  assert.ok(src.includes('maxClips: needed'));
});
