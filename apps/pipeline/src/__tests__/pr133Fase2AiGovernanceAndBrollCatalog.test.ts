import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import {
  evaluateImageAiPromotionGate,
  isCustomLoraEnabledInProduction,
  loadImageAiRegistry,
} from '../media/imageAiGovernance.js';
import { analyzeVideoInsightsFile } from '../media/videoLearningSummary.js';
import {
  loadCuencaBrollManifest,
  searchCuencaBrollCatalog,
  selectCuencaLocalBrollClips,
  summarizeCuencaBrollCoverage,
  type CuencaBrollEntry,
} from '../media/cuencaBrollBank.js';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');

describe('PR #133 — Fase 2: Gobernanza IA de imágenes, aprendizaje de vídeo y catálogo B-roll', () => {
  it('mantiene la IA propia de imágenes desconectada de producción sin opt-in explícito', () => {
    assert.equal(isCustomLoraEnabledInProduction({}), false);
    assert.equal(
      isCustomLoraEnabledInProduction({ CUSTOM_LORA_API_URL: 'https://example.invalid/gen' }),
      false
    );
    assert.equal(
      isCustomLoraEnabledInProduction({
        CUSTOM_LORA_API_URL: 'https://example.invalid/gen',
        ENABLE_CUSTOM_LORA_PROD: 'true',
      }),
      true
    );
  });

  it('bloquea la promoción a producción de versiones sin aprobación humana ni umbrales cumplidos', () => {
    const registry = loadImageAiRegistry(REPO_ROOT);
    assert.ok(registry, 'data/image-ai-registry.json debe existir');
    assert.equal(registry.productionStatus, 'disconnected');

    const koalaGate = evaluateImageAiPromotionGate(registry, 'koala-700m-v2');
    assert.equal(koalaGate.allowed, false);
    assert.ok(koalaGate.reasons.some((r) => /rechazada|archivada/i.test(r)));

    const fluxV2Gate = evaluateImageAiPromotionGate(registry, 'flux2-klein-4b-v2');
    assert.equal(fluxV2Gate.allowed, false);
    assert.ok(fluxV2Gate.reasons.some((r) => /aprobación humana/i.test(r)));
    assert.ok(fluxV2Gate.reasons.some((r) => /Anatomía de bus/i.test(r)));
  });

  it('diagnostica la caída 3s→10s a partir de data/video-insights.json real', () => {
    const report = analyzeVideoInsightsFile(REPO_ROOT);
    assert.ok(report, 'data/video-insights.json debe poder analizarse');
    assert.ok(report.reelsAnalyzed >= 20);
    assert.equal(report.bottleneck, 'mid_3_10s');
    assert.ok(report.dropOff3to10PctPoints >= 45);
    assert.ok(report.actions.length >= 1);
  });

  it('audita correctamente el manifiesto B-roll real y excluye clips sintéticos cuando se prohíben como evidencia', async () => {
    const realManifest = loadCuencaBrollManifest(REPO_ROOT);
    const summary = summarizeCuencaBrollCoverage(realManifest);
    assert.ok(summary.total >= 20);
    assert.ok(summary.approved >= 9);
    // PR #139 calculó y persistió SHA-256 real en el 100% de los 23 clips del manifiesto.
    assert.equal(summary.missingSha256Count, 0);

    const syntheticHits = searchCuencaBrollCatalog(realManifest, { allowSynthetic: false });
    assert.equal(syntheticHits.every((e) => !e.syntheticIllustrative), true);

    const tmpRepo = mkdtempSync(resolve(tmpdir(), 'cf-broll-synth-'));
    try {
      mkdirSync(resolve(tmpRepo, 'data'), { recursive: true });
      mkdirSync(resolve(tmpRepo, 'apps/pipeline/out/cache/cuenca-broll'), { recursive: true });
      const synthEntry: CuencaBrollEntry = {
        id: 'synth-operativo-test',
        file: 'synth-operativo-test.mp4',
        r2Url: 'https://example.invalid/synth.mp4',
        durationSec: 6,
        neighborhood: 'Centro Histórico',
        sector: 'Centro Histórico',
        topics: ['operativo', 'centro historico'],
        creditLabel: 'Ilustrativo IA',
        timeOfDay: 'day',
        quality: 'good',
        approvalStatus: 'approved',
        syntheticIllustrative: true,
      };
      writeFileSync(resolve(tmpRepo, 'data/cuenca-broll-manifest.json'), JSON.stringify([synthEntry]));
      writeFileSync(
        resolve(tmpRepo, 'apps/pipeline/out/cache/cuenca-broll/synth-operativo-test.mp4'),
        Buffer.alloc(20_000, 1)
      );

      const blocked = await selectCuencaLocalBrollClips({
        title: 'Operativo policial en Centro Histórico de Cuenca',
        zone: 'Cuenca',
        slug: 'operativo-test',
        repoRoot: tmpRepo,
        disallowSyntheticForEvidence: true,
      });
      assert.equal(blocked.length, 0);

      const allowed = await selectCuencaLocalBrollClips({
        title: 'Recorrido ilustrativo en Centro Histórico de Cuenca',
        zone: 'Cuenca',
        slug: 'recorrido-test',
        repoRoot: tmpRepo,
        disallowSyntheticForEvidence: false,
      });
      assert.equal(allowed.length, 1);
    } finally {
      rmSync(tmpRepo, { recursive: true, force: true });
    }
  });
});
