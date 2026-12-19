import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  classifyEditorialPriorityTier,
  countDispatchedFacebookTodayEc,
  getMinutesSinceLastDispatchedOutbox,
} from '../publish/outboxPolicy.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const PIPELINE_ROOT = resolve(__dirname, '../..');

test('PR #131 · getMinutesSinceLastDispatchedOutbox y contadores priorizan dispatchedAt sobre updatedAt', () => {
  const nowMs = Date.parse('2026-12-19T22:00:00.000Z');
  const items = [
    {
      status: 'posted_needs_comment',
      createdAt: '2026-12-19T11:27:58.000Z',
      dispatchedAt: '2026-12-19T11:28:54.000Z',
      updatedAt: '2026-12-19T21:59:30.000Z',
    },
  ];
  const gapMin = getMinutesSinceLastDispatchedOutbox(items, nowMs);
  assert.ok(gapMin !== null && gapMin > 600, `Expected > 600m using dispatchedAt, got ${gapMin}`);

  const countToday = countDispatchedFacebookTodayEc(
    [
      {
        status: 'done',
        createdAt: '2026-12-18T18:00:00.000Z',
        dispatchedAt: '2026-12-18T18:05:00.000Z',
        updatedAt: '2026-12-19T11:00:00.000Z',
      },
      ...items,
    ],
    nowMs
  );
  assert.equal(countToday, 1);
});

test('PR #131 · flushOutbox.ts recupera ítems zombi sin postId y no sobreescribe updatedAt sin mutación', () => {
  const src = readFileSync(resolve(PIPELINE_ROOT, 'src/flushOutbox.ts'), 'utf-8');
  assert.ok(src.includes("if (item.status === 'posted_needs_comment' && !item.postId)"));
  assert.ok(src.includes("external-webhook-no-post-id"));
  assert.ok(src.includes('item.dispatchedAt = new Date().toISOString()'));
  assert.ok(src.includes('if (itemMutated) {\n      item.updatedAt = new Date().toISOString();\n    }'));
});

test('PR #131 · classifyEditorialPriorityTier clasifica P0 (arma/adolescente), P1, P2 y P3', () => {
  assert.equal(
    classifyEditorialPriorityTier({
      title: 'Policía aprehende a adolescente tras persecución con arma de fuego en Cuenca',
      categoryLabel: 'Actualidad',
      zone: 'Cuenca',
      isBreaking: true,
      breakingOverflowEligible: true,
      videoOnly: true,
      priorityScore: 19,
    }),
    'P0'
  );
  assert.equal(
    classifyEditorialPriorityTier({
      title: 'Municipio de Cuenca actualiza cronograma de obras viales',
      categoryLabel: 'Actualidad',
      zone: 'Cuenca',
    }),
    'P1'
  );
  assert.equal(
    classifyEditorialPriorityTier({
      title: 'Jorge Sampaoli anuncia acciones legales contra diario francés',
      categoryLabel: 'Deportes',
      zone: 'Ecuador',
      priorityScore: 10,
    }),
    'P2'
  );
  assert.equal(
    classifyEditorialPriorityTier({
      title: 'Receta de asado de cerdo con salsa de higo',
      categoryLabel: 'Cultura',
      zone: 'Cuenca',
      priorityScore: 6,
    }),
    'P3'
  );
});
