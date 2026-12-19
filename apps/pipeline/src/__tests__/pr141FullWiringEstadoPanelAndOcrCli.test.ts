import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');

describe('PR #141 — Cableado completo de gobernanza IA, aprendizaje de vídeo, panel /estado/ y CLI OCR', () => {
  it('aiEditorialImageGenerator.ts usa isCustomLoraEnabledInProduction() sin duplicar env checks', () => {
    const src = readFileSync(
      resolve(REPO_ROOT, 'apps/pipeline/src/media/aiEditorialImageGenerator.ts'),
      'utf-8'
    );
    assert.ok(src.includes("from './imageAiGovernance.js'"));
    const calls = src.match(/isCustomLoraEnabledInProduction\(\)/g) || [];
    assert.ok(calls.length >= 2);
  });

  it('run.ts invoca analyzeVideoInsightsFile(REPO_ROOT) y registra diagnóstico de retención', () => {
    const src = readFileSync(resolve(REPO_ROOT, 'apps/pipeline/src/run.ts'), 'utf-8');
    assert.ok(src.includes("from './media/videoLearningSummary.js'"));
    assert.ok(src.includes('analyzeVideoInsightsFile(REPO_ROOT)'));
    assert.ok(src.includes('[VideoLearning]'));
  });

  it('/estado/index.astro renderiza las tarjetas KPI de broll, videoInsights e imageAi sin define:vars', () => {
    const page = readFileSync(
      resolve(REPO_ROOT, 'apps/web/src/pages/estado/index.astro'),
      'utf-8'
    );
    assert.ok(page.includes('snapshot.broll'));
    assert.ok(page.includes('snapshot.videoInsights'));
    assert.ok(page.includes('snapshot.imageAi'));
    assert.ok(page.includes('Banco B-roll Cuenca'));
    assert.ok(page.includes('Aprendizaje Vídeo (Reels)'));
    assert.ok(page.includes('IA Propia de Imágenes'));
    assert.equal(page.includes('define:vars'), false);
  });

  it('expone CLI real ocr:parse que invoca parseDocumentWithOcriaNano', () => {
    const cliPath = resolve(REPO_ROOT, 'apps/pipeline/src/parseOfficialDocument.ts');
    assert.ok(existsSync(cliPath));
    const cli = readFileSync(cliPath, 'utf-8');
    assert.ok(cli.includes('parseDocumentWithOcriaNano('));
    const pkg = readFileSync(resolve(REPO_ROOT, 'apps/pipeline/package.json'), 'utf-8');
    assert.ok(pkg.includes('"ocr:parse": "tsx src/parseOfficialDocument.ts"'));
  });
});
