import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { dirname, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { OFFICIAL_SOURCES } from '../config/sources.js';
import {
  CUENCA_DISCOVERY_DOMAINS,
  CUENCA_RESEARCH_DOMAINS,
} from '../ingest/tavilyClient.js';
import {
  buildNewsReelProps,
  extractNumericStatForReel,
  resolveVideoEngine,
} from '../media/remotionBridge.js';
import { isFullNewscastTitle, isStandaloneNewsVideoTitle } from '../runYoutubeWatch.js';
import { buildFirstCommentText } from '../publish/fbPublisher.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PIPELINE_ROOT = resolve(__dirname, '../..');

describe('VIDEO_ENGINE & Remotion bridge', () => {
  it('mantiene legacy como motor por defecto y activa remotion solo explícitamente', () => {
    const prev = process.env.VIDEO_ENGINE;
    try {
      delete process.env.VIDEO_ENGINE;
      assert.equal(resolveVideoEngine(), 'legacy');
      assert.equal(resolveVideoEngine(''), 'legacy');
      assert.equal(resolveVideoEngine('other'), 'legacy');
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

  it('arma buildFirstCommentText con CTA natural y enlace completo de la noticia', () => {
    const url = 'https://cholofino-noticias.vercel.app/noticias/cuenca-ejemplo/';
    const text = buildFirstCommentText('Emergencia en Cuenca', url);
    assert.ok(text.includes(url));
    assert.ok(text.split('\n').length === 2);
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
});
