import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildExtractiveReelNarration, sanitizeReelOpening } from '../ai/paraphraser.js';
import { analyzeOutboxHealth } from '../checkHealth.js';
import { pickDigestIntroPhrase } from '../generateDigestVideo.js';
import { isOffTopicStockCandidate } from '../media/pixabayClient.js';
import type { OutboxReceipt } from '../publish/outbox.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PIPELINE_ROOT = resolve(__dirname, '../..');

describe('PR #52 · Variedad narrativa en Reels, filtro B-roll, digest moderno y healthcheck', () => {
  it('sanitizeReelOpening elimina muletillas repetitivas y buildExtractiveReelNarration evita repetir el titular', () => {
    assert.equal(
      sanitizeReelOpening('Atención en Cuenca: cierran la vía por trabajos de mantenimiento nocturno.', 18),
      'Cierran la vía por trabajos de mantenimiento nocturno.'
    );
    assert.equal(
      sanitizeReelOpening('Última hora en Cuenca - detienen a dos sospechosos tras operativo en el centro.', 18),
      'Detienen a dos sospechosos tras operativo en el centro.'
    );
    // Preserva textos cortos sin destruirlos si lo restante cae por debajo del mínimo
    assert.equal(
      sanitizeReelOpening('Atención en Cuenca: corto', 40),
      'Atención en Cuenca: corto'
    );

    const narration = buildExtractiveReelNarration(
      'Atención en Cuenca: suspenden el servicio de agua en diez barrios del sur',
      'Suspenden el servicio de agua en diez barrios del sur desde las 08h00 por empalme técnico.',
      'Cuenca'
    );
    assert.ok(!/^atenci[oó]n en cuenca/i.test(narration));
    // No repite "Suspenden el servicio de agua en diez barrios del sur" dos veces al inicio
    const occurrences = narration.match(/suspenden el servicio de agua/gi) || [];
    assert.equal(occurrences.length, 1);
    assert.ok(narration.endsWith('visita nuestra página web.'));
  });

  it('isOffTopicStockCandidate bloquea grúas/construcción en notas sociales y bloquea megaciudades extranjeras siempre', () => {
    // Caso real reportado: grúa de construcción en nota de colectivos de mujeres
    assert.equal(
      isOffTopicStockCandidate(
        'construction, building, concrete, column, floor, crane, construction-site',
        'Colectivos de mujeres exigen justicia y medidas urgentes en Cuenca'
      ),
      true
    );

    // Permite construcción/obra cuando la noticia sí trata de infraestructura o vialidad
    assert.equal(
      isOffTopicStockCandidate(
        'construction, asphalt, road construction',
        'Municipio inicia repavimentación y obras en la avenida Ordóñez Lasso'
      ),
      false
    );

    // Incluso en notas de iglesias/catedral, las megaciudades extranjeras siguen bloqueadas
    assert.equal(
      isOffTopicStockCandidate(
        'new york skyscraper manhattan church',
        'Fieles celebran misa en la Catedral Nueva de Cuenca'
      ),
      true
    );
    assert.equal(
      isOffTopicStockCandidate(
        'cathedral interior altar candlelight',
        'Fieles celebran misa en la Catedral Nueva de Cuenca'
      ),
      false
    );
  });

  it('pickDigestIntroPhrase rota aperturas por fecha y generateDigestVideo usa marca propia cholofino.com', () => {
    const phrases = new Set([
      pickDigestIntroPhrase('2026-12-10'),
      pickDigestIntroPhrase('2026-12-11'),
      pickDigestIntroPhrase('2026-12-12'),
      pickDigestIntroPhrase('2026-12-13'),
      pickDigestIntroPhrase('2026-12-14'),
    ]);
    assert.ok(phrases.size >= 3, `Se esperaban al menos 3 intros distintas, salieron ${phrases.size}`);
    assert.equal(pickDigestIntroPhrase('2026-12-12'), pickDigestIntroPhrase('2026-12-12'));

    const digestSrc = readFileSync(resolve(PIPELINE_ROOT, 'src/generateDigestVideo.ts'), 'utf-8');
    assert.ok(!digestSrc.includes('Fuente: ${art.sourceName}'));
    assert.ok(digestSrc.includes('Cholofino.com'));
    assert.ok(digestSrc.includes('LEE TODO EN CHOLOFINO.COM'));
    assert.ok(digestSrc.includes('fetchWithRetry'));
  });

  it('analyzeOutboxHealth separa diferidos por cupo/cooldown (deferredCapCount) de ítems realmente atascados', () => {
    const now = Date.parse('2026-12-13T04:00:00.000Z');
    const makeItem = (
      slug: string,
      status: OutboxReceipt['status'],
      hoursAgo: number,
      lastError?: string
    ): OutboxReceipt => ({
      id: slug,
      slug,
      title: slug,
      articleUrl: `https://cholofino.com/noticias/${slug}/`,
      caption: slug,
      tags: [],
      categoryLabel: 'Actualidad',
      zone: 'Cuenca',
      fbCardPath: `/tmp/${slug}-fb.jpg`,
      storyCardPath: `/tmp/${slug}-story.jpg`,
      storyImageUrl: `https://cholofino.com/images/news/${slug}-story.jpg`,
      mode: 'photo',
      status,
      attempts: 1,
      lastError,
      createdAt: new Date(now - hoursAgo * 3600_000).toISOString(),
      updatedAt: new Date(now - hoursAgo * 3600_000).toISOString(),
    });

    const cappedHealthy = analyzeOutboxHealth(
      [
        makeItem('nota-ok', 'done', 2),
        makeItem('nota-cap-1', 'pending', 10, 'fb-daily-cap-reached'),
        makeItem('nota-cooldown-2', 'pending', 8, 'fb-cooldown-45m'),
      ],
      now
    );
    assert.equal(cappedHealthy.status, 'ok');
    assert.equal(cappedHealthy.pendingCount, 2);
    assert.equal(cappedHealthy.deferredCapCount, 2);
    assert.equal(cappedHealthy.stuckItems.length, 0);
    assert.equal(cappedHealthy.oldestPendingHours, 0);

    const realStuck = analyzeOutboxHealth(
      [
        makeItem('nota-cap-1', 'pending', 10, 'fb-daily-cap-reached'),
        makeItem('real-stuck', 'pending', 7.5, 'ECONNRESET'),
      ],
      now
    );
    assert.equal(realStuck.status, 'degraded');
    assert.equal(realStuck.deferredCapCount, 1);
    assert.equal(realStuck.stuckItems.length, 1);
    assert.equal(realStuck.stuckItems[0]?.slug, 'real-stuck');
    assert.equal(realStuck.oldestPendingHours, 7.5);
  });
});
