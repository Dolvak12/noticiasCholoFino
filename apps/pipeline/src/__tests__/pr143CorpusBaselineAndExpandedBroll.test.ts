import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  loadCuencaBrollManifest,
  summarizeCuencaBrollCoverage,
} from '../media/cuencaBrollBank.js';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');

describe('PR #143 — Línea base real de calidad editorial y banco B-roll ampliado (31 clips)', () => {
  it('data/editorial-quality-baseline.json registra la muestra real de >=30 artículos publicados', () => {
    const path = resolve(REPO_ROOT, 'data/editorial-quality-baseline.json');
    assert.ok(existsSync(path));
    const data = JSON.parse(readFileSync(path, 'utf-8')) as {
      articlesAnalyzed: number;
      avgScore: number;
      gradeCounts: { A: number; B: number; C: number; D: number };
      weakestIndicator: { key: string; avgScore: number };
      indicatorAverages: Record<string, number>;
    };
    assert.ok(data.articlesAnalyzed >= 30);
    assert.ok(data.avgScore >= 50 && data.avgScore <= 100);
    assert.equal(Object.keys(data.indicatorAverages).length, 10);
    assert.ok(data.weakestIndicator.key.length > 0);
  });

  it('data/cuenca-broll-manifest.json alcanza 31 clips con 17 aprobados, 11 diurnos y 100% SHA-256', () => {
    const cov = summarizeCuencaBrollCoverage(loadCuencaBrollManifest(REPO_ROOT));
    assert.ok(cov.total >= 31, `total=${cov.total}`);
    assert.ok(cov.approved >= 17, `approved=${cov.approved}`);
    assert.ok(cov.dayCount >= 11, `dayCount=${cov.dayCount}`);
    assert.ok(cov.syntheticCount >= 8, `syntheticCount=${cov.syntheticCount}`);
    assert.equal(cov.missingSha256Count, 0);
  });

  it('/estado/index.astro renderiza la tarjeta Calidad Editorial (Corpus) sin define:vars', () => {
    const page = readFileSync(
      resolve(REPO_ROOT, 'apps/web/src/pages/estado/index.astro'),
      'utf-8'
    );
    assert.ok(page.includes('snapshot.editorialQuality'));
    assert.ok(page.includes('Calidad Editorial (Corpus)'));
    assert.equal(page.includes('define:vars'), false);
  });
});
