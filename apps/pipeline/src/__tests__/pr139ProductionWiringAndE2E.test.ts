import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { evaluateEditorialQuality } from '../editorial/qualityBenchmark.js';
import {
  classifyEditorialPriorityTier,
  isAutoReelEligibleByPriority,
} from '../publish/outboxPolicy.js';
import {
  loadCuencaBrollManifest,
  selectCuencaLocalBrollClips,
  summarizeCuencaBrollCoverage,
} from '../media/cuencaBrollBank.js';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');

describe('PR #139 — Cableado real en producción, SHA-256 B-roll y prueba E2E P0/P1', () => {
  it('run.ts, videoGenerator.ts y generateDigestVideo.ts invocan realmente QA, prioridad y guard anti-sintético', () => {
    const runSrc = readFileSync(resolve(REPO_ROOT, 'apps/pipeline/src/run.ts'), 'utf-8');
    assert.ok(runSrc.includes('evaluateEditorialQuality('));
    assert.ok(runSrc.includes('classifyEditorialPriorityTier('));
    assert.ok(runSrc.includes('isAutoReelEligibleByPriority('));

    const videoSrc = readFileSync(
      resolve(REPO_ROOT, 'apps/pipeline/src/media/videoGenerator.ts'),
      'utf-8'
    );
    const guardMatches = videoSrc.match(/disallowSyntheticForEvidence:\s*strictNoFaces/g) || [];
    assert.ok(guardMatches.length >= 2, 'videoGenerator debe bloquear sintético en ambas rutas');

    const digestSrc = readFileSync(
      resolve(REPO_ROOT, 'apps/pipeline/src/generateDigestVideo.ts'),
      'utf-8'
    );
    // El resumen se cuenta con dibujos: no toma clips, así que ninguna escena generada puede pasar por real.
    assert.equal(digestSrc.includes('selectCuencaLocalBrollClips'), false);
  });

  it('prueba E2E simulada P0/P1 encadena priorización → elegibilidad Reel → QA editorial', () => {
    const p0Story = {
      title: 'Cuenca: Policía aprehende a adolescente con arma de fuego en operativo en El Centro',
      summary:
        'Un reporte preliminar de la Policía Nacional detalla la aprehensión de un adolescente de 17 años en Cuenca tras una persecución.',
      keyPoints: [
        'Procedimiento ejecutado por Policía Nacional en el Centro Histórico de Cuenca.',
        'La identidad del menor permanece reservada conforme a la ley.',
      ],
      bodyParagraphs: [
        'La Policía Nacional informó que este sábado aprehendió a un adolescente de 17 años presuntamente vinculado al porte de un arma de fuego en el centro de Cuenca.',
        'Según el reporte preliminar, el operativo se inició en las inmediaciones del Parque Calderón y concluyó dos cuadras después sin personas heridas.',
        'El menor fue trasladado a órdenes de la autoridad competente para el procedimiento legal respectivo, manteniendo la presunción de inocencia y la reserva de su identidad.',
        'Las autoridades recomiendan reportar cualquier emergencia al ECU 911 y evitar difundir rumores no confirmados.',
      ],
      sections: [
        {
          heading: 'Los hechos preliminares',
          paragraphs: [
            'La entidad policial precisó que los indicios recabados quedaron bajo cadena de custodia mientras avanza la investigación.',
          ],
        },
        {
          heading: 'Recomendaciones ciudadanas',
          paragraphs: [
            'En caso de presenciar situaciones de riesgo, comuníquese de inmediato al 911.',
          ],
        },
      ],
      factBox: [
        { label: 'Zona / Sector', value: 'Centro Histórico, Cuenca' },
        { label: 'Entidad', value: 'Policía Nacional' },
        { label: 'Estado', value: 'Reporte preliminar' },
      ],
      citizenImpact: 'Evite circular por perímetros acordonados y utilice la línea 911 ante emergencias.',
      locationQuery: 'Parque Calderón, Cuenca',
      category: 'actualidad',
      zone: 'Cuenca',
      sources: [{ name: 'Policía Nacional' }],
    };

    const tier = classifyEditorialPriorityTier({
      title: p0Story.title,
      categoryLabel: 'Actualidad',
      zone: 'Cuenca',
      isBreaking: true,
    });
    assert.equal(tier, 'P0');
    assert.equal(isAutoReelEligibleByPriority(tier).mode, 'priority_immediate');

    const qa = evaluateEditorialQuality(p0Story);
    assert.ok(qa.score >= 80, `score P0 esperado >=80, obtenido ${qa.score}`);
    assert.equal(qa.safetyFlags.length, 0);
  });

  it('el manifiesto real tiene 27+ clips con 100% SHA-256 y bloquea los 4 clips ilustrativos IA en incidentes', async () => {
    const manifest = loadCuencaBrollManifest(REPO_ROOT);
    const cov = summarizeCuencaBrollCoverage(manifest);
    assert.ok(cov.total >= 27, `total esperado >=27, obtenido ${cov.total}`);
    assert.equal(cov.missingSha256Count, 0, 'Todos los clips deben tener hash SHA-256 verificado');
    assert.ok(cov.syntheticCount >= 4, `syntheticCount esperado >=4, obtenido ${cov.syntheticCount}`);
    assert.ok(cov.dayCount >= 7, `dayCount esperado >=7, obtenido ${cov.dayCount}`);

    const illustrativeHits = await selectCuencaLocalBrollClips({
      title: 'Operación de buses urbanos y movilidad en Avenida Solano de Cuenca',
      zone: 'Cuenca',
      slug: 'movilidad-solano-test',
      repoRoot: REPO_ROOT,
      strictRelevance: true,
      preferDaytime: true,
      disallowSyntheticForEvidence: false,
    });
    assert.ok(
      illustrativeHits.some((c) => c.id === 'cuenca-synth-av-solano-bus-day'),
      'Debe recuperar el B-roll diurno ilustrativo de Av. Solano en notas de movilidad'
    );

    const incidentHits = await selectCuencaLocalBrollClips({
      title: 'Operativo policial por arma de fuego en Avenida Solano de Cuenca',
      zone: 'Cuenca',
      slug: 'incidente-solano-test',
      repoRoot: REPO_ROOT,
      strictRelevance: true,
      preferDaytime: true,
      disallowSyntheticForEvidence: true,
    });
    assert.equal(
      incidentHits.some((c) => c.id.startsWith('cuenca-synth-')),
      false,
      'PROHIBIDO usar B-roll sintético como evidencia en incidentes de seguridad'
    );
  });

  it('pipelineStatus.ts expone KPIs en vivo de broll, videoInsights e imageAi para /estado/', () => {
    const statusSrc = readFileSync(
      resolve(REPO_ROOT, 'apps/web/src/lib/pipelineStatus.ts'),
      'utf-8'
    );
    assert.ok(statusSrc.includes('broll: {'));
    assert.ok(statusSrc.includes('videoInsights:'));
    assert.ok(statusSrc.includes('imageAi:'));
  });
});
