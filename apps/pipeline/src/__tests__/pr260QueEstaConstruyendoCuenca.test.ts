import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import {
  buildCivicProjectsCatalog,
  CivicProjectSchema,
  deriveContractProjectStage,
  isPhysicalCivicWorkContract,
  leerContratos,
  leerPromesas,
  type Contrato,
} from '@cholofino/shared';
import {
  resetIntelligenceDbWarningsForTest,
  upsertCivicProjects,
} from '../store/intelligenceDb.js';
import * as controlCenterMod from '../../../../api/control-center.js';

function resolveControlCenterHandler(): (
  req: {
    method?: string;
    url?: string;
    query?: Record<string, string | string[] | undefined>;
    headers: Record<string, string | string[] | undefined>;
  },
  res: ReturnType<typeof makeMockRes>['res']
) => Promise<unknown> {
  const raw = controlCenterMod as unknown as {
    default?:
      | ((req: unknown, res: unknown) => Promise<unknown>)
      | { default?: (req: unknown, res: unknown) => Promise<unknown> };
  };
  const fn = typeof raw.default === 'function' ? raw.default : raw.default?.default;
  if (typeof fn !== 'function') {
    throw new Error('No se encontró export default en api/control-center.ts');
  }
  return fn as ReturnType<typeof resolveControlCenterHandler>;
}

const controlCenterHandler = resolveControlCenterHandler();

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');

function makeContract(overrides: Partial<Contrato> = {}): Contrato {
  return {
    ocid: 'ocds-5wno2w-LICO-TEST-2026-01-123',
    codigo: 'LICO-TEST-2026-01',
    objeto: 'Ampliación del sistema de alcantarillado en la parroquia Sinincay, cantón Cuenca',
    entidad: 'ETAPA EP',
    canton: 'Cuenca',
    tipo: 'Licitación',
    modalidad: 'abierta',
    adjudicado: 250000,
    fechaAdjudicacion: '2026-06-01',
    ...overrides,
  };
}

function makeMockRes() {
  const headers: Record<string, string> = {};
  let statusCode = 200;
  let body: Record<string, unknown> = {};
  const res = {
    status(code: number) {
      statusCode = code;
      return res;
    },
    setHeader(name: string, value: string) {
      headers[name] = value;
    },
    json(payload: unknown) {
      body = payload as Record<string, unknown>;
    },
  };
  return { res, getStatus: () => statusCode, getBody: () => body, getHeaders: () => headers };
}

describe('PR #260 — ¿Qué está construyendo Cuenca? (clasificador, 6 etapas, SQL 007 y fail-open)', () => {
  it('incluye obras civiles reales y excluye TI, IAAS, pasajes, seguros y suministros', () => {
    const reales = JSON.parse(
      readFileSync(resolve(REPO_ROOT, 'apps/web/src/content/contratos.json'), 'utf-8')
    );
    const parsed = leerContratos(reales);
    assert.ok(parsed.datos, 'contratos.json debe ser válido');
    const byCode = new Map(parsed.datos.contratos.map((c) => [c.codigo, c]));

    for (const yes of [
      'LICO-ETAPA-2026-39',
      'RE-CEP-GADPS-2026-002',
      'RE-CEP-GADGPA-2026-001',
      'LICO-UC-2026-003',
    ]) {
      const c = byCode.get(yes);
      assert.ok(c, `falta contrato de prueba ${yes}`);
      assert.equal(isPhysicalCivicWorkContract(c), true, `${yes} debe clasificarse como obra física`);
    }

    for (const no of [
      'SIE-ETAPA-2026-01',
      'RE-CEP-UC-2026-001',
      'LICS-UC-2026-001',
      'LICSG-UC-2026-003',
    ]) {
      const c = byCode.get(no);
      assert.ok(c, `falta contrato de prueba ${no}`);
      assert.equal(isPhysicalCivicWorkContract(c), false, `${no} NO debe clasificarse como obra física`);
    }
  });

  it('aplica la máquina de 6 etapas sin marcar "terminado" automáticamente al vencer el plazo', () => {
    assert.equal(deriveContractProjectStage({}, '2027-01-02'), 'contratado');
    assert.equal(
      deriveContractProjectStage({ firmado: '2026-08-01', terminaPlazo: '2027-06-01' }, '2027-01-02'),
      'en_ejecucion'
    );
    assert.equal(
      deriveContractProjectStage({ firmado: '2026-03-01', terminaPlazo: '2026-12-01' }, '2027-01-02'),
      'plazo_vencido_sin_acta'
    );
    assert.equal(
      deriveContractProjectStage({ firmado: '2026-03-01', terminaPlazo: '2026-12-01' }, '2027-01-02', true),
      'terminado'
    );
  });

  it('construye catálogo válido desde contratos.json y promesas.json reales dentro de geocerca de Cuenca', () => {
    const contratos = leerContratos(
      JSON.parse(readFileSync(resolve(REPO_ROOT, 'apps/web/src/content/contratos.json'), 'utf-8'))
    ).datos;
    const promesas = leerPromesas(
      JSON.parse(readFileSync(resolve(REPO_ROOT, 'apps/web/src/content/promesas.json'), 'utf-8'))
    ).datos;

    const catalog = buildCivicProjectsCatalog({
      contratos,
      promesas,
      todayEc: '2027-01-02',
    });

    assert.ok(catalog.contractedCount >= 10, `esperaba >=10 obras contratadas, obtuvo ${catalog.contractedCount}`);
    assert.ok(catalog.announcedCount >= 2, `esperaba >=2 anuncios físicos, obtuvo ${catalog.announcedCount}`);
    assert.equal(catalog.verifiedCompletedCount, 0, 'ningún contrato debe marcarse terminado sin acta');

    // Ningún contrato de TI/seguros/pasajes colado
    const codes = new Set(catalog.projects.map((p) => p.codigo).filter(Boolean));
    assert.equal(codes.has('SIE-ETAPA-2026-01'), false);
    assert.equal(codes.has('RE-CEP-UC-2026-001'), false);
    assert.equal(codes.has('LICS-UC-2026-001'), false);
    assert.equal(codes.has('LICSG-UC-2026-003'), false);

    for (const p of catalog.projects) {
      assert.equal(CivicProjectSchema.safeParse(p).success, true, `proyecto inválido: ${p.slug}`);
      assert.ok(p.lat >= -3.12 && p.lat <= -2.68, `lat fuera de Cuenca: ${p.slug}`);
      assert.ok(p.lng >= -79.42 && p.lng <= -78.75, `lng fuera de Cuenca: ${p.slug}`);
    }
  });

  it('migración 007_civic_projects.sql incluye RLS estricta, REVOKE/GRANT, geocerca, 6 etapas y dossier_links project', () => {
    const sql = readFileSync(
      resolve(REPO_ROOT, 'supabase/migrations/007_civic_projects.sql'),
      'utf-8'
    );
    assert.ok(sql.includes('CREATE TABLE IF NOT EXISTS public.civic_projects'));
    assert.ok(sql.includes('CREATE TABLE IF NOT EXISTS public.civic_project_milestones'));
    assert.ok(sql.includes('ENABLE ROW LEVEL SECURITY'));
    assert.ok(sql.includes('REVOKE ALL ON public.civic_projects FROM PUBLIC, anon, authenticated'));
    assert.ok(sql.includes('GRANT ALL ON public.civic_projects TO service_role'));
    assert.ok(sql.includes('lat BETWEEN -3.12 AND -2.68'));
    assert.ok(sql.includes('lng BETWEEN -79.42 AND -78.75'));
    for (const st of ['anunciado', 'en_permisos', 'contratado', 'en_ejecucion', 'plazo_vencido_sin_acta', 'terminado']) {
      assert.ok(sql.includes(`'${st}'`), `falta etapa ${st} en SQL 007`);
    }
    assert.ok(sql.includes("'project'"));
  });

  it('upsertCivicProjects opera fail-open sin variables y ante HTTP 404 (schema_007_not_applied)', async () => {
    const prevUrl = process.env.SUPABASE_URL;
    const prevPub = process.env.PUBLIC_SUPABASE_URL;
    const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const prevFetch = globalThis.fetch;

    try {
      resetIntelligenceDbWarningsForTest();
      delete process.env.SUPABASE_URL;
      delete process.env.PUBLIC_SUPABASE_URL;
      delete process.env.SUPABASE_SERVICE_ROLE_KEY;

      const sampleCatalog = buildCivicProjectsCatalog({
        contratos: {
          actualizado: '2027-01-02',
          desde: '2026-01-01',
          revisados: 1,
          contratos: [makeContract()],
        },
        promesas: null,
        todayEc: '2027-01-02',
      });

      const missingEnvRes = await upsertCivicProjects(sampleCatalog.projects);
      assert.equal(missingEnvRes.ok, false);
      assert.equal(missingEnvRes.skipped, true);
      assert.equal(missingEnvRes.reason, 'supabase_env_missing');

      process.env.SUPABASE_URL = 'https://example.supabase.co';
      process.env.SUPABASE_SERVICE_ROLE_KEY = 'fake-service-role-key-for-unit-test';
      resetIntelligenceDbWarningsForTest();
      globalThis.fetch = async () => new Response('Not Found', { status: 404 });

      const notAppliedRes = await upsertCivicProjects(sampleCatalog.projects);
      assert.equal(notAppliedRes.ok, false);
      assert.equal(notAppliedRes.skipped, true);
      assert.equal(notAppliedRes.reason, 'schema_007_not_applied');
    } finally {
      globalThis.fetch = prevFetch;
      if (prevUrl === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = prevUrl;
      if (prevPub === undefined) delete process.env.PUBLIC_SUPABASE_URL;
      else process.env.PUBLIC_SUPABASE_URL = prevPub;
      if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
    }
  });

  it('api/control-center.ts soporta ?view=public-obras con HTTP 404 y 200 sin romper nada', async () => {
    const prevUrl = process.env.SUPABASE_URL;
    const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const prevFetch = globalThis.fetch;

    try {
      process.env.SUPABASE_URL = 'https://example.supabase.co';
      process.env.SUPABASE_SERVICE_ROLE_KEY = 'fake-service-role-key-for-unit-test';

      // Caso 404: migración 007 aún no aplicada
      globalThis.fetch = async (input) => {
        const url = String(input);
        if (url.includes('/civic_projects')) {
          return new Response('Not Found', { status: 404 });
        }
        return new Response('[]', {
          status: 200,
          headers: { 'content-range': '0-0/0' },
        });
      };
      const mock404 = makeMockRes();
      await controlCenterHandler(
        { method: 'GET', url: '/api/control-center/?view=public-obras', query: { view: 'public-obras' }, headers: {} },
        mock404.res
      );
      assert.equal(mock404.getStatus(), 200);
      assert.equal(mock404.getBody().schema007Ready, false);
      assert.deepEqual(mock404.getBody().publicObras, []);

      // Caso 200: tabla poblada
      globalThis.fetch = async (input) => {
        const url = String(input);
        if (url.includes('/civic_projects')) {
          return new Response(
            JSON.stringify([{ slug: 'obra-lico-etapa-2026-39', title: 'Alcantarillado sector Molle', stage: 'contratado' }]),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        return new Response('[]', {
          status: 200,
          headers: { 'content-range': '0-0/0' },
        });
      };
      const mock200 = makeMockRes();
      await controlCenterHandler(
        { method: 'GET', url: '/api/control-center/?view=public-obras', query: { view: 'public-obras' }, headers: {} },
        mock200.res
      );
      assert.equal(mock200.getStatus(), 200);
      assert.equal(mock200.getBody().schema007Ready, true);
      assert.equal(Array.isArray(mock200.getBody().publicObras), true);
      assert.equal((mock200.getBody().publicObras as unknown[]).length, 1);
    } finally {
      globalThis.fetch = prevFetch;
      if (prevUrl === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = prevUrl;
      if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
    }
  });

  it('ObrasCuencaMap.astro y obras/index.astro cumplen seguridad (0 innerHTML, 0 define:vars) y api/ mantiene 9 archivos', () => {
    const mapComp = readFileSync(
      resolve(REPO_ROOT, 'apps/web/src/components/ObrasCuencaMap.astro'),
      'utf-8'
    );
    const page = readFileSync(
      resolve(REPO_ROOT, 'apps/web/src/pages/obras/index.astro'),
      'utf-8'
    );
    const jsonRoute = readFileSync(
      resolve(REPO_ROOT, 'apps/web/src/pages/obras/datos.json.ts'),
      'utf-8'
    );

    assert.equal(mapComp.includes('innerHTML'), false);
    assert.equal(mapComp.includes('define:vars'), false);
    assert.equal(page.includes('innerHTML'), false);
    assert.equal(page.includes('define:vars'), false);
    assert.ok(jsonRoute.includes('buildCivicProjectsCatalog'));

    const apiFiles = readdirSync(resolve(REPO_ROOT, 'api')).filter((f) => f.endsWith('.ts'));
    assert.equal(apiFiles.length, 9);
  });
});
