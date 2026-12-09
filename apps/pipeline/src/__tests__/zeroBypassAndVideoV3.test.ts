import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import sharp from 'sharp';
import {
  detectFeaturedPeople,
  fetchPersonCandidates,
  isUsedAsToponymInText,
  isVerifiedEcuadorianHumanEntity,
} from '../media/entityPortraitResolver.js';
import { analyzeImagePixelsLocally } from '../media/imageQuality.js';
import { buildGeocodeQueryCandidates } from '../media/osmMapGenerator.js';
import {
  buildPauseAlignedSegments,
  CHOLOFINO_OUTRO_TEXT,
  CHOLOFINO_OUTRO_VARIANTS,
  cleanNarrationForTts,
  parseSilenceDetectLog,
  splitBodyAndOutro,
} from '../media/videoGenerator.js';
import { verifyImageRelevanceWithVision } from '../media/visionQa.js';
import { isWeatherOrInfraEmergency } from '../media/visualResolver.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../../..');

describe('Zero-Bypass Image Funnel & Video Engine v3 Upgrades', () => {
  it('blocks Ecuadorian toponyms named after people while keeping living officials intact', () => {
    const floodTitle =
      'Prefectura del Azuay declara en emergencia a Camilo Ponce Enríquez y Molleturo por lluvias';
    const floodSummary =
      'La medida regirá por 60 días para atender afectaciones en el cantón Camilo Ponce Enríquez.';

    assert.equal(isUsedAsToponymInText('Camilo Ponce Enríquez', `${floodTitle}. ${floodSummary}`), true);
    assert.equal(
      isUsedAsToponymInText('Vicente Corral Moscoso', 'Atención en el Hospital Vicente Corral Moscoso de Cuenca.'),
      true
    );
    assert.equal(
      isUsedAsToponymInText('Alejandro Serrano Aguilar', 'Partido en el Estadio Alejandro Serrano Aguilar.'),
      true
    );

    const detectedOnFlood = detectFeaturedPeople(floodTitle, ['azuay', 'camilo ponce enriquez'], floodSummary, [
      'Camilo Ponce Enríquez',
    ]);
    assert.equal(detectedOnFlood.includes('Camilo Ponce Enríquez'), false);

    const detectedLiving = detectFeaturedPeople(
      'Prefectura del Azuay ejecuta obras en Molleturo',
      ['azuay'],
      'La prefecta Alexandra Quintanilla coordinó los trabajos junto al alcalde Cristian Zamora.'
    );
    assert.ok(detectedLiving.includes('Alexandra Quintanilla'));
    assert.ok(detectedLiving.includes('Cristian Zamora'));
  });

  it('rejects deceased historical Wikidata entities (P570) and graveyard filenames by default', async () => {
    const deceasedEntity = {
      descriptions: { es: { value: 'presidente de Ecuador (1912-1976)' } },
      claims: {
        P31: [{ mainsnak: { datavalue: { value: { id: 'Q5' } } } }],
        P27: [{ mainsnak: { datavalue: { value: { id: 'Q736' } } } }],
        P570: [{ mainsnak: { datavalue: { value: '+1976-09-13T00:00:00Z' } } }],
        P18: [{ mainsnak: { datavalue: { value: 'Camilo_Ponce_Enriquez_portrait.jpg' } } }],
      },
    };
    assert.equal(isVerifiedEcuadorianHumanEntity(deceasedEntity), undefined);
    assert.equal(
      isVerifiedEcuadorianHumanEntity(deceasedEntity, { allowHistorical: true }),
      'Camilo_Ponce_Enriquez_portrait.jpg'
    );

    const graveEntity = {
      descriptions: { es: { value: 'político ecuatoriano' } },
      claims: {
        P31: [{ mainsnak: { datavalue: { value: { id: 'Q5' } } } }],
        P27: [{ mainsnak: { datavalue: { value: { id: 'Q736' } } } }],
        P18: [{ mainsnak: { datavalue: { value: 'Tumba_de_Camilo_Ponce.jpg' } } }],
      },
    };
    assert.equal(isVerifiedEcuadorianHumanEntity(graveEntity), undefined);

    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('es.wikipedia.org')) {
        return new Response(
          JSON.stringify({
            description: 'expresidente de Ecuador (1912-1976)',
            extract: 'Camilo Ponce Enríquez fue un político ecuatoriano fallecido en 1976.',
            originalimage: { source: 'https://upload.wikimedia.org/wikipedia/commons/tomb.jpg' },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ search: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      const cands = await fetchPersonCandidates('Camilo Ponce Enríquez');
      assert.equal(cands.length, 0);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('rejects flat banners, extreme aspect strips, and monochrome archival portraits in local pixel QA', async () => {
    const flatPng = await sharp({
      create: { width: 1200, height: 675, channels: 3, background: { r: 22, g: 32, b: 48 } },
    })
      .png()
      .toBuffer();
    const flatRes = await analyzeImagePixelsLocally(flatPng);
    assert.equal(flatRes.ok, false);
    assert.equal(flatRes.reason, 'low_entropy_flat_graphic');

    const bannerPng = await sharp({
      create: { width: 1200, height: 220, channels: 3, background: { r: 200, g: 40, b: 40 } },
    })
      .png()
      .toBuffer();
    const bannerRes = await analyzeImagePixelsLocally(bannerPng);
    assert.equal(bannerRes.ok, false);
    assert.equal(bannerRes.reason, 'extreme_aspect_ratio');

    // Noisy monochrome buffer (high entropy, zero chroma) -> allowed on general scenes, blocked as portrait
    const monoW = 500;
    const monoH = 600;
    const monoRaw = Buffer.alloc(monoW * monoH * 3);
    for (let i = 0; i < monoW * monoH; i++) {
      const shade = (i * 73 + (i % 97) * 19) % 256;
      monoRaw[i * 3] = shade;
      monoRaw[i * 3 + 1] = shade;
      monoRaw[i * 3 + 2] = shade;
    }
    const monoJpg = await sharp(monoRaw, { raw: { width: monoW, height: monoH, channels: 3 } })
      .jpeg({ quality: 92 })
      .toBuffer();
    const monoPortraitRes = await analyzeImagePixelsLocally(monoJpg, { isPortrait: true });
    assert.equal(monoPortraitRes.ok, false);
    assert.equal(monoPortraitRes.reason, 'monochrome_archival_portrait');

    // Smooth multi-region colorful photo buffer -> passes pixel check even after downsample
    const colorW = 800;
    const colorH = 600;
    const colorRaw = Buffer.alloc(colorW * colorH * 3);
    for (let y = 0; y < colorH; y++) {
      for (let x = 0; x < colorW; x++) {
        const idx = (y * colorW + x) * 3;
        const r = Math.round(128 + 110 * Math.sin(x / 55) * Math.cos(y / 70));
        const g = Math.round(118 + 100 * Math.cos(x / 85 + y / 95));
        const b = Math.round(120 + 115 * Math.sin((x - y) / 65));
        colorRaw[idx] = Math.max(0, Math.min(255, r));
        colorRaw[idx + 1] = Math.max(0, Math.min(255, g));
        colorRaw[idx + 2] = Math.max(0, Math.min(255, b));
      }
    }
    const colorJpg = await sharp(colorRaw, { raw: { width: colorW, height: colorH, channels: 3 } })
      .jpeg({ quality: 92 })
      .toBuffer();
    const colorRes = await analyzeImagePixelsLocally(colorJpg, { isPortrait: true });
    assert.equal(colorRes.ok, true, `Expected colorful synthetic photo to pass, got: ${colorRes.reason}`);
  });

  it('disables talking-head portraits on weather/infra emergencies and fails closed on unverified portraits', async () => {
    assert.equal(
      isWeatherOrInfraEmergency(
        'Prefectura del Azuay declara en emergencia a Camilo Ponce Enríquez y Molleturo por lluvias',
        'Afectaciones viales y puentes destruidos.'
      ),
      true
    );
    assert.equal(
      isWeatherOrInfraEmergency(
        'Cristian Zamora anuncia su renuncia a la Alcaldía de Cuenca',
        'El alcalde notificó al Concejo Cantonal.'
      ),
      false
    );

    // Nationwide canton candidate check for Camilo Ponce Enríquez
    const cands = buildGeocodeQueryCandidates('Camilo Ponce Enríquez, Azuay');
    assert.equal(cands[0], 'Camilo Ponce Enríquez, Azuay, Ecuador');

    const png = await sharp({
      create: { width: 120, height: 120, channels: 3, background: { r: 30, g: 50, b: 90 } },
    })
      .png()
      .toBuffer();
    const origFetch = globalThis.fetch;
    const prevKey = process.env.GEMINI_API_KEY;
    globalThis.fetch = (async () => new Response('down', { status: 503 })) as typeof fetch;

    try {
      process.env.GEMINI_API_KEY = 'test-portrait-fail-closed';
      const portraitRes = await verifyImageRelevanceWithVision(png, {
        title: 'Test retrato',
        category: 'politica',
        mode: 'portrait',
        subjectName: 'Ejemplo Persona',
      });
      assert.equal(portraitRes.ok, false);
      assert.equal(portraitRes.reason, 'vision_unavailable');
    } finally {
      globalThis.fetch = origFetch;
      if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevKey;
    }
  });

  it('aligns multi-sentence captions to ffmpeg silencedetect pauses and updates outro script and cache path', () => {
    const sampleLog = `
[silencedetect @ 0x1] silence_start: 4.120
[silencedetect @ 0x1] silence_end: 4.540 | silence_duration: 0.420
[silencedetect @ 0x1] silence_start: 10.800
[silencedetect @ 0x1] silence_end: 11.250 | silence_duration: 0.450
    `;
    const spans = parseSilenceDetectLog(sampleLog);
    assert.equal(spans.length, 2);
    assert.equal(Number(spans[0].start.toFixed(2)), 4.12);
    assert.equal(Number(spans[1].end.toFixed(2)), 11.25);

    const aligned = buildPauseAlignedSegments(
      'Primera alerta en Cuenca. Segunda frase sobre vías alternas. Cierre informativo.',
      16.0,
      spans
    );
    assert.equal(aligned.length, 3);
    assert.ok(aligned[0].end < aligned[1].start + 0.1);
    assert.ok(aligned[1].end < aligned[2].start + 0.1);
    assert.equal(aligned[0].text, 'Primera alerta en Cuenca.');
    assert.equal(aligned[2].text, 'Cierre informativo.');

    assert.equal(CHOLOFINO_OUTRO_TEXT.toLowerCase().includes('primer comentario'), false);
    assert.ok(
      CHOLOFINO_OUTRO_VARIANTS.every(
        (v) =>
          !/comentario/i.test(v) &&
          /cholofino/i.test(v) &&
          /p[aá]gina\s+web/i.test(v) &&
          !/\p{Extended_Pictographic}/u.test(v)
      )
    );

    const strippedOutro = splitBodyAndOutro(
      'ETAPA EP reporta cierre preventivo en Ricaurte durante seis horas hoy. Esto fue Cholofino Noticias. Si quieres ver más detalles de esta y otras noticias, visita nuestra página web.'
    );
    assert.equal(
      strippedOutro.bodyNarration,
      'ETAPA EP reporta cierre preventivo en Ricaurte durante seis horas hoy.'
    );
    assert.equal(/\p{Extended_Pictographic}/u.test(cleanNarrationForTts('🚨⚡ Alerta vial en Molleturo 💧')), false);

    const vgSrc = readFileSync(resolve(REPO_ROOT, 'apps/pipeline/src/media/videoGenerator.ts'), 'utf-8');
    assert.ok(vgSrc.includes('outro-v4-'));
    assert.ok(vgSrc.includes('centerDataCard'));
    assert.equal(vgSrc.includes("resolve(ASSETS_DIR, `outro-cholofino-"), false);
  });
});
