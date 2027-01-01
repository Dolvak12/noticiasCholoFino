import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { buscarAntecedentes, limpiarCacheAntecedentes } from '../editorial/redaccion.js';
import {
  findDuplicateInRecentFacebookPosts,
  publishVideoToFacebookPage,
} from '../publish/fbPublisher.js';
import { metaAuthHeaders, resolveFbGraphVersion } from '../publish/metaGraph.js';
import { loadOutbox, OUTBOX_MAX_ITEMS, saveOutbox } from '../publish/outbox.js';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');

function collectTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '__tests__' || entry.name === 'node_modules' || entry.name === 'dist') continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectTsFiles(full));
    else if (entry.name.endsWith('.ts')) out.push(full);
  }
  return out;
}

describe('PR 1 · Saneamiento P0 y rendimiento 2027', () => {
  it('resolveFbGraphVersion usa v24.0 por defecto y respeta FB_GRAPH_VERSION; metaAuthHeaders usa Bearer', () => {
    assert.equal(resolveFbGraphVersion(undefined), 'v24.0');
    assert.equal(resolveFbGraphVersion('   '), 'v24.0');
    assert.equal(resolveFbGraphVersion('v25.0'), 'v25.0');
    assert.deepEqual(metaAuthHeaders('tok_123', { 'Content-Type': 'application/json' }), {
      'Content-Type': 'application/json',
      Authorization: 'Bearer tok_123',
    });
  });

  it('ningún archivo de producción en apps/pipeline/src ni api/ pasa access_token en URL ni usa fallback v22.0', () => {
    const files = [
      ...collectTsFiles(resolve(REPO_ROOT, 'apps/pipeline/src')),
      ...collectTsFiles(resolve(REPO_ROOT, 'api')),
    ];
    for (const file of files) {
      const src = readFileSync(file, 'utf-8');
      assert.equal(
        /[?&]access_token=/.test(src),
        false,
        `No debe pasar access_token en querystring: ${file}`
      );
      assert.equal(
        /\|\|\s*['"]v22\.0['"]/.test(src),
        false,
        `No debe usar fallback v22.0: ${file}`
      );
    }
  });

  it('fbPublisher usa maxAttempts=1 en mutaciones y bloquea fallback /videos si reel_finish es ambiguo', async () => {
    const fbSrc = readFileSync(
      resolve(REPO_ROOT, 'apps/pipeline/src/publish/fbPublisher.ts'),
      'utf-8'
    );
    for (const op of ['publish_photo', 'carousel_publish_feed', 'reel_finish', 'publish_video_fallback', 'story_publish']) {
      const idx = fbSrc.indexOf(`'${op}'`);
      assert.ok(idx > 0, `Debe existir operación ${op}`);
      const snippet = fbSrc.slice(idx, idx + 320);
      assert.match(snippet, /,\s*1(?:\s*,|\s*\n)/, `${op} debe usar maxAttempts = 1`);
    }

    const tmp = mkdtempSync(join(tmpdir(), 'cf-p0-fb-'));
    const videoPath = join(tmp, 'clip.mp4');
    writeFileSync(videoPath, Buffer.from('fake-mp4-bytes'));
    const origFetch = globalThis.fetch;
    const prevEnv = {
      FB_PAGE_ID: process.env.FB_PAGE_ID,
      FB_PAGE_TOKEN: process.env.FB_PAGE_TOKEN,
      ZAPIER_VIDEO_WEBHOOK_URL: process.env.ZAPIER_VIDEO_WEBHOOK_URL,
      FB_GRAPH_VERSION: process.env.FB_GRAPH_VERSION,
    };

    try {
      process.env.FB_PAGE_ID = '123456';
      process.env.FB_PAGE_TOKEN = 'test_token';
      delete process.env.ZAPIER_VIDEO_WEBHOOK_URL;
      delete process.env.FB_GRAPH_VERSION;

      // Caso 1: reel_finish responde HTTP 500 -> resultado ambiguo -> NO fallback /videos
      let calledUrls: string[] = [];
      globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        calledUrls.push(url);
        if (url.includes('/video_reels')) {
          const bodyStr = init?.body ? init.body.toString() : '';
          if (bodyStr.includes('upload_phase=start')) {
            return new Response(
              JSON.stringify({ video_id: 'vid_999', upload_url: 'https://rupload.facebook.com/upload/999' }),
              { status: 200, headers: { 'Content-Type': 'application/json' } }
            );
          }
          if (bodyStr.includes('upload_phase=finish')) {
            return new Response(JSON.stringify({ error: { message: 'Internal error' } }), { status: 500 });
          }
        }
        if (url.includes('rupload.facebook.com')) {
          return new Response(JSON.stringify({ success: true }), { status: 200 });
        }
        throw new Error(`Llamada inesperada a ${url}`);
      }) as typeof fetch;

      await assert.rejects(
        () =>
          publishVideoToFacebookPage({
            videoPath,
            title: 'Prueba Reel ambiguo',
            description: 'Descripción de prueba',
            articleUrl: 'https://cholofino.com/noticias/prueba/',
            tags: ['cuenca'],
            category: 'cuenca',
            zone: 'Cuenca',
            dryRun: false,
          }),
        /reel_finish_ambiguous_no_fallback/
      );
      assert.equal(
        calledUrls.some((u) => u.includes('/videos')),
        false,
        `NO debe caer a /videos ante HTTP 500 en reel_finish: ${calledUrls.join(', ')}`
      );
      assert.equal(
        calledUrls.filter((u) => u.includes('/video_reels')).length,
        2,
        'Debe haber exactamente 1 start y 1 finish (sin reintentos)'
      );
      assert.ok(calledUrls.every((u) => u.includes('/v24.0/') || u.includes('rupload.facebook.com')));

      // Caso 2: reel_start falla con HTTP 400 -> SÍ permite fallback a /videos (1 intento)
      calledUrls = [];
      globalThis.fetch = (async (input: string | URL | Request) => {
        const url = String(input);
        calledUrls.push(url);
        if (url.includes('/video_reels')) {
          return new Response(JSON.stringify({ error: { message: 'Bad request' } }), { status: 400 });
        }
        if (url.includes('/videos')) {
          return new Response(JSON.stringify({ id: 'fb_vid_fallback_1' }), { status: 200 });
        }
        if (url.includes('/comments')) {
          return new Response(JSON.stringify({ id: 'cmt_1' }), { status: 200 });
        }
        throw new Error(`Llamada inesperada a ${url}`);
      }) as typeof fetch;

      const resFallback = await publishVideoToFacebookPage({
        videoPath,
        title: 'Prueba fallback válido',
        description: 'Descripción de prueba',
        articleUrl: 'https://cholofino.com/noticias/prueba-fallback/',
        tags: ['cuenca'],
        category: 'cuenca',
        zone: 'Cuenca',
        dryRun: false,
      });
      assert.equal(resFallback.published, true);
      assert.equal(resFallback.videoId, 'fb_vid_fallback_1');
      assert.equal(calledUrls.filter((u) => u.includes('/videos')).length, 1);
    } finally {
      globalThis.fetch = origFetch;
      for (const [k, v] of Object.entries(prevEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('api/fb-messenger.ts exige transparencia de IA y envía Authorization Bearer', () => {
    const src = readFileSync(resolve(REPO_ROOT, 'api/fb-messenger.ts'), 'utf-8');
    assert.equal(src.includes('PROHIBIDO decir "Hola, soy un asistente virtual"'), false);
    assert.match(src, /TRANSPARENCIA OBLIGATORIA/);
    assert.match(src, /Authorization:\s*`Bearer \$\{pageToken\}`/);
    assert.equal(/\?access_token=/.test(src), false);
    assert.match(src, /'v24\.0'/);
  });

  it('vercel.json redirige /nosotros/ y /metodologia/, y worker-loop.sh persiste video-brand-memory.json', () => {
    const vercel = JSON.parse(readFileSync(resolve(REPO_ROOT, 'vercel.json'), 'utf-8')) as {
      redirects?: Array<{ source: string; destination: string; permanent?: boolean }>;
    };
    const redirects = vercel.redirects || [];
    assert.ok(redirects.some((r) => r.source === '/nosotros/' && r.destination === '/sobre/' && r.permanent === true));
    assert.ok(redirects.some((r) => r.source === '/metodologia/' && r.destination === '/sobre/#principios' && r.permanent === true));

    const loop = readFileSync(resolve(REPO_ROOT, 'scripts/worker-loop.sh'), 'utf-8');
    assert.ok(loop.includes('data/video-brand-memory.json'));
  });

  it('outbox.ts realiza escritura atómica, retiene hasta 150 ítems y respalda JSON corrupto', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'cf-p0-outbox-'));
    try {
      assert.equal(OUTBOX_MAX_ITEMS, 150);
      const items = Array.from({ length: 160 }, (_, i) => ({
        id: `slug-${i}`,
        slug: `slug-${i}`,
        articleUrl: `https://cholofino.com/noticias/slug-${i}/`,
        mode: 'photo' as const,
        title: `Nota ${i}`,
        caption: `Caption ${i}`,
        tags: [],
        categoryLabel: 'Cuenca',
        zone: 'Cuenca',
        fbCardPath: 'a.jpg',
        storyCardPath: 'b.jpg',
        storyImageUrl: 'https://cholofino.com/b.jpg',
        status: 'done' as const,
        attempts: 1,
        createdAt: '2027-01-01T00:00:00Z',
        updatedAt: '2027-01-01T00:00:00Z',
      }));
      saveOutbox(tmp, items);
      const loaded = loadOutbox(tmp);
      assert.equal(loaded.length, 150);
      assert.equal(loaded[0]?.slug, 'slug-10');
      assert.equal(
        readdirSync(join(tmp, 'data')).some((f) => f.includes('.tmp.')),
        false,
        'No debe quedar archivo temporal tras renameSync'
      );

      writeFileSync(join(tmp, 'data/outbox.json'), '{corrupt json!!!', 'utf-8');
      const afterCorrupt = loadOutbox(tmp);
      assert.deepEqual(afterCorrupt, []);
      assert.ok(
        readdirSync(join(tmp, 'data')).some((f) => f.startsWith('outbox.corrupt.')),
        'Debe crear respaldo outbox.corrupt.*.json'
      );
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('buscarAntecedentes usa caché válida, respeta distintos ahora e invalida al crear un nuevo .md', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'cf-p0-cache-'));
    const newsDir = join(tmp, 'apps/web/src/content/news');
    mkdirSync(newsDir, { recursive: true });
    limpiarCacheAntecedentes();

    const writeNote = (slug: string, title: string, summary: string, publishedAt: string) => {
      writeFileSync(
        join(newsDir, `${slug}.md`),
        [
          '---',
          `slug: ${slug}`,
          `title: "${title}"`,
          `summary: "${summary}"`,
          `publishedAt: "${publishedAt}"`,
          'keyPoints:',
          '  - "Controles desde las 06:00 en Cuenca"',
          '---',
          '',
          'Cuerpo extenso que no debería requerirse para el frontmatter.',
          '',
        ].join('\n'),
        'utf-8'
      );
    };

    try {
      writeNote(
        '2026-12-20-ordenanza-motos',
        'Ordenanza que prohíbe dos ocupantes en moto en Cuenca entra en debate',
        'Concejo analiza sanciones para motocicletas con acompañantes.',
        '2026-12-20T10:00:00Z'
      );
      const query = {
        title: 'Arrancan operativos a dos ocupantes en moto por ordenanza en Cuenca',
        summary: 'La EMOV controla motocicletas con acompañantes.',
      };

      const r1 = buscarAntecedentes(tmp, query, { ahora: new Date('2026-12-22T12:00:00Z'), minimo: 1 });
      const r2 = buscarAntecedentes(tmp, query, { ahora: new Date('2026-12-22T12:00:00Z'), minimo: 1 });
      assert.deepEqual(r1, r2);
      assert.equal(r1.length, 1);

      // Otro "ahora" fuera de ventana de 45 días no debe devolver la nota desde la caché
      const rOld = buscarAntecedentes(tmp, query, { ahora: new Date('2027-04-01T12:00:00Z'), minimo: 1 });
      assert.equal(rOld.length, 0);

      // Agregar una nueva nota debe invalidar la caché de inmediato
      writeNote(
        '2026-12-21-ordenanza-motos-aprobada',
        'Aprobada ordenanza de dos ocupantes en moto en Cuenca',
        'Controles de EMOV aplicarán sanciones a motocicletas con acompañantes.',
        '2026-12-21T15:00:00Z'
      );
      const r3 = buscarAntecedentes(tmp, query, { ahora: new Date('2026-12-22T12:00:00Z'), minimo: 1 });
      assert.equal(r3.length, 2);
      assert.equal(existsSync(join(newsDir, '2026-12-21-ordenanza-motos-aprobada.md')), true);
    } finally {
      limpiarCacheAntecedentes();
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('bloquea también Zapier Nivel 2 cuando reel_finish falla de forma ambigua (HTTP 500)', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'cf-p0-zapier-'));
    const videoPath = join(tmp, 'clip.mp4');
    writeFileSync(videoPath, Buffer.from('fake-mp4-bytes'));
    const origFetch = globalThis.fetch;
    const prevEnv = {
      FB_PAGE_ID: process.env.FB_PAGE_ID,
      FB_PAGE_TOKEN: process.env.FB_PAGE_TOKEN,
      ZAPIER_VIDEO_WEBHOOK_URL: process.env.ZAPIER_VIDEO_WEBHOOK_URL,
      FB_GRAPH_VERSION: process.env.FB_GRAPH_VERSION,
    };

    const calledUrls: string[] = [];
    try {
      process.env.FB_PAGE_ID = '123456';
      process.env.FB_PAGE_TOKEN = 'test_token_zap';
      process.env.ZAPIER_VIDEO_WEBHOOK_URL = 'https://hooks.zapier.com/hooks/catch/test/no-call';
      delete process.env.FB_GRAPH_VERSION;

      globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        calledUrls.push(url);
        if (url.includes('/video_reels')) {
          const bodyStr = init?.body ? init.body.toString() : '';
          if (bodyStr.includes('upload_phase=start')) {
            return new Response(
              JSON.stringify({ video_id: 'vid_zap_1', upload_url: 'https://rupload.facebook.com/upload/zap1' }),
              { status: 200, headers: { 'Content-Type': 'application/json' } }
            );
          }
          if (bodyStr.includes('upload_phase=finish')) {
            return new Response(JSON.stringify({ error: { message: 'Upstream 500' } }), { status: 500 });
          }
        }
        if (url.includes('rupload.facebook.com')) {
          return new Response(JSON.stringify({ success: true }), { status: 200 });
        }
        throw new Error(`Llamada inesperada a ${url}`);
      }) as typeof fetch;

      await assert.rejects(
        () =>
          publishVideoToFacebookPage({
            videoPath,
            title: 'Prueba bloqueo Zapier',
            description: 'Descripción de prueba',
            articleUrl: 'https://cholofino.com/noticias/prueba-zapier/',
            tags: ['cuenca'],
            category: 'cuenca',
            zone: 'Cuenca',
            dryRun: false,
          }),
        /reel_finish_ambiguous_no_fallback/
      );
      assert.equal(calledUrls.some((u) => u.includes('/videos')), false, 'NO debe llamar a /videos');
      assert.equal(
        calledUrls.some((u) => u.includes('hooks.zapier.com')),
        false,
        `NO debe escalar a Zapier ante reel_finish ambiguo: ${calledUrls.join(', ')}`
      );
    } finally {
      globalThis.fetch = origFetch;
      for (const [k, v] of Object.entries(prevEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('findDuplicateInRecentFacebookPosts consulta /video_reels además de /posts con Bearer header', async () => {
    const origFetch = globalThis.fetch;
    const prevEnv = {
      FB_PAGE_ID: process.env.FB_PAGE_ID,
      FB_PAGE_TOKEN: process.env.FB_PAGE_TOKEN,
      FB_GRAPH_VERSION: process.env.FB_GRAPH_VERSION,
    };

    const requests: Array<{ url: string; auth: string | null }> = [];
    const title = 'Deportivo Cuenca confirma refuerzo para la temporada 2027 en el estadio Alejandro Serrano';
    try {
      process.env.FB_PAGE_ID = '123456';
      process.env.FB_PAGE_TOKEN = 'test_token_dedup';
      delete process.env.FB_GRAPH_VERSION;

      globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        const headers = new Headers(init?.headers);
        requests.push({ url, auth: headers.get('authorization') });
        if (url.includes('/posts?')) {
          return new Response(JSON.stringify({ data: [] }), { status: 200 });
        }
        if (url.includes('/video_reels?')) {
          return new Response(
            JSON.stringify({
              data: [
                {
                  id: 'reel_live_777',
                  created_time: new Date().toISOString(),
                  description: `${title} — más detalles en cholofino.com/noticias/dc-refuerzo-2027/`,
                },
              ],
            }),
            { status: 200 }
          );
        }
        throw new Error(`Llamada inesperada a ${url}`);
      }) as typeof fetch;

      const res = await findDuplicateInRecentFacebookPosts(
        'https://cholofino.com/noticias/dc-refuerzo-2027/',
        title,
        10,
        title
      );
      assert.equal(res.duplicate, true);
      assert.equal(res.matchedPostId, 'reel_live_777');
      assert.ok(requests.some((r) => r.url.includes('/posts?')), 'Debe consultar /posts');
      assert.ok(requests.some((r) => r.url.includes('/video_reels?')), 'Debe consultar /video_reels');
      for (const r of requests) {
        assert.equal(r.url.includes('access_token='), false, `Sin access_token en URL: ${r.url}`);
        assert.equal(r.auth, 'Bearer test_token_dedup', `Debe enviar Authorization Bearer en ${r.url}`);
      }
    } finally {
      globalThis.fetch = origFetch;
      for (const [k, v] of Object.entries(prevEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  it('detalles residuales: set-fb-token.ps1 en v24.0+Bearer, worker-loop bloquea remotion y fbPublisher sin v22.0', () => {
    const ps1 = readFileSync(resolve(REPO_ROOT, 'scripts/set-fb-token.ps1'), 'utf-8');
    assert.ok(ps1.includes('v24.0'));
    assert.equal(ps1.includes('v22.0'), false);
    assert.equal(ps1.includes('access_token='), false);
    assert.match(ps1, /Authorization\s*=\s*"Bearer \$FbPageToken"/);

    const loop = readFileSync(resolve(REPO_ROOT, 'scripts/worker-loop.sh'), 'utf-8');
    assert.match(loop, /"\$\{VIDEO_ENGINE:-\}"\s*=\s*"remotion"/);
    assert.ok(loop.includes('export VIDEO_ENGINE="editorial"'));

    const fbSrc = readFileSync(resolve(REPO_ROOT, 'apps/pipeline/src/publish/fbPublisher.ts'), 'utf-8');
    assert.equal(fbSrc.includes('v22.0'), false);
  });
});
