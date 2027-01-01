import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import {
  canPublishDossierAutonomously,
  computeContractSnapshotHash,
} from '@cholofino/shared';
import * as controlCenterMod from '../../../../api/control-center.js';
import {
  recordContractSnapshots,
  recordDocumentRegistryEntry,
  recordReelPerformanceBatch,
  resetIntelligenceDbWarningsForTest,
  upsertInvestigationDossier,
} from '../store/intelligenceDb.js';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');

function mockRes() {
  const headers: Record<string, string> = {};
  let statusCode = 0;
  let body: unknown = null;
  const res = {
    status(code: number) {
      statusCode = code;
      return res;
    },
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value;
    },
    json(payload: unknown) {
      body = payload;
    },
  };
  return { res, get: () => ({ statusCode, headers, body }) };
}

function resolveHandler(): (req: { method?: string; url?: string; query?: Record<string, string | string[] | undefined>; headers: Record<string, string | string[] | undefined> }, res: ReturnType<typeof mockRes>['res']) => Promise<unknown> {
  const raw = controlCenterMod as unknown as {
    default?: ((req: unknown, res: unknown) => Promise<unknown>) | { default?: (req: unknown, res: unknown) => Promise<unknown> };
  };
  const fn = typeof raw.default === 'function' ? raw.default : raw.default?.default;
  if (typeof fn !== 'function') throw new Error('No se encontró export default en api/control-center.ts');
  return fn as ReturnType<typeof resolveHandler>;
}

const controlCenterHandler = resolveHandler();

describe('Cholofino 2027 · Núcleo compartido Supabase + Control Center en vivo', () => {
  it('migración 005 define las 7 tablas con RLS fail-closed y constraint duro Nivel C', () => {
    const sql = readFileSync(
      resolve(REPO_ROOT, 'supabase/migrations/005_cholofino_intelligence_core.sql'),
      'utf-8'
    );
    const tablas = [
      'civic_entities',
      'public_contracts_history',
      'documents_registry',
      'investigation_dossiers',
      'dossier_links',
      'pipeline_telemetry',
      'reel_performance_history',
    ];
    for (const tabla of tablas) {
      assert.ok(sql.includes(`CREATE TABLE IF NOT EXISTS public.${tabla}`), `Falta tabla ${tabla}`);
      assert.ok(
        sql.includes(`ALTER TABLE public.${tabla} ENABLE ROW LEVEL SECURITY;`),
        `Falta RLS en ${tabla}`
      );
      assert.ok(
        sql.includes(`REVOKE ALL ON public.${tabla} FROM PUBLIC, anon, authenticated;`),
        `Falta REVOKE en ${tabla}`
      );
      assert.ok(
        sql.includes(`GRANT ALL ON public.${tabla} TO service_role;`),
        `Falta GRANT service_role en ${tabla}`
      );
    }
    assert.ok(sql.includes('CONSTRAINT dossier_nivel_c_requires_human'));
    assert.match(sql, /autonomy_level = 'C' AND status = 'published' AND human_approved = false/);
  });

  it('compuerta canPublishDossierAutonomously y computeContractSnapshotHash son deterministas', () => {
    const baseContract = {
      ocid: 'ocds-5wno2w-SIE-ETAPA-2026-01-312203',
      codigo: 'SIE-ETAPA-2026-01',
      objeto: 'Arrendamiento de equipos informáticos para ETAPA EP',
      entidad: 'ETAPA EP',
      canton: 'Cuenca' as const,
      tipo: 'Subasta Inversa Electrónica',
      modalidad: 'abierta' as const,
      referencial: 100000,
      adjudicado: 95000,
      fechaAdjudicacion: '2026-04-16',
      proveedor: 'Repycom C. LTDA',
      participantes: 5,
    };
    const h1 = computeContractSnapshotHash(baseContract);
    const h2 = computeContractSnapshotHash({ ...baseContract });
    const hChanged = computeContractSnapshotHash({ ...baseContract, adjudicado: 120000 });
    assert.equal(h1, h2);
    assert.notEqual(h1, hChanged);

    assert.deepEqual(
      canPublishDossierAutonomously({
        autonomyLevel: 'C',
        humanApproved: false,
        facts: [{ statement: 'Contrato adjudicado por $95,000', sourceRef: 'ocds-1' }],
        hypotheses: [],
      }),
      { allowed: false, reason: 'nivel_c_requires_human_approval' }
    );
    assert.deepEqual(
      canPublishDossierAutonomously({
        autonomyLevel: 'B',
        humanApproved: false,
        facts: [{ statement: 'Contrato adjudicado por $95,000', sourceRef: 'ocds-1' }],
        hypotheses: ['Posible ampliación de plazo pendiente de acta'],
      }),
      { allowed: false, reason: 'nivel_b_open_hypotheses_need_review' }
    );
    assert.deepEqual(
      canPublishDossierAutonomously({
        autonomyLevel: 'A',
        humanApproved: false,
        facts: [],
        hypotheses: [],
      }),
      { allowed: false, reason: 'no_verified_facts' }
    );
    assert.deepEqual(
      canPublishDossierAutonomously({
        autonomyLevel: 'C',
        humanApproved: true,
        facts: [{ statement: 'Contrato adjudicado por $95,000', sourceRef: 'ocds-1' }],
        hypotheses: ['Nota revisada por editor'],
      }),
      { allowed: true, reason: 'ok' }
    );
  });

  it('intelligenceDb es fail-open, no envía markdownText crudo y bloquea Nivel C antes de tocar red', async () => {
    const origFetch = globalThis.fetch;
    const origWarn = console.warn;
    const prevUrl = process.env.SUPABASE_URL;
    const prevPubUrl = process.env.PUBLIC_SUPABASE_URL;
    const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const warnings: string[] = [];
    const calls: Array<{ url: string; body: string }> = [];

    console.warn = (...args: unknown[]) => warnings.push(args.join(' '));
    resetIntelligenceDbWarningsForTest();

    try {
      delete process.env.SUPABASE_URL;
      delete process.env.PUBLIC_SUPABASE_URL;
      delete process.env.SUPABASE_SERVICE_ROLE_KEY;

      const skip1 = await recordReelPerformanceBatch([], '2027-01-01');
      assert.equal(skip1.ok, true);
      const skip2 = await recordContractSnapshots([
        {
          ocid: 'ocds-5wno2w-TEST-2026-01',
          codigo: 'TEST-2026-01',
          objeto: 'Servicio de mantenimiento en Cuenca',
          entidad: 'ETAPA EP',
          canton: 'Cuenca',
          tipo: 'Licitación',
          modalidad: 'abierta',
          adjudicado: 50000,
          fechaAdjudicacion: '2026-05-01',
        },
      ]);
      const skip3 = await recordContractSnapshots([
        {
          ocid: 'ocds-5wno2w-TEST-2026-02',
          codigo: 'TEST-2026-02',
          objeto: 'Servicio de limpieza en Cuenca',
          entidad: 'EMAC EP',
          canton: 'Cuenca',
          tipo: 'Licitación',
          modalidad: 'directa',
          adjudicado: 12000,
          fechaAdjudicacion: '2026-05-02',
        },
      ]);
      assert.equal(skip2.skipped, true);
      assert.equal(skip3.skipped, true);
      assert.equal(warnings.length, 1, 'Debe advertir una sola vez por proceso si faltan credenciales');

      process.env.SUPABASE_URL = 'https://example.supabase.co';
      process.env.SUPABASE_SERVICE_ROLE_KEY = 'secret_service_role_never_leak';
      globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        calls.push({ url: String(input), body: String(init?.body || '') });
        return new Response('', { status: 201 });
      }) as typeof fetch;

      // Bloqueo duro Nivel C ANTES de hacer fetch
      const blocked = await upsertInvestigationDossier({
        slug: 'caso-nivel-c-sin-aprobar',
        title: 'Seguimiento de contrato municipal pendiente de contraste',
        autonomyLevel: 'C',
        status: 'published',
        humanApproved: false,
        facts: [{ statement: 'El monto adjudicado fue de $100,000', sourceRef: 'ocds-5wno2w-TEST-1' }],
        hypotheses: [],
        timeline: [],
      });
      assert.equal(blocked.ok, false);
      assert.equal(blocked.reason, 'nivel_c_requires_human_approval');
      assert.equal(calls.length, 0, 'No debe llamar a Supabase cuando Nivel C no está aprobado');

      // OCRia nunca debe enviar markdownText crudo
      const ocrRes = await recordDocumentRegistryEntry({
        engine: 'liteparse-ocria-nano',
        modelId: 'llamaindex/OCRia-nano',
        status: 'ok',
        sha256: 'abc123def4567890abcd',
        isDuplicate: false,
        markdownText: 'TEXTO PRIVADO QUE NO DEBE ENVIARSE A SUPABASE',
        confidenceEstimate: 0.88,
        requiresHumanReview: true,
        warnings: [],
        metadata: { filePath: '/tmp/doc.pdf', institution: 'ETAPA EP' },
      });
      assert.equal(ocrRes.ok, true);
      assert.equal(calls.length, 1);
      assert.equal(calls[0]!.body.includes('TEXTO PRIVADO'), false);
      assert.equal(calls[0]!.body.includes('secret_service_role_never_leak'), false);

      // Fail-open ante error de red
      globalThis.fetch = (async () => {
        throw new TypeError('network down');
      }) as typeof fetch;
      const failOpen = await recordContractSnapshots([
        {
          ocid: 'ocds-5wno2w-TEST-2026-03',
          codigo: 'TEST-2026-03',
          objeto: 'Obra vial en parroquia Sayausí Cuenca',
          entidad: 'Municipio de Cuenca',
          canton: 'Cuenca',
          tipo: 'Licitación',
          modalidad: 'abierta',
          adjudicado: 75000,
          fechaAdjudicacion: '2026-06-01',
        },
      ]);
      assert.equal(failOpen.ok, false);
    } finally {
      globalThis.fetch = origFetch;
      console.warn = origWarn;
      if (prevUrl === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = prevUrl;
      if (prevPubUrl === undefined) delete process.env.PUBLIC_SUPABASE_URL;
      else process.env.PUBLIC_SUPABASE_URL = prevPubUrl;
      if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
      resetIntelligenceDbWarningsForTest();
    }
  });

  it('api/control-center.ts protege POST, soporta migración 005 pendiente y filtra datos públicos vs autorizados', async () => {
    const origFetch = globalThis.fetch;
    const prevUrl = process.env.SUPABASE_URL;
    const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const prevSecret = process.env.CRON_SECRET;

    try {
      process.env.SUPABASE_URL = 'https://example.supabase.co';
      process.env.SUPABASE_SERVICE_ROLE_KEY = 'sr_test_secret_xyz';
      process.env.CRON_SECRET = 'cron_test_secret_123';

      // POST rechazado con 405
      const m405 = mockRes();
      await controlCenterHandler({ method: 'POST', headers: {} }, m405.res);
      assert.equal(m405.get().statusCode, 405);

      // Caso 1: migración 005 aún pendiente (404) pero citizen_reports responde 200
      globalThis.fetch = (async (input: string | URL | Request) => {
        const url = String(input);
        if (url.includes('citizen_reports')) {
          return new Response('', { status: 200, headers: { 'content-range': '0-0/4' } });
        }
        return new Response('', { status: 404 });
      }) as typeof fetch;

      const mPend = mockRes();
      await controlCenterHandler({ method: 'GET', headers: {} }, mPend.res);
      const pendBody = mPend.get().body as Record<string, unknown>;
      assert.equal(mPend.get().statusCode, 200);
      assert.equal(pendBody.supabaseStatus, 'migration_005_pending');
      assert.equal(pendBody.schema005Ready, false);
      assert.equal((pendBody.counts as Record<string, unknown>).approvedCitizenReports, 4);
      assert.equal('recentTelemetry' in pendBody, false);
      assert.equal(JSON.stringify(pendBody).includes('sr_test_secret_xyz'), false);
      assert.match(mPend.get().headers['cache-control'] || '', /s-maxage=120/);

      // Caso 2: autorizado con Bearer CRON_SECRET y tablas 005 activas
      globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (init?.method === 'HEAD') {
          return new Response('', { status: 200, headers: { 'content-range': '0-0/7' } });
        }
        if (url.includes('pipeline_telemetry')) {
          return new Response(
            JSON.stringify([{ service: 'sercop', stage: 'sync_contratos', status: 'ok', duration_ms: 120, created_at: '2027-01-01T12:00:00Z' }]),
            { status: 200 }
          );
        }
        if (url.includes('reel_performance_history')) {
          return new Response(
            JSON.stringify([{ reel_id: 'r1', slug: 's1', plays: 300, avg_watch_sec: 4.5, retention_3s_pct: 98, retention_10s_pct: 32, completion_pct: 20, snapshot_date: '2027-01-01' }]),
            { status: 200 }
          );
        }
        return new Response('[]', { status: 200 });
      }) as typeof fetch;

      const mAuth = mockRes();
      await controlCenterHandler(
        { method: 'GET', headers: { authorization: 'Bearer cron_test_secret_123' } },
        mAuth.res
      );
      const authBody = mAuth.get().body as Record<string, unknown>;
      assert.equal(mAuth.get().statusCode, 200);
      assert.equal(authBody.supabaseStatus, 'ok');
      assert.equal(authBody.schema005Ready, true);
      assert.equal(mAuth.get().headers['cache-control'], 'no-store');
      assert.equal((authBody.recentTelemetry as unknown[]).length, 1);
      assert.equal((authBody.recentReels as unknown[]).length, 1);
      assert.equal(JSON.stringify(authBody).includes('sr_test_secret_xyz'), false);
    } finally {
      globalThis.fetch = origFetch;
      if (prevUrl === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = prevUrl;
      if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
      if (prevSecret === undefined) delete process.env.CRON_SECRET;
      else process.env.CRON_SECRET = prevSecret;
    }
  });

  it('estado/index.astro agrega pulso en vivo sin define:vars ni innerHTML', () => {
    const src = readFileSync(resolve(REPO_ROOT, 'apps/web/src/pages/estado/index.astro'), 'utf-8');
    assert.ok(src.includes('noindex={true}'));
    assert.equal(src.includes('define:vars'), false);
    assert.equal(src.includes('innerHTML'), false);
    assert.ok(src.includes('/api/control-center/'));
    assert.ok(src.includes('textContent'));
  });

  it('api/control-center.ts?view=public-dossiers devuelve solo expedientes publicados con aprobación humana', async () => {
    const origFetch = globalThis.fetch;
    const prevUrl = process.env.SUPABASE_URL;
    const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const dossierUrls: string[] = [];

    try {
      process.env.SUPABASE_URL = 'https://example.supabase.co';
      process.env.SUPABASE_SERVICE_ROLE_KEY = 'sr_test_secret_pub';

      globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (init?.method === 'HEAD') {
          return new Response('', { status: 200, headers: { 'content-range': '0-0/3' } });
        }
        if (url.includes('investigation_dossiers')) {
          dossierUrls.push(url);
          return new Response(
            JSON.stringify([
              {
                id: 'aaaa-bbbb',
                slug: 'caso-agua',
                title: 'Revisión de red de agua',
                summary: 'Resumen aprobado.',
                facts_json: [{ statement: 'Hecho 1' }],
                timeline_json: [],
                human_approved_at: '2027-01-01T12:00:00Z',
                updated_at: '2027-01-01T12:00:00Z',
              },
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response('[]', { status: 200 });
      }) as typeof fetch;

      const mNormal = mockRes();
      await controlCenterHandler({ method: 'GET', headers: {} }, mNormal.res);
      const normalBody = mNormal.get().body as Record<string, unknown>;
      assert.equal('publishedDossiers' in normalBody, false);
      assert.equal(dossierUrls.length, 0);

      const mPub = mockRes();
      await controlCenterHandler(
        {
          method: 'GET',
          url: '/api/control-center/?view=public-dossiers',
          headers: {},
        },
        mPub.res
      );
      const body = mPub.get().body as Record<string, unknown>;
      assert.equal(mPub.get().statusCode, 200);
      assert.equal((body.publishedDossiers as unknown[]).length, 1);
      assert.equal(dossierUrls.length, 1);
      assert.ok(dossierUrls[0]!.includes('status=eq.published'));
      assert.ok(dossierUrls[0]!.includes('human_approved=eq.true'));
      assert.equal(JSON.stringify(body).includes('sr_test_secret_pub'), false);

      const invSrc = readFileSync(
        resolve(REPO_ROOT, 'apps/web/src/pages/investigaciones/index.astro'),
        'utf-8'
      );
      assert.equal(invSrc.includes('define:vars'), false);
      assert.equal(invSrc.includes('innerHTML'), false);
      assert.ok(invSrc.includes('/api/control-center/?view=public-dossiers'));
      assert.ok(invSrc.includes('textContent'));
    } finally {
      globalThis.fetch = origFetch;
      if (prevUrl === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = prevUrl;
      if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
    }
  });
});
