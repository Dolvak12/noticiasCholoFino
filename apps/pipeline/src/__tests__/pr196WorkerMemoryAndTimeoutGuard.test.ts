import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../../..');

describe('PR #196 · Estabilidad RAM/timeout en Oracle (sin romper funciones existentes)', () => {
  it('worker-loop.sh configura techo de heap Node (--max-old-space-size) y usa limit=1 solo en ciclos con video', () => {
    const loop = readFileSync(resolve(REPO_ROOT, 'scripts/worker-loop.sh'), 'utf-8');
    assert.ok(loop.includes('NODE_MAX_OLD_SPACE_MB:-448'), 'Debe definir techo por defecto de 448 MB para V8');
    assert.ok(loop.includes('--max-old-space-size='), 'Debe exportar NODE_OPTIONS con --max-old-space-size');
    assert.ok(loop.includes('WEB_MAX_ARTICLES_PER_CYCLE:-2'), 'Debe preservar el lote regular de 2 notas sin video');
    assert.ok(
      loop.includes('WEB_VIDEO_MAX_ARTICLES_PER_CYCLE:-1'),
      'Debe usar limit=1 por defecto en ciclos pesados --with-video'
    );
    assert.ok(
      loop.includes('--limit="$VIDEO_RUN_LIMIT" --with-video'),
      'La invocación --with-video debe usar VIDEO_RUN_LIMIT'
    );
  });

  it('fetcher.ts acota etagCache en memoria y evita retener cuerpos HTML gigantes', () => {
    const fetcherSrc = readFileSync(resolve(REPO_ROOT, 'apps/pipeline/src/ingest/fetcher.ts'), 'utf-8');
    assert.ok(fetcherSrc.includes('MAX_ETAG_CACHE_ENTRIES'), 'etagCache debe tener tope de entradas');
    assert.ok(fetcherSrc.includes('MAX_ETAG_CACHE_BODY_CHARS'), 'etagCache debe omitir cuerpos gigantes');
    assert.ok(fetcherSrc.includes('etagCache.delete(oldestKey)'), 'etagCache debe evictar entradas viejas');
  });

  it('run.ts incluye presupuesto blando de tiempo por corrida y timeout por candidato en enrichCluster', () => {
    const runSrc = readFileSync(resolve(REPO_ROOT, 'apps/pipeline/src/run.ts'), 'utf-8');
    assert.ok(runSrc.includes('PIPELINE_SOFT_DEADLINE_MINUTES'), 'Debe existir corte limpio antes de timeout 60m');
    assert.ok(runSrc.includes('ENRICH_CLUSTER_TIMEOUT_MS'), 'Debe existir timeout acotado para enrichCluster');
    assert.ok(runSrc.includes('clearTimeout(enrichTimer)'), 'Debe limpiar el timer de enrichCluster en finally');
  });
});
