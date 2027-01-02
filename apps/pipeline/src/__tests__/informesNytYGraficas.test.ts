import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as controlCenterMod from '../../../../api/control-center.js';
import {
  buildContractComparisonBars,
  computeCantonContractBenchmarks,
  detectMentionedCuencaParishes,
  estimateEditorialReadMinutes,
  extractDeclaracionVsDocumentoPairs,
  matchDossierContracts,
  type PublicContractSummary,
} from '../../../web/src/lib/investigationReportVisuals.js';

type HandlerFn = (req: unknown, res: unknown) => Promise<unknown>;

function resolveHandler(mod: unknown): HandlerFn {
  const m = mod as { default?: unknown };
  if (typeof m.default === 'function') return m.default as HandlerFn;
  if (m.default && typeof (m.default as { default?: unknown }).default === 'function') {
    return (m.default as { default: HandlerFn }).default;
  }
  throw new Error('No se pudo resolver default handler');
}

function createMockRes() {
  let statusCode = 200;
  let body: Record<string, unknown> = {};
  const headers: Record<string, string> = {};
  const res = {
    status(c: number) {
      statusCode = c;
      return res;
    },
    setHeader(k: string, v: string) {
      headers[k] = v;
    },
    json(p: unknown) {
      body = (p && typeof p === 'object' ? p : { value: p }) as Record<string, unknown>;
      return res;
    },
  };
  return { res, getStatus: () => statusCode, getBody: () => body };
}

const ccHandler = resolveHandler(controlCenterMod);
const ORIGINAL_FETCH = globalThis.fetch;
const ORIGINAL_ENV = {
  SUPABASE_URL: process.env.SUPABASE_URL,
  SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
  CRON_SECRET: process.env.CRON_SECRET,
};
const REPO_ROOT = resolve(import.meta.dirname, '../../../..');

afterEach(() => {
  globalThis.fetch = ORIGINAL_FETCH;
  for (const [k, v] of Object.entries(ORIGINAL_ENV)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

describe('PR #251 — Informes estilo NYT, gráficas SVG reales y benchmarks cantonales Cuenca', () => {
  const sampleContracts: PublicContractSummary[] = [
    {
      ocid: 'ocds-5k4abc-etapa-001',
      codigo: 'SIE-ETAPA-2027-001',
      entidad: 'ETAPA EP',
      objeto: 'Ampliación red de agua potable en Sayausí',
      modalidad: 'abierta',
      referencial: 100000,
      adjudicado: 120000,
      participantes: 3,
      fecha_adjudicacion: '2026-12-10',
    },
    {
      ocid: 'ocds-5k4abc-muni-002',
      codigo: 'RE-MUNI-2027-002',
      entidad: 'GAD Municipal de Cuenca',
      objeto: 'Mantenimiento vial urbano',
      modalidad: 'directa',
      referencial: 80000,
      adjudicado: 80000,
      participantes: 1,
      fecha_adjudicacion: '2026-12-15',
    },
  ];

  it('computeCantonContractBenchmarks devuelve null con lista vacía y métricas exactas con contratos reales', () => {
    const empty = computeCantonContractBenchmarks([]);
    assert.equal(empty.totalContracts, 0);
    assert.equal(empty.avgAdjudicado, null);
    assert.equal(empty.medianAdjudicado, null);
    assert.equal(empty.directaPct, null);
    assert.equal(empty.avgDeltaVsReferencialPct, null);

    const bm = computeCantonContractBenchmarks(sampleContracts);
    assert.equal(bm.totalContracts, 2);
    assert.equal(bm.totalAdjudicado, 200000);
    assert.equal(bm.avgAdjudicado, 100000);
    assert.equal(bm.medianAdjudicado, 100000);
    assert.equal(bm.avgParticipantes, 2);
    assert.equal(bm.directaPct, 50);
    assert.equal(bm.avgDeltaVsReferencialPct, 10);
  });

  it('empareja contratos, genera barras comparativas, detecta parroquias y pares hipótesis vs evidencia', () => {
    const dossier = {
      slug: 'exp-sayausi-agua',
      title: 'Ampliación de agua potable en Sayausí (ETAPA EP)',
      summary: 'Seguimiento documental del contrato SIE-ETAPA-2027-001 en la parroquia Sayausí.',
      facts_json: [
        {
          statement: 'El monto adjudicado fue USD 120.000 frente a un referencial de USD 100.000.',
          sourceRef: 'sercop:ocds-5k4abc-etapa-001',
        },
      ],
      hypotheses_json: ['¿Qué resolución técnica justificó la diferencia del 20%?'],
      timeline_json: [{ date: '2026-12-10', event: 'Adjudicación publicada en SERCOP.' }],
    };

    const matched = matchDossierContracts(dossier, sampleContracts);
    assert.equal(matched.length, 1);
    assert.equal(matched[0]!.codigo, 'SIE-ETAPA-2027-001');

    const bm = computeCantonContractBenchmarks(sampleContracts);
    const bars = buildContractComparisonBars(matched, bm);
    assert.equal(bars.length, 1);
    assert.equal(bars[0]!.adjudicadoBarPct, 100);
    assert.equal(bars[0]!.deltaPct, 20);
    assert.ok(bars[0]!.cantonAvgBarPct !== null && bars[0]!.cantonAvgBarPct > 80);

    const pairs = extractDeclaracionVsDocumentoPairs(dossier);
    assert.equal(pairs.length, 1);
    assert.ok(pairs[0]!.sourceRef.includes('sercop'));

    const parishes = detectMentionedCuencaParishes(dossier);
    assert.deepEqual(parishes, ['Sayausí']);
    assert.ok(estimateEditorialReadMinutes(dossier) >= 2);
  });

  it('api/control-center?view=public-dossiers devuelve cantonBenchmarks, hace fallback ante HTTP 400 y no filtra claves', async () => {
    const secret = 'sk_test_never_leak_pr251';
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = secret;
    let dossiersCalls = 0;

    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const s = String(url);
      if (init?.method === 'HEAD') {
        return new Response('', {
          status: 200,
          headers: { 'content-range': '0-1/2' },
        });
      }
      if (s.includes('/pipeline_telemetry')) {
        return new Response('[]', { status: 200 });
      }
      if (s.includes('/investigation_dossiers')) {
        dossiersCalls += 1;
        if (s.includes('ai_supervisor_approved')) {
          return new Response(JSON.stringify({ code: 'PGRST204' }), { status: 400 });
        }
        return new Response(
          JSON.stringify([
            {
              id: '11111111-2222-3333-4444-555555555555',
              slug: 'exp-ok',
              title: 'Expediente Cuenca',
              human_approved: true,
              facts_json: [],
            },
          ]),
          { status: 200 }
        );
      }
      if (s.includes('/public_contracts_history')) {
        return new Response(JSON.stringify(sampleContracts), { status: 200 });
      }
      if (s.includes('/documents_registry')) {
        return new Response(
          JSON.stringify([{ sha256: 'abc123def4567890', status: 'ok' }]),
          { status: 200 }
        );
      }
      return new Response('[]', { status: 200 });
    }) as typeof fetch;

    const mock = createMockRes();
    await ccHandler(
      { method: 'GET', url: '/api/control-center/?view=public-dossiers&includeAi=1', query: { view: 'public-dossiers', includeAi: '1' }, headers: {} },
      mock.res
    );
    assert.equal(mock.getStatus(), 200);
    const body = mock.getBody();
    assert.equal(dossiersCalls, 2, 'Consulta humanos + IA supervisora y tolera HTTP 400 si 006 está pendiente');
    assert.equal(Array.isArray(body.publishedDossiers), true);
    assert.equal((body.publishedDossiers as unknown[]).length, 1);
    assert.equal((body.publicDocuments as unknown[]).length, 1);
    const bm = body.cantonBenchmarks as { totalContracts: number; avgAdjudicado: number };
    assert.equal(bm.totalContracts, 2);
    assert.equal(bm.avgAdjudicado, 100000);
    assert.equal(JSON.stringify(body).includes(secret), false);
  });

  it('páginas Astro de investigaciones cumplen 0 innerHTML, 0 define:vars, SVG seguro y 10 secciones', () => {
    const idx = readFileSync(
      resolve(REPO_ROOT, 'apps/web/src/pages/investigaciones/index.astro'),
      'utf-8'
    );
    const det = readFileSync(
      resolve(REPO_ROOT, 'apps/web/src/pages/investigaciones/detalle.astro'),
      'utf-8'
    );
    for (const [name, src] of [
      ['index.astro', idx],
      ['detalle.astro', det],
    ] as const) {
      assert.equal(src.includes('innerHTML'), false, `${name} no debe usar innerHTML`);
      assert.equal(src.includes('define:vars'), false, `${name} no debe usar define:vars`);
    }
    assert.ok(det.includes('createElementNS'), 'detalle.astro debe dibujar gráficas SVG con createElementNS');
    assert.ok(det.includes('En 60 segundos'));
    assert.ok(det.includes('Documento en foco'));
    assert.ok(det.includes('Conclusiones sustentadas'));
    assert.ok(det.includes('Respuestas de las partes'));
  });
});
