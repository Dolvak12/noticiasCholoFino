import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { lookupOfflineEcuadorCoord } from '../media/osmMapGenerator.js';
import { selectCuencaBankPhotos } from '../media/cuencaPhotoBank.js';
import { isOffTopicStockCandidate } from '../media/pixabayClient.js';
import { buildDynamicBeatPlan } from '../media/videoDirector.js';
import { generateSegmentedCaptionsAss } from '../media/videoGenerator.js';
import { extractSpecificEcuadorLocation } from '../media/visualResolver.js';
import { selectOutboxDispatchOrder } from '../publish/outboxPolicy.js';
import { resolveVideoScriptForRun } from '../run.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../../..');
const WEB_PUBLIC_DIR = resolve(REPO_ROOT, 'apps/web/public');

describe('Motor de Video v6 · Deduplicación segura, Foto-First, Anti-Zamora y Banco Real de Cuenca', () => {
  it('guards multi-path git add and persistent 1:1 video alternation in worker-loop.sh', () => {
    const loopSrc = readFileSync(resolve(REPO_ROOT, 'scripts/worker-loop.sh'), 'utf-8');
    assert.ok(loopSrc.includes('[ -e "$p" ] && git add -- "$p" || true'));
    assert.ok(loopSrc.includes('data/digest-state.json data/outbox.json'));
    assert.ok(loopSrc.includes('[ -e data/digest-state.json ] && git add data/digest-state.json'));
    assert.ok(loopSrc.includes('should_run_video_cycle()'));
    assert.ok(loopSrc.includes('WANT_VIDEO=$(should_run_video_cycle)'));
  });

  it('prevents Mayor Cristian Zamora from triggering Zamora Chinchipe geo badges or maps while preserving province Zamora', () => {
    assert.equal(
      extractSpecificEcuadorLocation('Renuncia de Cristian Zamora: el procedimiento legal en Cuenca'),
      undefined
    );
    assert.equal(
      extractSpecificEcuadorLocation('Alcalde Zamora convoca sesión ordinaria del Concejo Cantonal'),
      undefined
    );
    assert.equal(
      extractSpecificEcuadorLocation('Deslizamiento bloquea vía en la provincia de Zamora Chinchipe'),
      'Zamora, Ecuador'
    );
    assert.equal(lookupOfflineEcuadorCoord('Cristian Zamora'), null);
    assert.equal(
      lookupOfflineEcuadorCoord('Cristian Zamora, Cuenca')?.shortLabel,
      'Cuenca, Azuay'
    );
    assert.equal(
      lookupOfflineEcuadorCoord('Zamora Chinchipe, Ecuador')?.shortLabel,
      'Zamora, Zamora Chinchipe'
    );
  });

  it('plans full-color photo-first beats without dark text-only slides or monochrome openings', () => {
    const plan = buildDynamicBeatPlan({
      repoRoot: REPO_ROOT,
      slug: '2026-12-08-cuenca-sucesion-alcaldia',
      outroStart: 22.0,
      outroDuration: 3.1,
      categoryLabel: 'Política',
      hasFeaturedPerson: true,
      hasStatCard: true,
    });

    assert.ok(plan.beats.length >= 6 && plan.beats.length <= 7);
    for (const beat of plan.beats) {
      assert.notEqual(beat.noirOpening, true);
      assert.equal(
        ['kinetic-title', 'kinetic-stat', 'kinetic-context'].includes(beat.kind),
        false
      );
    }
  });

  it('avoids leaving orphaned Spanish prepositions or articles at the end of subtitle chunks', () => {
    const tmpDir = join(tmpdir(), `cholofino-captions-v6-${Date.now()}`);
    mkdirSync(tmpDir, { recursive: true });
    try {
      const assPath = resolve(tmpDir, 'test.ass');
      generateSegmentedCaptionsAss(
        [
          {
            text: 'Concejales de Cuenca rechazaron la nueva decisión.',
            start: 0,
            end: 4.5,
          },
        ],
        assPath,
        2,
        'viral-clean',
        false
      );
      const assText = readFileSync(assPath, 'utf-8');
      const lines = assText
        .split(/\r?\n/)
        .filter((l) => l.startsWith('Dialogue:'))
        .map((l) => l.split(',,')[1] || '');
      assert.ok(lines.length >= 2);
      for (const textLine of lines.slice(0, -1)) {
        assert.equal(
          /\s(?:DE|DEL|LA|EL|UN|UNA)\s*$/i.test(textLine),
          false,
          `Subtítulo huérfano detectado: "${textLine}"`
        );
      }
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('blocks off-topic sky/clouds/office/roundabout stock and serves verified real Cuenca photos', () => {
    assert.equal(
      isOffTopicStockCandidate('clouds, white sky, fluffy', 'Asambleístas rechazan en Cuenca nueva decisión del TCE'),
      true
    );
    assert.equal(
      isOffTopicStockCandidate('office desk, chair, monochrome', 'Sucesión en la Alcaldía de Cuenca'),
      true
    );
    assert.equal(
      isOffTopicStockCandidate('skyscraper, manhattan, buildings', 'Proceso legal en Concejo de Cuenca'),
      true
    );

    const sustag = selectCuencaBankPhotos({
      title: '18.700 conexiones sin agua en Cuenca por sedimentos en planta de Sústag',
      summary: 'ETAPA EP reportó turbiedad en el río Yanuncay.',
      category: 'actualidad',
      zone: 'Cuenca',
      slug: 'test-sustag-water',
      webPublicDir: WEB_PUBLIC_DIR,
      count: 3,
    });
    assert.equal(sustag.length, 3);
    for (const p of sustag) {
      assert.equal(existsSync(p.filePath), true, `Falta archivo del banco: ${p.filePath}`);
    }
    assert.ok(sustag.some((p) => p.id === 'rio-tomebamba' || p.id === 'cajas-agua' || p.id === 'puente-roto-barranco'));

    const tce = selectCuencaBankPhotos({
      title: 'Asambleístas rechazan desde el parque Calderón de Cuenca decisión del TCE',
      category: 'politica',
      zone: 'Cuenca',
      slug: 'test-tce-calderon',
      webPublicDir: WEB_PUBLIC_DIR,
      count: 3,
    });
    assert.equal(tce.length, 3);
    assert.ok(tce.some((p) => p.id === 'parque-calderon' || p.id === 'catedral-nueva' || p.id === 'centro-historico'));
  });

  it('prevents video starvation in selectOutboxDispatchOrder and enforces 1:1 video/post alternation', () => {
    const afterCarousel = selectOutboxDispatchOrder([
      {
        id: 'done-carousel',
        status: 'done',
        mode: 'carousel',
        createdAt: '2026-12-08T10:00:00Z',
        updatedAt: '2026-12-08T10:15:00Z',
      },
      {
        id: 'pending-video-batch1',
        status: 'pending',
        mode: 'video',
        createdAt: '2026-12-08T11:00:00Z',
      },
      {
        id: 'pending-carousel-batch2',
        status: 'pending',
        mode: 'carousel',
        createdAt: '2026-12-08T11:04:00Z',
      },
      {
        id: 'inflight-comment',
        status: 'posted_needs_comment',
        mode: 'photo',
        createdAt: '2026-12-08T09:50:00Z',
        updatedAt: '2026-12-08T10:05:00Z',
      },
    ]);
    assert.equal(afterCarousel[0].id, 'inflight-comment');
    assert.equal(afterCarousel[1].id, 'pending-video-batch1');
    assert.equal(afterCarousel[2].id, 'pending-carousel-batch2');

    const afterVideo = selectOutboxDispatchOrder([
      {
        id: 'done-video',
        status: 'done',
        mode: 'video',
        createdAt: '2026-12-08T11:00:00Z',
        updatedAt: '2026-12-08T11:10:00Z',
      },
      {
        id: 'pending-video-next',
        status: 'pending',
        mode: 'video',
        createdAt: '2026-12-08T12:00:00Z',
      },
      {
        id: 'pending-carousel-older',
        status: 'pending',
        mode: 'carousel',
        createdAt: '2026-12-08T11:50:00Z',
      },
    ]);
    assert.equal(afterVideo[0].id, 'pending-carousel-older');
    assert.equal(afterVideo[1].id, 'pending-video-next');
  });

  it('synthesizes a deterministic fallback videoScript when omitted by the LLM', () => {
    const script = resolveVideoScriptForRun({
      title: 'ETAPA EP habilita bombeo en Sústag tras limpieza de sedimentos',
      summary: 'Técnicos concluyeron las tareas de desobstrucción en la captación de la planta.',
      keyPoints: [
        'El servicio se normaliza gradualmente en los barrios del sur.',
        'Tanqueros municipales continúan en sectores altos.',
      ],
      zone: 'Cuenca',
      category: 'actualidad',
      videoScript: undefined,
    });

    assert.ok(script.hook.length >= 12 && script.hook.length <= 120);
    assert.ok(script.coverTitle && script.coverTitle.length >= 6 && script.coverTitle.length <= 52);
    assert.ok(script.narration.length >= 80 && script.narration.length <= 950);
    assert.ok(script.visualQueries.length >= 1 && script.visualQueries.length <= 3);
  });
});
