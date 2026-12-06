import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import {
  evaluatePublicationPolicy,
  getEcuadorDateKey,
  isCrimeOrPoliceNews,
} from '@cholofino/shared';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../../..');

describe('T1 · Unified Editorial Crime Gate & Shared Daily Cap', () => {
  it('holds back Ecuador crime/police roots in title or summary across all H7 terms', () => {
    assert.equal(isCrimeOrPoliceNews('Policía aprehende a dos por robo en Cuenca', ''), true);

    const h7Samples = [
      ['Fiscalía solicita prisión preventiva para sospechoso', 'Audiencia en Azuay.'],
      ['Tribunal dicta sentencia condenatoria en Cuenca', 'Proceso penal concluido.'],
      ['Ciudadanos reportan asalto en parada de bus', 'Zona urbana de Cuenca.'],
      ['Investigación por femicidio avanza en la provincia', 'Diligencias fiscales.'],
      ['Sentenciado por delito de violación tras audiencia', 'Juzgado penal.'],
      ['Operativo decomisa arma de fuego en control vial', 'Control policial en Cuenca.'],
      ['Conductor detenido tras atropello en avenida', 'Tránsito investiga el hecho.'],
    ];

    for (const [title, summary] of h7Samples) {
      assert.equal(
        isCrimeOrPoliceNews(title, summary),
        true,
        `Debería detectar raíz sensible en: ${title}`
      );
    }

    // Root matching in summary even when headline is neutral
    assert.equal(
      isCrimeOrPoliceNews(
        'Operativo interinstitucional dejó novedades en el sur de Cuenca',
        'Agentes reportaron que dos personas fueron aprehendidas con arma blanca.'
      ),
      true
    );

    // Legitimate civic stories must remain allowed (including substrings like "farmacia")
    assert.equal(
      isCrimeOrPoliceNews(
        'ARCSA realiza controles en farmacias de Cuenca y la zona 6',
        'Verificaron permisos sanitarios y almacenamiento de medicamentos.'
      ),
      false
    );
  });

  it('rejects a 7th article on the same Ecuador day using shared published-index entries', () => {
    const fixedNow = new Date('2026-12-05T19:00:00.000Z');
    const todayEc = getEcuadorDateKey(fixedNow);

    const sixEntriesToday = Array.from({ length: 6 }, (_, idx) => ({
      slug: `${todayEc}-nota-${idx + 1}`,
      publishedAt: `${todayEc}T12:0${idx}:00.000-05:00`,
    }));

    const seventhRes = evaluatePublicationPolicy({
      title: 'ETAPA habilita nuevo reservorio de agua potable en el norte de Cuenca',
      summary: 'La obra beneficia a tres parroquias rurales.',
      indexEntries: sixEntriesToday,
      maxDailyArticles: 6,
      now: fixedNow,
    });

    assert.equal(seventhRes.allowed, false);
    assert.equal(seventhRes.reason, 'daily_limit_reached');
    assert.equal(seventhRes.publishedToday, 6);

    const allowedWithFive = evaluatePublicationPolicy({
      title: 'ETAPA habilita nuevo reservorio de agua potable en el norte de Cuenca',
      summary: 'La obra beneficia a tres parroquias rurales.',
      indexEntries: sixEntriesToday.slice(0, 5),
      maxDailyArticles: 6,
      now: fixedNow,
    });
    assert.equal(allowedWithFive.allowed, true);
    assert.equal(allowedWithFive.publishedToday, 5);
  });

  it('enforces the shared policy across all 6 publication entrypoints', () => {
    const entrypoints = [
      'apps/pipeline/src/run.ts',
      'apps/pipeline/src/runYoutube.ts',
      'apps/pipeline/src/runTopic.ts',
      'apps/pipeline/src/runReelUrl.ts',
      'apps/pipeline/src/publishCommunityPulse.ts',
      'api/cron-news.ts',
    ];

    for (const relPath of entrypoints) {
      const content = readFileSync(resolve(REPO_ROOT, relPath), 'utf-8');
      assert.ok(
        content.includes('enforcePipelinePublicationPolicy') ||
          content.includes('evaluatePublicationPolicy'),
        `Falta compuerta compartida en ${relPath}`
      );
    }
  });
});
