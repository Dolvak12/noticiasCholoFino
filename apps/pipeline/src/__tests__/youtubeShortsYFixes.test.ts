import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lookupOfflineEcuadorCoord } from '../media/osmMapGenerator.js';
import { publishVideoToYoutubeShorts } from '../publish/youtubeShortsPublisher.js';

const ORIGINAL_ENV = {
  ENABLE_YT_SHORTS_AUTOPUBLISH: process.env.ENABLE_YT_SHORTS_AUTOPUBLISH,
  YT_CLIENT_ID: process.env.YT_CLIENT_ID,
  YT_CLIENT_SECRET: process.env.YT_CLIENT_SECRET,
  YT_REFRESH_TOKEN: process.env.YT_REFRESH_TOKEN,
};

afterEach(() => {
  for (const [k, v] of Object.entries(ORIGINAL_ENV)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

describe('PR #240 — YouTube Shorts opt-in y corrección de corredor Molleturo', () => {
  it('lookupOfflineEcuadorCoord resuelve corredores con guiones como Vía Cuenca - Molleturo', () => {
    const hit = lookupOfflineEcuadorCoord(
      'Vía Cuenca - Molleturo - Puerto Inca, Jesús María',
      true
    );
    assert.ok(hit, 'Debe resolver el corredor Molleturo offline');
    assert.ok(hit.lat < -2.6 && hit.lat > -3.1);
    assert.ok(hit.lon < -79.2 && hit.lon > -79.6);
  });

  it('publishVideoToYoutubeShorts respeta opt-in (0 fetch) y ejecuta OAuth2 + resumable upload sin filtrar secretos', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'cholofino-yt-short-'));
    try {
      const videoPath = join(tmp, 'short.mp4');
      writeFileSync(videoPath, Buffer.from('fake-mp4-binary-payload'));

      let calls = 0;
      delete process.env.ENABLE_YT_SHORTS_AUTOPUBLISH;
      const disabled = await publishVideoToYoutubeShorts({
        videoPath,
        title: 'Prueba #Shorts',
        description: 'Descripción',
        fetchFn: (async () => {
          calls += 1;
          return new Response('{}', { status: 200 });
        }) as typeof fetch,
      });
      assert.equal(disabled.skipped, true);
      assert.equal(calls, 0);

      const secretClient = 'yt_client_secret_never_leak';
      const secretRefresh = 'yt_refresh_token_never_leak';
      process.env.ENABLE_YT_SHORTS_AUTOPUBLISH = 'true';
      process.env.YT_CLIENT_ID = 'yt-client-id';
      process.env.YT_CLIENT_SECRET = secretClient;
      process.env.YT_REFRESH_TOKEN = secretRefresh;

      const urls: string[] = [];
      let sawBearer = '';
      const ok = await publishVideoToYoutubeShorts({
        videoPath,
        title: 'Agua en Sayausí #Shorts',
        description: 'Nota completa en https://cholofino.com/',
        tags: ['Cuenca', 'ETAPA'],
        fetchFn: (async (url: string | URL | Request, init?: RequestInit) => {
          const s = String(url);
          urls.push(s);
          if (s.includes('oauth2.googleapis.com/token')) {
            return new Response(JSON.stringify({ access_token: 'yt_access_tok_123' }), {
              status: 200,
            });
          }
          if (s.includes('uploadType=resumable')) {
            sawBearer = new Headers(init?.headers).get('authorization') || '';
            return new Response('', {
              status: 200,
              headers: { location: 'https://www.googleapis.com/upload/youtube/v3/session/abc' },
            });
          }
          return new Response(JSON.stringify({ id: 'SHORT_ID_42' }), { status: 200 });
        }) as typeof fetch,
      });

      assert.equal(ok.ok, true);
      assert.equal(ok.videoId, 'SHORT_ID_42');
      assert.equal(ok.videoUrl, 'https://www.youtube.com/shorts/SHORT_ID_42');
      assert.equal(sawBearer, 'Bearer yt_access_tok_123');
      assert.equal(urls.length, 3);

      const fail = await publishVideoToYoutubeShorts({
        videoPath,
        title: 'Fallo #Shorts',
        description: 'Error',
        fetchFn: (async () =>
          new Response(`bad ${secretClient} ${secretRefresh}`, { status: 500 })) as typeof fetch,
      });
      assert.equal(fail.ok, false);
      const serialized = JSON.stringify(fail);
      assert.equal(serialized.includes(secretClient), false);
      assert.equal(serialized.includes(secretRefresh), false);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
