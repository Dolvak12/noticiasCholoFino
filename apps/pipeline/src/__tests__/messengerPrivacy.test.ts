import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import * as fbMessengerMod from '../../../../api/fb-messenger.js';

type HandlerFn = (req: unknown, res: unknown) => Promise<unknown>;
const rawMod = fbMessengerMod as unknown as { default?: HandlerFn | { default?: HandlerFn } };
const messengerHandler: HandlerFn =
  typeof rawMod.default === 'function'
    ? rawMod.default
    : (rawMod.default as { default: HandlerFn }).default;

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../../..');

describe('T3 · Citizen Tip Privacy (Zero Public Repo Writes)', () => {
  it('never references citizen-tips.json in fb-messenger handler', () => {
    const src = readFileSync(resolve(REPO_ROOT, 'api/fb-messenger.ts'), 'utf-8');
    assert.equal(src.includes('citizen-tips.json'), false);
    assert.equal(src.includes('/contents/data/'), false);
  });

  it('never calls api.github.com/.../contents/ when receiving a citizen report on Messenger', async () => {
    const origFetch = globalThis.fetch;
    const prevEnv = {
      FB_APP_SECRET: process.env.FB_APP_SECRET,
      TELEGRAM_BOT_TOKEN: process.env.TELEGRAM_BOT_TOKEN,
      TELEGRAM_ADMIN_CHAT_ID: process.env.TELEGRAM_ADMIN_CHAT_ID,
      GITHUB_TOKEN: process.env.GITHUB_TOKEN,
      GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    };

    const calledUrls: string[] = [];
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      calledUrls.push(url);
      if (url.includes('search-index.json')) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      process.env.FB_APP_SECRET = 'test_secret_t3';
      process.env.TELEGRAM_BOT_TOKEN = '123456:TEST_TOKEN';
      process.env.TELEGRAM_ADMIN_CHAT_ID = '999999';
      process.env.GITHUB_TOKEN = 'ghp_test_should_never_write_tips';
      delete process.env.GEMINI_API_KEY;

      const rawBody = Buffer.from(
        JSON.stringify({
          object: 'page',
          entry: [
            {
              messaging: [
                {
                  sender: { id: 'sender_123456789' },
                  message: {
                    mid: 'mid.t3.privacy.1',
                    text: 'Reporte ciudadano: hay un bache enorme en la avenida Ordóñez Lasso',
                  },
                },
              ],
            },
          ],
        }),
        'utf8'
      );

      const sig = 'sha256=' + createHmac('sha256', 'test_secret_t3').update(rawBody).digest('hex');

      let statusCode = 0;
      let jsonBody: unknown = null;
      const res = {
        status(code: number) {
          statusCode = code;
          return this;
        },
        setHeader() {},
        send() {},
        json(body: unknown) {
          jsonBody = body;
        },
      };

      await messengerHandler(
        {
          method: 'POST',
          headers: { 'x-hub-signature-256': sig },
          body: rawBody,
        },
        res
      );

      assert.equal(statusCode, 200);
      assert.deepEqual(jsonBody, { ok: true, processed: 1 });
      assert.equal(
        calledUrls.some((u) => u.includes('api.github.com') && u.includes('/contents/')),
        false,
        `No debería escribir en GitHub: ${calledUrls.join(', ')}`
      );
      assert.equal(
        calledUrls.some((u) => u.includes('api.telegram.org') && u.includes('/sendMessage')),
        true,
        'Debería reenviar el reporte de forma privada a Telegram'
      );
    } finally {
      globalThis.fetch = origFetch;
      for (const [k, v] of Object.entries(prevEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });
});
