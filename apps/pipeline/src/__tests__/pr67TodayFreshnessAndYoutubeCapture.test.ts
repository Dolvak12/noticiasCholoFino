import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { OFFICIAL_SOURCES } from '../config/sources.js';
import { computeClusterPriorityScore } from '../ingest/enricher.js';
import {
  evaluateSocialFreshnessForFacebook,
  isOpinionOrEditorialColumn,
  isOvernightBatchDumpTimestamp,
} from '../ingest/freshnessGuard.js';
import type { RawNewsItem } from '../ingest/rssIngestor.js';
import { canUseYoutubeDescriptionFallback } from '../runYoutubeWatch.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PIPELINE_ROOT = resolve(__dirname, '../..');
const PY_BIN = process.platform === 'win32' ? 'python' : 'python3';

function makeRawItem(overrides: Partial<RawNewsItem>): RawNewsItem {
  return {
    sourceId: 'el-mercurio-cuenca',
    sourceName: 'Diario El Mercurio · Cuenca',
    sourceType: 'verified-media',
    defaultCategory: 'actualidad',
    defaultZone: 'Cuenca',
    title: 'Operativo de tránsito en Cuenca controla vehículos en la avenida Ordóñez Lasso',
    link: 'https://elmercurio.com.ec/cuenca/2026/12/13/operativo-ordonez-lasso/',
    publishedAt: '2026-12-13T17:00:00.000Z',
    rawSummary: 'Agentes civiles de la EMOV ejecutaron controles preventivos en Cuenca.',
    publisherLabel: 'Diario El Mercurio · Cuenca',
    ...overrides,
  };
}

describe('PR #67 · Frescura real del día, bloqueo de opinión/volcados nocturnos y puente Gemini para YouTube', () => {
  it('isOpinionOrEditorialColumn bloquea cartas, opinión y marketing genérico sin frenar noticias reales', () => {
    assert.equal(
      isOpinionOrEditorialColumn(
        'https://eluniverso.com/opinion/cartas-al-director/los-decimos-y-la-propuesta-nota/',
        'Debate constitucional por aportes al IESS'
      ),
      true
    );
    assert.equal(
      isOpinionOrEditorialColumn(
        'https://elmercurio.com.ec/actualidad/2026/12/13/empresas-marketing/',
        'Linda Aguirre revela el error que cometen las empresas con sus clientes'
      ),
      true
    );
    assert.equal(
      isOpinionOrEditorialColumn(
        'https://ejemplo.ec/ecuador/nota-hoy',
        'Opinión: por qué Cuenca necesita más ciclovías'
      ),
      true
    );

    assert.equal(
      isOpinionOrEditorialColumn(
        'https://eluniverso.com/politica/seguridad/detenido-un-sospechoso-de-homicidio-tras-una-rina-en-cuenca-nota/',
        'Detenido un sospechoso de homicidio tras una riña en Cuenca',
        'La opinión pública de Quinta Chica exige mayor patrullaje policial.'
      ),
      false
    );
  });

  it('isOvernightBatchDumpTimestamp y evaluateSocialFreshnessForFacebook dejan en Web-Only volcados de madrugada y notas >6h', () => {
    // 01:40 ECT = 06:40Z (volcado nocturno tipo unsion.tv) evaluado a las 11:45 ECT
    const unsionDumpIso = '2026-12-13T06:40:31.000Z';
    const mercurioSundayPrintIso = '2026-12-13T10:00:00.000Z'; // 05:00 ECT
    const middayNowMs = Date.parse('2026-12-13T16:45:00.000Z'); // 11:45 ECT

    assert.equal(isOvernightBatchDumpTimestamp(unsionDumpIso), true);
    assert.equal(isOvernightBatchDumpTimestamp(mercurioSundayPrintIso), true);
    assert.equal(isOvernightBatchDumpTimestamp('2026-12-13T17:34:31.000Z'), false); // 12:34 ECT

    const dumpEval = evaluateSocialFreshnessForFacebook({
      publishedAtIso: unsionDumpIso,
      nowMs: middayNowMs,
    });
    assert.equal(dumpEval.eligible, false);
    assert.equal(dumpEval.reason, 'overnight-batch-dump');

    const printEval = evaluateSocialFreshnessForFacebook({
      publishedAtIso: mercurioSundayPrintIso,
      nowMs: Date.parse('2026-12-13T17:30:00.000Z'), // 12:30 ECT
    });
    assert.equal(printEval.eligible, false);
    assert.equal(printEval.reason, 'overnight-batch-dump');

    // Nota rutinaria de 08:00 ECT (13:00Z) evaluada a las 15:00 ECT (20:00Z -> 7h) => web-only
    const agedRoutine = evaluateSocialFreshnessForFacebook({
      publishedAtIso: '2026-12-13T13:00:00.000Z',
      nowMs: Date.parse('2026-12-13T20:00:00.000Z'),
    });
    assert.equal(agedRoutine.eligible, false);
    assert.equal(agedRoutine.reason, 'social-stale-over-6h');

    // Nota caliente de 12:34 ECT evaluada a las 14:00 ECT (1.4h) => pasa a FB
    const freshHot = evaluateSocialFreshnessForFacebook({
      publishedAtIso: '2026-12-13T17:34:31.000Z',
      nowMs: Date.parse('2026-12-13T19:00:00.000Z'),
    });
    assert.equal(freshHot.eligible, true);

    // Violencia/emergencia de 07:00 ECT (12:00Z) a las 13:30 ECT (18:30Z -> 6.5h <= 8h) => sigue apta para FB
    const urgentCrime = evaluateSocialFreshnessForFacebook({
      publishedAtIso: '2026-12-13T12:00:00.000Z',
      nowMs: Date.parse('2026-12-13T18:30:00.000Z'),
      isBreakingOrViolence: true,
    });
    assert.equal(urgentCrime.eligible, true);
  });

  it('computeClusterPriorityScore prioriza noticias <2h y clips de YouTube frescos sobre volcados de madrugada', () => {
    const nowMs = Date.parse('2026-12-13T18:00:00.000Z'); // 13:00 ECT

    const freshLocal = makeRawItem({
      publishedAt: '2026-12-13T17:00:00.000Z', // 1h
      title: 'Cierre parcial en la vía Cuenca-Molleturo tras nuevo deslizamiento reportado en el Azuay',
    });
    const freshYoutube = makeRawItem({
      sourceId: 'telerama-yt',
      sourceName: 'Telerama Digital (YouTube)',
      link: 'https://www.youtube.com/watch?v=F8U7LVOganE&t=0s',
      publishedAt: '2026-12-13T17:00:00.000Z', // 1h
      title: 'Concejo Cantonal analiza la situación vial y seguridad en Cuenca hoy',
    });
    const overnightDump = makeRawItem({
      sourceId: 'unsion-tv',
      sourceName: 'Unsión TV Cuenca',
      link: 'https://unsion.tv/noticias/visor-app/',
      publishedAt: '2026-12-13T06:40:29.000Z', // 01:40 ECT (~11.3h atrás)
      title: 'Aplicación Visor permite reportar emergencias en Cuenca',
    });

    const freshScore = computeClusterPriorityScore(
      { primary: freshLocal, related: [], allSourceNames: [freshLocal.sourceName] },
      nowMs
    );
    const ytScore = computeClusterPriorityScore(
      { primary: freshYoutube, related: [], allSourceNames: [freshYoutube.sourceName] },
      nowMs
    );
    const dumpScore = computeClusterPriorityScore(
      { primary: overnightDump, related: [], allSourceNames: [overnightDump.sourceName] },
      nowMs
    );

    assert.ok(freshScore > dumpScore, `Se esperaba freshScore (${freshScore}) > dumpScore (${dumpScore})`);
    assert.ok(ytScore > dumpScore, `Se esperaba ytScore (${ytScore}) > dumpScore (${dumpScore})`);
  });

  it('yt_transcribe.py acepta clips cortos de >=100 caracteres y prioriza Gemini antes que yt-dlp subtitulos', () => {
    const scriptPath = resolve(PIPELINE_ROOT, 'scripts/yt_transcribe.py');
    const out = execFileSync(
      PY_BIN,
      [
        '-c',
        `import importlib.util, json
spec = importlib.util.spec_from_file_location("yt_transcribe", r"${scriptPath}")
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
short_ok = mod.build_result("gemini-native-gemini-3.5-flash-lite", [
    (2.0, "La EMOV inició controles de velocidad este mediodía en la avenida de las Américas en Cuenca."),
    (11.0, "Según el reporte oficial, ya se registraron tres vehículos retenidos durante el operativo."),
])
tiny_bad = mod.build_result("captions", [(1.0, "Hola amigos")])
print(json.dumps({"short_ok": short_ok["ok"], "tiny_ok": tiny_bad["ok"]}))`,
      ],
      { encoding: 'utf-8' }
    );
    const parsed = JSON.parse(out.trim()) as { short_ok: boolean; tiny_ok: boolean };
    assert.equal(parsed.short_ok, true);
    assert.equal(parsed.tiny_ok, false);

    const pySrc = readFileSync(scriptPath, 'utf-8');
    const mainIdx = pySrc.indexOf('def main()');
    const mainBody = pySrc.slice(mainIdx);
    const geminiIdx = mainBody.indexOf('gemini_res = try_gemini_youtube(args.video_id)');
    const ytdlpSubsIdx = mainBody.indexOf('vtt_res = try_ytdlp_subtitles(args.video_id, workdir)');
    assert.ok(geminiIdx > 0 && ytdlpSubsIdx > geminiIdx, 'try_gemini_youtube debe ejecutarse antes que try_ytdlp_subtitles');
  });

  it('canUseYoutubeDescriptionFallback, radares 24h y compuertas de run.ts quedan activos', () => {
    assert.equal(
      canUseYoutubeDescriptionFallback({
        title: 'Misa del Divino Niño Jesús del 13 de Diciembre del 2026',
        description: 'Peticiones para la misa en https://www.telerama.ec/misadivinonino/ con horarios de transmision completa.',
      }),
      false
    );
    assert.equal(
      canUseYoutubeDescriptionFallback({
        title: 'Niño Viajero lucirá un traje con detalles de oro en el Pase del 24 de diciembre',
        description:
          'Dos meses tomó la confección artesanal del atuendo en el Monasterio del Carmen de la Asunción en Cuenca antes del Pase tradicional.',
      }),
      true
    );

    const bingHoy = OFFICIAL_SOURCES.find((s) => s.id === 'bing-news-cuenca-hoy');
    assert.ok(bingHoy?.active && bingHoy.url.includes('interval%3d%227%22'));

    const gnewsSrc = readFileSync(resolve(PIPELINE_ROOT, 'src/ingest/googleNewsRadar.ts'), 'utf-8');
    assert.ok(gnewsSrc.includes('when:1d'));

    const ytWatchSrc = readFileSync(resolve(PIPELINE_ROOT, 'src/runYoutubeWatch.ts'), 'utf-8');
    assert.ok(ytWatchSrc.includes("YT_WATCH_MAX_AGE_HOURS || '8'"));
    assert.ok(ytWatchSrc.includes('gemini-description-bridge'));

    const runSrc = readFileSync(resolve(PIPELINE_ROOT, 'src/run.ts'), 'utf-8');
    assert.ok(runSrc.includes('isOpinionOrEditorialColumn('));
    assert.ok(runSrc.includes('evaluateSocialFreshnessForFacebook('));
  });
});
