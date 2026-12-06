import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as healthMonitorMod from '../../../../api/health-monitor.js';
import * as telegramWebhookMod from '../../../../api/telegram-webhook.js';

type HandlerFn = (req: unknown, res: unknown) => Promise<unknown>;

function resolveHandler(mod: unknown): HandlerFn {
  const raw = mod as { default?: HandlerFn | { default?: HandlerFn } };
  if (typeof raw.default === 'function') return raw.default;
  return (raw.default as { default: HandlerFn }).default;
}

const healthHandler = resolveHandler(healthMonitorMod);
const telegramHandler = resolveHandler(telegramWebhookMod);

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

function makeHealthyMonitorFetch(): typeof fetch {
  const todayPubDate = new Date().toUTCString();
  const sampleRss = `<?xml version="1.0" encoding="UTF-8"?><rss><channel><item><title>Nota prueba</title><pubDate>${todayPubDate}</pubDate><enclosure url="https://example.com/a.jpg" type="image/jpeg" /></item></channel></rss>`;
  return (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.endsWith('/rss.xml')) {
      return new Response(sampleRss, { status: 200, headers: { 'Content-Type': 'application/xml' } });
    }
    if (url.includes('/releases/tags/videos-latest')) {
      return new Response(JSON.stringify({ assets: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify([]), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;
}

describe('T8 · Health Monitor & Telegram Webhook Hardening (H8, H9)', () => {
  it('hides envReady, outbox, failures, and internal topology when /api/health-monitor is unauthenticated', async () => {
    await withEnvAndMockFetch(
      { CRON_SECRET: 'super_cron_secret_t8', TELEGRAM_BOT_TOKEN: '123:ABC' },
      makeHealthyMonitorFetch(),
      async () => {
        const mockNoAuth = createMockResponse();
        await healthHandler({ method: 'GET', headers: {} }, mockNoAuth.res);
        assert.equal(mockNoAuth.getStatus(), 200);
        const body = mockNoAuth.getBody();
        assert.equal(body.ok, true);
        assert.equal(body.status, 'healthy');
        assert.equal(body.envReady, undefined);
        assert.equal(body.outbox, undefined);
        assert.equal(body.recentFailures, undefined);
        assert.equal(body.schedules, undefined);
        assert.equal(body.hierarchy, undefined);
        assert.equal(body.videos, undefined);

        const mockWrongAuth = createMockResponse();
        await healthHandler(
          { method: 'GET', headers: { authorization: 'Bearer wrong_secret' } },
          mockWrongAuth.res
        );
        assert.equal(mockWrongAuth.getStatus(), 200);
        assert.equal(mockWrongAuth.getBody().envReady, undefined);
      }
    );
  });

  it('returns full diagnostics including envReady when /api/health-monitor receives valid Bearer CRON_SECRET', async () => {
    await withEnvAndMockFetch(
      { CRON_SECRET: 'super_cron_secret_t8', GEMINI_API_KEY: 'test_gemini_key_t8' },
      makeHealthyMonitorFetch(),
      async () => {
        const mockAuth = createMockResponse();
        await healthHandler(
          { method: 'GET', headers: { authorization: 'Bearer super_cron_secret_t8' } },
          mockAuth.res
        );
        assert.equal(mockAuth.getStatus(), 200);
        const body = mockAuth.getBody();
        assert.equal(body.ok, true);
        assert.ok(body.envReady && typeof body.envReady === 'object');
        assert.equal((body.envReady as Record<string, boolean>).gemini, true);
        assert.equal((body.envReady as Record<string, boolean>).cronSecret, true);
        assert.ok(body.outbox);
        assert.ok(body.videos);
      }
    );
  });

  it('redacts Telegram configuration flags on unauthenticated GET and discloses them only with Bearer CRON_SECRET', async () => {
    await withEnvAndMockFetch(
      {
        CRON_SECRET: 'super_cron_secret_t8',
        TELEGRAM_BOT_TOKEN: '123:TEST',
        TELEGRAM_WEBHOOK_SECRET: 'tg_hook_secret_t8',
      },
      makeHealthyMonitorFetch(),
      async () => {
        const mockPublicGet = createMockResponse();
        await telegramHandler({ method: 'GET', headers: {} }, mockPublicGet.res);
        assert.equal(mockPublicGet.getStatus(), 200);
        assert.deepEqual(mockPublicGet.getBody(), { ok: true });

        const mockAuthedGet = createMockResponse();
        await telegramHandler(
          { method: 'GET', headers: { authorization: 'Bearer super_cron_secret_t8' } },
          mockAuthedGet.res
        );
        assert.equal(mockAuthedGet.getStatus(), 200);
        assert.equal(mockAuthedGet.getBody().botConfigured, true);
        assert.equal(mockAuthedGet.getBody().secretConfigured, true);
      }
    );
  });

  it('fails closed on Telegram POST when TELEGRAM_WEBHOOK_SECRET is missing (503) or mismatched (401)', async () => {
    const calledUrls: string[] = [];
    const spyFetch = (async (input: string | URL | Request) => {
      calledUrls.push(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    await withEnvAndMockFetch(
      { TELEGRAM_WEBHOOK_SECRET: undefined, TELEGRAM_BOT_TOKEN: '123:TEST' },
      spyFetch,
      async () => {
        const mockMissing = createMockResponse();
        await telegramHandler(
          {
            method: 'POST',
            headers: {},
            body: { message: { chat: { id: 100, type: 'private' }, text: 'hola' } },
          },
          mockMissing.res
        );
        assert.equal(mockMissing.getStatus(), 503);
        assert.equal(calledUrls.length, 0);
      }
    );

    await withEnvAndMockFetch(
      { TELEGRAM_WEBHOOK_SECRET: 'tg_hook_secret_t8', TELEGRAM_BOT_TOKEN: '' },
      spyFetch,
      async () => {
        const mockBadToken = createMockResponse();
        await telegramHandler(
          {
            method: 'POST',
            headers: { 'x-telegram-bot-api-secret-token': 'invalid_token' },
            body: { message: { chat: { id: 100, type: 'private' }, text: 'hola' } },
          },
          mockBadToken.res
        );
        assert.equal(mockBadToken.getStatus(), 401);

        const mockValidToken = createMockResponse();
        await telegramHandler(
          {
            method: 'POST',
            headers: { 'x-telegram-bot-api-secret-token': 'tg_hook_secret_t8' },
            body: {},
          },
          mockValidToken.res
        );
        assert.equal(mockValidToken.getStatus(), 200);
        assert.deepEqual(mockValidToken.getBody(), { ok: true, skipped: 'TELEGRAM_BOT_TOKEN missing' });
      }
    );
  });
});
