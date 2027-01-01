import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import {
  CUENCA_TERRITORIES,
  detectContractChanges,
  extractCivicEntitiesFromContract,
  locateCuencaTerritory,
  type Contrato,
} from '@cholofino/shared';
import {
  fetchLatestContractsFromDb,
  linkDossierItems,
  resetIntelligenceDbWarningsForTest,
  upsertCivicEntities,
} from '../store/intelligenceDb.js';
import { buildIntelligenceSeedSummary } from '../syncIntelligenceSeed.js';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');

const BASE_CONTRACT: Contrato = {
  ocid: 'ocds-5wno2w-SIE-ETAPA-2026-01-312203',
  codigo: 'SIE-ETAPA-2026-01',
  objeto: 'Mantenimiento de red de agua potable en la parroquia Sayausí de Cuenca',
  entidad: 'ETAPA EP',
  canton: 'Cuenca',
  tipo: 'Subasta Inversa Electrónica',
  modalidad: 'abierta',
  referencial: 100000,
  adjudicado: 95000,
  fechaAdjudicacion: '2026-04-16',
  proveedor: 'Empresa Ejemplo S.A.',
  participantes: 4,
  firmado: '2026-05-01',
  terminaPlazo: '2026-12-31',
};

describe('Observatorio Cuenca v2 · Territorio, cambios SERCOP, semilla y mapa Leaflet', () => {
  it('CUENCA_TERRITORIES cubre las 21 parroquias rurales dentro de la geocerca SQL de Cuenca', () => {
    const rurales = CUENCA_TERRITORIES.filter((t) => t.kind === 'parroquia_rural');
    assert.equal(rurales.length, 21);
    for (const t of CUENCA_TERRITORIES) {
      assert.ok(t.lat >= -3.12 && t.lat <= -2.68, `lat fuera de geocerca en ${t.id}: ${t.lat}`);
      assert.ok(t.lng >= -79.42 && t.lng <= -78.75, `lng fuera de geocerca en ${t.id}: ${t.lng}`);
    }
  });

  it('locateCuencaTerritory ubica parroquias/sectores y cae a centro-canton-cuenca para compras generales', () => {
    assert.equal(locateCuencaTerritory('Obra vial en Sayausí').id, 'sayausi');
    assert.equal(locateCuencaTerritory('Puente en la parroquia Molleturo').id, 'molleturo');
    assert.equal(locateCuencaTerritory('Rehabilitación en Baños').id, 'banos');
    assert.equal(locateCuencaTerritory('Limpieza en Feria Libre').id, 'feria-libre');
    const general = locateCuencaTerritory('Arrendamiento de equipos informáticos para oficinas');
    assert.equal(general.id, 'centro-canton-cuenca');
    assert.equal(general.cantonal, true);
  });

  it('extractCivicEntitiesFromContract protege personas naturales cuando no hay proveedor', () => {
    const withSupplier = extractCivicEntitiesFromContract(BASE_CONTRACT);
    assert.deepEqual(
      withSupplier.map((e) => e.entityType).sort(),
      ['institution', 'parish_or_sector', 'supplier_org']
    );

    const withoutSupplier = extractCivicEntitiesFromContract({ ...BASE_CONTRACT, proveedor: undefined });
    assert.deepEqual(
      withoutSupplier.map((e) => e.entityType).sort(),
      ['institution', 'parish_or_sector']
    );
  });

  it('detectContractChanges detecta adendas/variaciones sin ruido y clasifica Nivel C vs B', () => {
    assert.deepEqual(detectContractChanges([BASE_CONTRACT], [{ ...BASE_CONTRACT }]), []);

    const nuevo: Contrato = {
      ...BASE_CONTRACT,
      ocid: 'ocds-5wno2w-NUEVO-2027-01',
      codigo: 'NUEVO-2027-01',
    };
    const modHigh: Contrato = {
      ...BASE_CONTRACT,
      adjudicado: 120000, // +26.3% -> Nivel C
      terminaPlazo: '2027-06-30', // deadline_extended -> Nivel B
      proveedor: 'Otra Empresa S.A.', // supplier_changed -> Nivel C
    };
    const alerts = detectContractChanges([BASE_CONTRACT], [modHigh, nuevo]);
    assert.equal(alerts.some((a) => a.changeType === 'new_contract' && a.suggestedAutonomyLevel === 'B'), true);
    assert.equal(alerts.some((a) => a.changeType === 'amount_increase' && a.suggestedAutonomyLevel === 'C'), true);
    assert.equal(alerts.some((a) => a.changeType === 'deadline_extended' && a.suggestedAutonomyLevel === 'B'), true);
    assert.equal(alerts.some((a) => a.changeType === 'supplier_changed' && a.suggestedAutonomyLevel === 'C'), true);

    const modLow = detectContractChanges([BASE_CONTRACT], [{ ...BASE_CONTRACT, adjudicado: 100000 }]); // +5.26% -> B
    assert.equal(modLow.length, 1);
    assert.equal(modLow[0]?.suggestedAutonomyLevel, 'B');
  });

  it('buildIntelligenceSeedSummary procesa datos reales de contratos.json y video-insights.json', () => {
    const summary = buildIntelligenceSeedSummary(REPO_ROOT);
    assert.equal(summary.contractsCount, 40);
    assert.ok(summary.entitiesCount >= 10);
    assert.ok(summary.territoriesCovered >= 1);
    assert.ok(summary.reelsCount >= 30);
    assert.ok(summary.reelsSnapshotDate !== null);
  });

  it('upsertCivicEntities, linkDossierItems y fetchLatestContractsFromDb funcionan fail-open con Bearer', async () => {
    const origFetch = globalThis.fetch;
    const prevUrl = process.env.SUPABASE_URL;
    const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const seenUrls: string[] = [];
    resetIntelligenceDbWarningsForTest();

    try {
      process.env.SUPABASE_URL = 'https://example.supabase.co';
      process.env.SUPABASE_SERVICE_ROLE_KEY = 'sr_obs_secret_999';

      globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        seenUrls.push(url);
        if (init?.method === 'GET') {
          return new Response(
            JSON.stringify([
              {
                ocid: BASE_CONTRACT.ocid,
                codigo: BASE_CONTRACT.codigo,
                objeto: BASE_CONTRACT.objeto,
                entidad: BASE_CONTRACT.entidad,
                canton: 'Cuenca',
                tipo: BASE_CONTRACT.tipo,
                modalidad: BASE_CONTRACT.modalidad,
                referencial: 100000,
                adjudicado: 95000,
                fecha_adjudicacion: '2026-04-16',
                proveedor: 'Empresa Ejemplo S.A.',
                participantes: 4,
                firmado: '2026-05-01',
                termina_plazo: '2026-12-31',
              },
            ]),
            { status: 200 }
          );
        }
        return new Response('', { status: 201 });
      }) as typeof fetch;

      const entRes = await upsertCivicEntities([
        ...extractCivicEntitiesFromContract(BASE_CONTRACT),
        ...extractCivicEntitiesFromContract(BASE_CONTRACT), // duplicado intencional
      ]);
      assert.equal(entRes.ok, true);
      assert.equal(entRes.count, 3);

      const linkRes = await linkDossierItems('00000000-0000-0000-0000-000000000001', [
        { targetType: 'contract', targetRef: BASE_CONTRACT.ocid, relation: 'evidence' },
      ]);
      assert.equal(linkRes.ok, true);

      const fetched = await fetchLatestContractsFromDb(50);
      assert.equal(fetched.length, 1);
      assert.equal(fetched[0]?.codigo, BASE_CONTRACT.codigo);
      assert.equal(seenUrls.some((u) => u.includes('sr_obs_secret_999')), false);

      globalThis.fetch = (async () => {
        throw new TypeError('offline');
      }) as typeof fetch;
      assert.deepEqual(await fetchLatestContractsFromDb(50), []);
    } finally {
      globalThis.fetch = origFetch;
      if (prevUrl === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = prevUrl;
      if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
      resetIntelligenceDbWarningsForTest();
    }
  });

  it('ContratosMapObservatorio.astro y contratos/index.astro evitan XSS y usan Leaflet + filtros', () => {
    const mapSrc = readFileSync(
      resolve(REPO_ROOT, 'apps/web/src/components/ContratosMapObservatorio.astro'),
      'utf-8'
    );
    const pageSrc = readFileSync(
      resolve(REPO_ROOT, 'apps/web/src/pages/contratos/index.astro'),
      'utf-8'
    );
    for (const src of [mapSrc, pageSrc]) {
      assert.equal(src.includes('define:vars'), false);
      assert.equal(src.includes('set:html'), false);
      assert.equal(src.includes('innerHTML'), false);
    }
    assert.ok(mapSrc.includes("import L from 'leaflet';"));
    assert.ok(mapSrc.includes('tile.openstreetmap.org'));
    assert.ok(pageSrc.includes('ContratosMapObservatorio'));
    assert.ok(pageSrc.includes('cf-filter-territorio'));
  });
});
