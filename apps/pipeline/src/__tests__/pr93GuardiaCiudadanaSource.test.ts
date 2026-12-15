import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { NewsSourceSchema } from '@cholofino/shared';
import { OFFICIAL_SOURCES } from '../config/sources.js';
import { evaluateFreshnessIso } from '../ingest/freshnessGuard.js';
import {
  CUENCA_BREAKING_DOMAINS,
  CUENCA_DISCOVERY_DOMAINS,
  CUENCA_RESEARCH_DOMAINS,
  inferSourceNameFromUrl,
} from '../ingest/tavilyClient.js';

describe('PR #93 · Fuente oficial y radar Guardia Ciudadana de Cuenca (CACM-C)', () => {
  it('incluye guardia-ciudadana-cuenca y radar-guardia-ciudadana-cuenca activos y válidos en OFFICIAL_SOURCES', () => {
    const official = OFFICIAL_SOURCES.find((s) => s.id === 'guardia-ciudadana-cuenca');
    assert.ok(official, 'Falta guardia-ciudadana-cuenca en OFFICIAL_SOURCES');
    assert.equal(official.active, true);
    assert.equal(official.sourceType, 'official');
    assert.equal(official.trustLevel, 5);
    assert.equal(official.url, 'https://www.guardiaciudadanacuenca.gob.ec/rss.xml');
    assert.equal(NewsSourceSchema.safeParse(official).success, true);

    const radar = OFFICIAL_SOURCES.find((s) => s.id === 'radar-guardia-ciudadana-cuenca');
    assert.ok(radar, 'Falta radar-guardia-ciudadana-cuenca en OFFICIAL_SOURCES');
    assert.equal(radar.active, true);
    assert.ok(radar.requiredRegex && radar.requiredRegex.includes('guardia ciudadana'));
    assert.equal(NewsSourceSchema.safeParse(radar).success, true);
  });

  it('incluye guardiaciudadanacuenca.gob.ec en dominios de investigación, última hora y descubrimiento', () => {
    assert.ok(CUENCA_RESEARCH_DOMAINS.includes('guardiaciudadanacuenca.gob.ec'));
    assert.ok(CUENCA_BREAKING_DOMAINS.includes('guardiaciudadanacuenca.gob.ec'));
    assert.ok(CUENCA_DISCOVERY_DOMAINS.includes('guardiaciudadanacuenca.gob.ec'));
    assert.equal(
      inferSourceNameFromUrl('https://www.guardiaciudadanacuenca.gob.ec/?q=content/operativo'),
      'Guardia Ciudadana de Cuenca (CACM-C)'
    );
  });

  it('bloquea fechas futuras corruptas del RSS institucional (p. ej. 2027) mediante evaluateFreshnessIso', () => {
    const res = evaluateFreshnessIso('2027-07-30T05:00:00.000Z', {
      nowMs: Date.parse('2026-12-15T04:00:00Z'),
    });
    assert.equal(res.fresh, false);
    assert.equal(res.reason, 'future-date');
  });
});
