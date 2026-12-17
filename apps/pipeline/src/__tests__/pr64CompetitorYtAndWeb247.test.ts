import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import { YOUTUBE_CHANNELS } from '../ingest/youtubeRadar.js';
import {
  DEFAULT_WATCH_CHANNELS,
  MAX_VIDEOS_PER_TICK,
  shouldSkipNonNewsYoutubeVideoTitle,
} from '../runYoutubeWatch.js';

const REPO_ROOT = resolve(process.cwd(), '../..');

describe('PR #64 — Canales YouTube competidores de Cuenca y publicación web 24/7 sin límite', () => {
  it('incluye los 4 canales competidores verificados de Cuenca en YOUTUBE_CHANNELS y en DEFAULT_WATCH_CHANNELS', () => {
    const byId = new Map(YOUTUBE_CHANNELS.map((c) => [c.id, c]));

    assert.equal(
      byId.get('unsion-tv')?.rssUrl,
      'https://www.youtube.com/feeds/videos.xml?channel_id=UCOw8ehobkl3mW8PE1GqkIrQ'
    );

    const expectedCompetitors = [
      { id: 'lavoz-tomebamba-yt', channelId: 'UCj27MAunzQVry9eJzGp5m_Q' },
      { id: 'el-mercurio-yt', channelId: 'UCPcemGOxYC6CeQyfMoqv4pw' },
      { id: 'wradio-cuenca-yt', channelId: 'UCXFHOQoc5VtPMbzErAGk_-A' },
      { id: 'radio-vision-cuenca-yt', channelId: 'UCmdU8z8yj34J0CxE266p6dw' },
    ];

    const watchList = DEFAULT_WATCH_CHANNELS.split(',').map((s) => s.trim());
    for (const comp of expectedCompetitors) {
      const ch = byId.get(comp.id);
      assert.ok(ch, `Falta canal competidor ${comp.id}`);
      assert.equal(ch.rssUrl, `https://www.youtube.com/feeds/videos.xml?channel_id=${comp.channelId}`);
      assert.equal(ch.defaultZone, 'Cuenca');
      assert.ok(watchList.includes(comp.id), `${comp.id} debe estar activo en DEFAULT_WATCH_CHANNELS`);
    }

    assert.ok(MAX_VIDEOS_PER_TICK >= 4);
  });

  it('shouldSkipNonNewsYoutubeVideoTitle omite misas y promos pero conserva transmisiones informativas', () => {
    assert.equal(
      shouldSkipNonNewsYoutubeVideoTitle('Misa del Divino Niño Jesús del 13 de Diciembre del 2026'),
      true
    );
    assert.equal(shouldSkipNonNewsYoutubeVideoTitle('Santa Misa dominical Catedral'), true);
    assert.equal(
      shouldSkipNonNewsYoutubeVideoTitle('#envivo | W Radio - Noticias 11 de Diciembre de 2026 Segunda Emisión'),
      false
    );
    assert.equal(
      shouldSkipNonNewsYoutubeVideoTitle('Tema: ¿Cuáles son las prioridades el actual y nuevo Concejo Cantonal?'),
      false
    );
  });

  it('worker-loop.sh activa cuota curada de 14/día con escalonamiento horario, lotes de 2 y solo urgencias en madrugada', () => {
    const loopSrc = readFileSync(resolve(REPO_ROOT, 'scripts/worker-loop.sh'), 'utf-8');
    assert.ok(loopSrc.includes('MAX_DAILY_ARTICLES:-14'));
    assert.ok(loopSrc.includes('WEB_MAX_ARTICLES_PER_CYCLE:-2'));
    assert.ok(loopSrc.includes('WEB_DAY_INTERVAL_SECONDS:-2400'));
    assert.ok(loopSrc.includes('ENABLE_HOURLY_PACING'));

    const nightStart = loopSrc.indexOf('if [ "$HOUR" -lt "$QUIET_UNTIL" ]; then');
    const nightEnd = loopSrc.indexOf('\n  fi\n\n  CYCLE_COUNT=', nightStart);
    assert.ok(nightStart > 0 && nightEnd > nightStart);
    const nightBlock = loopSrc.slice(nightStart, nightEnd);

    assert.ok(nightBlock.includes('npm run pipeline:run'), 'El bloque nocturno debe permitir evaluar urgencias nocturnas');
    assert.ok(nightBlock.includes('ENABLE_HOURLY_PACING="true"'), 'El bloque nocturno debe activar pausa de relleno');
    assert.equal(
      nightBlock.includes('flush-outbox'),
      false,
      'El bloque nocturno no debe despachar Facebook durante horas de silencio'
    );
  });
});
