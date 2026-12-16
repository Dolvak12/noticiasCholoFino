import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { markOutboxDeferredReason } from '../publish/outboxPolicy.js';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');

test('markOutboxDeferredReason evita escrituras repetidas de updatedAt cuando la razón de diferimiento no cambia', () => {
  const fixedNow = '2026-12-16T03:00:00.000Z';
  const laterNow = '2026-12-16T03:15:00.000Z';
  const item: { lastError?: string; updatedAt?: string } = {
    updatedAt: '2026-12-15T18:00:00.000Z',
  };

  assert.equal(markOutboxDeferredReason(item, 'fb-daily-cap-9/5', { nowIso: fixedNow }), true);
  assert.equal(item.lastError, 'fb-daily-cap-9/5');
  assert.equal(item.updatedAt, fixedNow);

  assert.equal(markOutboxDeferredReason(item, 'fb-daily-cap-9/5', { nowIso: laterNow }), false);
  assert.equal(item.updatedAt, fixedNow);

  assert.equal(markOutboxDeferredReason(item, 'waiting-vercel-200', { nowIso: laterNow }), true);
  assert.equal(item.lastError, 'waiting-vercel-200');
  assert.equal(item.updatedAt, laterNow);
  assert.equal(markOutboxDeferredReason(item, 'waiting-vercel-200', { nowIso: '2026-12-16T03:30:00.000Z' }), false);
  assert.equal(item.updatedAt, laterNow);
});

test('markOutboxDeferredReason respeta stablePrefix cooldown- para no reescribir cada minuto', () => {
  const initialIso = '2026-12-16T03:00:00.000Z';
  const item: { lastError?: string; updatedAt?: string } = {};

  assert.equal(
    markOutboxDeferredReason(item, 'cooldown-local-12m', { stablePrefix: 'cooldown-', nowIso: initialIso }),
    true
  );
  assert.equal(item.lastError, 'cooldown-local-12m');
  assert.equal(item.updatedAt, initialIso);

  assert.equal(
    markOutboxDeferredReason(item, 'cooldown-local-27m', {
      stablePrefix: 'cooldown-',
      nowIso: '2026-12-16T03:15:00.000Z',
    }),
    false
  );
  assert.equal(item.lastError, 'cooldown-local-12m');
  assert.equal(item.updatedAt, initialIso);

  assert.equal(
    markOutboxDeferredReason(item, 'cooldown-fb-14m', {
      stablePrefix: 'cooldown-',
      nowIso: '2026-12-16T03:20:00.000Z',
    }),
    false
  );
  assert.equal(item.updatedAt, initialIso);
});

test('vercel.json define ignoreCommand restringido a rutas web/api/config y es JSON válido', () => {
  const vercelRaw = readFileSync(resolve(REPO_ROOT, 'vercel.json'), 'utf8');
  const parsed = JSON.parse(vercelRaw) as { ignoreCommand?: string };
  assert.equal(typeof parsed.ignoreCommand, 'string');
  assert.ok(parsed.ignoreCommand!.includes('apps/web'));
  assert.ok(parsed.ignoreCommand!.includes('packages/shared'));
  assert.ok(parsed.ignoreCommand!.includes('api'));
  assert.ok(parsed.ignoreCommand!.includes('vercel.json'));
});

test('scripts/worker-loop.sh usa [skip ci] en commits sin apps/web y flushOutbox usa markOutboxDeferredReason', () => {
  const workerLoop = readFileSync(resolve(REPO_ROOT, 'scripts/worker-loop.sh'), 'utf8');
  assert.ok(workerLoop.includes("git diff --staged --name-only | grep -q '^apps/web/'"));
  assert.ok(workerLoop.includes('chore(worker-l1): actualizar outbox y estado FB [skip ci]'));
  assert.ok(workerLoop.includes('chore(worker-l1): registrar pulso ciudadano [skip ci]'));
  assert.ok(workerLoop.includes('chore(worker-l1): registrar resumen diario [skip ci]'));

  const flushOutbox = readFileSync(resolve(REPO_ROOT, 'apps/pipeline/src/flushOutbox.ts'), 'utf8');
  assert.ok(flushOutbox.includes('markOutboxDeferredReason('));
});
