import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { isCuencaAzuayOrHighImpact } from '@cholofino/shared';
import { OFFICIAL_SOURCES } from '../config/sources.js';
import { clusterRawItems } from '../ingest/enricher.js';
import { normalizeWordPressGmtIso, type RawNewsItem } from '../ingest/rssIngestor.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../../..');

describe('Option B · Competitor Coverage, Freshness Ranking, Ecuador Filters & 14/day Cap', () => {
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
      true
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
  });

  it('includes the 6 verified new feeds, upgrades El Mercurio per_page=15, deactivates frozen La Voz, and configures Option B worker loop', () => {
    const byId = new Map(OFFICIAL_SOURCES.map((s) => [s.id, s]));

    assert.equal(byId.get('lavoz-tomebamba')?.active, false);
    assert.ok(byId.get('el-mercurio-cuenca')?.url.includes('per_page=15'));

    for (const id of [
      'el-mercurio-cuenca-local',
      'el-mercurio-sucesos',
      'extra-ecuador',
      'el-diario-ecuador',
      'bing-news-cuenca-servicios',
      'bing-news-ecuador-nacional',
    ]) {
      const src = byId.get(id);
      assert.ok(src, `Falta fuente ${id}`);
      assert.equal(src.active, true);
      assert.ok(src.url.startsWith('https://'));
      assert.ok(src.allowedHosts.length > 0);
    }

    const loopSrc = readFileSync(resolve(REPO_ROOT, 'scripts/worker-loop.sh'), 'utf-8');
    assert.ok(loopSrc.includes('MAX_DAILY_ARTICLES:-14'));
    assert.ok(loopSrc.includes('LAST_YT_SLOT'));
    assert.ok(loopSrc.includes('RUN_LIMIT=2'));
    assert.ok(loopSrc.includes('--limit="$RUN_LIMIT"'));
  });
});
