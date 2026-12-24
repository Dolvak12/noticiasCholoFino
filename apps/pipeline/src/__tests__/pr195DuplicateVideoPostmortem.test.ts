import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { isDuplicateAgainstLiveFacebookPosts } from '../publish/fbPublisher.js';
import { enqueueOutboxItem, loadOutbox } from '../publish/outbox.js';
import { findOutboxDuplicateEvent } from '../publish/outboxPolicy.js';
import { hashUrl, StateStore } from '../store/stateStore.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PIPELINE_ROOT = resolve(__dirname, '../..');

const SOURCE_URL =
  'https://elmercurio.com.ec/cuenca/2026/12/24/deportivo-cuenca-inscripcion-ligapro-control-economico-2027/';
const TITLE_1 =
  'Deportivo Cuenca busca una alternativa para inscribir al equipo en la temporada 2027';
const CAPTION_1 =
  '⚽ 🚨 Deportivo Cuenca enfrenta contratiempos para asegurar su participación en la temporada 2027. 📋 El presidente Eduardo Álvarez informó que LigaPro descartó la figura planteada por GFI para la inscripción del club. 🚧 La dirigencia trabaja en una alternativa para cumplir los requisitos reglamentarios. ¿Cómo afectará este cambio el futuro del equipo morlaco?';
const TITLE_2 =
  'Deportivo Cuenca busca una vía alterna para inscribirse en LigaPro para 2027';
const CAPTION_2 =
  '⚽ 🚨 Deportivo Cuenca busca una alternativa urgente para asegurar su inscripción en la LigaPro para la temporada 2027 tras el rechazo a la figura planteada por GFI. 🚔 💰 El presidente Eduardo Álvarez confirmó que el club descartó el mecanismo del grupo inversor y trabaja en un nuevo camino institucional que exigirá grandes sacrificios. ¿Cómo afectará este cambio al futuro financiero del equipo colorado?';

describe('PR #195 · Postmortem duplicado Deportivo Cuenca (persistencia índice + outbox + FB)', () => {
  it('StateStore.load() reconcilia notas .md huérfanas tras un crash/OOM sin duplicar ni inflar firstPublishedAt', () => {
    const tmpRoot = mkdtempSync(join(tmpdir(), 'cholofino-pr195-store-'));
    try {
      const newsDir = join(tmpRoot, 'apps/web/src/content/news');
      const dataDir = join(tmpRoot, 'data');
      mkdirSync(newsDir, { recursive: true });
      mkdirSync(dataDir, { recursive: true });

      writeFileSync(join(dataDir, 'published-index.json'), '[]\n', 'utf-8');
      writeFileSync(
        join(newsDir, '2026-12-24-deportivo-cuenca-huerfana.md'),
        [
          '---',
          `id: ${hashUrl(SOURCE_URL)}`,
          'slug: 2026-12-24-deportivo-cuenca-huerfana',
          `title: ${TITLE_1}`,
          'summary: Eduardo Álvarez confirmó que LigaPro rechazó la figura de GFI.',
          'publishedAt: 2026-12-20T10:09:00.000Z',
          `sourceUrl: ${SOURCE_URL}`,
          'fbPostId: "1172532838514526"',
          '---',
          '',
          'Cuerpo de prueba suficientemente largo para simular un artículo escrito antes de un SIGKILL.',
          '',
        ].join('\n'),
        'utf-8'
      );

      const store = new StateStore(tmpRoot);
      const check = store.isDuplicate(
        SOURCE_URL,
        TITLE_2,
        new Date('2026-12-24T13:00:00.000Z'),
        '2026-12-24T10:09:00.000Z'
      );
      assert.equal(check.duplicate, true);
      assert.equal(check.kind, 'url');
      assert.equal(check.matchSlug, '2026-12-24-deportivo-cuenca-huerfana');

      const reconciled = store.findBySlug('2026-12-24-deportivo-cuenca-huerfana');
      assert.ok(reconciled);
      assert.equal(reconciled.firstPublishedAt, undefined, 'No debe inventar firstPublishedAt para no inflar cupo diario');
      assert.equal(reconciled.fbPostId, '1172532838514526');

      // recordPublished con mismo urlHash (!isUpdate) actualiza en sitio en vez de duplicar
      store.recordPublished({
        urlHash: hashUrl(SOURCE_URL),
        sourceUrl: SOURCE_URL,
        slug: '2026-12-24-deportivo-cuenca-huerfana',
        normalizedTitle: TITLE_1,
        publishedAt: '2026-12-20T10:09:00.000Z',
        firstPublishedAt: '2026-12-24T11:22:00.000Z',
        fbPostId: '999999',
      });
      store.save();
      const saved = JSON.parse(readFileSync(join(dataDir, 'published-index.json'), 'utf-8'));
      assert.equal(saved.length, 1);
      assert.equal(saved[0].fbPostId, '999999');
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('run.ts persiste store.recordPublished() + store.save() inmediatamente tras escribir el .md y antes de enqueueOutboxItem', () => {
    const runSrc = readFileSync(resolve(PIPELINE_ROOT, 'src/run.ts'), 'utf-8');
    const writeIdx = runSrc.indexOf('const mdPath = writeArticleMarkdown({');
    const recordIdx = runSrc.indexOf('store.recordPublished({', writeIdx);
    const saveIdx = runSrc.indexOf('if (!args.dryRun) store.save();', recordIdx);
    const enqueueIdx = runSrc.indexOf('enqueueOutboxItem(REPO_ROOT,', writeIdx);

    assert.ok(writeIdx > 0, 'Debe existir writeArticleMarkdown');
    assert.ok(recordIdx > writeIdx, 'recordPublished debe ir después de writeArticleMarkdown');
    assert.ok(saveIdx > recordIdx, 'store.save() debe ir inmediatamente después de recordPublished');
    assert.ok(enqueueIdx > saveIdx, 'store.save() debe correr ANTES de enqueueOutboxItem');
  });

  it('findOutboxDuplicateEvent bloquea el duplicado Deportivo Cuenca 24 dic por sourceUrl y por título+caption, sin bloquear nota distinta del 22 dic', () => {
    const nowMs = Date.parse('2026-12-24T13:30:00.000Z');
    const existing = [
      {
        slug: '2026-12-24-deportivo-cuenca-busca-una-alternativa-para-inscribir-al-equipo-en-la-temporad',
        articleUrl:
          'https://cholofino.com/noticias/2026-12-24-deportivo-cuenca-busca-una-alternativa-para-inscribir-al-equipo-en-la-temporad/',
        sourceUrl: SOURCE_URL,
        title: TITLE_1,
        caption: CAPTION_1,
        status: 'done',
        createdAt: '2026-12-24T11:22:28.010Z',
        updatedAt: '2026-12-24T13:17:24.009Z',
      },
    ];

    const bySourceUrl = findOutboxDuplicateEvent(
      {
        slug: '2026-12-24-deportivo-cuenca-busca-una-via-alterna-para-inscribirse-en-ligapro-para-2027',
        articleUrl:
          'https://cholofino.com/noticias/2026-12-24-deportivo-cuenca-busca-una-via-alterna-para-inscribirse-en-ligapro-para-2027/',
        sourceUrl: `${SOURCE_URL}?utm_source=rss`,
        title: 'Nota completamente reescrita sobre club morlaco',
      },
      existing,
      { nowMs, onlyDispatched: true }
    );
    assert.equal(bySourceUrl.duplicate, true);
    assert.equal(bySourceUrl.reason, 'duplicate-outbox-source-url');

    const byCaptionFactsOnly = findOutboxDuplicateEvent(
      {
        slug: '2026-12-24-deportivo-cuenca-busca-una-via-alterna-para-inscribirse-en-ligapro-para-2027',
        articleUrl:
          'https://cholofino.com/noticias/2026-12-24-deportivo-cuenca-busca-una-via-alterna-para-inscribirse-en-ligapro-para-2027/',
        title: TITLE_2,
        caption: CAPTION_2,
      },
      existing.map(({ sourceUrl: _omit, ...rest }) => rest),
      { nowMs, onlyDispatched: true }
    );
    assert.equal(byCaptionFactsOnly.duplicate, true);
    assert.equal(byCaptionFactsOnly.reason, 'duplicate-outbox-event');

    const distinctDec22 = findOutboxDuplicateEvent(
      {
        slug: '2026-12-22-deportivo-cuenca-socios-y-directivos-alcanzan-acuerdos-tras-reunion-institucio',
        articleUrl:
          'https://cholofino.com/noticias/2026-12-22-deportivo-cuenca-socios-y-directivos-alcanzan-acuerdos-tras-reunion-institucio/',
        sourceUrl: 'https://youtube.com/watch?v=distinto22',
        title: 'Deportivo Cuenca: Socios y directivos alcanzan acuerdos tras reunión institucional',
        caption:
          '⚽ Socios y directivos del Deportivo Cuenca definieron nuevos acuerdos institucionales en una reunión clave para el futuro del club. Los compromisos buscan fortalecer la administración y la planificación deportiva del equipo para el 2027.',
      },
      existing,
      { nowMs }
    );
    assert.equal(distinctDec22.duplicate, false);

    // También bloqueado al encolar vía enqueueOutboxItem
    const tmpRoot = mkdtempSync(join(tmpdir(), 'cholofino-pr195-outbox-'));
    try {
      const first = enqueueOutboxItem(tmpRoot, {
        slug: '2026-12-24-dc-1',
        articleUrl: 'https://cholofino.com/noticias/2026-12-24-dc-1/',
        sourceUrl: SOURCE_URL,
        mode: 'video',
        title: TITLE_1,
        caption: CAPTION_1,
        tags: ['deportivo cuenca'],
        categoryLabel: 'Deportes',
        zone: 'Cuenca',
        fbCardPath: 'a.jpg',
        storyCardPath: 'b.jpg',
        storyImageUrl: 'https://cholofino.com/b.jpg',
      });
      const second = enqueueOutboxItem(tmpRoot, {
        slug: '2026-12-24-dc-2',
        articleUrl: 'https://cholofino.com/noticias/2026-12-24-dc-2/',
        sourceUrl: SOURCE_URL,
        mode: 'video',
        title: TITLE_2,
        caption: CAPTION_2,
        tags: ['deportivo cuenca'],
        categoryLabel: 'Deportes',
        zone: 'Cuenca',
        fbCardPath: 'c.jpg',
        storyCardPath: 'd.jpg',
        storyImageUrl: 'https://cholofino.com/d.jpg',
      });
      assert.equal(second.slug, first.slug);
      assert.equal(loadOutbox(tmpRoot).length, 1);
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('isDuplicateAgainstLiveFacebookPosts detecta Reel #2 contra mensaje real de Reel #1 y no confunde notas distintas de El Mercurio', () => {
    const nowMs = Date.parse('2026-12-24T13:38:00.000Z');
    const recentPosts = [
      {
        id: '1540779625777323_122116304547564475',
        created_time: '2026-12-24T13:00:24+0000',
        message: `${CAPTION_1}\n\n📌 Fuente: Diario El Mercurio · Cuenca\n\n#Cuenca #Azuay #Deportes #DeportivoCuenca`,
      },
      {
        id: '1540779625777323_122116290651564475',
        created_time: '2026-12-24T12:04:30+0000',
        message:
          '🚨 Un choque lateral perpendicular entre dos vehículos registrado la noche del miércoles 23 de diciembre de 2026 en la avenida Los Andes y Yanahurco dejó una persona fallecida y tres heridas. 🚑 El ECU911 coordinó la movilización de bomberos y salud.\n\n📌 Fuente: Diario El Mercurio · Cuenca\n\n#Cuenca #Azuay #Actualidad #Ecuador',
      },
    ];

    const dupReel = isDuplicateAgainstLiveFacebookPosts(
      'https://cholofino.com/noticias/2026-12-24-deportivo-cuenca-busca-una-via-alterna-para-inscribirse-en-ligapro-para-2027/',
      TITLE_2,
      recentPosts,
      nowMs,
      36,
      CAPTION_2
    );
    assert.equal(dupReel.duplicate, true);
    assert.equal(dupReel.matchedPostId, '1540779625777323_122116304547564475');

    const distinctElMercurio = isDuplicateAgainstLiveFacebookPosts(
      'https://cholofino.com/noticias/2026-12-24-pase-del-nino/',
      'El Pase del Niño Viajero convoca a miles de fieles este 24 de diciembre en Cuenca',
      recentPosts,
      nowMs,
      36,
      '🎁⛪ Miles de fieles participan este 24 de diciembre en el tradicional Pase del Niño Viajero en Cuenca. 🚧 El Municipio reforzó los controles y prohibió la pirotecnia en el Centro Histórico tras un incendio en San Francisco.\n\n📌 Fuente: Diario El Mercurio · Cuenca'
    );
    assert.equal(distinctElMercurio.duplicate, false);
  });
});
