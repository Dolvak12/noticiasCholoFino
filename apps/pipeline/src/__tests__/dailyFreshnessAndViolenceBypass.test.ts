import assert from 'node:assert/strict';
import { mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  computeEffectiveOutboxPriority,
  evaluateFacebookDailyCap,
  evaluateOutboxStaleness,
  isStaleFromPreviousEcuadorDay,
  selectOutboxDispatchOrder,
} from '../publish/outboxPolicy.js';
import { loadEditorialQueue, saveEditorialQueue } from '../store/editorialQueue.js';
import { isAustroViolenceBreakingStory } from '../ingest/enricher.js';
import type { RawNewsItem } from '../ingest/rssIngestor.js';

describe('Caducidad diaria, prioridad por frescura y bypass de violencia del Austro', () => {
  it('caduca noticias de días previos antes de las 19:00 ECT y alertas viejas >8h / generales >12h', () => {
    const nowMorningEc = Date.parse('2026-12-10T11:15:00.000Z'); // 06:15 ECT Dec 10

    // Nota de ayer 14:00 ECT (19:00Z Dec 9): debe caducar hoy
    assert.equal(isStaleFromPreviousEcuadorDay('2026-12-09T19:00:00.000Z', nowMorningEc), true);
    const prevDayStale = evaluateOutboxStaleness(
      {
        title: 'Teatro Sucre presenta obra cultural',
        createdAt: '2026-12-09T19:00:00.000Z',
      },
      nowMorningEc
    );
    assert.equal(prevDayStale.stale, true);
    assert.equal(prevDayStale.reason, 'expired-stale-prev-day');

    // Nota nocturna de ayer 22:30 ECT (03:30Z Dec 10, 7.75h de antigüedad a las 06:15 ECT): aún vigente
    assert.equal(isStaleFromPreviousEcuadorDay('2026-12-10T03:30:00.000Z', nowMorningEc), false);
    const lateNightAlert = evaluateOutboxStaleness(
      {
        title: 'Robo en local comercial de El Vecino en Cuenca',
        createdAt: '2026-12-10T03:30:00.000Z',
        isBreaking: true,
      },
      nowMorningEc
    );
    assert.equal(lateNightAlert.stale, false);

    // Alerta de hoy con 9 horas (>8h): caduca
    const nowEveningEc = Date.parse('2026-12-10T23:00:00.000Z'); // 18:00 ECT
    const staleAlert = evaluateOutboxStaleness(
      {
        title: 'Cierre vial en vía Molleturo por derrumbe',
        createdAt: '2026-12-10T14:00:00.000Z',
        isBreaking: true,
      },
      nowEveningEc
    );
    assert.equal(staleAlert.stale, true);
    assert.equal(staleAlert.reason, 'expired-stale-alert-8h');

    // Nota general >12h hoy: caduca
    const staleGeneral = evaluateOutboxStaleness(
      {
        title: 'Agenda cultural del fin de semana en Cuenca',
        createdAt: '2026-12-10T10:30:00.000Z',
      },
      nowEveningEc
    );
    assert.equal(staleGeneral.stale, true);
    assert.equal(staleGeneral.reason, 'expired-over-12h');
  });

  it('prioriza noticias calientes y recientes frente a notas frías en selectOutboxDispatchOrder', () => {
    const nowMs = Date.parse('2026-12-10T20:00:00.000Z');
    const hotScore = computeEffectiveOutboxPriority(
      { createdAt: '2026-12-10T19:00:00.000Z', priorityScore: 14 },
      nowMs
    );
    const oldScore = computeEffectiveOutboxPriority(
      { createdAt: '2026-12-10T10:00:00.000Z', priorityScore: 16 },
      nowMs
    );
    assert.ok(hotScore > oldScore, `Esperaba fresca (${hotScore}) > vieja (${oldScore})`);

    const ordered = selectOutboxDispatchOrder(
      [
        {
          slug: 'vieja-score-16',
          status: 'pending',
          mode: 'photo',
          isBreaking: false,
          priorityScore: 16,
          createdAt: '2026-12-10T10:00:00.000Z',
        },
        {
          slug: 'caliente-score-14',
          status: 'pending',
          mode: 'video',
          isBreaking: false,
          priorityScore: 14,
          createdAt: '2026-12-10T19:00:00.000Z',
        },
      ],
      nowMs
    );
    assert.equal(ordered[0]?.slug, 'caliente-score-14');
  });

  it('limpia la cola editorial de notas de días anteriores en modo diario (14h)', () => {
    const tmpRoot = join(tmpdir(), `cholofino-daily-eq-${Date.now()}`);
    mkdirSync(tmpRoot, { recursive: true });
    const nowMs = Date.parse('2026-12-10T13:00:00.000Z'); // 08:00 ECT Dec 10
    const mk = (id: string, iso: string): RawNewsItem => ({
      sourceId: 'src',
      sourceName: 'Fuente',
      sourceType: 'official',
      defaultCategory: 'actualidad',
      defaultZone: 'Cuenca',
      title: `Nota ${id}`,
      link: `https://ejemplo.ec/${id}`,
      publishedAt: iso,
      rawSummary: 'Nota local de prueba en Cuenca.',
      publisherLabel: 'Fuente',
    });

    try {
      saveEditorialQueue(
        tmpRoot,
        [
          { item: mk('ayer-tarde', '2026-12-09T20:00:00.000Z'), queuedAt: '2026-12-09T20:10:00.000Z', localScore: 5 }, // 15:00 ECT Dec 9 -> stale
          { item: mk('hoy-mañana', '2026-12-10T12:00:00.000Z'), queuedAt: '2026-12-10T12:05:00.000Z', localScore: 4 }, // 07:00 ECT Dec 10 -> fresh
        ],
        12,
        nowMs
      );
      const loaded = loadEditorialQueue(tmpRoot, 14, nowMs);
      assert.equal(loaded.length, 1);
      assert.equal(loaded[0]?.link, 'https://ejemplo.ec/hoy-mañana');
    } finally {
      try {
        rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
      } catch {
        // mejor esfuerzo
      }
    }
  });

  it('detecta violencia/robos/asesinatos/secuestros del Austro y permite 4 cupos extra sin consumir los 5 diarios', () => {
    assert.equal(
      isAustroViolenceBreakingStory(
        'Asalto armado y secuestro exprés investigado por la DINASED en Azogues',
        'Policía activa operativo en Cañar tras robo.',
        'Ecuador'
      ),
      true
    );
    assert.equal(
      isAustroViolenceBreakingStory(
        'Detienen a sospechosos por asesinato en el barrio Miraflores de Cuenca',
        'Personal policial levantó indicios en el sector.',
        'Cuenca'
      ),
      true
    );
    assert.equal(
      isAustroViolenceBreakingStory(
        'Balacera y robo en el suburbio de Guayaquil deja dos heridos',
        'Hecho violento reportado en Guayas.',
        'Ecuador'
      ),
      false
    );

    // 4to cupo de emergencia entra permitido sin descontar los 5 regulares del día
    assert.deepEqual(
      evaluateFacebookDailyCap({
        dispatchedToday: 5,
        fbMaxDaily: 5,
        breakingOverflowMax: 4,
        breakingOverflowEligible: true,
        overflowDispatchedToday: 3,
      }),
      { allowed: true, isOverflow: true, effectiveMax: 9 }
    );
    assert.deepEqual(
      evaluateFacebookDailyCap({
        dispatchedToday: 5,
        fbMaxDaily: 5,
        breakingOverflowMax: 4,
        breakingOverflowEligible: true,
        overflowDispatchedToday: 4,
      }),
      { allowed: false, isOverflow: false, effectiveMax: 5 }
    );
  });
});
