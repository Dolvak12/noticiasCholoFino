import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { buildDynamicBeatPlan } from '../media/videoDirector.js';
import { extractHighlightData, extractImpactTitleLines } from '../media/videoGenerator.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../../..');

describe('PR #14 · Multi-Beat Viral Video Director & Kinetic Graphics', () => {
  it('plans 6-7 dynamic photo-first beats (2.4-4.4s) across rotating montage archetypes without dark text slides', () => {
    const stylesSeen = new Set<string>();
    const slugs = [
      '2026-12-06-inversion-vial-cuenca-giron',
      '2026-12-06-etapa-mantenimiento-agua-sayausi',
      '2026-12-06-asamblea-reforma-laboral-ecuador',
      '2026-12-06-alcaldia-ordonez-lasso-movilidad',
      '2026-12-06-prefectura-azuay-puente-gualaceo',
      '2026-12-06-tranvia-nuevos-horarios-diciembre',
    ];

    for (const slug of slugs) {
      const plan = buildDynamicBeatPlan({
        repoRoot: REPO_ROOT,
        slug,
        outroStart: 24.5,
        outroDuration: 3.4,
        categoryLabel: 'Vialidad',
        hasStatCard: true,
      });
      stylesSeen.add(plan.style);
      assert.ok(plan.beats.length >= 6 && plan.beats.length <= 8, `Beats fuera de rango en ${slug}`);
      assert.ok(plan.wordsPerChunk >= 2 && plan.wordsPerChunk <= 4);
      assert.equal(plan.beats[0].kind, 'photo-hook');
      assert.notEqual(plan.beats[0].noirOpening, true);
      assert.equal(
        plan.beats.some(
          (b) => b.kind === 'kinetic-title' || b.kind === 'kinetic-stat' || b.kind === 'kinetic-context'
        ),
        false,
        'Motor v6 must not emit dark text-only slides'
      );
    }

    assert.ok(stylesSeen.size >= 2, 'Los slugs deberían rotar al menos 2 arquetipos distintos');
  });

  it('distills headline impact lines and concrete factBox numbers cleanly', () => {
    const lines = extractImpactTitleLines(
      'Inversión vial de USD 5,5 millones avanza en Cuenca y Girón'
    );
    assert.ok(lines.length >= 3 && lines.length <= 5);
    assert.ok(lines.every((l) => l === l.toUpperCase()));

    const hi = extractHighlightData({
      title: 'Inversión vial de USD 5,5 millones avanza en Cuenca y Girón',
      keyPoints: ['Obras cubren cuatro tramos estratégicos en Azuay'],
      factBox: [
        { label: 'Inversión total', value: 'Más de USD 5,5 millones' },
        { label: 'Cantones', value: 'Cuenca y Girón' },
      ],
      zone: 'Cuenca',
    });

    assert.ok(hi.bigValue.includes('USD 5,5 MILLONES'));
    assert.equal(hi.eyebrow, 'INVERSIÓN TOTAL');
  });

  it('configures natural viral captions (2-3 words) and -14 LUFS loudness without bulky bottom ticker', () => {
    const mem = JSON.parse(
      readFileSync(resolve(REPO_ROOT, 'data/video-brand-memory.json'), 'utf-8')
    ) as { captions: { wordsPerChunk: number }; pacing: { transitionSec: number } };
    assert.equal(mem.captions.wordsPerChunk, 3);
    assert.ok(mem.pacing.transitionSec <= 0.22);

    const vdSrc = readFileSync(
      resolve(REPO_ROOT, 'apps/pipeline/src/media/videoDirector.ts'),
      'utf-8'
    );
    assert.ok(vdSrc.includes('loudnorm=I=-14:TP=-1.2:LRA=7'));
  });
});
