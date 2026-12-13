import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { evaluateAdvertorialFilter } from '../editorial/advertorialFilter.js';
import {
  composeSocialCaption,
  isDuplicateAgainstLiveFacebookPosts,
  sanitizeFacebookCaptionAntiSpam,
} from '../publish/fbPublisher.js';
import { enqueueOutboxItem, loadOutbox } from '../publish/outbox.js';
import { findOutboxDuplicateEvent } from '../publish/outboxPolicy.js';
import { StateStore } from '../store/stateStore.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PIPELINE_ROOT = resolve(__dirname, '../..');

describe('PR #68 · Blindaje anti-duplicados y anti-spam para Facebook, Outbox y Redacción', () => {
  it('findOutboxDuplicateEvent y enqueueOutboxItem bloquean duplicados por URL o hecho reescrito sin frenar notas distintas', () => {
    const nowMs = Date.parse('2026-12-13T19:00:00.000Z');
    const existing = [
      {
        slug: '2026-12-13-desbordamiento-rio-molleturo-deja-familias-afectadas',
        articleUrl: 'https://cholofino.com/noticias/2026-12-13-desbordamiento-rio-molleturo-deja-familias-afectadas',
        title: 'Desbordamiento en Estero Piedras en Molleturo afecta viviendas y la vía',
        status: 'done',
        createdAt: '2026-12-13T12:00:00.000Z',
        updatedAt: '2026-12-13T12:15:00.000Z',
      },
    ];

    const dupUrl = findOutboxDuplicateEvent(
      {
        slug: 'otro-slug-misma-url',
        articleUrl: 'https://www.cholofino.com/noticias/2026-12-13-desbordamiento-rio-molleturo-deja-familias-afectadas/?utm_source=fb',
        title: 'Reporte actualizado en Azuay',
      },
      existing,
      { nowMs }
    );
    assert.equal(dupUrl.duplicate, true);
    assert.equal(dupUrl.reason, 'duplicate-outbox-url');

    const dupRewritten = findOutboxDuplicateEvent(
      {
        slug: '2026-12-13-rio-estero-piedras-molleturo-inunda-casas',
        articleUrl: 'https://cholofino.com/noticias/2026-12-13-rio-estero-piedras-molleturo-inunda-casas',
        title: 'Estero Piedras en Molleturo se desborda y afecta viviendas en la vía',
      },
      existing,
      { nowMs }
    );
    assert.equal(dupRewritten.duplicate, true);
    assert.equal(dupRewritten.reason, 'duplicate-outbox-event');

    const distinctParish = findOutboxDuplicateEvent(
      {
        slug: '2026-12-13-cierre-en-sayausi-por-deslizamiento',
        articleUrl: 'https://cholofino.com/noticias/2026-12-13-cierre-en-sayausi-por-deslizamiento',
        title: 'Cierre vial en Sayausí por deslizamiento y caída de rocas',
      },
      existing,
      { nowMs }
    );
    assert.equal(distinctParish.duplicate, false);

    const tmpRoot = mkdtempSync(join(tmpdir(), 'cholofino-pr68-outbox-'));
    try {
      const first = enqueueOutboxItem(tmpRoot, {
        slug: '2026-12-13-robo-vehiculo-barrial-blanco-cuenca',
        articleUrl: 'https://cholofino.com/noticias/2026-12-13-robo-vehiculo-barrial-blanco-cuenca',
        mode: 'video',
        title: 'Robo de vehículo cerca de UPC en Barrial Blanco en Cuenca',
        caption: 'Un vehículo fue sustraído en Barrial Blanco.',
        tags: ['Cuenca'],
        categoryLabel: 'Actualidad',
        zone: 'Cuenca',
        fbCardPath: 'a.jpg',
        storyCardPath: 'b.jpg',
        storyImageUrl: 'https://cholofino.com/b.jpg',
      });
      const second = enqueueOutboxItem(tmpRoot, {
        slug: '2026-12-13-sustraccion-auto-upc-barrial-blanco',
        articleUrl: 'https://cholofino.com/noticias/2026-12-13-sustraccion-auto-upc-barrial-blanco',
        mode: 'video',
        title: 'Robaron un vehículo frente a la UPC de Barrial Blanco en Cuenca',
        caption: 'Moradores reportaron el robo de un vehículo cerca de la UPC de Barrial Blanco.',
        tags: ['Cuenca'],
        categoryLabel: 'Actualidad',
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

  it('isDuplicateAgainstLiveFacebookPosts detecta URLs o hechos ya publicados en el muro en las últimas 36h', () => {
    const nowMs = Date.parse('2026-12-13T19:30:00.000Z');
    const recentPosts = [
      {
        id: '1540779625777323_999',
        created_time: '2026-12-13T18:00:00.000Z',
        message:
          '🚨 Alcaldía de Cuenca entrega ayuda humanitaria y despliega maquinaria en Estero Piedras, Molleturo.\n\n🔗 Lee esta y más noticias en nuestra web:\nhttps://cholofino.com/noticias/2026-12-13-ayuda-molleturo\n\n#Cuenca #Molleturo',
      },
      {
        id: '1540779625777323_111',
        created_time: '2026-12-10T10:00:00.000Z', // >72h atrás -> ignorado
        message: 'Desfile navideño en el Centro Histórico de Cuenca https://cholofino.com/noticias/desfile',
      },
    ];

    const sameUrl = isDuplicateAgainstLiveFacebookPosts(
      'https://cholofino.com/noticias/2026-12-13-ayuda-molleturo/?fbclid=123',
      'Nota actualizada en el Azuay',
      recentPosts,
      nowMs
    );
    assert.equal(sameUrl.duplicate, true);
    assert.equal(sameUrl.matchedPostId, '1540779625777323_999');

    const sameEvent = isDuplicateAgainstLiveFacebookPosts(
      'https://cholofino.com/noticias/2026-12-13-otra-fuente-estero-piedras',
      'Molleturo: Alcaldía de Cuenca despliega maquinaria y entrega ayuda en Estero Piedras',
      recentPosts,
      nowMs
    );
    assert.equal(sameEvent.duplicate, true);
    assert.equal(sameEvent.reason, 'duplicate-already-on-fb-event');

    const oldIgnored = isDuplicateAgainstLiveFacebookPosts(
      'https://cholofino.com/noticias/desfile',
      'Desfile navideño en el Centro Histórico de Cuenca',
      recentPosts,
      nowMs
    );
    assert.equal(oldIgnored.duplicate, false);
  });

  it('sanitizeFacebookCaptionAntiSpam y composeSocialCaption eliminan engagement bait, gritos MAYÚSCULAS y conservan siglas y enlace web', () => {
    const raw =
      'OPERATIVO DE CONTROL DE LA EMOV EN LA AVENIDA ORDÓÑEZ LASSO DE CUENCA ESTA MAÑANA!!! Dale like y etiqueta a un amigo si te gustó!!';
    const cleaned = sanitizeFacebookCaptionAntiSpam(raw);
    assert.equal(cleaned.includes('Dale like'), false);
    assert.equal(cleaned.includes('etiqueta a un amigo'), false);
    assert.equal(cleaned.includes('!!'), false);
    assert.ok(cleaned.includes('EMOV'), `Se esperaba sigla EMOV preservada: ${cleaned}`);
    assert.ok(cleaned.includes('Cuenca'), `Se esperaba Cuenca capitalizado: ${cleaned}`);
    assert.equal(cleaned === cleaned.toUpperCase(), false);

    const prevFlag = process.env.FB_COMMENT_ONLY_LINK;
    try {
      process.env.FB_COMMENT_ONLY_LINK = 'false';
      const composed = composeSocialCaption(
        raw + ' #Uno #Dos #Tres',
        'https://cholofino.com/noticias/test-emov',
        '#Cuenca #Azuay #Ecuador #CholofinoNoticias',
        'actualidad'
      );
      assert.ok(composed.includes('🔗 Lee esta y más noticias en nuestra web:\nhttps://cholofino.com/noticias/test-emov'));
      const tagMatches = composed.match(/#[A-Za-z0-9_]+/g) || [];
      assert.ok(tagMatches.length <= 4, `Máximo 4 hashtags esperados, recibidos ${tagMatches.length}`);
    } finally {
      if (prevFlag === undefined) delete process.env.FB_COMMENT_ONLY_LINK;
      else process.env.FB_COMMENT_ONLY_LINK = prevFlag;
    }
  });

  it('evaluateAdvertorialFilter bloquea spam de apuestas, criptoestafas y horóscopo, pero protege noticias policiales', () => {
    const betting = evaluateAdvertorialFilter({
      title: 'Pronóstico y cuotas de Ecuabet: aprovecha el bono de bienvenida en casino online',
      summary: 'Casa de apuestas ofrece cuotas mejoradas para hoy.',
      url: 'https://ejemplo.ec/ecuabet-bono',
    });
    assert.equal(betting.rejected, true);
    assert.ok(betting.reasons.includes('betting_or_gambling_spam'));

    const crypto = evaluateAdvertorialFilter({
      title: 'Gana dinero desde casa: duplica tu inversión con señales de forex',
      summary: 'Ingresos pasivos garantizados en 24 horas.',
    });
    assert.equal(crypto.rejected, true);

    const horoscope = evaluateAdvertorialFilter({
      title: 'Horóscopo de hoy y números de la suerte para todos los signos del zodiaco',
      summary: 'Lo que pasó después te sorprenderá.',
    });
    assert.equal(horoscope.rejected, true);

    const crimeNewsAboutBetting = evaluateAdvertorialFilter({
      title: 'Policía clausura local ilegal de tragamonedas y detiene a dos implicados por estafa en Cuenca',
      summary: 'Fiscalía abrió investigación tras operativo.',
    });
    assert.equal(crimeNewsAboutBetting.rejected, false);
    assert.equal(crimeNewsAboutBetting.hardNewsOverride, true);
  });

  it('StateStore.isDuplicate detecta duplicado reescrito hasta 72h y flushOutbox integra las compuertas en disco y en Facebook', () => {
    const tmpRoot = mkdtempSync(join(tmpdir(), 'cholofino-pr68-store-'));
    try {
      const store = new StateStore(tmpRoot);
      const t0 = Date.parse('2026-12-12T10:00:00.000Z');
      store.recordPublished({
        urlHash: 'h1',
        sourceUrl: 'https://elmercurio.com.ec/nota-1',
        slug: '2026-12-12-alcaldia-maquinaria-estero-piedras',
        normalizedTitle: 'Alcaldía de Cuenca entrega ayuda humanitaria y despliega maquinaria en Estero Piedras',
        publishedAt: new Date(t0).toISOString(),
        firstPublishedAt: new Date(t0).toISOString(),
        summary: 'Equipos municipales acudieron a Molleturo por inundación en Estero Piedras.',
      });

      const dupWithin72h = store.isDuplicate(
        'https://otro.ec/nota-2',
        'Molleturo: Alcaldía despliega maquinaria y entrega ayuda humanitaria en Estero Piedras',
        new Date(t0 + 26 * 3600_000),
        new Date(t0 + 26 * 3600_000).toISOString(),
        'Trabajos municipales en el sector afectado.'
      );
      assert.equal(dupWithin72h.duplicate, true);
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }

    const flushSrc = readFileSync(resolve(PIPELINE_ROOT, 'src/flushOutbox.ts'), 'utf-8');
    assert.ok(flushSrc.includes('findOutboxDuplicateEvent('));
    assert.ok(flushSrc.includes('findDuplicateInRecentFacebookPosts('));
  });
});
