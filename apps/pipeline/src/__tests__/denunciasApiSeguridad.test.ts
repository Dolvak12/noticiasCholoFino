import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

// Pruebas de comportamiento de /api/denuncias con Supabase simulado (no se llama a ningún servicio real)
import * as denunciasApi from '../../../../api/denuncias.js';

// El módulo de Vercel puede llegar como ESM o envuelto como CommonJS según el cargador
const apiModule = denunciasApi as unknown as { default: any };
const handler: (req: any, res: any) => Promise<void> =
  typeof apiModule.default === 'function' ? apiModule.default : apiModule.default.default;

const USER_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_ID = '22222222-2222-4222-8222-222222222222';
const REPORT_ID = '33333333-3333-4333-8333-333333333333';

type Call = { url: string; method: string; body?: string };
let calls: Call[] = [];
let reportAuthor = OTHER_ID;
let insertStatus = 201;
const realFetch = globalThis.fetch;

function mockRes() {
  const out: { status: number; body: any } = { status: 0, body: null };
  const res = {
    setHeader: () => {},
    status(code: number) {
      out.status = code;
      return res;
    },
    json(body: unknown) {
      out.body = body;
    },
  };
  return { res, out };
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

beforeEach(() => {
  calls = [];
  reportAuthor = OTHER_ID;
  insertStatus = 201;
  process.env.SUPABASE_URL = 'https://demo.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key-de-prueba';
  delete process.env.TELEGRAM_BOT_TOKEN;
  globalThis.fetch = (async (input: any, init: any = {}) => {
    const url = String(input);
    const method = (init.method || 'GET').toUpperCase();
    calls.push({ url, method, body: init.body });
    if (url.includes('/auth/v1/user')) return jsonResponse({ id: USER_ID, email: 'vecino@cuenca.ec' });
    if (url.includes('/rest/v1/citizen_profiles')) return jsonResponse([{ is_banned: false, daily_limit: 3 }]);
    if (url.includes('/rest/v1/citizen_reports?id=eq.')) {
      return jsonResponse([{ id: REPORT_ID, author_id: reportAuthor, confirmations_count: 3 }]);
    }
    if (url.includes('/rest/v1/citizen_report_confirmations') && method === 'POST') return new Response(null, { status: 201 });
    if (url.includes('/rest/v1/public_cuenca_reports')) return jsonResponse([{ confirmations_count: 4 }]);
    if (url.includes('/rest/v1/citizen_reports') && method === 'POST') {
      return insertStatus === 201
        ? jsonResponse([{ id: REPORT_ID, category: 'otro', title: 't', description: 'd', parish_or_sector: 'El Batán', lat: -2.9, lng: -79, status: 'pending', confirmations_count: 1, created_at: new Date().toISOString() }], 201)
        : new Response('Límite diario alcanzado (3 reportes cada 24 horas).', { status: insertStatus });
    }
    if (url.includes('/storage/v1/object/denuncias-evidencia/') && method === 'DELETE') return jsonResponse({});
    return jsonResponse([]);
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

const auth = { authorization: 'Bearer token-de-prueba' };
const validReport = {
  category: 'servicios_basicos',
  title: 'Fuga de agua frente al parque',
  description: 'El agua corre por la vereda desde la mañana y ya se formó un bache.',
  parishOrSector: 'Monay / Ciudadela del Chofer',
  lat: -2.9,
  lng: -79.0,
};
const photoPath = `${USER_ID}/1734190000000-abcdef123456.jpg`;

describe('/api/denuncias: seguridad de confirmaciones y envíos', () => {
  it('no deja confirmar el propio reporte', async () => {
    reportAuthor = USER_ID;
    const { res, out } = mockRes();
    await handler({ method: 'POST', headers: auth, query: { action: 'confirm' }, body: { reportId: REPORT_ID } }, res);
    assert.equal(out.status, 403);
    assert.match(out.body.error, /propio reporte/);
    assert.equal(calls.some((c) => c.url.includes('citizen_report_confirmations') && c.method === 'POST'), false);
  });

  it('sí deja confirmar el reporte de otro vecino y devuelve el contador nuevo', async () => {
    const { res, out } = mockRes();
    await handler({ method: 'POST', headers: auth, query: { action: 'confirm' }, body: { reportId: REPORT_ID } }, res);
    assert.equal(out.status, 200);
    assert.equal(out.body.confirmationsCount, 4);
  });

  it('acepta los sectores reales de Cuenca, incluso con "/"', async () => {
    const { res, out } = mockRes();
    await handler({ method: 'POST', headers: auth, body: validReport }, res);
    assert.equal(out.status, 201);
  });

  it('rechaza enlaces o teléfonos escondidos en el sector', async () => {
    for (const sector of ['https://estafa.example', 'Totoracocha 0991234567']) {
      const { res, out } = mockRes();
      await handler({ method: 'POST', headers: auth, body: { ...validReport, parishOrSector: sector } }, res);
      assert.equal(out.status, 400, sector);
    }
  });

  it('borra la foto ya subida cuando el reporte se rechaza', async () => {
    const { res, out } = mockRes();
    await handler(
      { method: 'POST', headers: auth, body: { ...validReport, description: 'Llamen al 0991234567 por favor, urgente', photoPath } },
      res
    );
    assert.equal(out.status, 400);
    assert.ok(calls.some((c) => c.method === 'DELETE' && c.url.endsWith(`/denuncias-evidencia/${USER_ID}/1734190000000-abcdef123456.jpg`)));
  });

  it('borra la foto si la base rechaza el reporte por el límite diario', async () => {
    insertStatus = 400;
    const { res, out } = mockRes();
    await handler({ method: 'POST', headers: auth, body: { ...validReport, photoPath } }, res);
    assert.equal(out.status, 429);
    assert.ok(calls.some((c) => c.method === 'DELETE'));
  });

  it('nunca borra una foto de otra persona', async () => {
    const { res, out } = mockRes();
    await handler(
      { method: 'POST', headers: auth, body: { ...validReport, title: 'x', photoPath: `${OTHER_ID}/1734190000000-abcdef123456.jpg` } },
      res
    );
    assert.equal(out.status, 400);
    assert.equal(calls.some((c) => c.method === 'DELETE'), false);
  });
});
