import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { isCuencaAzuayOrHighImpact } from '@cholofino/shared';
import { OFFICIAL_SOURCES } from '../config/sources.js';
import {
  clusterRawItems,
  computeClusterPriorityScore,
  isBreakingHighImpactCluster,
} from '../ingest/enricher.js';
import { normalizeWordPressGmtIso, type RawNewsItem } from '../ingest/rssIngestor.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../../..');

describe('Option B · Competitor Coverage, Freshness Ranking, Ecuador Filters & Daily Cap', () => {
  it('parses WordPress date_gmt without Z strictly as UTC instead of local Ecuador time', () => {
    assert.equal(
      normalizeWordPressGmtIso('2026-12-08T00:04:19', '2026-12-07T19:04:19'),
      '2026-12-08T00:04:19.000Z'
    );
  });

  it('captures high-impact Ecuador flooding, Registro Civil, TCE, and narcotrafficking while keeping hyperlocal fluff blocked', () => {
    assert.equal(
      isCuencaAzuayOrHighImpact({
        title: '35 ríos y esteros están desbordados en Ecuador',
        rawSummary: 'El reporte oficial advierte lluvias fuertes e inundaciones en varias provincias.',
        defaultZone: 'Ecuador',
        sourceType: 'verified-media',
      }).accepted,
      true
    );

    assert.equal(
      isCuencaAzuayOrHighImpact({
        title: 'Una agencia del Registro Civil tiene daños por las lluvias; ¿dónde hacer los trámites?',
        rawSummary: 'La entidad habilitó puntos alternos tras las precipitaciones en el país.',
        defaultZone: 'Ecuador',
        sourceType: 'verified-media',
      }).accepted,
      true
    );

    assert.equal(
      isCuencaAzuayOrHighImpact({
        title: 'Caso Caja Chica: Revolución Ciudadana seguirá suspendida hasta 2028, decidió el TCE',
        rawSummary: 'El Tribunal Contencioso Electoral emitió su resolución en última instancia.',
        defaultZone: 'Ecuador',
        sourceType: 'verified-media',
      }).accepted,
      true
    );

    assert.equal(
      isCuencaAzuayOrHighImpact({
        title: 'Operativo Apocalipsis: cae red de narcotráfico que contaminó contenedores',
        rawSummary: 'Megaoperativo en siete provincias bajo investigación de Fiscalía General.',
        defaultZone: 'Ecuador',
        sourceType: 'verified-media',
      }).accepted,
      // 25 dic 2026: Cholofino es de Cuenca y el Austro; un operativo en otras provincias ya no entra.
      false
    );

    assert.equal(
      isCuencaAzuayOrHighImpact({
        title: 'Desfile de la Confraternidad Norte en Quito',
        rawSummary: 'Comparsas en las fiestas de la capital.',
        defaultZone: 'Ecuador',
        sourceType: 'verified-media',
      }).accepted,
      false
    );

    assert.equal(
      isCuencaAzuayOrHighImpact({
        title: 'Prefectura de Manabí inaugura vía rural en Chone',
        rawSummary: 'Obra provincial en la zona rural.',
        defaultZone: 'Ecuador',
        sourceType: 'verified-media',
      }).accepted,
      false
    );

    assert.equal(
      isCuencaAzuayOrHighImpact({
        title: 'Convocatoria para Comisión Multisectorial para revisar tdr',
        rawSummary: 'Revisión interna de términos de referencia.',
        defaultZone: 'Cuenca',
        sourceType: 'official',
      }).accepted,
      false
    );
  });

  it('ranks a fresh (<6h) urgent Cuenca item ahead of a 30-hour-old Cuenca press release', () => {
    const now = Date.now();
    const stalePress: RawNewsItem = {
      sourceId: 'prefectura-azuay',
      sourceName: 'Prefectura del Azuay',
      sourceType: 'official',
      defaultCategory: 'politica',
      defaultZone: 'Cuenca',
      title: 'Prefectura de Azuay inaugura taller comunitario en Cuenca',
      link: 'https://www.azuay.gob.ec/taller-viejo',
      publishedAt: new Date(now - 30 * 3600_000).toISOString(),
      rawSummary: 'Evento protocolario realizado el día de ayer en Cuenca.',
      publisherLabel: 'Prefectura del Azuay',
    };

    const breakingCut: RawNewsItem = {
      sourceId: 'el-mercurio-cuenca-local',
      sourceName: 'Diario El Mercurio · Cuenca',
      sourceType: 'verified-media',
      defaultCategory: 'actualidad',
      defaultZone: 'Cuenca',
      title: 'Corte de agua en varios barrios de Cuenca por alta turbiedad en Sústag',
      link: 'https://elmercurio.com.ec/cuenca/agua-sustag',
      publishedAt: new Date(now - 2 * 3600_000).toISOString(),
      rawSummary: 'ETAPA reportó turbiedad elevada tras fuertes lluvias en la planta Sústag.',
      publisherLabel: 'El Mercurio',
    };

    const ranked = clusterRawItems([stalePress, breakingCut]);
    assert.equal(ranked[0].primary.link, breakingCut.link);

    const sameHourFluff: RawNewsItem = {
      sourceId: 'prefectura-azuay',
      sourceName: 'Prefectura del Azuay',
      sourceType: 'official',
      defaultCategory: 'politica',
      defaultZone: 'Cuenca',
      title: 'Prefectura del Azuay inaugura taller y feria artesanal en Cuenca',
      link: 'https://www.azuay.gob.ec/taller-feria-hoy',
      publishedAt: new Date(now - 30 * 60_000).toISOString(),
      rawSummary: 'Jornada de socialización para fomentar el turismo en Cuenca.',
      publisherLabel: 'Prefectura del Azuay',
    };
    const sameHourRobbery: RawNewsItem = {
      sourceId: 'extra-ecuador',
      sourceName: 'Diario Extra Ecuador',
      sourceType: 'verified-media',
      defaultCategory: 'actualidad',
      defaultZone: 'Cuenca',
      title: 'Policía ejecuta operativo tras presunto robo e intercepta vehículo en Cuenca',
      link: 'https://www.extra.ec/cuenca-operativo-robo-hoy',
      publishedAt: new Date(now - 45 * 60_000).toISOString(),
      rawSummary: 'Uniformados y agentes de la EMOV detuvieron la marcha del automotor en el centro de Cuenca.',
      publisherLabel: 'Extra',
    };
    const sameHourRanked = clusterRawItems([sameHourFluff, sameHourRobbery]);
    assert.equal(sameHourRanked[0].primary.link, sameHourRobbery.link);
    assert.ok(
      computeClusterPriorityScore(sameHourRanked[0], now) >
        computeClusterPriorityScore(sameHourRanked[1], now)
    );
    assert.equal(isBreakingHighImpactCluster(sameHourRanked[0], now), true);
    assert.equal(isBreakingHighImpactCluster(sameHourRanked[1], now), false);
  });

  it('includes the 6 verified new feeds plus Cuenca Sucesos Bing feed and sets unlimited 24/7 web cadence in worker-loop', () => {
    const byId = new Map(OFFICIAL_SOURCES.map((s) => [s.id, s]));

    assert.equal(byId.get('lavoz-tomebamba')?.active, true);
    assert.ok(byId.get('el-mercurio-cuenca')?.url.includes('per_page=15'));

    for (const id of [
      'el-mercurio-cuenca-local',
      'el-mercurio-sucesos',
      'extra-ecuador',
      'el-diario-ecuador',
      'bing-news-cuenca-servicios',
      'bing-news-ecuador-nacional',
      'bing-news-cuenca-sucesos',
    ]) {
      const src = byId.get(id);
      assert.ok(src, `Falta fuente ${id}`);
      assert.equal(src.active, true);
      assert.ok(src.url.startsWith('https://'));
      assert.ok(src.allowedHosts.length > 0);
    }

    const loopSrc = readFileSync(resolve(REPO_ROOT, 'scripts/worker-loop.sh'), 'utf-8');
    assert.ok(loopSrc.includes('MAX_DAILY_ARTICLES:-14'));
    assert.ok(loopSrc.includes('ENABLE_HOURLY_PACING'));
    assert.ok(loopSrc.includes('LAST_YT_SLOT'));
    assert.ok(loopSrc.includes('WEB_MAX_ARTICLES_PER_CYCLE:-2'));
    assert.ok(loopSrc.includes('--limit="$RUN_LIMIT"'));
  });
});
