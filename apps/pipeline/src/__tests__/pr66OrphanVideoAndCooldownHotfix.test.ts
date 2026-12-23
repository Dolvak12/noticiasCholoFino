import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../../..');

function extractShouldRunVideoCycleNodeScript(workerLoopSrc: string): string {
  const fnMatch = workerLoopSrc.match(
    /should_run_video_cycle\(\)\s*\{\s*node -e "([^"]+)"/
  );
  assert.ok(fnMatch?.[1], 'No se encontró el cuerpo node -e de should_run_video_cycle en worker-loop.sh');
  return fnMatch[1];
}

function evalVideoCycleSnippet(
  snippet: string,
  outboxItems: Array<Record<string, unknown>>,
  existingLocalVideoRelPaths: string[] = []
): string {
  const tmpRoot = mkdtempSync(join(tmpdir(), 'cholofino-pr66-'));
  try {
    mkdirSync(resolve(tmpRoot, 'data'), { recursive: true });
    writeFileSync(resolve(tmpRoot, 'data/outbox.json'), JSON.stringify(outboxItems, null, 2), 'utf8');
    for (const relPath of existingLocalVideoRelPaths) {
      const full = resolve(tmpRoot, relPath);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, 'fake-mp4', 'utf8');
    }
    const out = execFileSync(process.execPath, ['-e', snippet, '0'], {
      cwd: tmpRoot,
      encoding: 'utf8',
    });
    return out.trim();
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
}

describe('PR #66 — Ignorar videos huérfanos en should_run_video_cycle y aplicar cooldowns 90/30/5m en caliente', () => {
  it('should_run_video_cycle ignora videos huérfanos sin MP4 local ni nativeVideoUrl y solo bloquea con videos reproducibles', () => {
    const loopSrc = readFileSync(resolve(REPO_ROOT, 'scripts/worker-loop.sh'), 'utf-8');
    const snippet = extractShouldRunVideoCycleNodeScript(loopSrc);
    const nowIso = new Date().toISOString();
    const prevDispatchedPhoto = {
      slug: '2026-12-13-prev-photo',
      status: 'done',
      mode: 'photo',
      createdAt: nowIso,
      updatedAt: new Date(Date.now() - 10 * 60000).toISOString(),
    };
    const prevDispatchedVideo = {
      slug: '2026-12-13-prev-video',
      status: 'done',
      mode: 'video',
      createdAt: nowIso,
      updatedAt: new Date(Date.now() - 10 * 60000).toISOString(),
    };

    // Escenario 1: 2 videos huérfanos de GitLab (/builds/..., sin nativeVideoUrl) + último fue foto -> NO bloquea ('1')
    assert.equal(
      evalVideoCycleSnippet(snippet, [
        prevDispatchedPhoto,
        {
          slug: '2026-12-13-orphan-1',
          status: 'pending',
          mode: 'video',
          videoPath: '/builds/antonioalvar500/noticias-cholo-fino/apps/pipeline/out/videos/a.mp4',
          createdAt: nowIso,
        },
        {
          slug: '2026-12-13-orphan-2',
          status: 'pending',
          mode: 'video',
          videoPath: '/builds/antonioalvar500/noticias-cholo-fino/apps/pipeline/out/videos/b.mp4',
          createdAt: nowIso,
        },
      ]),
      '1'
    );

    // Escenario 2: 1 local existente + 1 remoto R2 https:// + último fue foto -> bloquea ('0')
    assert.equal(
      evalVideoCycleSnippet(
        snippet,
        [
          prevDispatchedPhoto,
          {
            slug: '2026-12-13-local-ok',
            status: 'pending',
            mode: 'video',
            videoPath: '/app/apps/pipeline/out/videos/ok.mp4',
            createdAt: nowIso,
          },
          {
            slug: '2026-12-13-r2-ok',
            status: 'pending',
            mode: 'video',
            videoPath: '/builds/other/apps/pipeline/out/videos/missing.mp4',
            nativeVideoUrl: 'https://cdn.example/v.mp4',
            createdAt: nowIso,
          },
        ],
        ['apps/pipeline/out/videos/ok.mp4']
      ),
      '0'
    );

    // Escenario 3: 1 video real pendiente (nativeVideoUrl) + último fue video -> bloquea ('0')
    assert.equal(
      evalVideoCycleSnippet(snippet, [
        prevDispatchedVideo,
        {
          slug: '2026-12-13-r2-only',
          status: 'pending',
          mode: 'video',
          nativeVideoUrl: 'https://cdn.example/v2.mp4',
          createdAt: nowIso,
        },
      ]),
      '0'
    );

    // Escenario 4: 1 video huérfano + 0 reales + último fue foto -> NO bloquea ('1')
    assert.equal(
      evalVideoCycleSnippet(snippet, [
        prevDispatchedPhoto,
        {
          slug: '2026-12-13-orphan-solo',
          status: 'pending',
          mode: 'video',
          videoPath: '/builds/antonioalvar500/noticias-cholo-fino/apps/pipeline/out/videos/solo.mp4',
          createdAt: nowIso,
        },
      ]),
      '1'
    );
  });

  it('worker-loop.sh fija defaults 8/día y 120m regular sin pisar overrides', () => {
    const loopSrc = readFileSync(resolve(REPO_ROOT, 'scripts/worker-loop.sh'), 'utf-8');
    assert.ok(loopSrc.includes('export FB_MAX_DAILY_POSTS="8"'));
    assert.ok(loopSrc.includes('export FB_MIN_POST_GAP_MINUTES="120"'));
    assert.ok(!loopSrc.includes('export FB_MIN_POST_GAP_MINUTES="90"'));
    assert.ok(loopSrc.includes('"${FB_BREAKING_MIN_GAP_MINUTES:-}" = "45"'));
    assert.ok(loopSrc.includes('export FB_BREAKING_MIN_GAP_MINUTES="30"'));
    assert.ok(loopSrc.includes('export FB_VIOLENCE_MIN_GAP_MINUTES="5"'));
  });

  it('docker-compose.worker.yml fija los valores por defecto actualizados 2400, 8, 120, 30 y 5', () => {
    const composeSrc = readFileSync(resolve(REPO_ROOT, 'docker-compose.worker.yml'), 'utf-8');
    assert.ok(composeSrc.includes('PIPELINE_INTERVAL_SECONDS: "${PIPELINE_INTERVAL_SECONDS:-2400}"'));
    assert.ok(composeSrc.includes('FB_MAX_DAILY_POSTS: "${FB_MAX_DAILY_POSTS:-8}"'));
    assert.ok(composeSrc.includes('FB_MIN_POST_GAP_MINUTES: "${FB_MIN_POST_GAP_MINUTES:-120}"'));
    assert.ok(composeSrc.includes('FB_BREAKING_MIN_GAP_MINUTES: "${FB_BREAKING_MIN_GAP_MINUTES:-30}"'));
    assert.ok(composeSrc.includes('FB_VIOLENCE_MIN_GAP_MINUTES: "${FB_VIOLENCE_MIN_GAP_MINUTES:-5}"'));
  });

  it('flushOutbox.ts reclasifica item.mode = "photo" y borra videoPath al degradar un video no violento a foto', () => {
    const flushSrc = readFileSync(resolve(REPO_ROOT, 'apps/pipeline/src/flushOutbox.ts'), 'utf-8');
    assert.ok(flushSrc.includes("if (item.mode === 'video') {\n            item.mode = 'photo';\n            delete item.videoPath;\n          }") || flushSrc.includes("if (item.mode === 'video') {\r\n            item.mode = 'photo';\r\n            delete item.videoPath;\r\n          }"));
  });
});
