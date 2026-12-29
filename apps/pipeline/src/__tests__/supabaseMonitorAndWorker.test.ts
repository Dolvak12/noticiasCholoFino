import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import * as healthMonitorMod from '../../../../api/health-monitor.js';
import {
  EDITORIAL_TIP_MARKER,
  loadEditorialTips,
  resetEditorialTipInboxWarningsForTest,
} from '../ingest/editorialTipInbox.js';

type HandlerFn = (req: unknown, res: unknown) => Promise<unknown>;

function resolveHandler(mod: unknown): HandlerFn {
  const raw = mod as { default?: HandlerFn | { default?: HandlerFn } };
  if (typeof raw.default === 'function') return raw.default;
  return (raw.default as { default: HandlerFn }).default;
}

const healthHandler = resolveHandler(healthMonitorMod);
const resetMonitorState =
  (healthMonitorMod as { resetSupabaseMonitorStateForTest?: () => void })
    .resetSupabaseMonitorStateForTest ||
  ((healthMonitorMod as { default?: { resetSupabaseMonitorStateForTest?: () => void } }).default
    ?.resetSupabaseMonitorStateForTest ??
    (() => {}));

function createMockResponse() {
  let statusCode = 0;
  let jsonBody: unknown = null;
  const res = {
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(body: unknown) {
      jsonBody = body;
      return this;
    },
  };
  return {
    res,
    getStatus: () => statusCode,
    getBody: () => jsonBody as Record<string, unknown>,
  };
}

async function withEnvAndMockFetch<T>(
  overrides: Record<string, string | undefined>,
  fetchImpl: typeof fetch,
  fn: () => Promise<T>
): Promise<T> {
  const origFetch = globalThis.fetch;
  const prevEnv: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(overrides)) {
    prevEnv[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  globalThis.fetch = fetchImpl;
  try {
    return await fn();
  } finally {
    globalThis.fetch = origFetch;
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

const FAKE_SUPABASE_URL = 'https://example-proj.supabase.co';
const FAKE_SERVICE_KEY = 'sb_secret_super_do_not_leak_12345';
const FAKE_CRON_SECRET = 'cron_secret_supa_test';
const FAKE_TG_TOKEN = '999:TG_TEST_TOKEN';
const FAKE_TG_CHAT = '123456';

function baseSampleRss(): string {
  const todayPubDate = new Date().toUTCString();
  return `<?xml version="1.0" encoding="UTF-8"?><rss><channel><item><title>Nota prueba</title><pubDate>${todayPubDate}</pubDate><enclosure url="https://example.com/a.jpg" type="image/jpeg" /></item></channel></rss>`;
}

describe('Supabase Monitor (api/health-monitor.ts)', () => {
  it('sin autorización hace 0 llamadas a Supabase y no incluye campo supabase', async () => {
    resetMonitorState();
    let supabaseCalls = 0;
    const mockFetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('supabase.co')) {
        supabaseCalls++;
        return new Response('[]', { status: 200 });
      }
      if (url.endsWith('/rss.xml')) return new Response(baseSampleRss(), { status: 200 });
      return new Response(JSON.stringify({ assets: [] }), { status: 200 });
    }) as typeof fetch;

    await withEnvAndMockFetch(
      {
        CRON_SECRET: FAKE_CRON_SECRET,
        SUPABASE_URL: FAKE_SUPABASE_URL,
        SUPABASE_SERVICE_ROLE_KEY: FAKE_SERVICE_KEY,
      },
      mockFetch,
      async () => {
        const res = createMockResponse();
        await healthHandler({ method: 'GET', headers: {} }, res.res);
        assert.equal(res.getStatus(), 200);
        assert.equal(supabaseCalls, 0);
        assert.equal(res.getBody().supabase, undefined);
        assert.equal(res.getBody().envReady, undefined);
      }
    );
  });

  it('autorizado y 3 respuestas 200 (listas vacías) devuelve ok y no envía aviso', async () => {
    resetMonitorState();
    const telegramMsgs: string[] = [];
    let supabaseCalls = 0;
    const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('supabase.co/rest/v1/')) {
        supabaseCalls++;
        return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('api.telegram.org')) {
        const body = JSON.parse(String(init?.body || '{}')) as { text?: string };
        telegramMsgs.push(body.text || '');
        return new Response('{"ok":true}', { status: 200 });
      }
      if (url.endsWith('/rss.xml')) return new Response(baseSampleRss(), { status: 200 });
      return new Response(JSON.stringify({ assets: [] }), { status: 200 });
    }) as typeof fetch;

    await withEnvAndMockFetch(
      {
        CRON_SECRET: FAKE_CRON_SECRET,
        SUPABASE_URL: FAKE_SUPABASE_URL,
        SUPABASE_SERVICE_ROLE_KEY: FAKE_SERVICE_KEY,
        TELEGRAM_BOT_TOKEN: FAKE_TG_TOKEN,
        TELEGRAM_ADMIN_CHAT_ID: FAKE_TG_CHAT,
      },
      mockFetch,
      async () => {
        const res = createMockResponse();
        await healthHandler(
          {
            method: 'GET',
            headers: {
              authorization: `Bearer ${FAKE_CRON_SECRET}`,
              'user-agent': 'vercel-cron/1.0',
            },
          },
          res.res
        );
        assert.equal(res.getStatus(), 200);
        assert.equal(res.getBody().ok, true);
        assert.equal(supabaseCalls, 3);
        const supa = res.getBody().supabase as { status: string; httpStatuses: number[]; latencyMs: number };
        assert.equal(supa.status, 'ok');
        assert.deepEqual(supa.httpStatuses, [200, 200, 200]);
        assert.equal((res.getBody().envReady as Record<string, boolean>).supabase, true);
        assert.equal(telegramMsgs.length, 0);
        assert.ok(!JSON.stringify(res.getBody()).includes(FAKE_SERVICE_KEY));
        assert.ok(!JSON.stringify(res.getBody()).includes(FAKE_SUPABASE_URL));
      }
    );
  });

  it('error de red: unreachable, HTTP 200, ok general intacto, alerta sin repetir y aviso al recuperar', async () => {
    resetMonitorState();
    const telegramMsgs: string[] = [];
    let supaUp = false;
    const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('supabase.co/rest/v1/')) {
        if (!supaUp) throw new TypeError('fetch failed');
        return new Response('[]', { status: 200 });
      }
      if (url.includes('api.telegram.org')) {
        const body = JSON.parse(String(init?.body || '{}')) as { text?: string };
        telegramMsgs.push(body.text || '');
        return new Response('{"ok":true}', { status: 200 });
      }
      if (url.endsWith('/rss.xml')) return new Response(baseSampleRss(), { status: 200 });
      return new Response(JSON.stringify({ assets: [] }), { status: 200 });
    }) as typeof fetch;

    await withEnvAndMockFetch(
      {
        CRON_SECRET: FAKE_CRON_SECRET,
        SUPABASE_URL: FAKE_SUPABASE_URL,
        SUPABASE_SERVICE_ROLE_KEY: FAKE_SERVICE_KEY,
        TELEGRAM_BOT_TOKEN: FAKE_TG_TOKEN,
        TELEGRAM_ADMIN_CHAT_ID: FAKE_TG_CHAT,
      },
      mockFetch,
      async () => {
        // 1) Caída con vercel-cron -> 1 aviso
        const r1 = createMockResponse();
        await healthHandler(
          { method: 'GET', headers: { authorization: `Bearer ${FAKE_CRON_SECRET}`, 'user-agent': 'vercel-cron/1.0' } },
          r1.res
        );
        assert.equal(r1.getStatus(), 200);
        assert.equal(r1.getBody().ok, true);
        assert.equal((r1.getBody().supabase as { status: string }).status, 'unreachable');
        assert.equal(telegramMsgs.length, 1);
        assert.match(telegramMsgs[0], /unreachable/);
        assert.ok(!telegramMsgs[0].includes(FAKE_SERVICE_KEY));
        assert.ok(!JSON.stringify(r1.getBody()).includes(FAKE_SERVICE_KEY));

        // 2) Segunda caída igual -> 0 avisos extra (sin repetir)
        const r2 = createMockResponse();
        await healthHandler(
          { method: 'GET', headers: { authorization: `Bearer ${FAKE_CRON_SECRET}`, 'user-agent': 'vercel-cron/1.0' } },
          r2.res
        );
        assert.equal((r2.getBody().supabase as { status: string }).status, 'unreachable');
        assert.equal(telegramMsgs.length, 1);

        // 3) Recuperación -> 1 aviso de recuperación
        supaUp = true;
        const r3 = createMockResponse();
        await healthHandler(
          { method: 'GET', headers: { authorization: `Bearer ${FAKE_CRON_SECRET}`, 'user-agent': 'vercel-cron/1.0' } },
          r3.res
        );
        assert.equal((r3.getBody().supabase as { status: string }).status, 'ok');
        assert.equal(telegramMsgs.length, 2);
        assert.match(telegramMsgs[1], /recuper/i);

        // 4) Sigue ok -> 0 avisos extra
        const r4 = createMockResponse();
        await healthHandler(
          { method: 'GET', headers: { authorization: `Bearer ${FAKE_CRON_SECRET}`, 'user-agent': 'vercel-cron/1.0' } },
          r4.res
        );
        assert.equal(telegramMsgs.length, 2);
      }
    );
  });

  it('mismo fallo sin user-agent vercel-cron no envía avisos de Supabase', async () => {
    resetMonitorState();
    let tgCalls = 0;
    const mockFetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('supabase.co/rest/v1/')) throw new Error('ENOTFOUND');
      if (url.includes('api.telegram.org')) {
        tgCalls++;
        return new Response('{"ok":true}', { status: 200 });
      }
      if (url.endsWith('/rss.xml')) return new Response(baseSampleRss(), { status: 200 });
      return new Response(JSON.stringify({ assets: [] }), { status: 200 });
    }) as typeof fetch;

    await withEnvAndMockFetch(
      {
        CRON_SECRET: FAKE_CRON_SECRET,
        SUPABASE_URL: FAKE_SUPABASE_URL,
        SUPABASE_SERVICE_ROLE_KEY: FAKE_SERVICE_KEY,
        TELEGRAM_BOT_TOKEN: FAKE_TG_TOKEN,
        TELEGRAM_ADMIN_CHAT_ID: FAKE_TG_CHAT,
      },
      mockFetch,
      async () => {
        const res = createMockResponse();
        await healthHandler(
          { method: 'GET', headers: { authorization: `Bearer ${FAKE_CRON_SECRET}`, 'user-agent': 'gitlab-ci-curl/8.0' } },
          res.res
        );
        assert.equal(res.getStatus(), 200);
        assert.equal((res.getBody().supabase as { status: string }).status, 'unreachable');
        assert.equal(tgCalls, 0);
      }
    );
  });

  it('clasifica 401 como auth_error y ausencia de variables como not_configured', async () => {
    resetMonitorState();
    const mock401 = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('supabase.co/rest/v1/')) return new Response('Unauthorized', { status: 401 });
      if (url.endsWith('/rss.xml')) return new Response(baseSampleRss(), { status: 200 });
      return new Response(JSON.stringify({ assets: [] }), { status: 200 });
    }) as typeof fetch;

    await withEnvAndMockFetch(
      {
        CRON_SECRET: FAKE_CRON_SECRET,
        SUPABASE_URL: FAKE_SUPABASE_URL,
        SUPABASE_SERVICE_ROLE_KEY: FAKE_SERVICE_KEY,
      },
      mock401,
      async () => {
        const res = createMockResponse();
        await healthHandler(
          { method: 'GET', headers: { authorization: `Bearer ${FAKE_CRON_SECRET}` } },
          res.res
        );
        assert.equal((res.getBody().supabase as { status: string }).status, 'auth_error');
        assert.equal((res.getBody().envReady as Record<string, boolean>).supabase, true);
      }
    );

    await withEnvAndMockFetch(
      {
        CRON_SECRET: FAKE_CRON_SECRET,
        SUPABASE_URL: undefined,
        PUBLIC_SUPABASE_URL: undefined,
        SUPABASE_SERVICE_ROLE_KEY: undefined,
      },
      mock401,
      async () => {
        const res = createMockResponse();
        await healthHandler(
          { method: 'GET', headers: { authorization: `Bearer ${FAKE_CRON_SECRET}` } },
          res.res
        );
        assert.equal((res.getBody().supabase as { status: string }).status, 'not_configured');
        assert.equal((res.getBody().envReady as Record<string, boolean>).supabase, false);
      }
    );
  });
});

describe('Editorial Tip Inbox (editorialTipInbox.ts)', () => {
  it('advierte una sola vez si faltan variables y continúa fail-open', async () => {
    resetEditorialTipInboxWarningsForTest();
    const tmp = mkdtempSync(join(tmpdir(), 'cholofino-tips-'));
    const warns: string[] = [];
    const origWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      warns.push(args.map(String).join(' '));
    };
    try {
      await withEnvAndMockFetch(
        {
          SUPABASE_URL: undefined,
          PUBLIC_SUPABASE_URL: undefined,
          SUPABASE_SERVICE_ROLE_KEY: undefined,
        },
        (async () => new Response('[]', { status: 200 })) as typeof fetch,
        async () => {
          const r1 = await loadEditorialTips(tmp);
          const r2 = await loadEditorialTips(tmp);
          assert.deepEqual(r1, []);
          assert.deepEqual(r2, []);
          assert.equal(warns.length, 1);
          assert.match(warns[0], /SUPABASE_URL/);
        }
      );
    } finally {
      console.warn = origWarn;
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('registra HTTP 500 y error de red sin filtrar URL ni clave, y devuelve items válidos en HTTP 200', async () => {
    resetEditorialTipInboxWarningsForTest();
    const tmp = mkdtempSync(join(tmpdir(), 'cholofino-tips-'));
    const warns: string[] = [];
    const origWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      warns.push(args.map(String).join(' '));
    };
    try {
      await withEnvAndMockFetch(
        { SUPABASE_URL: FAKE_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: FAKE_SERVICE_KEY },
        (async () => new Response('boom', { status: 500 })) as typeof fetch,
        async () => {
          const r500 = await loadEditorialTips(tmp);
          assert.deepEqual(r500, []);
        }
      );
      await withEnvAndMockFetch(
        { SUPABASE_URL: FAKE_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: FAKE_SERVICE_KEY },
        (async () => {
          throw new TypeError(`fetch failed ${FAKE_SUPABASE_URL} ${FAKE_SERVICE_KEY}`);
        }) as typeof fetch,
        async () => {
          const rNet = await loadEditorialTips(tmp);
          assert.deepEqual(rNet, []);
        }
      );

      assert.equal(warns.length, 2);
      assert.match(warns[0], /500/);
      assert.match(warns[1], /TypeError/);
      for (const w of warns) {
        assert.ok(!w.includes(FAKE_SERVICE_KEY), 'Nunca debe filtrar la clave');
        assert.ok(!w.includes(FAKE_SUPABASE_URL), 'Nunca debe filtrar la URL completa');
      }

      const nowIso = new Date().toISOString();
      await withEnvAndMockFetch(
        { SUPABASE_URL: FAKE_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: FAKE_SERVICE_KEY },
        (async () =>
          new Response(
            JSON.stringify([
              {
                id: 'tip-1',
                title: 'Cierre vial reportado en la Remigio Crespo',
                description: 'Reportan tráfico detenido en Cuenca.',
                parish_or_sector: 'El Batán',
                created_at: nowIso,
                moderation_note: EDITORIAL_TIP_MARKER,
              },
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )) as typeof fetch,
        async () => {
          const okItems = await loadEditorialTips(tmp, { nowMs: Date.parse(nowIso) + 1000 });
          assert.equal(okItems.length, 1);
          assert.equal(okItems[0].sourceId, 'telegram-redaccion-p0');
          assert.equal(warns.length, 2);
        }
      );
    } finally {
      console.warn = origWarn;
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
