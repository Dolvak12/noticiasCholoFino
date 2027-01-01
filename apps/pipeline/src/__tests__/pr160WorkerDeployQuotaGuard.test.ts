import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');

test('worker-loop.sh usa intervalo intermedio de 30m (1800s) y filtro outbox_has_meaningful_change', () => {
  const loopSrc = readFileSync(resolve(REPO_ROOT, 'scripts/worker-loop.sh'), 'utf8');
  assert.ok(loopSrc.includes('OUTBOX_MID_INTERVAL_SECONDS="${OUTBOX_MID_INTERVAL_SECONDS:-1800}"'));
  assert.ok(loopSrc.includes('elapsed % OUTBOX_MID_INTERVAL_SECONDS'));
  assert.ok(!loopSrc.includes('elapsed % 900'));
  assert.ok(loopSrc.includes('outbox_has_meaningful_change()'));
  assert.ok(loopSrc.includes('outbox_has_meaningful_change ||'));
});

test('worker-loop.sh marca [skip ci] en outbox-mid, outbox y estado diario consolidado', () => {
  const loopSrc = readFileSync(resolve(REPO_ROOT, 'scripts/worker-loop.sh'), 'utf8');

  // Ningún commit de outbox debe omitir [skip ci] ni disparar doble build en Vercel
  const outboxCommits = loopSrc.match(/git commit -m "chore\(worker-l1\): actualizar outbox[^"]*"/g) || [];
  assert.ok(outboxCommits.length >= 2);
  for (const line of outboxCommits) {
    assert.ok(line.includes('[skip ci]'), `Commit de outbox sin [skip ci]: ${line}`);
  }

  // Estado diario consolidado en un único commit + push
  assert.ok(loopSrc.includes('DAILY_STATE_CHANGED=0'));
  assert.ok(loopSrc.includes('push_main_safe "estado-diario"'));
  assert.ok(loopSrc.includes('chore(worker-l1): registrar estado diario (pulso/digest/insights) [skip ci]'));
  assert.ok(!loopSrc.includes('push_main_safe "pulso"'));
  assert.ok(!loopSrc.includes('push_main_safe "digest"'));
  assert.ok(!loopSrc.includes('push_main_safe "insights"'));
});

test('vercel.json conserva ignoreCommand y existen las rutas serverless en api/ (incluyendo control-center)', () => {
  const vercelCfg = JSON.parse(readFileSync(resolve(REPO_ROOT, 'vercel.json'), 'utf8')) as {
    ignoreCommand?: string;
  };
  assert.ok(typeof vercelCfg.ignoreCommand === 'string' && vercelCfg.ignoreCommand.includes('apps/web'));

  const apiFiles = readdirSync(resolve(REPO_ROOT, 'api')).filter((f) => f.endsWith('.ts'));
  assert.equal(apiFiles.length, 9);
  assert.ok(apiFiles.includes('control-center.ts'));
});
