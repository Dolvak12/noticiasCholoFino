import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildPipelineStatusSnapshot } from '../../../web/src/lib/pipelineStatus.js';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');

describe('PR #257 · Panel /estado/ con procedencia real y sello de transparencia editorial', () => {
  it('buildPipelineStatusSnapshot expone externalJudge, observatory, videoInsights y dataFreshness sin datos ficticios', () => {
    const snap = buildPipelineStatusSnapshot(REPO_ROOT);

    assert.ok(snap.observatory, 'observatory debe existir');
    assert.ok(snap.observatory.contractsCount >= 40);
    assert.ok(snap.observatory.promisesCount >= 22);
    assert.ok(snap.observatory.streetsCount >= 2000);
    assert.equal(snap.observatory.promisesAsumenDate, '2027-05-14');

    assert.ok(snap.externalJudge, 'externalJudge debe existir');
    assert.ok(snap.externalJudge.totalEvaluated >= 1);

    assert.ok(snap.videoInsights, 'videoInsights debe existir');
    assert.equal(typeof snap.videoInsights.avgWatchSec, 'number');
    assert.equal(typeof snap.videoInsights.totalPlays, 'number');

    assert.ok(Array.isArray(snap.dataFreshness) && snap.dataFreshness.length >= 6);
    for (const row of snap.dataFreshness) {
      assert.ok(row.sourceFile.length > 0);
      assert.ok(['operativo', 'parcial', 'en_espera'].includes(row.status));
    }
  });

  it('estado/index.astro elimina cifra quemada 29.1% y mantiene cero innerHTML/define:vars', () => {
    const src = readFileSync(resolve(REPO_ROOT, 'apps/web/src/pages/estado/index.astro'), 'utf-8');
    assert.equal(src.includes('29.1%'), false, 'No debe quedar la cifra estática 29.1%');
    assert.equal(src.includes('innerHTML'), false);
    assert.equal(src.includes('define:vars'), false);
    assert.ok(src.includes('Procedencia y frescura de indicadores'));
    assert.ok(src.includes('snapshot.videoInsights.avgRetention10sPct'));
  });

  it('noticias/[slug].astro y sobre.astro incluyen sello de transparencia, origen visual y ancla #transparencia-ia', () => {
    const articleSrc = readFileSync(
      resolve(REPO_ROOT, 'apps/web/src/pages/noticias/[slug].astro'),
      'utf-8'
    );
    const sobreSrc = readFileSync(resolve(REPO_ROOT, 'apps/web/src/pages/sobre.astro'), 'utf-8');

    assert.ok(articleSrc.includes('Transparencia editorial y origen visual'));
    assert.ok(articleSrc.includes('/sobre/#transparencia-ia'));
    assert.ok(articleSrc.includes('pieceTypeLabel'));
    assert.ok(articleSrc.includes('visualOriginLabel'));
    assert.ok(sobreSrc.includes('id="transparencia-ia"'));
    assert.ok(sobreSrc.includes('id="rectificaciones"'));
  });
});
