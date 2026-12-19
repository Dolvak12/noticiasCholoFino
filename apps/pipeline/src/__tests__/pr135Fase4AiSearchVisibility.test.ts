import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');

describe('PR #135 — Fase 4: Visibilidad en motores de IA y Schema.org', () => {
  it('BaseLayout declara NewsMediaOrganization completo con políticas editoriales y de feedback', () => {
    const base = readFileSync(
      resolve(REPO_ROOT, 'apps/web/src/layouts/BaseLayout.astro'),
      'utf-8'
    );
    assert.ok(base.includes("'@type': 'NewsMediaOrganization'"));
    assert.ok(base.includes('publishingPrinciples:'));
    assert.ok(base.includes('ethicsPolicy:'));
    assert.ok(base.includes('correctionsPolicy:'));
    assert.ok(base.includes('actionableFeedbackPolicy:'));
    assert.ok(base.includes('masthead:'));
    assert.ok(base.includes('areaServed:'));
  });

  it('llms.txt y llms-full.txt incluyen Crónica Cuenca, Denuncias, Cuenca Hoy y Sobre', () => {
    const llms = readFileSync(resolve(REPO_ROOT, 'apps/web/src/pages/llms.txt.ts'), 'utf-8');
    const llmsFull = readFileSync(
      resolve(REPO_ROOT, 'apps/web/src/pages/llms-full.txt.ts'),
      'utf-8'
    );
    for (const content of [llms, llmsFull]) {
      assert.ok(content.includes('/cuenca-hoy/'));
      assert.ok(content.includes('/cronica-cuenca/'));
      assert.ok(content.includes('/denuncias/'));
      assert.ok(content.includes('/sobre/'));
    }
  });

  it('docs/ai-visibility-benchmark.md distingue mención, identificación, citación y recomendación', () => {
    const docPath = resolve(REPO_ROOT, 'docs/ai-visibility-benchmark.md');
    assert.ok(existsSync(docPath));
    const doc = readFileSync(docPath, 'utf-8');
    assert.ok(doc.includes('Mención'));
    assert.ok(doc.includes('Identificación'));
    assert.ok(doc.includes('Citación con enlace'));
    assert.ok(doc.includes('Recomendación'));
    assert.ok(doc.includes('ChatGPT') && doc.includes('Gemini') && doc.includes('DeepSeek'));
  });
});
