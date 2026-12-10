import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import {
  isR2Configured,
  offloadArticleMediaToR2,
  signR2Request,
} from '../media/r2Storage.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../../..');

async function withR2Env<T>(
  overrides: Record<string, string | undefined>,
  fn: () => Promise<T>
): Promise<T> {
  const prev: Record<string, string | undefined> = {};
  for (const k of [
    'R2_ENDPOINT',
    'R2_BUCKET',
    'R2_ACCESS_KEY_ID',
    'R2_SECRET_ACCESS_KEY',
    'R2_PUBLIC_BASE_URL',
  ]) {
    prev[k] = process.env[k];
    if (k in overrides) {
      if (overrides[k] === undefined) delete process.env[k];
      else process.env[k] = overrides[k];
    }
  }
  try {
    return await fn();
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

describe('T7 · Cloudflare R2 Media Offload Storage', () => {
  it('generates valid AWS SigV4 signed headers for Cloudflare R2 S3 endpoint', () => {
    const signed = signR2Request({
      method: 'PUT',
      endpoint: 'https://account123.r2.cloudflarestorage.com',
      bucket: 'cholofino-media',
      objectKey: 'news/nota-prueba-cover.webp',
      accessKeyId: 'test_access_key',
      secretAccessKey: 'test_secret_key',
      body: Buffer.from('hello-r2'),
      contentType: 'image/webp',
      cacheControl: 'public, max-age=31536000, immutable',
      now: new Date('2026-12-06T12:00:00.000Z'),
    });

    assert.equal(
      signed.url,
      'https://account123.r2.cloudflarestorage.com/cholofino-media/news/nota-prueba-cover.webp'
    );
    assert.ok(
      signed.headers.Authorization.startsWith(
        'AWS4-HMAC-SHA256 Credential=test_access_key/20261206/auto/s3/aws4_request, SignedHeaders=cache-control;content-type;host;x-amz-content-sha256;x-amz-date, Signature='
      )
    );
    assert.equal(signed.headers['x-amz-date'], '20261206T120000Z');
  });

  it('keeps local paths unchanged when R2 is not configured or dryRun is enabled', async () => {
    await withR2Env(
      {
        R2_ENDPOINT: undefined,
        R2_BUCKET: undefined,
        R2_ACCESS_KEY_ID: undefined,
        R2_SECRET_ACCESS_KEY: undefined,
        R2_PUBLIC_BASE_URL: undefined,
      },
      async () => {
        assert.equal(isR2Configured(), false);
        const res = await offloadArticleMediaToR2({
          repoRoot: REPO_ROOT,
          webPublicDir: resolve(REPO_ROOT, 'apps/web/public'),
          webCoverRelativePath: '/images/news/a-cover.webp',
          webCoverSmRelativePath: '/images/news/a-cover-sm.webp',
          fbCardRelativePath: '/images/news/a-fb.jpg',
          storyCardRelativePath: '/images/news/a-story.jpg',
          webCoverAbsolutePath: '/tmp/a-cover.webp',
          webCoverSmAbsolutePath: '/tmp/a-cover-sm.webp',
          fbCardAbsolutePath: '/tmp/a-fb.jpg',
          storyCardAbsolutePath: '/tmp/a-story.jpg',
          audioUrl: '/audio/news/a.mp3',
        });
        assert.equal(res.uploadedCount, 0);
        assert.equal(res.coverImage, '/images/news/a-cover.webp');
        assert.equal(res.audioUrl, '/audio/news/a.mp3');
      }
    );
  });

  it('uploads assets to R2, stages FB/Story cards in out/r2-staged, and deletes public binaries only on 200 OK', async () => {
    const tmpRoot = mkdtempSync(join(tmpdir(), 'cholofino-r2-'));
    const origFetch = globalThis.fetch;
    try {
      const webPublicDir = join(tmpRoot, 'apps/web/public');
      const imgDir = join(webPublicDir, 'images/news');
      const audioDir = join(webPublicDir, 'audio/news');
      mkdirSync(imgDir, { recursive: true });
      mkdirSync(audioDir, { recursive: true });

      const coverAbs = join(imgDir, 'slug1-cover.webp');
      const smAbs = join(imgDir, 'slug1-cover-sm.webp');
      const fbAbs = join(imgDir, 'slug1-fb.jpg');
      const storyAbs = join(imgDir, 'slug1-story.jpg');
      const mapAbs = join(imgDir, 'slug1-map.webp');
      const audioAbs = join(audioDir, 'slug1.mp3');

      for (const p of [coverAbs, smAbs, fbAbs, storyAbs, mapAbs, audioAbs]) {
        writeFileSync(p, Buffer.from(`data:${p}`));
      }

      const uploadedKeys: string[] = [];
      globalThis.fetch = (async (input: string | URL | Request) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        uploadedKeys.push(url);
        // Simulate failure only on map upload to verify partial failure safety
        if (url.endsWith('slug1-map.webp')) {
          return new Response('simulated error', { status: 500 });
        }
        return new Response('', { status: 200 });
      }) as typeof fetch;

      await withR2Env(
        {
          R2_ENDPOINT: 'https://acc.r2.cloudflarestorage.com',
          R2_BUCKET: 'cholofino-media',
          R2_ACCESS_KEY_ID: 'key_id',
          R2_SECRET_ACCESS_KEY: 'secret_key',
          R2_PUBLIC_BASE_URL: 'https://pub-test.r2.dev',
        },
        async () => {
          const out = await offloadArticleMediaToR2({
            repoRoot: tmpRoot,
            webPublicDir,
            webCoverRelativePath: '/images/news/slug1-cover.webp',
            webCoverSmRelativePath: '/images/news/slug1-cover-sm.webp',
            fbCardRelativePath: '/images/news/slug1-fb.jpg',
            storyCardRelativePath: '/images/news/slug1-story.jpg',
            webCoverAbsolutePath: coverAbs,
            webCoverSmAbsolutePath: smAbs,
            fbCardAbsolutePath: fbAbs,
            storyCardAbsolutePath: storyAbs,
            mapImageRelativePath: '/images/news/slug1-map.webp',
            audioUrl: '/audio/news/slug1.mp3',
          });

          assert.equal(out.uploadedCount, 5);
          assert.equal(out.coverImage, 'https://pub-test.r2.dev/news/slug1-cover.webp');
          assert.equal(out.coverImageSm, 'https://pub-test.r2.dev/news/slug1-cover-sm.webp');
          assert.equal(out.fbCardImage, 'https://pub-test.r2.dev/news/slug1-fb.jpg');
          assert.equal(out.storyCardImage, 'https://pub-test.r2.dev/news/slug1-story.jpg');
          assert.equal(out.audioUrl, 'https://pub-test.r2.dev/audio/slug1.mp3');
          // Map failed with 500 -> stays local and file preserved on disk
          assert.equal(out.mapImage, '/images/news/slug1-map.webp');
          assert.equal(existsSync(mapAbs), true);
          // Uploaded files deleted from public/
          assert.equal(existsSync(coverAbs), false);
          assert.equal(existsSync(audioAbs), false);
          // Staged copies kept outside public/ for Outbox
          assert.equal(existsSync(out.fbCardLocalPath), true);
          assert.equal(existsSync(out.storyCardLocalPath), true);
          assert.ok(out.fbCardLocalPath.includes('r2-staged'));
        }
      );
    } finally {
      globalThis.fetch = origFetch;
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('keeps local files and relative paths if public HEAD check fails (e.g. HTTP 401)', async () => {
    const tmpRoot = mkdtempSync(join(tmpdir(), 'cholofino-r2-401-'));
    const origFetch = globalThis.fetch;

    try {
      const webPublicDir = resolve(tmpRoot, 'apps/web/public');
      const newsDir = resolve(webPublicDir, 'images/news');
      mkdirSync(newsDir, { recursive: true });

      const coverAbs = resolve(newsDir, 'slug1-cover.webp');
      const fbAbs = resolve(newsDir, 'slug1-fb.jpg');
      writeFileSync(coverAbs, Buffer.from('cover-bytes'));
      writeFileSync(fbAbs, Buffer.from('fb-bytes'));

      globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (init?.method === 'HEAD' || url.startsWith('https://pub-test.r2.dev/')) {
          return new Response('', { status: 401 });
        }
        return new Response('', { status: 200 });
      }) as typeof fetch;

      await withR2Env(
        {
          R2_ENDPOINT: 'https://acc.r2.cloudflarestorage.com',
          R2_BUCKET: 'cholofino-media',
          R2_ACCESS_KEY_ID: 'key_id',
          R2_SECRET_ACCESS_KEY: 'secret_key',
          R2_PUBLIC_BASE_URL: 'https://pub-test.r2.dev',
        },
        async () => {
          const out = await offloadArticleMediaToR2({
            repoRoot: tmpRoot,
            webPublicDir,
            webCoverAbsolutePath: coverAbs,
            webCoverRelativePath: '/images/news/slug1-cover.webp',
            webCoverSmAbsolutePath: resolve(newsDir, 'slug1-cover-sm.webp'),
            webCoverSmRelativePath: '/images/news/slug1-cover-sm.webp',
            fbCardAbsolutePath: fbAbs,
            fbCardRelativePath: '/images/news/slug1-fb.jpg',
            storyCardAbsolutePath: resolve(newsDir, 'slug1-story.jpg'),
            storyCardRelativePath: '/images/news/slug1-story.jpg',
            audioUrl: '',
            dryRun: false,
          });

          assert.equal(out.uploadedCount, 0);
          assert.equal(out.coverImage, '/images/news/slug1-cover.webp');
          assert.equal(out.fbCardImage, '/images/news/slug1-fb.jpg');
          assert.equal(out.fbCardLocalPath, fbAbs);
          assert.equal(existsSync(coverAbs), true);
          assert.equal(existsSync(fbAbs), true);
        }
      );
    } finally {
      globalThis.fetch = origFetch;
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('allows HTTPS audio assets and Meta Pixel origins in vercel.json CSP directives', () => {
    const vercelRaw = readFileSync(resolve(REPO_ROOT, 'vercel.json'), 'utf-8');
    assert.ok(vercelRaw.includes("media-src 'self' blob: data: https:;"));
    assert.ok(vercelRaw.includes('https://m.facebook.com'));
    assert.ok(vercelRaw.includes('https://connect.facebook.net'));
    assert.ok(vercelRaw.includes('https://www.facebook.com https://connect.facebook.net'));
  });

  it('configures permanent 308 redirect from vercel.app to cholofino.com excluding api/ and google verification HTML', () => {
    const vercelConfig = JSON.parse(readFileSync(resolve(REPO_ROOT, 'vercel.json'), 'utf-8')) as {
      redirects?: Array<{
        source: string;
        destination: string;
        permanent: boolean;
        has?: Array<{ type: string; value: string }>;
      }>;
    };
    const redirect = vercelConfig.redirects?.find((r) =>
      r.has?.some((h) => h.type === 'host' && h.value === 'cholofino-noticias.vercel.app')
    );
    assert.ok(redirect);
    assert.equal(redirect.permanent, true);
    assert.equal(redirect.destination, 'https://cholofino.com/$1');
    assert.ok(redirect.source.includes('api/'));
    assert.ok(redirect.source.includes('google'));
  });

  it('uploads MP4 Reel to R2 videos/ and preserves the local MP4 file for Facebook Outbox', async () => {
    const tmpRoot = mkdtempSync(join(tmpdir(), 'cholofino-r2-vid-'));
    const origFetch = globalThis.fetch;
    try {
      const webPublicDir = resolve(tmpRoot, 'apps/web/public');
      const newsDir = resolve(webPublicDir, 'images/news');
      const videosDir = resolve(tmpRoot, 'apps/pipeline/out/videos');
      mkdirSync(newsDir, { recursive: true });
      mkdirSync(videosDir, { recursive: true });

      const coverAbs = resolve(newsDir, 'reel1-cover.webp');
      const fbAbs = resolve(newsDir, 'reel1-fb.jpg');
      const videoAbs = resolve(videosDir, 'reel1.mp4');
      writeFileSync(coverAbs, Buffer.from('cover'));
      writeFileSync(fbAbs, Buffer.from('fb'));
      writeFileSync(videoAbs, Buffer.from('fake-mp4-bytes'));

      const requests: Array<{ url: string; method: string; contentType?: string }> = [];
      globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        const headers = (init?.headers || {}) as Record<string, string>;
        requests.push({
          url,
          method: init?.method || 'GET',
          contentType: headers['Content-Type'] ?? headers['content-type'],
        });
        return new Response('', { status: 200 });
      }) as typeof fetch;

      await withR2Env(
        {
          R2_ENDPOINT: 'https://acc.r2.cloudflarestorage.com',
          R2_BUCKET: 'cholofino-media',
          R2_ACCESS_KEY_ID: 'key_id',
          R2_SECRET_ACCESS_KEY: 'secret_key',
          R2_PUBLIC_BASE_URL: 'https://pub-test.r2.dev',
        },
        async () => {
          const out = await offloadArticleMediaToR2({
            repoRoot: tmpRoot,
            webPublicDir,
            webCoverAbsolutePath: coverAbs,
            webCoverRelativePath: '/images/news/reel1-cover.webp',
            webCoverSmAbsolutePath: resolve(newsDir, 'reel1-cover-sm.webp'),
            webCoverSmRelativePath: '/images/news/reel1-cover-sm.webp',
            fbCardAbsolutePath: fbAbs,
            fbCardRelativePath: '/images/news/reel1-fb.jpg',
            storyCardAbsolutePath: resolve(newsDir, 'reel1-story.jpg'),
            storyCardRelativePath: '/images/news/reel1-story.jpg',
            videoAbsolutePath: videoAbs,
          });

          assert.equal(out.nativeVideoUrl, 'https://pub-test.r2.dev/videos/reel1.mp4');
          assert.equal(existsSync(videoAbs), true, 'MP4 local no debe borrarse porque Outbox FB lo necesita');
          const vidPut = requests.find((r) => r.method === 'PUT' && r.url.endsWith('/videos/reel1.mp4'));
          assert.equal(vidPut?.contentType, 'video/mp4');
        }
      );
    } finally {
      globalThis.fetch = origFetch;
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
