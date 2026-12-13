import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../../..');

function readRepoFile(relPath: string): string {
  return readFileSync(resolve(REPO_ROOT, relPath), 'utf8');
}

describe('PR #57 — Desbloqueo de Reels diferidos, bloqueo de legacy y edge-tts>=7.4.2', () => {
  it('run.ts permite renderizar el Reel cuando --defer-social está activo aunque el cupo diario de FB esté lleno', () => {
    const src = readRepoFile('apps/pipeline/src/run.ts');
    assert.ok(
      src.includes('(args.forceFb || args.deferSocial || fbCapAllowsVideo)'),
      'run.ts debe evaluar args.deferSocial para pre-renderizar Reels aunque fbCapAllowsVideo sea false'
    );
  });

  it('auto-publish.yml y reel-ingest.yml fuerzan VIDEO_ENGINE=editorial, edge-tts>=7.4.2 y yt-dlp', () => {
    for (const relPath of [
      '.github/workflows/auto-publish.yml',
      '.github/workflows/reel-ingest.yml',
    ]) {
      const yml = readRepoFile(relPath);
      assert.ok(yml.includes('"edge-tts>=7.4.2"'), `${relPath} debe instalar edge-tts>=7.4.2`);
      assert.ok(yml.includes('yt-dlp'), `${relPath} debe instalar yt-dlp`);
      assert.ok(yml.includes('VIDEO_ENGINE: editorial'), `${relPath} debe fijar VIDEO_ENGINE: editorial`);
    }
  });

  it('Dockerfile.worker y scripts/worker-loop.sh bloquean fallback legacy y aseguran edge-tts>=7.4.2', () => {
    const dockerfile = readRepoFile('Dockerfile.worker');
    assert.ok(
      dockerfile.includes('ENV VIDEO_ENGINE=editorial'),
      'Dockerfile.worker debe definir ENV VIDEO_ENGINE=editorial'
    );
    assert.ok(
      dockerfile.includes('"edge-tts>=7.4.2"'),
      'Dockerfile.worker debe fijar edge-tts>=7.4.2'
    );

    const loop = readRepoFile('scripts/worker-loop.sh');
    assert.ok(
      loop.includes('export VIDEO_ENGINE="editorial"'),
      'worker-loop.sh debe exportar VIDEO_ENGINE="editorial" si está vacío o en legacy'
    );
    assert.ok(
      loop.includes('"edge-tts>=7.4.2"'),
      'worker-loop.sh debe verificar/actualizar edge-tts>=7.4.2 en caliente al iniciar'
    );
  });
});
