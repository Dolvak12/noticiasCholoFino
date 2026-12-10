import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import {
  CRIME_OR_POLICE_SENSITIVE_RE,
  evaluatePublicationPolicy,
  getEcuadorDateKey,
  isCrimeOrPoliceNews,
} from '@cholofino/shared';
import * as cronNewsMod from '../../../../api/cron-news.js';

interface CronNewsExports {
  CRIME_OR_POLICE_SENSITIVE_RE: RegExp;
  isCrimeOrPoliceNews: typeof isCrimeOrPoliceNews;
  evaluatePublicationPolicy: typeof evaluatePublicationPolicy;
}

const rawCronMod = cronNewsMod as unknown as CronNewsExports & { default?: CronNewsExports };
const cronExports: CronNewsExports =
  typeof rawCronMod.evaluatePublicationPolicy === 'function'
    ? rawCronMod
    : (rawCronMod.default as CronNewsExports);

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

    assert.deepEqual(
      evaluatePublicationPolicy({
        title: 'ETAPA habilita nuevo reservorio continuo',
        summary: 'Publicación continua sin tope web.',
        indexEntries: sixEntriesToday,
        maxDailyArticles: 0,
        now: fixedNow,
      }),
      cronExports.evaluatePublicationPolicy({
        title: 'ETAPA habilita nuevo reservorio continuo',
        summary: 'Publicación continua sin tope web.',
        indexEntries: sixEntriesToday,
        maxDailyArticles: 0,
        now: fixedNow,
      })
    );
    assert.equal(
      evaluatePublicationPolicy({
        title: 'ETAPA habilita nuevo reservorio continuo',
        summary: 'Publicación continua sin tope web.',
        indexEntries: sixEntriesToday,
        maxDailyArticles: 0,
        now: fixedNow,
      }).allowed,
      true
    );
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

  it('keeps api/cron-news.ts policy in strict parity with @cholofino/shared and avoids cross-workspace imports in api/', () => {
    assert.equal(cronExports.CRIME_OR_POLICE_SENSITIVE_RE.source, CRIME_OR_POLICE_SENSITIVE_RE.source);
    assert.equal(cronExports.CRIME_OR_POLICE_SENSITIVE_RE.flags, CRIME_OR_POLICE_SENSITIVE_RE.flags);

    const fixedNow = new Date('2026-12-05T19:00:00.000Z');
    const todayEc = getEcuadorDateKey(fixedNow);
    const sixEntries = Array.from({ length: 6 }, (_, idx) => ({
      slug: `${todayEc}-nota-${idx + 1}`,
      publishedAt: `${todayEc}T12:0${idx}:00.000-05:00`,
    }));

    assert.deepEqual(
      cronExports.evaluatePublicationPolicy({
        title: 'Policía aprehende a dos por robo en Cuenca',
        summary: 'Operativo nocturno.',
        indexEntries: [],
        now: fixedNow,
      }),
      evaluatePublicationPolicy({
        title: 'Policía aprehende a dos por robo en Cuenca',
        summary: 'Operativo nocturno.',
        indexEntries: [],
        now: fixedNow,
      })
    );

    assert.deepEqual(
      cronExports.evaluatePublicationPolicy({
        title: 'ETAPA habilita reservorio',
        summary: 'Obra en Cuenca.',
        indexEntries: sixEntries,
        maxDailyArticles: 6,
        now: fixedNow,
      }),
      evaluatePublicationPolicy({
        title: 'ETAPA habilita reservorio',
        summary: 'Obra en Cuenca.',
        indexEntries: sixEntries,
        maxDailyArticles: 6,
        now: fixedNow,
      })
    );

    assert.equal(
      cronExports.isCrimeOrPoliceNews(
        'ARCSA realiza controles en farmacias de Cuenca',
        'Permisos sanitarios al día.'
      ),
      false
    );

    const apiDir = resolve(REPO_ROOT, 'api');
    for (const file of readdirSync(apiDir)) {
      if (!file.endsWith('.ts')) continue;
      const src = readFileSync(resolve(apiDir, file), 'utf-8');
      assert.equal(
        src.includes('../packages/'),
        false,
        `api/${file} no debe importar ../packages/ (rompe @vercel/node con FUNCTION_INVOCATION_FAILED 500)`
      );
    }
  });
});
