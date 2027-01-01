import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { InvestigationDossierSchema } from '@cholofino/shared';
import { auditMonetizationInventory } from '../editorial/monetizationAudit.js';
import { auditPromisesTracker } from '../editorial/promisesTracker.js';
import { runAutonomousPulse } from '../runAutonomousPulse.js';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');

describe('PR #241 — Seguimiento de promesas y auditoría de sostenibilidad comercial', () => {
  it('auditPromisesTracker lee promesas.json real y genera expedientes Nivel C para plazos vencidos cruzados con SERCOP', () => {
    const realReport = auditPromisesTracker(REPO_ROOT, '2027-01-01');
    assert.ok(realReport.counts.total >= 1);

    const synthetic = auditPromisesTracker(REPO_ROOT, '2027-06-15', {
      upcomingWindowDays: 30,
      promesasOverride: {
        asumen: '2027-05-14',
        actualizado: '2027-05-15',
        autoridades: [
          {
            id: 'cuenca',
            nombre: 'Autoridad Prueba',
            cargo: 'Alcalde de Cuenca',
            lugar: 'Cuenca',
            provincia: 'Azuay',
            promesas: [
              {
                id: 'cuenca-agua-vencida',
                titulo: 'Ampliar red de agua potable y alcantarillado en Sayausí',
                detalle: 'Obra de saneamiento comprometida para agua potable en Sayausí.',
                plazo: 'Primer mes',
                fechaLimite: '2027-06-01',
                fuente: {
                  nombre: 'Diario Local',
                  url: 'https://example.com/promesa-1',
                  fecha: '2027-01-10',
                },
                estado: 'pendiente',
                pruebas: [],
              },
              {
                id: 'cuenca-proxima-30d',
                titulo: 'Presentar informe técnico de movilidad y tránsito urbano',
                detalle: 'Informe de tránsito programado dentro de 30 días.',
                plazo: 'Junio 2027',
                fechaLimite: '2027-06-30',
                fuente: {
                  nombre: 'Diario Local',
                  url: 'https://example.com/promesa-2',
                  fecha: '2027-01-12',
                },
                estado: 'en-marcha',
                pruebas: [
                  {
                    nombre: 'Boletín Oficial',
                    url: 'https://example.com/avance',
                    fecha: '2027-05-20',
                    queMuestra: 'Inicio de mesas técnicas documentadas.',
                  },
                ],
              },
            ],
          },
        ],
      },
      contratosOverride: {
        actualizado: '2027-06-01',
        desde: '2026-01-01',
        revisados: 1,
        contratos: [
          {
            ocid: 'ocds-5k4abc-cuenca-prom-001',
            codigo: 'SIE-ETAPA-2027-010',
            objeto: 'Ampliación de agua potable y alcantarillado en la parroquia Sayausí',
            entidad: 'ETAPA EP',
            canton: 'Cuenca',
            tipo: 'Subasta Inversa',
            modalidad: 'abierta',
            adjudicado: 250000,
            fechaAdjudicacion: '2027-03-01',
          },
        ],
      },
    });

    assert.equal(synthetic.counts.plazoVencido, 1);
    assert.equal(synthetic.upcomingWithinWindow.length, 1);
    assert.equal(synthetic.upcomingWithinWindow[0]!.daysRemaining, 15);
    assert.equal(synthetic.overdueDossiers.length, 1);

    const bundle = synthetic.overdueDossiers[0]!;
    assert.equal(InvestigationDossierSchema.safeParse(bundle.dossier).success, true);
    assert.equal(bundle.dossier.autonomyLevel, 'C');
    assert.equal(bundle.dossier.status, 'review_required');
    assert.equal(bundle.dossier.humanApproved, false);
    assert.ok(bundle.links.some((l) => l.targetType === 'promise' && l.targetRef === 'cuenca-agua-vencida'));
    assert.ok(bundle.links.some((l) => l.targetType === 'contract' && l.targetRef === 'ocds-5k4abc-cuenca-prom-001'));

    const text = JSON.stringify(bundle.dossier).toLowerCase();
    for (const forbidden of ['incumplió', 'mentira', 'estafa', 'corrupción']) {
      assert.equal(text.includes(forbidden), false);
    }
  });

  it('auditMonetizationInventory separa slots house/externos/disponibles y nunca inventa webPageviews', () => {
    const report = auditMonetizationInventory(REPO_ROOT);
    assert.equal(report.slots.length, 4);
    assert.ok(report.availableSlots.includes('popup'));
    assert.equal(report.verifiedReach.webPageviews, null);
    assert.ok(report.verifiedReach.articlesLast30d >= 0);
    assert.ok(report.verifiedReach.reelsAnalyzed >= 0);
  });

  it('runAutonomousPulse incluye reporte de promises', async () => {
    const tmp = mkdtempSync(resolve(tmpdir(), 'cholofino-pr241-'));
    try {
      const res = await runAutonomousPulse({
        repoRoot: tmp,
        dryRun: true,
        skipSeed: true,
        skipInvestigar: true,
        todayEc: '2027-01-01',
      });
      assert.equal(res.ok, true);
      assert.ok(res.promises);
      assert.equal(typeof res.promises.total, 'number');
      assert.equal(typeof res.promises.overdue, 'number');
      assert.equal(typeof res.promises.upcoming30d, 'number');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
