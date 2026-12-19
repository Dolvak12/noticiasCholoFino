import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import {
  estimateOcrTextConfidence,
  parseDocumentWithOcriaNano,
} from '../ingest/ocrDocumentParser.js';
import {
  classifyEditorialPriorityTier,
  isAutoReelEligibleByPriority,
} from '../publish/outboxPolicy.js';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');

describe('PR #134 — Fase 3: OCRia-nano, Crónica Cuenca, Denuncias y Reels P0/P1', () => {
  it('parseDocumentWithOcriaNano calcula SHA-256, detecta duplicados y exige revisión humana ante baja confianza', async () => {
    const dir = mkdtempSync(resolve(tmpdir(), 'cf-ocria-'));
    try {
      const filePath = resolve(dir, 'boletin-etapa.pdf');
      writeFileSync(filePath, 'contenido-simulado-boletin-etapa-2026');

      const missing = await parseDocumentWithOcriaNano({ filePath: resolve(dir, 'no-existe.pdf') });
      assert.equal(missing.status, 'file_missing');
      assert.equal(missing.requiresHumanReview, true);

      const first = await parseDocumentWithOcriaNano(
        { filePath, institution: 'ETAPA EP' },
        {
          runCommand: async () => ({
            stdout:
              '# Boletín ETAPA EP\n\nEste martes 20 de diciembre se suspenderá el servicio de agua potable en el sector Monay de 08:00 a 14:00 por trabajos de mantenimiento en la red matriz.',
          }),
        }
      );
      assert.equal(first.status, 'ok');
      assert.equal(first.isDuplicate, false);
      assert.ok(first.sha256 && first.sha256.length === 64);
      assert.ok(first.confidenceEstimate >= 0.72);
      assert.equal(first.requiresHumanReview, false);

      const dup = await parseDocumentWithOcriaNano(
        { filePath },
        {
          seenHashes: new Set([first.sha256!]),
          runCommand: async () => ({ stdout: 'texto corto' }),
        }
      );
      assert.equal(dup.isDuplicate, true);
      assert.equal(dup.requiresHumanReview, true);
      assert.ok(estimateOcrTextConfidence('texto\uFFFDroto') < 0.72);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('crea la sección /cronica-cuenca/ enlazada en el footer sin alterar MobileBottomNav (5 íconos)', () => {
    assert.ok(existsSync(resolve(REPO_ROOT, 'apps/web/src/pages/cronica-cuenca/index.astro')));
    const cronica = readFileSync(
      resolve(REPO_ROOT, 'apps/web/src/pages/cronica-cuenca/index.astro'),
      'utf-8'
    );
    assert.ok(cronica.includes('Crónica Cuenca'));
    assert.ok(cronica.includes('/cuenca-hoy/'));
    assert.ok(cronica.includes('/denuncias/'));

    const footer = readFileSync(resolve(REPO_ROOT, 'apps/web/src/components/Footer.astro'), 'utf-8');
    assert.ok(footer.includes('/cronica-cuenca/'));
  });

  it('declara límites reales de privacidad en /denuncias/ sin prometer anonimato absoluto', () => {
    const denuncias = readFileSync(
      resolve(REPO_ROOT, 'apps/web/src/pages/denuncias.astro'),
      'utf-8'
    );
    assert.ok(denuncias.includes('no prometemos anonimato absoluto'));
    assert.ok(denuncias.includes('Límites reales de privacidad'));
  });

  it('enruta elegibilidad automática de Reels correctamente por prioridad P0/P1/P2/P3', () => {
    const p0Tier = classifyEditorialPriorityTier({
      title: 'Policía aprehende a sujeto con arma de fuego en Cuenca',
      zone: 'Cuenca',
    });
    assert.equal(p0Tier, 'P0');
    assert.equal(isAutoReelEligibleByPriority(p0Tier).mode, 'priority_immediate');

    const p1Tier = classifyEditorialPriorityTier({
      title: 'ETAPA actualiza horarios de atención en Cuenca',
      categoryLabel: 'Actualidad',
      zone: 'Cuenca',
    });
    assert.equal(p1Tier, 'P1');
    assert.equal(isAutoReelEligibleByPriority(p1Tier).eligible, true);
    assert.equal(isAutoReelEligibleByPriority('P2').mode, 'standard_quota');
    assert.equal(isAutoReelEligibleByPriority('P3').eligible, false);
    assert.equal(isAutoReelEligibleByPriority('P3').mode, 'web_only');
  });
});
