import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import type { Contrato } from '@cholofino/shared';
import * as telegramWebhookMod from '../../../../api/telegram-webhook.js';
import {
  APPROVED_DOSSIER_SOURCE_ID,
  DOSSIER_LINK_PREFIX,
  extractDossierSlugFromLink,
  loadApprovedInvestigationDossiers,
  markApprovedDossiersPublished,
  resetApprovedDossierInboxWarningsForTest,
} from '../ingest/approvedDossierInbox.js';
import { runAutonomousPulse } from '../runAutonomousPulse.js';
import { resetIntelligenceDbWarningsForTest } from '../store/intelligenceDb.js';

type HandlerFn = (req: unknown, res: unknown) => Promise<unknown>;

function resolveHandler(mod: unknown): HandlerFn {
  const m = mod as { default?: unknown };
  if (typeof m.default === 'function') return m.default as HandlerFn;
  if (m.default && typeof (m.default as { default?: unknown }).default === 'function') {
    return (m.default as { default: HandlerFn }).default;
  }
  throw new Error('Could not resolve default handler export');
}

function createMockResponse() {
  let statusCode = 200;
  let body: Record<string, unknown> = {};
  const res = {
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: unknown) {
      body = (payload && typeof payload === 'object' ? payload : { value: payload }) as Record<
        string,
        unknown
      >;
      return res;
    },
  };
  return { res, getStatus: () => statusCode, getBody: () => body };
}

const tgHandler = resolveHandler(telegramWebhookMod);
const ORIGINAL_FETCH = globalThis.fetch;
const ORIGINAL_ENV = {
  CRON_SECRET: process.env.CRON_SECRET,
  SUPABASE_URL: process.env.SUPABASE_URL,
  PUBLIC_SUPABASE_URL: process.env.PUBLIC_SUPABASE_URL,
  SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
  TELEGRAM_BOT_TOKEN: process.env.TELEGRAM_BOT_TOKEN,
  TELEGRAM_ADMIN_CHAT_ID: process.env.TELEGRAM_ADMIN_CHAT_ID,
  TELEGRAM_WEBHOOK_SECRET: process.env.TELEGRAM_WEBHOOK_SECRET,
};

const DOSSIER_UUID = '11111111-2222-3333-4444-555555555555';
const FAKE_SECRET = 'sk_test_never_leak_pr237';
const FAKE_URL = 'https://example.supabase.co';
const ADMIN_CHAT = '777000111';
const HOOK_SECRET = 'hook_secret_pr237';

afterEach(() => {
  globalThis.fetch = ORIGINAL_FETCH;
  for (const [k, v] of Object.entries(ORIGINAL_ENV)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  resetApprovedDossierInboxWarningsForTest();
  resetIntelligenceDbWarningsForTest();
});

function setBaseEnv() {
  process.env.SUPABASE_URL = FAKE_URL;
  process.env.SUPABASE_SERVICE_ROLE_KEY = FAKE_SECRET;
  process.env.TELEGRAM_BOT_TOKEN = 'tg_bot_pr237';
  process.env.TELEGRAM_ADMIN_CHAT_ID = ADMIN_CHAT;
  process.env.TELEGRAM_WEBHOOK_SECRET = HOOK_SECRET;
}

describe('PR #237 — Aprobación 1-toque Nivel C en Telegram y puenteo hacia redacción', () => {
  it('callback_query approve_dossier:<uuid> y archive_dossier:<uuid> por admin actualizan Supabase', async () => {
    setBaseEnv();
    const calls: Array<{ url: string; method: string; body: string }> = [];
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const s = String(url);
      calls.push({ url: s, method: init?.method || 'GET', body: String(init?.body ?? '') });
      if (s.includes('/rest/v1/investigation_dossiers')) {
        return new Response(
          JSON.stringify([
            {
              id: DOSSIER_UUID,
              title: 'Variación SERCOP ETAPA EP',
              status: 'ready',
              autonomy_level: 'C',
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;

    const rApprove = createMockResponse();
    await tgHandler(
      {
        method: 'POST',
        headers: { 'x-telegram-bot-api-secret-token': HOOK_SECRET },
        body: {
          callback_query: {
            id: 'cb-approve-1',
            data: `approve_dossier:${DOSSIER_UUID}`,
            from: { id: Number(ADMIN_CHAT) },
            message: { chat: { id: Number(ADMIN_CHAT) } },
          },
        },
      },
      rApprove.res
    );
    assert.equal(rApprove.getStatus(), 200);
    const patchApprove = calls.find((c) => c.method === 'PATCH');
    assert.ok(patchApprove, 'Debe enviar PATCH a Supabase');
    const approvePayload = JSON.parse(patchApprove.body) as Record<string, unknown>;
    assert.equal(approvePayload.status, 'ready');
    assert.equal(approvePayload.human_approved, true);
    assert.equal(typeof approvePayload.human_approved_at, 'string');
    assert.ok(calls.some((c) => c.url.includes('/answerCallbackQuery')));
    assert.ok(calls.some((c) => c.url.includes('/sendMessage')));

    calls.length = 0;
    const rArchive = createMockResponse();
    await tgHandler(
      {
        method: 'POST',
        headers: { 'x-telegram-bot-api-secret-token': HOOK_SECRET },
        body: {
          callback_query: {
            id: 'cb-archive-1',
            data: `archive_dossier:${DOSSIER_UUID}`,
            from: { id: Number(ADMIN_CHAT) },
            message: { chat: { id: Number(ADMIN_CHAT) } },
          },
        },
      },
      rArchive.res
    );
    assert.equal(rArchive.getStatus(), 200);
    const patchArchive = calls.find((c) => c.method === 'PATCH');
    assert.ok(patchArchive);
    const archivePayload = JSON.parse(patchArchive.body) as Record<string, unknown>;
    assert.equal(archivePayload.status, 'archived');
    assert.equal(archivePayload.human_approved, false);
  });

  it('bloquea callback_query y /expedientes de usuario NO admin (0 llamadas a investigation_dossiers)', async () => {
    setBaseEnv();
    const calls: string[] = [];
    globalThis.fetch = (async (url: string | URL | Request) => {
      calls.push(String(url));
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;

    await tgHandler(
      {
        method: 'POST',
        headers: { 'x-telegram-bot-api-secret-token': HOOK_SECRET },
        body: {
          callback_query: {
            id: 'cb-non-admin',
            data: `approve_dossier:${DOSSIER_UUID}`,
            from: { id: 999888777 },
            message: { chat: { id: 999888777 } },
          },
        },
      },
      createMockResponse().res
    );

    await tgHandler(
      {
        method: 'POST',
        headers: { 'x-telegram-bot-api-secret-token': HOOK_SECRET },
        body: {
          message: {
            chat: { id: 999888777, type: 'private' },
            from: { id: 999888777 },
            text: '/expedientes',
          },
        },
      },
      createMockResponse().res
    );

    assert.equal(
      calls.some((u) => u.includes('investigation_dossiers')),
      false,
      'Usuario no admin jamás debe consultar o modificar investigation_dossiers'
    );
  });

  it('comando /expedientes por admin lista review_required con botones inline <= 64 bytes', async () => {
    setBaseEnv();
    let sentTelegramBody: Record<string, unknown> | null = null;
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const s = String(url);
      if (s.includes('/investigation_dossiers')) {
        return new Response(
          JSON.stringify([
            {
              id: DOSSIER_UUID,
              slug: 'adenda-etapa-2027',
              title: 'Variación SERCOP (ETAPA EP): SIE-ETAPA-2026-888',
              autonomy_level: 'C',
              updated_at: '2027-01-01T19:00:00Z',
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (s.includes('/sendMessage')) {
        sentTelegramBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;

    const r = createMockResponse();
    await tgHandler(
      {
        method: 'POST',
        headers: { 'x-telegram-bot-api-secret-token': HOOK_SECRET },
        body: {
          message: {
            chat: { id: Number(ADMIN_CHAT), type: 'private' },
            from: { id: Number(ADMIN_CHAT) },
            text: '/expedientes',
          },
        },
      },
      r.res
    );
    assert.equal(r.getStatus(), 200);
    assert.ok(sentTelegramBody);
    const markup = (sentTelegramBody as { reply_markup?: { inline_keyboard: Array<Array<{ callback_data: string }>> } }).reply_markup;
    assert.ok(markup && markup.inline_keyboard.length === 1);
    for (const btn of markup.inline_keyboard[0]!) {
      assert.ok(Buffer.byteLength(btn.callback_data, 'utf8') <= 64);
    }
    assert.equal(markup.inline_keyboard[0]![0]!.callback_data, `approve_dossier:${DOSSIER_UUID}`);
    assert.equal(markup.inline_keyboard[0]![1]!.callback_data, `archive_dossier:${DOSSIER_UUID}`);
  });

  it('comandos /aprobar_expediente y /archivar_expediente resuelven prefijo hex por admin', async () => {
    setBaseEnv();
    const patches: Array<Record<string, unknown>> = [];
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const s = String(url);
      if (s.includes('/investigation_dossiers') && (init?.method || 'GET') === 'GET') {
        return new Response(
          JSON.stringify([
            { id: DOSSIER_UUID, slug: 'adenda-1', title: 'Adenda prueba', status: 'review_required' },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (s.includes('/investigation_dossiers') && init?.method === 'PATCH') {
        patches.push(JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>);
        return new Response(
          JSON.stringify([{ id: DOSSIER_UUID, title: 'Adenda prueba', status: 'ready' }]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;

    await tgHandler(
      {
        method: 'POST',
        headers: { 'x-telegram-bot-api-secret-token': HOOK_SECRET },
        body: {
          message: {
            chat: { id: Number(ADMIN_CHAT), type: 'private' },
            from: { id: Number(ADMIN_CHAT) },
            text: '/aprobar_expediente 11111111',
          },
        },
      },
      createMockResponse().res
    );
    await tgHandler(
      {
        method: 'POST',
        headers: { 'x-telegram-bot-api-secret-token': HOOK_SECRET },
        body: {
          message: {
            chat: { id: Number(ADMIN_CHAT), type: 'private' },
            from: { id: Number(ADMIN_CHAT) },
            text: '/archivar_expediente 11111111',
          },
        },
      },
      createMockResponse().res
    );

    assert.equal(patches.length, 2);
    assert.equal(patches[0]!.status, 'ready');
    assert.equal(patches[0]!.human_approved, true);
    assert.equal(patches[1]!.status, 'archived');
    assert.equal(patches[1]!.human_approved, false);
  });

  it('runAutonomousPulse adjunta inline_keyboard con UUIDs reales en el digest Nivel C', async () => {
    const tmpRoot = mkdtempSync(resolve(tmpdir(), 'cholofino-pr237-pulse-'));
    try {
      setBaseEnv();
      let telegramPayload: Record<string, unknown> | null = null;
      globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
        const s = String(url);
        if (s.includes('/investigation_dossiers')) {
          return new Response(JSON.stringify([{ id: DOSSIER_UUID }]), {
            status: 201,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (s.includes('api.telegram.org')) {
          telegramPayload = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
        return new Response('', { status: 201 });
      }) as typeof fetch;

      const baseContract: Contrato = {
        ocid: 'ocds-5k4abc-cuenca-tg-001',
        codigo: 'SIE-ETAPA-2026-777',
        objeto: 'Mantenimiento de red de agua potable en Sayausí',
        entidad: 'ETAPA EP',
        canton: 'Cuenca',
        tipo: 'Subasta Inversa',
        modalidad: 'abierta',
        adjudicado: 100000,
        fechaAdjudicacion: '2026-10-01',
      };
      const updatedContract: Contrato = { ...baseContract, adjudicado: 130000 };

      const report = await runAutonomousPulse({
        repoRoot: tmpRoot,
        dryRun: false,
        skipSeed: true,
        skipInvestigar: true,
        todayEc: '2027-01-01',
        previousContractsOverride: [baseContract],
        currentContractsOverride: [updatedContract],
      });

      assert.equal(report.telegram.sent, true);
      assert.ok(telegramPayload);
      const markup = (telegramPayload as { reply_markup?: { inline_keyboard: Array<Array<{ callback_data: string }>> } }).reply_markup;
      assert.ok(markup && markup.inline_keyboard.length === 1);
      for (const btn of markup.inline_keyboard[0]!) {
        assert.ok(Buffer.byteLength(btn.callback_data, 'utf8') <= 64);
      }
      assert.equal(markup.inline_keyboard[0]![0]!.callback_data, `approve_dossier:${DOSSIER_UUID}`);
      assert.equal(markup.inline_keyboard[0]![1]!.callback_data, `archive_dossier:${DOSSIER_UUID}`);
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('loadApprovedInvestigationDossiers aplica doble compuerta humana, fail-open y sin fuga de claves', async () => {
    const warns: string[] = [];
    const origWarn = console.warn;
    console.warn = (...args: unknown[]) => warns.push(args.map(String).join(' '));
    try {
      // 1. Sin variables de entorno
      delete process.env.SUPABASE_URL;
      delete process.env.PUBLIC_SUPABASE_URL;
      delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      assert.deepEqual(await loadApprovedInvestigationDossiers(), []);
      assert.deepEqual(await loadApprovedInvestigationDossiers(), []);
      assert.equal(warns.length, 1);

      // 2. Solo filas con status='ready' && human_approved=true pasan
      process.env.SUPABASE_URL = FAKE_URL;
      process.env.SUPABASE_SERVICE_ROLE_KEY = FAKE_SECRET;
      const nowIso = new Date().toISOString();
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify([
            {
              id: DOSSIER_UUID,
              slug: 'expediente-ok',
              title: 'Seguimiento de agua potable en Sayausí',
              summary: 'Tres notas registradas en 60 días.',
              status: 'ready',
              human_approved: true,
              human_approved_at: nowIso,
              facts_json: [{ statement: 'Tres reportes publicados entre noviembre y diciembre.' }],
              hypotheses_json: ['¿Qué obra preventiva anunció ETAPA EP?'],
            },
            {
              id: '22222222-2222-2222-2222-222222222222',
              slug: 'expediente-colado-sin-aprobacion',
              title: 'NO debe entrar',
              status: 'ready',
              human_approved: false,
              human_approved_at: nowIso,
            },
            {
              id: '33333333-3333-3333-3333-333333333333',
              slug: 'expediente-viejo',
              title: 'Muy antiguo',
              status: 'ready',
              human_approved: true,
              human_approved_at: '2026-01-01T00:00:00Z',
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )) as typeof fetch;

      const items = await loadApprovedInvestigationDossiers({ nowMs: Date.parse(nowIso) + 1000 });
      assert.equal(items.length, 1);
      assert.equal(items[0]!.sourceId, APPROVED_DOSSIER_SOURCE_ID);
      assert.equal(items[0]!.link, `${DOSSIER_LINK_PREFIX}expediente-ok`);
      assert.ok(items[0]!.rawSummary.includes('Hechos verificados:'));
      assert.ok(items[0]!.rawSummary.includes('verificar sin acusar'));

      // 3. HTTP 500 y error de red -> fail-open sin filtrar URL ni clave
      globalThis.fetch = (async () => new Response('err', { status: 500 })) as typeof fetch;
      assert.deepEqual(await loadApprovedInvestigationDossiers(), []);
      globalThis.fetch = (async () => {
        throw new TypeError(`boom ${FAKE_URL} ${FAKE_SECRET}`);
      }) as typeof fetch;
      assert.deepEqual(await loadApprovedInvestigationDossiers(), []);

      for (const w of warns) {
        assert.equal(w.includes(FAKE_SECRET), false);
        assert.equal(w.includes(FAKE_URL), false);
      }
    } finally {
      console.warn = origWarn;
    }
  });

  it('markApprovedDossiersPublished solo actualiza enlaces de expedientes con human_approved=true&status=ready', async () => {
    setBaseEnv();
    assert.equal(extractDossierSlugFromLink('https://example.com/otra'), null);
    assert.equal(
      extractDossierSlugFromLink(`${DOSSIER_LINK_PREFIX}adenda-etapa-1`),
      'adenda-etapa-1'
    );

    const calledUrls: string[] = [];
    globalThis.fetch = (async (url: string | URL | Request) => {
      calledUrls.push(String(url));
      return new Response(JSON.stringify([{ slug: 'adenda-etapa-1' }]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const res = await markApprovedDossiersPublished(
      new Set(['https://example.com/ignorar', `${DOSSIER_LINK_PREFIX}adenda-etapa-1`])
    );
    assert.equal(res.ok, true);
    assert.equal(res.updated, 1);
    assert.equal(calledUrls.length, 1);
    assert.ok(calledUrls[0]!.includes('slug=eq.adenda-etapa-1'));
    assert.ok(calledUrls[0]!.includes('human_approved=eq.true'));
    assert.ok(calledUrls[0]!.includes('status=eq.ready'));
  });

  it('PUT /api/telegram-webhook rechaza sin CRON_SECRET válido con 401 y 0 llamadas fetch', async () => {
    setBaseEnv();
    process.env.CRON_SECRET = 'cron_secret_pr242_never_leak';
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      return new Response('{}', { status: 200 });
    }) as typeof fetch;

    const mockNoAuth = createMockResponse();
    await tgHandler({ method: 'PUT', headers: {} }, mockNoAuth.res);
    assert.equal(mockNoAuth.getStatus(), 401);

    const mockBadAuth = createMockResponse();
    await tgHandler(
      { method: 'PUT', headers: { authorization: 'Bearer wrong_secret' } },
      mockBadAuth.res
    );
    assert.equal(mockBadAuth.getStatus(), 401);
    assert.equal(fetchCalls, 0);
  });

  it('PUT /api/telegram-webhook responde 503 si falta TELEGRAM_WEBHOOK_SECRET', async () => {
    setBaseEnv();
    process.env.CRON_SECRET = 'cron_secret_pr242_never_leak';
    delete process.env.TELEGRAM_WEBHOOK_SECRET;
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      return new Response('{}', { status: 200 });
    }) as typeof fetch;

    const mock = createMockResponse();
    await tgHandler(
      { method: 'PUT', headers: { authorization: 'Bearer cron_secret_pr242_never_leak' } },
      mock.res
    );
    assert.equal(mock.getStatus(), 503);
    assert.equal(fetchCalls, 0);
  });

  it('PUT /api/telegram-webhook registra webhook con trailing slash, verifica getMe/getWebhookInfo y no filtra secretos', async () => {
    setBaseEnv();
    const cronSecret = 'cron_secret_pr242_never_leak';
    process.env.CRON_SECRET = cronSecret;
    const setWebhookBodies: Array<Record<string, unknown>> = [];
    const calledPaths: string[] = [];

    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const s = String(url);
      calledPaths.push(s);
      if (s.endsWith('/setWebhook')) {
        setWebhookBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        return new Response(JSON.stringify({ ok: true, result: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (s.endsWith('/getMe')) {
        return new Response(
          JSON.stringify({ ok: true, result: { username: 'CholofinoTestBot' } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (s.endsWith('/getWebhookInfo')) {
        return new Response(
          JSON.stringify({
            ok: true,
            result: {
              url: 'https://cholofino.com/api/telegram-webhook/',
              has_custom_certificate: false,
              pending_update_count: 0,
              allowed_updates: ['message', 'callback_query'],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    const mock = createMockResponse();
    await tgHandler(
      { method: 'PUT', headers: { authorization: `Bearer ${cronSecret}` } },
      mock.res
    );

    assert.equal(mock.getStatus(), 200);
    assert.equal(setWebhookBodies.length, 1);
    assert.equal(setWebhookBodies[0]!.url, 'https://cholofino.com/api/telegram-webhook/');
    assert.equal(setWebhookBodies[0]!.secret_token, HOOK_SECRET);
    assert.deepEqual(setWebhookBodies[0]!.allowed_updates, ['message', 'callback_query']);
    assert.equal(calledPaths.some((u) => u.endsWith('/getMe')), true);
    assert.equal(calledPaths.some((u) => u.endsWith('/getWebhookInfo')), true);

    const body = mock.getBody();
    assert.equal(body.ok, true);
    assert.equal(body.botUsername, 'CholofinoTestBot');
    assert.equal(body.webhookUrl, 'https://cholofino.com/api/telegram-webhook/');
    assert.equal(body.lastErrorMessage, null);

    const serialized = JSON.stringify(body);
    assert.equal(serialized.includes('tg_bot_pr237'), false);
    assert.equal(serialized.includes(HOOK_SECRET), false);
    assert.equal(serialized.includes(cronSecret), false);
  });

  it('PUT /api/telegram-webhook devuelve 502 si Telegram setWebhook responde ok=false', async () => {
    setBaseEnv();
    const cronSecret = 'cron_secret_pr242_never_leak';
    process.env.CRON_SECRET = cronSecret;

    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({ ok: false, description: `bad url ${HOOK_SECRET} tg_bot_pr237` }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    const mock = createMockResponse();
    await tgHandler(
      { method: 'PUT', headers: { authorization: `Bearer ${cronSecret}` } },
      mock.res
    );
    assert.equal(mock.getStatus(), 502);
    const serialized = JSON.stringify(mock.getBody());
    assert.equal(serialized.includes(HOOK_SECRET), false);
    assert.equal(serialized.includes('tg_bot_pr237'), false);
  });
});
