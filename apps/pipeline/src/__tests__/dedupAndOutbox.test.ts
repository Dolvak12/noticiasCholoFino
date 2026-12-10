import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { hashUrl, StateStore } from '../store/stateStore.js';
import {
  countDispatchedFacebookTodayEc,
  countStoriesPublishedTodayEc,
  countTelegramSentTodayEc,
  evaluateFacebookDailyCap,
  getEcuadorHour,
  getMinutesSinceLastDispatchedOutbox,
  getOutboxMaxAgeMs,
  isDeferralReason,
  isTimeSensitiveAlertTitle,
  selectOutboxDispatchOrder,
  shouldPublishFacebookStory,
  shouldReserveLastFacebookSlot,
  sortOutboxForDispatch,
} from '../publish/outboxPolicy.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../../..');

describe('PR #9 · 18h Event Deduplication & Outbox Cooldown Accounting', () => {
  it('catches same-event paraphrase coverage within 18h across distinct media outlets', () => {
    const tmpRoot = mkdtempSync(join(tmpdir(), 'cholofino-evdedup-'));
    try {
      const store = new StateStore(tmpRoot);
      const baseNow = new Date('2026-12-06T14:00:00.000Z');

      const u1 = 'https://www.cuenca.gob.ec/boletin-molleturo-estero-piedras';
      const t1 = 'Alcaldía de Cuenca atiende emergencia en Molleturo por el río Estero de Piedras';
      store.recordPublished({
        urlHash: hashUrl(u1),
        sourceUrl: u1,
        slug: '2026-12-05-alcaldia-molleturo-estero',
        normalizedTitle: t1,
        publishedAt: '2026-12-06T10:00:00.000Z',
      });

      const dupEstero = store.isDuplicate(
        'https://www.teleamazonas.com/molleturo-estero-piedras-viviendas',
        'Molleturo: Desbordamiento en Estero Piedras deja viviendas anegadas y afecta la vía a la Costa',
        baseNow
      );
      assert.equal(dupEstero.duplicate, true, 'Debería detectar mismo evento en Estero de Piedras (<18h)');

      const u2 = 'https://www.metroecuador.com.ec/via-molleturo-km92';
      const t2 = 'Vía Cuenca-Molleturo parcialmente habilitada en el kilómetro 92 por lluvias';
      store.recordPublished({
        urlHash: hashUrl(u2),
        sourceUrl: u2,
        slug: '2026-12-05-via-cuenca-molleturo-km92',
        normalizedTitle: t2,
        publishedAt: '2026-12-06T12:00:00.000Z',
      });

      const dupKm92 = store.isDuplicate(
        'https://www.elnuevotiempo.com/monitoreo-lluvias-molleturo',
        'Cuenca: Monitoreo activo por lluvias y vía Cuenca-Molleturo parcialmente habilitada',
        baseNow
      );
      assert.equal(dupKm92.duplicate, true, 'Debería detectar mismo cierre parcial en vía Molleturo (<18h)');

      const distinctKm90 = store.isDuplicate(
        'https://www.eluniverso.com/via-molleturo-km90-cerrada',
        'Vía Cuenca-Molleturo cerrada por deslizamiento en el kilómetro 90',
        baseNow
      );
      // v7: misma vía + mismo día = UNA historia. El km 90 se anexa como "Actualización" a la nota del km 92 (no se pierde ni se duplica).
      assert.equal(distinctKm90.duplicate, true, 'Kilómetro 90 vs 92 en la misma vía el mismo día se agrupan');
      assert.equal(distinctKm90.kind, 'event');

      const u3 = 'https://www.etapa.net.ec/mantenimiento-sayausi';
      store.recordPublished({
        urlHash: hashUrl(u3),
        sourceUrl: u3,
        slug: '2026-12-06-etapa-sayausi',
        normalizedTitle: 'ETAPA ejecuta mantenimiento de agua potable en Sayausí',
        publishedAt: '2026-12-06T12:30:00.000Z',
      });

      const distinctParish = store.isDuplicate(
        'https://www.etapa.net.ec/corte-ricaurte',
        'ETAPA anuncia corte de agua potable en Ricaurte',
        baseNow
      );
      assert.equal(distinctParish.duplicate, false, 'Sayausí vs Ricaurte son parroquias distintas');

      const after24h = new Date('2026-12-07T15:00:00.000Z');
      const staleWindow = store.isDuplicate(
        'https://www.teleamazonas.com/molleturo-otra-nota',
        'Molleturo: Desbordamiento en Estero Piedras deja viviendas anegadas',
        after24h
      );
      assert.equal(staleWindow.duplicate, false, 'Pasadas 18-24h permite dar seguimiento nuevo');

      store.recordPublished({
        urlHash: hashUrl('https://www.elcomercio.com/cristian-zamora-renuncia'),
        sourceUrl: 'https://www.elcomercio.com/cristian-zamora-renuncia',
        slug: '2026-12-07-cristian-zamora-anuncia-su-renuncia-a-la-alcaldia-de-cuenca-para-el-17-de-dici',
        normalizedTitle: 'Cristian Zamora anuncia su renuncia a la Alcaldía de Cuenca para el 17 de diciembre',
        publishedAt: '2026-12-07T02:15:45.000Z',
      });
      const dupStatic48h = store.isDuplicate(
        'https://www.vistazo.com/politica/cristian-zamora-renunciara',
        'Cristian Zamora anuncia su renuncia a la Alcaldía de Cuenca por motivos de salud',
        new Date('2026-12-07T21:30:00.000Z'),
        '2026-12-07T00:40:00.000Z'
      );
      assert.equal(dupStatic48h.duplicate, true, 'Anuncios no viales deben bloquearse hasta 48h aunque pasen 18h');
      const dupStemmed = store.isDuplicate(
        'https://unsion.tv/noticias/cristian-zamora-renunciara',
        'Cristian Zamora anuncia que renunciará a la Alcaldía de Cuenca',
        new Date('2026-12-07T21:30:00.000Z'),
        '2026-12-07T13:42:23.000Z'
      );
      assert.equal(dupStemmed.duplicate, true, 'Variante verbal renunciará debe colisionar con renuncia');
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('expires urgent road/weather alerts after 18h, prioritizes freshest items, and avoids burning attempts during cooldown', () => {
    assert.equal(
      isTimeSensitiveAlertTitle('Vía Cuenca-Molleturo cerrada por deslizamiento en el kilómetro 90'),
      true
    );
    assert.equal(
      isTimeSensitiveAlertTitle('Prefectura del Azuay inaugura puente en Girón'),
      false
    );
    assert.equal(
      getOutboxMaxAgeMs('Cierre vial por lluvias en Molleturo'),
      18 * 60 * 60 * 1000
    );
    assert.equal(
      getOutboxMaxAgeMs('Deportivo Cuenca prepara partido de Copa Ecuador'),
      36 * 60 * 60 * 1000
    );

    assert.equal(isDeferralReason('cooldown-fb-3m'), true);
    assert.equal(isDeferralReason('cooldown-local-18.5m'), true);
    assert.equal(isDeferralReason('fb-daily-cap-5/5'), true);
    assert.equal(isDeferralReason('fb-reserved-breaking-slot-4/5'), true);
    assert.equal(isDeferralReason('waiting-vercel-200'), true);
    assert.equal(isDeferralReason('post-not-published'), false);

    assert.equal(getEcuadorHour(Date.parse('2026-12-09T19:00:00.000Z')), 14);
    assert.equal(
      shouldReserveLastFacebookSlot({
        dispatchedToday: 4,
        fbMaxDaily: 5,
        hourEc: 14,
        isBreaking: false,
        priorityScore: 8,
      }),
      true
    );
    assert.equal(
      shouldReserveLastFacebookSlot({
        dispatchedToday: 4,
        fbMaxDaily: 5,
        hourEc: 14,
        isBreaking: true,
        priorityScore: 15,
      }),
      false
    );
    assert.equal(
      shouldReserveLastFacebookSlot({
        dispatchedToday: 4,
        fbMaxDaily: 5,
        hourEc: 18,
        isBreaking: false,
        priorityScore: 8,
      }),
      false
    );

    const prioOrder = selectOutboxDispatchOrder([
      {
        id: 'done-carousel',
        status: 'done',
        mode: 'carousel',
        createdAt: '2026-12-09T12:00:00Z',
        updatedAt: '2026-12-09T12:05:00Z',
      },
      {
        id: 'routine-video',
        status: 'pending',
        mode: 'video',
        priorityScore: 7,
        isBreaking: false,
        createdAt: '2026-12-09T14:30:00Z',
      },
      {
        id: 'breaking-alert',
        status: 'pending',
        mode: 'carousel',
        priorityScore: 15,
        isBreaking: true,
        createdAt: '2026-12-09T14:20:00Z',
      },
    ]);
    assert.equal(prioOrder[0].id, 'breaking-alert');
    assert.equal(prioOrder[1].id, 'routine-video');

    const refNow = Date.parse('2026-12-09T19:00:00.000Z');
    assert.equal(
      getMinutesSinceLastDispatchedOutbox(
        [
          { status: 'pending', createdAt: '2026-12-09T18:55:00.000Z' },
          { status: 'done', createdAt: '2026-12-09T17:00:00.000Z', updatedAt: '2026-12-09T18:00:00.000Z' },
          { status: 'failed', createdAt: '2026-12-09T18:58:00.000Z' },
        ],
        refNow
      ),
      60
    );
    assert.equal(
      getMinutesSinceLastDispatchedOutbox([{ status: 'pending', createdAt: '2026-12-09T18:00:00.000Z' }], refNow),
      null
    );
    assert.equal(
      countDispatchedFacebookTodayEc(
        [
          { status: 'done', updatedAt: '2026-12-09T17:41:00.000Z' },
          { status: 'posted_needs_story', updatedAt: '2026-12-09T12:15:00.000Z' },
          { status: 'done', updatedAt: '2026-12-09T03:00:00.000Z' }, // 22:00 ECT Dec 8 -> yesterday in Ecuador
          { status: 'pending', updatedAt: '2026-12-09T18:30:00.000Z' },
        ],
        refNow
      ),
      2
    );

    const sorted = sortOutboxForDispatch([
      { id: 'old', createdAt: '2026-12-05T10:00:00.000Z' },
      { id: 'newest', createdAt: '2026-12-06T14:00:00.000Z' },
      { id: 'mid', createdAt: '2026-12-06T08:00:00.000Z' },
    ]);
    assert.deepEqual(
      sorted.map((x) => x.id),
      ['newest', 'mid', 'old']
    );

    const flushSrc = readFileSync(resolve(REPO_ROOT, 'apps/pipeline/src/flushOutbox.ts'), 'utf-8');
    const localIdx = flushSrc.indexOf('getMinutesSinceLastDispatchedOutbox(');
    const cooldownIdx = flushSrc.indexOf('hasRecentFacebookPost(');
    const attemptsIdx = flushSrc.indexOf('item.attempts++', flushSrc.indexOf("if (item.status === 'pending')"));
    assert.ok(localIdx > 0 && cooldownIdx > localIdx && attemptsIdx > cooldownIdx, 'item.attempts++ debe ir DESPUÉS del chequeo local y Graph cooldown-fb');
  });

  it('supports controlled Cuenca/Azuay breaking overflow (+2/day), daily 3-Story cap, and independent Telegram count', () => {
    assert.deepEqual(
      evaluateFacebookDailyCap({
        dispatchedToday: 5,
        fbMaxDaily: 5,
        breakingOverflowMax: 2,
        breakingOverflowEligible: false,
      }),
      { allowed: false, isOverflow: false, effectiveMax: 5 }
    );
    assert.deepEqual(
      evaluateFacebookDailyCap({
        dispatchedToday: 5,
        fbMaxDaily: 5,
        breakingOverflowMax: 2,
        breakingOverflowEligible: true,
      }),
      { allowed: true, isOverflow: true, effectiveMax: 7 }
    );
    assert.deepEqual(
      evaluateFacebookDailyCap({
        dispatchedToday: 7,
        fbMaxDaily: 5,
        breakingOverflowMax: 2,
        breakingOverflowEligible: true,
      }),
      { allowed: false, isOverflow: false, effectiveMax: 5 }
    );
    assert.deepEqual(
      evaluateFacebookDailyCap({
        dispatchedToday: 5,
        fbMaxDaily: 5,
        breakingOverflowMax: 0,
        breakingOverflowEligible: true,
      }),
      { allowed: false, isOverflow: false, effectiveMax: 5 }
    );

    const refNow = Date.parse('2026-12-09T19:00:00.000Z');
    const storiesToday = countStoriesPublishedTodayEc(
      [
        { storyId: 's1', updatedAt: '2026-12-09T14:00:00.000Z' },
        { storyId: 's2', updatedAt: '2026-12-09T16:00:00.000Z' },
        { storyId: 's0-old', updatedAt: '2026-12-09T03:00:00.000Z' }, // Dec 8 ECT
      ],
      refNow
    );
    assert.equal(storiesToday, 2);
    assert.equal(
      shouldPublishFacebookStory({
        storiesToday: 2,
        maxDailyStories: 3,
        isBreaking: false,
        priorityScore: 7,
      }),
      false
    );
    assert.equal(
      shouldPublishFacebookStory({
        storiesToday: 2,
        maxDailyStories: 3,
        isBreaking: true,
        priorityScore: 12,
      }),
      true
    );
    assert.equal(
      shouldPublishFacebookStory({
        storiesToday: 3,
        maxDailyStories: 3,
        isBreaking: true,
        breakingOverflowEligible: true,
      }),
      false
    );

    assert.equal(
      countTelegramSentTodayEc(
        [
          { telegramSent: true, telegramSentAt: '2026-12-09T17:00:00.000Z' },
          { telegramSent: true, telegramSentAt: '2026-12-09T04:00:00.000Z' },
          { telegramSent: false, telegramSentAt: '2026-12-09T18:00:00.000Z' },
        ],
        refNow
      ),
      1
    );

    const overflowFirst = selectOutboxDispatchOrder([
      {
        id: 'regular-breaking',
        status: 'pending',
        mode: 'carousel',
        isBreaking: true,
        breakingOverflowEligible: false,
        priorityScore: 15,
        createdAt: '2026-12-09T18:00:00Z',
      },
      {
        id: 'cuenca-dinased-overflow',
        status: 'pending',
        mode: 'carousel',
        isBreaking: true,
        breakingOverflowEligible: true,
        priorityScore: 14,
        createdAt: '2026-12-09T17:55:00Z',
      },
    ]);
    assert.equal(overflowFirst[0].id, 'cuenca-dinased-overflow');
  });
});
