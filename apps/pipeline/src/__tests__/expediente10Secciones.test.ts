import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildStructuredInvestigationReport,
  StructuredInvestigationReportSchema,
  type InvestigationDossier,
} from '@cholofino/shared';
import {
  draftInstitutionalResponseRequest,
  prepareTenSectionInvestigationPackage,
} from '../editorial/investigationBuilder.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../../..');

const SAMPLE_DOSSIER: InvestigationDossier = {
  slug: 'adenda-etapa-sayausi-2027',
  title: 'Revisión de adenda en obra de agua potable en Sayausí',
  autonomyLevel: 'C',
  status: 'review_required',
  humanApproved: false,
  summary: 'Variación presupuestaria detectada en registros públicos SERCOP.',
  facts: [
    {
      statement: 'El contrato SIE-ETAPA-2026-101 varió de $100,000 a $125,000.',
      sourceRef: 'https://datosabiertos.compraspublicas.gob.ec/proceso/101',
    },
  ],
  hypotheses: ['¿Existió informe técnico justificativo previo a la adenda?'],
  timeline: [{ date: '2026-11-12', event: 'Publicación de adenda en SERCOP.' }],
};

describe('PR #248 · Expediente investigativo de 10 secciones y detalle público', () => {
  it('buildStructuredInvestigationReport completa las 10 secciones sin inventar respuestas institucionales', () => {
    const report = buildStructuredInvestigationReport(SAMPLE_DOSSIER);
    const parsed = StructuredInvestigationReportSchema.parse(report);

    assert.ok(parsed.centralQuestion.length >= 8);
    assert.ok(parsed.context.includes('SERCOP'));
    assert.equal(parsed.hypotheses.length, 1);
    assert.equal(parsed.sources.length, 1);
    assert.equal(parsed.documentaryEvidence.length, 1);
    assert.equal(parsed.timeline.length, 1);
    assert.deepEqual(parsed.contradictions, []);
    assert.equal(parsed.partyResponses[0]!.status, 'pending');
    assert.ok(parsed.partyResponses[0]!.summary.includes('Sin respuesta institucional'));
    assert.ok(parsed.pendingInfo.length >= 1);
    assert.ok(parsed.conclusions.includes('no se publican acusaciones'));
  });

  it('draftInstitutionalResponseRequest y prepareTenSectionInvestigationPackage redactan pedido LOTAIP no acusatorio', () => {
    const pkg = prepareTenSectionInvestigationPackage(SAMPLE_DOSSIER, {
      institution: 'ETAPA EP',
      deadlineDays: 3,
    });
    assert.equal(pkg.readyForHumanReview, true);
    assert.ok(pkg.missingCriticalFields.includes('partyResponses'));
    assert.ok(pkg.replyRequestDraft.includes('ETAPA EP'));
    assert.ok(pkg.replyRequestDraft.includes('LOTAIP'));
    assert.ok(pkg.replyRequestDraft.includes('SIE-ETAPA-2026-101'));
    assert.equal(/corrupt|estaf|robaron/i.test(pkg.replyRequestDraft), false);

    const direct = draftInstitutionalResponseRequest({
      institution: 'EMOV EP',
      topic: 'Señalización vial',
      centralQuestion: '¿Cuál es el cronograma vigente?',
      factsSummary: ['Contrato vigente desde noviembre 2026.'],
    });
    assert.ok(direct.includes('EMOV EP'));
    assert.ok(direct.includes('¿Cuál es el cronograma vigente?'));
  });

  it('investigaciones/detalle.astro renderiza las 10 secciones sin innerHTML ni define:vars', () => {
    const src = readFileSync(
      resolve(REPO_ROOT, 'apps/web/src/pages/investigaciones/detalle.astro'),
      'utf-8'
    );
    assert.equal(src.includes('innerHTML'), false);
    assert.equal(src.includes('define:vars'), false);
    for (const label of [
      'Pregunta central',
      'Contexto',
      'Hipótesis',
      'Fuentes',
      'Evidencias documentales',
      'Cronología',
      'Contradicciones',
      'Respuestas de las partes',
      'Información pendiente',
      'Conclusiones sustentadas',
    ]) {
      assert.ok(src.includes(label), `Falta sección "${label}" en detalle.astro`);
    }
    const indexSrc = readFileSync(
      resolve(REPO_ROOT, 'apps/web/src/pages/investigaciones/index.astro'),
      'utf-8'
    );
    assert.ok(indexSrc.includes('/investigaciones/detalle/?slug='));
  });
});
