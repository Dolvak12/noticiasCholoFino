import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { evaluateAdvertorialFilter } from '../editorial/advertorialFilter.js';
import {
  computeEffectiveOutboxPriority,
  selectOutboxDispatchOrder,
} from '../publish/outboxPolicy.js';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');

describe('PR #99 · Editorial Fluff Filter & Local Hard-News Facebook Priority', () => {
  it('blocks non-news recipes, household hacks, and tarot/astrology filler', () => {
    const cases = [
      {
        title: 'Receta de brownie navideño: ingredientes y preparación para las festividades',
        summary: 'Aprende cómo preparar un postre navideño paso a paso con chocolate semiamargo.',
      },
      {
        title: 'Trucos caseros para quitar manchas difíciles de la ropa blanca',
        summary: 'Consejos rápidos para el hogar en menos de cinco minutos.',
      },
      {
        title: 'Tarot de hoy para los signos y compatibilidad en diciembre',
        summary: 'Revisa la carta astral recomendada para esta semana.',
      },
    ];

    for (const c of cases) {
      const res = evaluateAdvertorialFilter(c);
      assert.equal(res.rejected, true, `Expected rejection for: ${c.title}`);
      assert.ok(res.reasons.includes('non_news_lifestyle_or_recipe_filler'));
    }
  });

  it('preserves local Cuenca cultural events and hard food-safety/ARCSA news', () => {
    const allowedCases = [
      {
        title: 'Festival gastronómico de la fanesca en Cuenca espera 20.000 visitantes',
        summary: 'Organizado con la Alcaldía de Cuenca y patrimonio cultural local.',
      },
      {
        title: 'El Mesías de Händel llega al Teatro Pumapungo de Cuenca',
        summary: 'La Orquesta Sinfónica presentará dos funciones abiertas al público.',
      },
      {
        title: 'La bitácora familiar que preserva la receta de la chicha del Niño Viajero en Cuenca',
        summary: 'Tradición familiar para mantener la bebida del Pase del Niño Viajero en Cuenca.',
      },
      {
        title: 'ARCSA retira lote de chocolate por alerta sanitaria y receta adulterada sin registro',
        summary: 'Operativo conjunto en mercados de Cuenca.',
      },
    ];

    for (const c of allowedCases) {
      const res = evaluateAdvertorialFilter(c);
      assert.equal(res.rejected, false, `Unexpected false positive on: ${c.title}`);
    }
  });

  it('prioritizes Cuenca/Azuay hard news over soft culture while remaining backwards-compatible when categoryLabel is omitted', () => {
    const now = Date.parse('2026-12-15T19:00:00.000Z');
    const createdAt = '2026-12-15T18:30:00.000Z';

    assert.equal(
      computeEffectiveOutboxPriority({ createdAt, priorityScore: 15 }, now),
      19
    );

    const ordered = selectOutboxDispatchOrder(
      [
        {
          slug: 'cultura-concierto',
          createdAt: '2026-12-15T18:50:00.000Z',
          status: 'pending',
          mode: 'photo',
          priorityScore: 17,
          categoryLabel: 'Cultura',
          zone: 'Cuenca',
        },
        {
          slug: 'tranvia-deficit',
          createdAt: '2026-12-15T18:35:00.000Z',
          status: 'pending',
          mode: 'photo',
          priorityScore: 14,
          categoryLabel: 'Actualidad',
          zone: 'Cuenca',
        },
        {
          slug: 'concejo-ruido',
          createdAt: '2026-12-15T18:40:00.000Z',
          status: 'pending',
          mode: 'photo',
          priorityScore: 17,
          categoryLabel: 'Actualidad',
          zone: 'Cuenca',
        },
      ],
      now
    );

    assert.deepEqual(
      ordered.map((x) => x.slug),
      ['concejo-ruido', 'tranvia-deficit', 'cultura-concierto']
    );
  });

  it('runs evaluateAdvertorialFilter before waitForLiveUrl200 in flushOutbox.ts', () => {
    const src = readFileSync(resolve(REPO_ROOT, 'apps/pipeline/src/flushOutbox.ts'), 'utf8');
    const filterPos = src.indexOf('evaluateAdvertorialFilter(');
    const fluffPos = src.indexOf("'editorial-fluff-filtered'");
    const livePos = src.indexOf('waitForLiveUrl200(');
    assert.ok(filterPos > 0 && fluffPos > filterPos && livePos > fluffPos);
  });
});
