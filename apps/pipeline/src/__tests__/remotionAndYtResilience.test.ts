import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseFacebookVideoUrl } from '@cholofino/shared';
import { OFFICIAL_SOURCES } from '../config/sources.js';
import { isCuencaAzuayCriticalBreakingCluster } from '../ingest/enricher.js';
import {
  CUENCA_BREAKING_DOMAINS,
  CUENCA_DISCOVERY_DOMAINS,
  CUENCA_RESEARCH_DOMAINS,
} from '../ingest/tavilyClient.js';
import {
  buildCaptionTimeline,
  cleanEditorialText,
  formatConcatManifest,
  groupEditorialCaptions,
  parseEditorialBigNumber,
} from '../media/editorialLiteRenderer.js';
import {
  buildNewsReelProps,
  extractNumericStatForReel,
  resolveVideoEngine,
} from '../media/remotionBridge.js';
import { isFullNewscastTitle, isStandaloneNewsVideoTitle } from '../runYoutubeWatch.js';
import {
  buildFirstCommentText,
  buildSmartHashtags,
  composeSocialCaption,
  ensureContextualEmojisInCaption,
  normalizeResolvedPostId,
  pickContextualEmoji,
  postFacebookCommentWithRetry,
} from '../publish/fbPublisher.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PIPELINE_ROOT = resolve(__dirname, '../..');

describe('VIDEO_ENGINE & Remotion bridge', () => {
  it('usa el motor nuevo por defecto; el viejo y remotion solo si se piden por su nombre', () => {
    const prev = process.env.VIDEO_ENGINE;
    try {
      delete process.env.VIDEO_ENGINE;
      assert.equal(resolveVideoEngine(), 'editorial');
      assert.equal(resolveVideoEngine(''), 'editorial');
      assert.equal(resolveVideoEngine('other'), 'editorial');
      assert.equal(resolveVideoEngine('editorial'), 'editorial');
      assert.equal(resolveVideoEngine('editorial-lite'), 'editorial');
      assert.equal(resolveVideoEngine('lite'), 'editorial');
      assert.equal(resolveVideoEngine('legacy'), 'legacy');
      assert.equal(resolveVideoEngine('remotion'), 'remotion');
      assert.equal(resolveVideoEngine(' REMOTION '), 'remotion');
    } finally {
      if (prev === undefined) delete process.env.VIDEO_ENGINE;
      else process.env.VIDEO_ENGINE = prev;
    }
  });

  it('construye NewsReelProps con una sola cifra grande, lowerThird y captions continuos', () => {
    const props = buildNewsReelProps({
      title: 'Cuenca: 48 muertes por accidentes de tránsito en lo que va de 2026',
      hook: 'La vía Cuenca-Molleturo concentra 23 casos.',
      sourceName: 'Diario El Mercurio · Cuenca',
      badge: 'Seguridad Vial',
      zone: 'Cuenca',
      locationLabel: 'Avenida Abelardo J. Andrade',
      keyPoints: [
        '48 personas fallecieron en el cantón Cuenca durante 2026.',
        'La carretera Cuenca-Molleturo registra 23 muertes.',
      ],
      factBox: [{ label: 'Total de fallecidos 2026', value: '48 personas' }],
      photoPaths: ['/tmp/foto1.jpg', '/tmp/foto2.jpg', '/tmp/mapa.jpg'],
      totalDurationSec: 32.5,
      bodyNarration: 'Cuenca registra cuarenta y ocho fallecidos en las vías este año.',
      outroNarration: 'Esto fue Cholofino Noticias Cuenca.',
      bodyDurationSec: 28,
      outroStartSec: 28.22,
      outroDurationSec: 3.5,
      bodyWordTimings: [
        { word: 'Cuenca', start: 0.1, end: 0.45 },
        { word: 'registra', start: 0.45, end: 0.9 },
        { word: '48', start: 0.9, end: 1.3 },
        { word: 'fallecidos.', start: 1.3, end: 1.9 },
      ],
      mixedAudioPath: '/tmp/audio.mp3',
    });

    assert.ok(props.hook.length > 0 && props.hook.length <= 92);
    assert.ok(props.scenes.length >= 3);
    const sumSec = props.scenes.reduce((acc, s) => acc + s.durationSec, 0);
    assert.ok(Math.abs(sumSec - 32.5) < 0.05);

    const bigCount = props.scenes.filter((s) => Boolean(s.bigNumber)).length;
    assert.equal(bigCount, 1, 'Solo debe mostrarse una cifra grande por Reel');
    assert.ok(props.scenes.some((s) => Boolean(s.lowerThird)));
    assert.equal(props.audioPath, '/tmp/audio.mp3');
    assert.ok(props.captions.length >= 4);
  });

  it('extrae bigNumber para cifras como 60 días de emergencia', () => {
    const stat = extractNumericStatForReel({
      title: 'Prefectura del Azuay declara en emergencia a Camilo Ponce Enríquez y Molleturo',
      keyPoints: ['Declaratoria de emergencia por 60 días para habilitar maquinaria.'],
      factBox: [{ label: 'Plazo de emergencia', value: '60 días' }],
    });
    assert.ok(stat?.bigNumber.toLowerCase().includes('60 días'));
  });

  it('construye línea de tiempo de subtítulos editorial-lite sin huecos ni deriva y manifiesto concat válido', () => {
    const parsed = parseEditorialBigNumber('48 muertes', 'Total en 2026');
    assert.equal(parsed?.target, 48);
    assert.equal(parsed?.label, 'Total en 2026');

    const chunks = groupEditorialCaptions([
      { word: 'Cuenca', start: 0.2, end: 0.6 },
      { word: 'actúa', start: 0.65, end: 1.0 },
      { word: 'hoy.', start: 1.05, end: 1.45 },
      { word: 'Alerta', start: 2.3, end: 2.8 },
    ]);
    assert.equal(chunks.length, 2);

    const timeline = buildCaptionTimeline(chunks, 5.0);
    assert.ok(timeline.length >= 4);
    assert.equal(timeline[0]?.startSec, 0);
    assert.equal(timeline[timeline.length - 1]?.endSec, 5.0);
    const totalSum = timeline.reduce((acc, seg) => Number((acc + seg.durationSec).toFixed(3)), 0);
    assert.equal(totalSum, 5.0);

    const manifest = formatConcatManifest([
      { file: 'ed_cap_blank.png', durationSec: 0.2 },
      { file: 'ed_cap_000_00.png', durationSec: 0.45 },
    ]);
    assert.ok(manifest.startsWith('ffconcat version 1.0\n'));
    assert.ok(manifest.trimEnd().endsWith("file 'ed_cap_000_00.png'"));
  });

  it('cierra el último token del cuerpo con punto para no mezclarlo con el outro en subtítulos', () => {
    const props = buildNewsReelProps({
      title: 'Prueba separación cuerpo y cierre',
      hook: 'Titular breve',
      sourceName: 'Cholofino',
      badge: 'Local',
      zone: 'Cuenca',
      keyPoints: ['Punto uno'],
      photoPaths: ['/tmp/foto.jpg'],
      totalDurationSec: 12,
      bodyNarration: 'Texto base',
      outroNarration: 'Sigue informado',
      bodyDurationSec: 8,
      outroStartSec: 8.15,
      outroDurationSec: 2.5,
      bodyWordTimings: [
        { word: 'con', start: 7.4, end: 7.7 },
        { word: 'cartera', start: 7.7, end: 8.05 },
      ],
      mixedAudioPath: '/tmp/audio.mp3',
    });
    const chunks = groupEditorialCaptions(props.captions);
    assert.equal(chunks.length, 2);
    assert.equal(chunks[0]?.words.map((w) => w.word).join(' '), 'con cartera.');
    assert.equal(chunks[1]?.words.map((w) => w.word).join(' '), 'Sigue informado');
  });
});

describe('Fuentes verificadas y resiliencia YouTube', () => {
  it('incluye lavoz-tomebamba-rss activa, wradio-cuenca y emac-cuenca y las 7 fuentes nuevas en OFFICIAL_SOURCES y Tavily', () => {
    for (const id of [
      'lavoz-tomebamba-rss',
      'wradio-cuenca',
      'emac-cuenca',
      'el-mercurio-economia',
      'el-mercurio-cultura',
      'municipio-gualaceo',
      'municipio-paute',
      'farmasol-cuenca',
      'inamhi',
      'cronica-loja',
    ]) {
      const src = OFFICIAL_SOURCES.find((s) => s.id === id);
      assert.ok(src, `Falta fuente ${id}`);
      assert.equal(src.active, true, `${id} debe estar activa`);
    }
    for (const domain of [
      'lavozdeltomebamba.com',
      'wradio.com.ec',
      'emac.gob.ec',
      'gualaceo.gob.ec',
      'paute.gob.ec',
      'farmasol.gob.ec',
      'inamhi.gob.ec',
      'cronica.com.ec',
    ]) {
      assert.ok(CUENCA_RESEARCH_DOMAINS.includes(domain as (typeof CUENCA_RESEARCH_DOMAINS)[number]));
    }
    for (const domain of ['lavozdeltomebamba.com', 'wradio.com.ec', 'emac.gob.ec', 'gualaceo.gob.ec', 'paute.gob.ec', 'farmasol.gob.ec']) {
      assert.ok(CUENCA_DISCOVERY_DOMAINS.includes(domain as (typeof CUENCA_DISCOVERY_DOMAINS)[number]));
    }
  });

  it('arma buildFirstCommentText y composeSocialCaption con emojis contextuales y enlace visible en descripción según FB_COMMENT_ONLY_LINK', () => {
    const url = 'https://cholofino-noticias.vercel.app/noticias/cuenca-ejemplo/';
    const text = buildFirstCommentText('Emergencia en Cuenca', url);
    assert.ok(text.includes(url));
    assert.ok(/\p{Extended_Pictographic}/u.test(text));
    assert.equal(text.split('\n').length, 2);

    assert.equal(pickContextualEmoji('Robo armado frustrado en el centro de Cuenca'), '🚨');
    assert.equal(pickContextualEmoji('Operativo EMOV y cierre en la vía Cuenca-Molleturo'), '🚧');
    assert.equal(pickContextualEmoji('ETAPA anuncia corte de agua potable en Ricaurte'), '💧');
    assert.equal(pickContextualEmoji('Centrosur programa cortes de energía eléctrica hoy'), '⚡');
    assert.equal(pickContextualEmoji('El SRI ajusta presupuesto y tarifas para 2027'), '💰');
    assert.equal(pickContextualEmoji('Alcaldía y Concejo Cantonal aprueban ordenanza', 'politica'), '🏛️');

    assert.equal(
      ensureContextualEmojisInCaption('🚧 Cierre confirmado en el km 96.', 'actualidad'),
      '🚧 Cierre confirmado en el km 96.'
    );
    assert.equal(cleanEditorialText('🚨⚡ Cierre en vía Cuenca-Girón 💧'), 'Cierre en vía Cuenca-Girón');

    const prevCommentOnly = process.env.FB_COMMENT_ONLY_LINK;
    try {
      process.env.FB_COMMENT_ONLY_LINK = 'false';
      const captionWithLink = composeSocialCaption(
        'ETAPA anuncia corte de agua potable en tres parroquias de Cuenca.',
        url,
        '#Cuenca #ETAPA #CholofinoNoticias',
        'actualidad'
      );
      assert.ok(captionWithLink.startsWith('💧 ETAPA anuncia'));
      assert.ok(captionWithLink.includes(url));
      assert.ok(captionWithLink.includes('🔗 Lee esta y más noticias en nuestra web:'));

      process.env.FB_COMMENT_ONLY_LINK = 'true';
      const captionOnlyComment = composeSocialCaption(
        'ETAPA anuncia corte de agua potable en tres parroquias de Cuenca.',
        url,
        '#Cuenca #ETAPA #CholofinoNoticias',
        'actualidad'
      );
      assert.ok(captionOnlyComment.startsWith('💧 ETAPA anuncia'));
      assert.equal(captionOnlyComment.includes(url), false);
    } finally {
      if (prevCommentOnly === undefined) delete process.env.FB_COMMENT_ONLY_LINK;
      else process.env.FB_COMMENT_ONLY_LINK = prevCommentOnly;
    }
  });

  it('normaliza post_id con prefijo de página sin duplicar', () => {
    assert.equal(
      normalizeResolvedPostId('122109525981564475', '1540779625777323'),
      '1540779625777323_122109525981564475'
    );
    assert.equal(
      normalizeResolvedPostId('1540779625777323_122109525981564475', '1540779625777323'),
      '1540779625777323_122109525981564475'
    );
    assert.equal(normalizeResolvedPostId('122109525981564475'), '122109525981564475');
  });

  it('resuelve {pageId}_{post_id} en Reels cuando POST /comments responde 403 (#200) o 400 (#100)', async () => {
    const origFetch = globalThis.fetch;
    const prevPageId = process.env.FB_PAGE_ID;
    const prevPageToken = process.env.FB_PAGE_TOKEN;
    try {
      process.env.FB_PAGE_ID = '1540779625777323';
      process.env.FB_PAGE_TOKEN = 'dummy-page-token';

      for (const failStatus of [403, 400] as const) {
        const calls: string[] = [];
        globalThis.fetch = (async (input: string | URL | Request) => {
          const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
          calls.push(url);
          if (url.includes('/1140664455424081/comments')) {
            const payload =
              failStatus === 403
                ? { error: { code: 200, message: '(#200) Requires pages_read_user_content' } }
                : { error: { code: 100, message: 'Unsupported post request' } };
            return new Response(JSON.stringify(payload), { status: failStatus });
          }
          if (url.includes('/1140664455424081?fields=post_id')) {
            return new Response(JSON.stringify({ post_id: '122109525981564475' }), { status: 200 });
          }
          if (url.includes('/1540779625777323_122109525981564475/comments')) {
            return new Response(JSON.stringify({ id: 'comment_ok_1' }), { status: 200 });
          }
          return new Response(JSON.stringify({ error: { message: 'unexpected url' } }), { status: 500 });
        }) as typeof fetch;

        const res = await postFacebookCommentWithRetry('1140664455424081', 'Nota completa', {
          initialDelayMs: 0,
          maxAttempts: 2,
        });
        assert.equal(res.ok, true);
        assert.equal(res.commentId, 'comment_ok_1');
        assert.equal(calls.length, 3);
        assert.ok(calls[2]?.includes('/1540779625777323_122109525981564475/comments'));
      }
    } finally {
      globalThis.fetch = origFetch;
      if (prevPageId === undefined) delete process.env.FB_PAGE_ID;
      else process.env.FB_PAGE_ID = prevPageId;
      if (prevPageToken === undefined) delete process.env.FB_PAGE_TOKEN;
      else process.env.FB_PAGE_TOKEN = prevPageToken;
    }
  });

  it('distingue emisiones completas de clips noticiosos individuales para el puente RSS->Tavily', () => {
    assert.equal(isFullNewscastTitle('Unsion Noticias Segunda Emision 08 12 2026'), true);
    assert.equal(isStandaloneNewsVideoTitle('Unsion Noticias Segunda Emision 08 12 2026'), false);
    assert.equal(isStandaloneNewsVideoTitle('Cocinemos 08 12 2026'), false);
    assert.equal(
      isStandaloneNewsVideoTitle(
        '47 fallecidos, más de 180 mil afectados y nuevas alertas por fuertes lluvias'
      ),
      true
    );
  });

  it('yt_transcribe.py compila limpio y parse_vtt_segments limpia etiquetas repetidas', () => {
    const pyBin = process.platform === 'win32' ? 'python' : 'python3';
    const scriptPath = resolve(PIPELINE_ROOT, 'scripts/yt_transcribe.py');
    execFileSync(pyBin, ['-m', 'py_compile', scriptPath], { stdio: 'pipe' });

    const out = execFileSync(
      pyBin,
      [
        '-c',
        `import importlib.util, json
spec = importlib.util.spec_from_file_location("yt_transcribe", r"${scriptPath}")
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
vtt = "WEBVTT\\n\\n00:00:01.000 --> 00:00:03.000\\n<c>Hola Cuenca</c>\\n\\n00:00:03.000 --> 00:00:05.000\\nHola Cuenca\\n\\n00:00:05.000 --> 00:00:08.000\\nSegunda frase"
print(json.dumps(mod.parse_vtt_segments(vtt)))`,
      ],
      { encoding: 'utf-8' }
    );
    const parsed = JSON.parse(out.trim()) as Array<[number, string]>;
    assert.equal(parsed.length, 2);
    assert.equal(parsed[0]?.[1], 'Hola Cuenca');
    assert.equal(parsed[1]?.[1], 'Segunda frase');
  });

  it('escala escenas hasta 6 con 6 fotos únicas, prioriza DINASED Cuenca, hashtags Austro/NY y robots anti-scrapers', () => {
    const props6 = buildNewsReelProps({
      title: 'Cuenca: 6 nuevas rutas de control vial en Azuay',
      hook: 'Operativos continuos.',
      sourceName: 'EMOV EP',
      badge: 'Tránsito',
      zone: 'Cuenca',
      keyPoints: ['Control en seis ejes viales.'],
      photoPaths: ['/tmp/1.jpg', '/tmp/2.jpg', '/tmp/3.jpg', '/tmp/4.jpg', '/tmp/5.jpg', '/tmp/6.jpg'],
      totalDurationSec: 38.0,
      bodyNarration: 'Texto de prueba.',
      outroNarration: 'Esto fue Cholofino Noticias.',
      bodyDurationSec: 34,
      outroStartSec: 34.2,
      outroDurationSec: 3.3,
      mixedAudioPath: '/tmp/audio.mp3',
    });
    assert.equal(props6.scenes.length, 6);
    assert.equal(new Set(props6.scenes.map((s) => s.imagePath)).size, 6);
    const total6 = props6.scenes.reduce((a, b) => a + b.durationSec, 0);
    assert.ok(Math.abs(total6 - 38.0) < 0.05);

    const dinasedSrc = OFFICIAL_SOURCES.find((s) => s.id === 'bing-news-cuenca-dinased');
    assert.ok(dinasedSrc && dinasedSrc.active);
    const sucesosSrc = OFFICIAL_SOURCES.find((s) => s.id === 'bing-news-cuenca-sucesos');
    assert.ok(sucesosSrc?.url.includes('+OR+'));
    assert.ok(CUENCA_BREAKING_DOMAINS.includes('fiscalia.gob.ec'));
    assert.ok(CUENCA_BREAKING_DOMAINS.includes('ecu911.gob.ec'));
    assert.ok(CUENCA_BREAKING_DOMAINS.includes('policia.gob.ec'));

    const fixedNow = Date.parse('2026-12-09T20:00:00.000Z');
    assert.equal(
      isCuencaAzuayCriticalBreakingCluster(
        {
          primary: {
            sourceId: 'bing-news-cuenca-dinased',
            sourceName: 'Radar DINASED',
            sourceType: 'verified-media',
            defaultCategory: 'actualidad',
            defaultZone: 'Cuenca',
            title: 'DINASED investiga fallecimiento tras asalto en El Vecino, Cuenca',
            link: 'https://example.ec/1',
            publishedAt: '2026-12-09T18:00:00.000Z',
            rawSummary: 'Agentes de la Dinased realizaron el levantamiento en Cuenca, Azuay.',
            publisherLabel: 'Radar DINASED',
          },
          related: [],
          allSourceNames: ['Radar DINASED'],
        },
        fixedNow
      ),
      true
    );
    assert.equal(
      isCuencaAzuayCriticalBreakingCluster(
        {
          primary: {
            sourceId: 'ecu911',
            sourceName: 'ECU 911',
            sourceType: 'official',
            defaultCategory: 'actualidad',
            defaultZone: 'Ecuador',
            title: 'Operativo policial en Esmeraldas deja dos detenidos',
            link: 'https://example.ec/2',
            publishedAt: '2026-12-09T18:00:00.000Z',
            rawSummary: 'Incidente nacional fuera de Azuay.',
            publisherLabel: 'ECU 911',
          },
          related: [],
          allSourceNames: ['ECU 911'],
        },
        fixedNow
      ),
      false
    );
    assert.equal(
      isCuencaAzuayCriticalBreakingCluster(
        {
          primary: {
            sourceId: 'yt-unsion',
            sourceName: 'Unsión TV Cuenca',
            sourceType: 'verified-media',
            defaultCategory: 'actualidad',
            defaultZone: 'Cuenca',
            title: 'Tragedia en Santa Elena y Salinas: cuatro fallecidos tras crecida de río',
            link: 'https://example.ec/3',
            publishedAt: '2026-12-09T18:00:00.000Z',
            rawSummary: 'Emergencia vial ocurrida en la provincia de Santa Elena.',
            publisherLabel: 'Unsión TV Cuenca',
          },
          related: [],
          allSourceNames: ['Unsión TV Cuenca'],
        },
        fixedNow
      ),
      false
    );

    const localTags = buildSmartHashtags(['seguridad'], 'actualidad', 'Cuenca', 'Asalto en Ricaurte');
    assert.ok(localTags.includes('#Cuenca') && localTags.includes('#Azuay'));
    const nyTags = buildSmartHashtags(
      ['migracion'],
      'actualidad',
      'Azuay',
      'Migrantes de Cuenca en Nueva York y Brooklyn reportan remesas'
    );
    assert.ok(nyTags.includes('#EcuatorianosEnNY'));

    const robotsSrc = readFileSync(resolve(PIPELINE_ROOT, '../web/src/pages/robots.txt.ts'), 'utf-8');
    assert.ok(robotsSrc.includes("'Bytespider'") && robotsSrc.includes("'YandexBot'") && robotsSrc.includes("'Baiduspider'"));
    assert.ok(robotsSrc.includes('Googlebot-News') && robotsSrc.includes('facebookexternalhit'));

    const parsedReel = parseFacebookVideoUrl('https://www.facebook.com/reel/1655135948825072/');
    assert.ok(parsedReel && parsedReel.isReel);
    assert.ok(parsedReel.embedUrl.includes('width=360&height=640'));

    const embedSrc = readFileSync(
      resolve(PIPELINE_ROOT, '../web/src/components/FacebookVideoEmbed.astro'),
      'utf-8'
    );
    assert.ok(embedSrc.includes('nativeVideoUrl') && embedSrc.includes('<video'));
    assert.ok(embedSrc.includes('Ver Reel directo en Facebook'));
  });
});
