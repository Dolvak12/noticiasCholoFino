import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import sharp from 'sharp';
import {
  isCuencaAzuayOrHighImpact,
  sanitizeText,
  scoreCuencaAzuayRelevance,
} from '@cholofino/shared';
import { cleanSourceAttribution } from '../ingest/googleNewsRadar.js';
import { isHardNewsSensitiveForAi } from '../media/aiEditorialImageGenerator.js';
import {
  computeImageDHash,
  hammingDistanceHex,
  isVisuallyDuplicate,
} from '../media/imageDedup.js';
import { hashUrl, StateStore } from '../store/stateStore.js';
import { verifyMetaSignature } from '../../../../api/fb-messenger.js';
import { isAllowedTtsOrigin } from '../../../../api/tts.js';

async function buildStripePng(invert: boolean): Promise<Buffer> {
  const width = 64;
  const height = 48;
  const raw = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 3;
      const val = invert
        ? Math.round((1 - x / (width - 1)) * 255)
        : Math.round((x / (width - 1)) * 255);
      raw[idx] = val;
      raw[idx + 1] = Math.round((y / (height - 1)) * 200);
      raw[idx + 2] = 128;
    }
  }
  return sharp(raw, { raw: { width, height, channels: 3 } }).png().toBuffer();
}

describe('Cholofino Core Safeguards', () => {
  it('deduplicates exact URLs and near-duplicate titles in StateStore', () => {
    const tmpRoot = mkdtempSync(join(tmpdir(), 'cholofino-store-'));
    try {
      const store = new StateStore(tmpRoot);
      const url = 'https://www.etapa.net.ec/boletines/mantenimiento-sayausi';
      const title = 'ETAPA ejecuta mantenimiento programado de agua potable en Sayausí';

      store.recordPublished({
        urlHash: hashUrl(url),
        sourceUrl: url,
        slug: '2026-12-05-etapa-mantenimiento-sayausi',
        normalizedTitle: title,
        publishedAt: '2026-12-05T15:00:00.000Z',
      });
      store.save();

      const reloaded = new StateStore(tmpRoot);
      const exactDup = reloaded.isDuplicate(url.toUpperCase(), 'Otro titular');
      assert.equal(exactDup.duplicate, true);

      const similarDup = reloaded.isDuplicate(
        'https://otro.ec/nota-diferente',
        'ETAPA ejecuta mantenimiento programado de agua potable en la parroquia Sayausí'
      );
      assert.equal(similarDup.duplicate, true);

      const distinct = reloaded.isDuplicate(
        'https://www.azuay.gob.ec/feria-gualaceo',
        'Prefectura del Azuay inaugura feria agrícola comunitaria en Gualaceo'
      );
      assert.equal(distinct.duplicate, false);
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('detects perceptual duplicates via dHash across resize/compression', async () => {
    const originalPng = await buildStripePng(false);
    const recompressedJpg = await sharp(originalPng)
      .resize(40, 30)
      .jpeg({ quality: 65 })
      .toBuffer();
    const oppositePng = await buildStripePng(true);

    const hashOrig = await computeImageDHash(originalPng);
    const hashJpg = await computeImageDHash(recompressedJpg);
    const hashOpp = await computeImageDHash(oppositePng);

    assert.equal(isVisuallyDuplicate(hashJpg, [hashOrig], 8), true);
    assert.ok(hammingDistanceHex(hashOrig, hashOpp) > 16);
    assert.equal(isVisuallyDuplicate(hashOpp, [hashOrig], 8), false);
  });

  it('enforces Cuenca/Azuay geographic filtering without false hydrographic matches', () => {
    const falseBasin = isCuencaAzuayOrHighImpact({
      title: 'Monitoreo hidrológico en la cuenca del Guayas y Samborondón',
      rawSummary: 'Técnicos revisaron estaciones en la provincia del Guayas durante la jornada.',
      defaultZone: 'Ecuador',
      sourceType: 'verified-media',
    });
    assert.equal(falseBasin.accepted, false);

    const localAzuay = isCuencaAzuayOrHighImpact({
      title: 'Trabajos viales habilitan paso controlado hacia Molleturo',
      rawSummary: 'Equipos municipales intervienen en la vía Cuenca-Molleturo tras lluvias.',
      defaultZone: 'Cuenca',
      sourceType: 'official',
    });
    assert.equal(localAzuay.accepted, true);
    assert.ok(localAzuay.localScore >= 2);
    assert.ok(
      scoreCuencaAzuayRelevance('ETAPA atiende emergencia en Sayausí y Ricaurte', 'Cuenca') >= 4
    );

    const nationalImpact = isCuencaAzuayOrHighImpact({
      title: 'CENACE actualiza cronograma nacional de energía eléctrica y embalse Mazar',
      rawSummary: 'El Ministerio de Energía informó sobre la operación del sistema eléctrico.',
      defaultZone: 'Ecuador',
      sourceType: 'official',
    });
    assert.equal(nationalImpact.accepted, true);
  });

  it('sanitizes HTML/entities, JSON-LD angle brackets, and aggregator suffixes', () => {
    const dirty = '<div>Hola &quot;Cuenca&quot; <script>alert(1)</script></div>';
    const cleaned = sanitizeText(dirty);
    assert.equal(cleaned.includes('<script>'), false);
    assert.ok(cleaned.includes('Hola "Cuenca"'));

    const safeJson = JSON.stringify({ headline: 'Noticia </script><script>evil()' }).replace(
      /</g,
      '\\u003c'
    );
    assert.equal(safeJson.includes('</script>'), false);
    assert.ok(safeJson.includes('\\u003c/script>'));

    assert.equal(cleanSourceAttribution('Metro Ecuador on MSN'), 'Metro Ecuador');
    assert.equal(cleanSourceAttribution('El Universo vía Yahoo News'), 'El Universo');
  });

  it('blocks hard-news crime stories from synthetic AI visuals and enforces strict TTS origin', () => {
    assert.equal(
      isHardNewsSensitiveForAi('Policía detiene a sospechoso tras homicidio en Cuenca', 'actualidad'),
      true
    );
    assert.equal(
      isHardNewsSensitiveForAi('ETAPA mejora planta de agua potable para parroquias del norte', 'actualidad'),
      false
    );

    assert.equal(isAllowedTtsOrigin('https://cholofino.com', ''), true);
    assert.equal(isAllowedTtsOrigin('', 'https://www.cholofino.com/noticias/algo/'), true);
    assert.equal(isAllowedTtsOrigin('https://cholofino-noticias.vercel.app', ''), true);
    assert.equal(isAllowedTtsOrigin('', 'https://cholofino-noticias.vercel.app/noticias/algo/'), true);
    assert.equal(isAllowedTtsOrigin('http://localhost:4321', ''), true);
    assert.equal(isAllowedTtsOrigin('', ''), false);
    assert.equal(
      isAllowedTtsOrigin('https://evil.com/?ref=cholofino-noticias.vercel.app', ''),
      false
    );
    assert.equal(
      isAllowedTtsOrigin('https://cholofino.com.attacker.com', ''),
      false
    );
    assert.equal(
      isAllowedTtsOrigin('https://cholofino-noticias.vercel.app.attacker.com', ''),
      false
    );
  });

  it('verifies Meta Messenger HMAC signature over raw UTF-8 bytes without re-serialization drift', () => {
    const secret = 'test_app_secret_123';
    const rawPayload = '{"object":"page","entry":[{"text":"Información de Cuenca"}]}';
    const rawBuf = Buffer.from(rawPayload, 'utf8');
    const validSig = 'sha256=' + createHmac('sha256', secret).update(rawBuf).digest('hex');

    assert.equal(
      verifyMetaSignature({ headers: { 'x-hub-signature-256': validSig } }, rawBuf, secret),
      true
    );

    // Simulating unicode escaping mismatch if body were altered or re-encoded
    const drifted = rawPayload.replace('ó', '\\u00f3');
    assert.equal(
      verifyMetaSignature(
        { headers: { 'x-hub-signature-256': validSig } },
        Buffer.from(drifted, 'utf8'),
        secret
      ),
      false
    );
  });
});
