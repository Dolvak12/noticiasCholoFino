import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';
import { evaluateEditorialQuality } from '../editorial/qualityBenchmark.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../../..');

function loadMdForEval(relPath: string) {
  const raw = readFileSync(resolve(REPO_ROOT, relPath), 'utf-8');
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
  assert.ok(m);
  const data = parseYaml(m[1]!) as Record<string, unknown>;
  const lines = m[2]!.split(/\r?\n/);
  const bodyParagraphs: string[] = [];
  const sections: Array<{ heading: string; paragraphs: string[] }> = [];
  let cur: { heading: string; paragraphs: string[] } | null = null;
  for (const line of lines) {
    const t = line.trim();
    if (!t) continue;
    if (t.startsWith('## ')) {
      cur = { heading: t.slice(3).trim(), paragraphs: [] };
      sections.push(cur);
    } else if (!t.startsWith('#')) {
      if (cur) cur.paragraphs.push(t);
      else bodyParagraphs.push(t);
    }
  }
  return {
    title: String(data.title || ''),
    summary: String(data.summary || ''),
    keyPoints: Array.isArray(data.keyPoints) ? data.keyPoints.map(String) : undefined,
    bodyParagraphs,
    sections,
    citizenImpact: typeof data.citizenImpact === 'string' ? data.citizenImpact : undefined,
    zone: typeof data.zone === 'string' ? data.zone : undefined,
    category: typeof data.category === 'string' ? data.category : undefined,
    publishedDateEc: String(data.publishedAt || '').slice(0, 10),
    sources: [{ name: String(data.sourceName || ''), url: String(data.sourceUrl || '') }],
  };
}

describe('PR #247 · Recalibración honesta de qualityBenchmark y panel /estado/', () => {
  it('impide Grado A en artículos reales defectuosos del 2027-01-01 (Lloret y Zamora)', () => {
    const lloret = evaluateEditorialQuality(
      loadMdForEval(
        'apps/web/src/content/news/2027-01-01-juan-cristobal-lloret-gana-la-alcaldia-de-cuenca-en-comicios-de-noviembre.md'
      )
    );
    assert.notEqual(lloret.grade, 'A');
    assert.ok(lloret.score <= 74, `Lloret debe quedar <=74 por hecho antiguo en presente, got ${lloret.score}`);
    assert.equal(lloret.requiresHumanReview, true);

    const zamora = evaluateEditorialQuality(
      loadMdForEval(
        'apps/web/src/content/news/2027-01-01-cuenca-cristian-zamora-enfrenta-prision-preventiva-y-pedido-de-extradicion-des.md'
      )
    );
    assert.notEqual(zamora.grade, 'A');
    assert.ok(zamora.score <= 78, `Zamora debe quedar <=78 por Marisol Peñalosa, got ${zamora.score}`);
    assert.equal(zamora.requiresHumanReview, true);
  });

  it('baseline regenerado reporta contadores reales de repetición, recaps y ortografía sin 40/40 Grado A', () => {
    const baseline = JSON.parse(
      readFileSync(resolve(REPO_ROOT, 'data/editorial-quality-baseline.json'), 'utf-8')
    ) as {
      articlesAnalyzed: number;
      gradeCounts: { A: number; B: number; C: number; D: number };
      humanReviewRatePct: number;
      repetitionFlagCount: number;
      staleRecapCount: number;
      entitySpellingFlagCount: number;
    };
    assert.ok(baseline.articlesAnalyzed >= 30);
    assert.ok(baseline.humanReviewRatePct > 0);
    assert.ok(baseline.gradeCounts.B + baseline.gradeCounts.C + baseline.gradeCounts.D > 0);
    assert.ok(baseline.repetitionFlagCount >= 1);
    assert.ok(baseline.staleRecapCount >= 1);
    assert.ok(baseline.entitySpellingFlagCount >= 1);
  });

  it('estado/index.astro muestra Juez Externo y 8 recorridos A-H sin innerHTML ni define:vars', () => {
    const src = readFileSync(resolve(REPO_ROOT, 'apps/web/src/pages/estado/index.astro'), 'utf-8');
    assert.equal(src.includes('innerHTML'), false);
    assert.equal(src.includes('define:vars'), false);
    assert.ok(src.includes('externalJudgeSummary'));
    assert.ok(src.includes('Juez Externo y 8 Recorridos de Aceptación (A–H)'));
    assert.ok(src.includes('cf-judge-eval'));
  });
});
