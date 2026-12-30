import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const RAIZ = resolve(import.meta.dirname, '../../../..');
const leer = (r: string) => readFileSync(resolve(RAIZ, r), 'utf-8');
const DUENO = '135841023+Dolvak12@users.noreply.github.com';

describe('el sistema sigue publicando con el repositorio privado', () => {
  it('todo lo que guarda noticias firma con la cuenta dueña de Vercel', () => {
    for (const f of ['scripts/worker-loop.sh', '.gitlab-ci.yml', '.github/workflows/auto-publish.yml', '.github/workflows/reel-ingest.yml']) {
      const correos = [...leer(f).matchAll(/git config user\.email "([^"]+)"/g)].map((m) => m[1]);
      assert.ok(correos.length > 0, f);
      assert.deepEqual([...new Set(correos)], [DUENO], f);
    }
  });

  it('las órdenes del worker dejan esa firma en el commit', () => {
    const dir = mkdtempSync(join(tmpdir(), 'firma-'));
    try {
      const git = (...a: string[]) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' }).trim();
      git('init', '-q');
      const ordenes = leer('scripts/worker-loop.sh').split('\n').filter((l) => /^\s*git config user\./.test(l)).join('\n');
      execFileSync('bash', ['-c', ordenes], { cwd: dir });
      const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
      execFileSync('git', ['-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'x'], { cwd: dir, env });
      assert.equal(git('log', '-1', '--format=%ae|%ce'), `${DUENO}|${DUENO}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('la web no enlaza archivos guardados en GitHub', () => {
    assert.ok(!/releases\/tags|browser_download_url/.test(leer('apps/web/src/pages/videos/index.astro')));
  });

  it('el video de emergencia va primero al almacén propio', () => {
    const src = leer('apps/pipeline/src/publish/fbPublisher.ts');
    assert.match(src, /await uploadVideoToR2IfConfigured\(input\.videoPath\)\) \?\? \(await uploadVideoToGitHubRelease/);
  });

  it('distingue una clave que sirve de una que solo alcanza a lo público', async () => {
    const { veredicto } = await import(pathToFileURL(resolve(RAIZ, 'scripts/revisar-clave-github.mjs')).href);
    assert.equal(veredicto(200, 'repo, workflow', true).sirve, true);
    assert.equal(veredicto(200, 'public_repo', true).sirve, false);
    assert.equal(veredicto(200, null, true).sirve, true);
    assert.equal(veredicto(200, 'repo', false).sirve, false);
    assert.equal(veredicto(401, null, false).sirve, false);
  });
});
