import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  computeHourlyPacedDailyCap,
  isCuencaAzuayOrHighImpact,
  isForeignCuencaSpainStory,
  isNonNewsUtilityPage,
  isPromotionalAdvertorial,
} from '@cholofino/shared';
import { evaluateAdvertorialFilter } from '../editorial/advertorialFilter.js';
import { CUENCA_VISUAL_DNA } from '../media/aiEditorialImageGenerator.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const PIPELINE_ROOT = resolve(__dirname, '../..');

test('PR #111 · bloquea publinotas como Avon Navidad, Artesa Ginger Village y productos personalizados', () => {
  const cases = [
    {
      title: 'Guía de regalos de belleza en Cuenca: seis opciones de Avon para Navidad',
      summary:
        'Avon presenta seis kits de belleza y perfumería adaptados a distintos perfiles para facilitar las compras navideñas en Cuenca.',
      url: 'https://elnuevotiempo.com/sin-ideas-para-navidad-seis-regalos-de-belleza-para-sorprender-segun-cada-personalidad/',
    },
    {
      title: 'Sin ideas para Navidad: seis regalos de belleza de Avon para sorprender según cada personalidad',
      summary: 'Seis kits con fragancias y maquillaje para estas fiestas.',
      url: 'https://elnuevotiempo.com/sin-ideas-para-navidad-seis-regalos-de-belleza/',
    },
    {
      title: 'Artesa lanza Ginger Village, colección navideña de cerámica hecha a mano en Cuenca',
      summary: 'Colección navideña decorativa disponible en tiendas para estas festividades.',
      url: 'https://elnuevotiempo.com/artesa-lanza-ginger-village/',
    },
    {
      title: 'En Cuenca crece la demanda de productos personalizados para fin de año',
      summary: 'Comercios ofrecen tazas, agendas y obsequios corporativos para empresas.',
      url: 'https://elnuevotiempo.com/productos-personalizados-fin-de-ano/',
    },
  ];

  for (const item of cases) {
    const adv = evaluateAdvertorialFilter(item);
    assert.equal(adv.rejected, true, `evaluateAdvertorialFilter debe rechazar: ${item.title}`);
    assert.equal(
      isPromotionalAdvertorial(item.title, item.summary),
      true,
      `isPromotionalAdvertorial debe rechazar: ${item.title}`
    );
  }
});

test('PR #111 · rechaza falsos positivos de Cuenca España y páginas no noticiosas, protegiendo Guardia Ciudadana Cuenca', () => {
  // Falso positivo de España (Guardia Civil en Cuenca, Castilla-La Mancha)
  const spainSheep = isCuencaAzuayOrHighImpact({
    title: 'La Guardia Civil investiga a dos ganaderos tras el hallazgo de 253 ovejas muertas en Cuenca',
    rawSummary: 'Agentes del Seprona inspeccionaron una explotación ganadera en Castilla-La Mancha.',
    defaultZone: 'Cuenca',
    sourceType: 'rss',
  });
  assert.equal(spainSheep.accepted, false);
  assert.equal(
    isForeignCuencaSpainStory(
      'La Guardia Civil investiga a dos ganaderos tras el hallazgo de 253 ovejas muertas en Cuenca',
      'Castilla-La Mancha'
    ),
    true
  );

  // Real local Cuenca, Ecuador story mentioning Guardia Ciudadana MUST still pass
  const guardiaCuenca = isCuencaAzuayOrHighImpact({
    title: 'Guardia Ciudadana de Cuenca refuerza controles en El Arenal y riberas del Tomebamba',
    rawSummary: 'Operativos conjuntos en el cantón Cuenca, Azuay, para recuperar el espacio público.',
    defaultZone: 'Cuenca',
    sourceType: 'official',
  });
  assert.equal(guardiaCuenca.accepted, true);

  // Directorios, pronósticos estáticos, emisiones radiales y notas hiperlocales de Pichincha/Loja
  const nonNewsSamples = [
    {
      title: 'Datos de contacto y ubicación de las agencias de atención en Cuenca',
      rawSummary: 'Horarios y direcciones de oficinas de atención ciudadana.',
    },
    {
      title: 'Pronóstico mensual del tiempo para Cuenca: temperaturas y lluvias previstas',
      rawSummary: 'Resumen climatológico estimado del mes para la ciudad.',
    },
    {
      title: 'Emisión de Una Visión al Deporte desde Azuay y Cañar por Radio Visión Cuenca',
      rawSummary: 'Escucha el programa deportivo de lunes a viernes.',
    },
    {
      title: 'En Loja, aumento de pasaje urbano enfrenta cuestionamientos de usuarios',
      rawSummary: 'Transportistas de Loja debaten tarifa en el Municipio de Loja.',
    },
    {
      title: 'IESS anuncia mejoras en hospitales de Pichincha y reducción de listas de espera',
      rawSummary: 'Autoridades revisan quirófanos en centros médicos de Pichincha.',
    },
  ];

  for (const sample of nonNewsSamples) {
    const geo = isCuencaAzuayOrHighImpact({
      title: sample.title,
      rawSummary: sample.rawSummary,
      defaultZone: 'Cuenca',
      sourceType: 'rss',
    });
    assert.equal(geo.accepted, false, `Debe filtrarse fuera del feed: ${sample.title}`);
  }
  assert.equal(
    isNonNewsUtilityPage('Datos de contacto y ubicación de las agencias de atención en Cuenca'),
    true
  );
});

test('PR #111 · computeHourlyPacedDailyCap pausa rutina de madrugada, escalona en el día y da +3 de desborde en urgencias', () => {
  const twoAmEc = new Date('2026-12-17T07:00:00.000Z'); // 02:00 ECT
  const nineAmEc = new Date('2026-12-17T14:00:00.000Z'); // 09:00 ECT
  const twoPmEc = new Date('2026-12-17T19:00:00.000Z'); // 14:00 ECT
  const tenPmEc = new Date('2026-12-18T03:00:00.000Z'); // 22:00 ECT

  assert.equal(
    computeHourlyPacedDailyCap({ baseDailyMax: 14, now: twoAmEc, isBreakingOrCritical: false }),
    -1
  );
  assert.equal(
    computeHourlyPacedDailyCap({ baseDailyMax: 14, now: twoAmEc, isBreakingOrCritical: true }),
    3
  );

  const nineCap = computeHourlyPacedDailyCap({ baseDailyMax: 14, now: nineAmEc });
  const twoPmCap = computeHourlyPacedDailyCap({ baseDailyMax: 14, now: twoPmEc });
  const tenPmCap = computeHourlyPacedDailyCap({ baseDailyMax: 14, now: tenPmEc });
  assert.ok(nineCap >= 3 && nineCap <= 5, `09h cap=${nineCap}`);
  assert.ok(twoPmCap >= 7 && twoPmCap <= 9, `14h cap=${twoPmCap}`);
  assert.equal(tenPmCap, 14);

  assert.equal(
    computeHourlyPacedDailyCap({ baseDailyMax: 14, now: twoPmEc, isBreakingOrCritical: true }),
    17
  );
});

test('PR #111 · run.ts ejecuta evaluateAdvertorialFilter post-parafraseo y aiEditorialImageGenerator codifica ADN visual de Cuenca', () => {
  const runSrc = readFileSync(resolve(PIPELINE_ROOT, 'src/run.ts'), 'utf-8');
  const firstAdv = runSrc.indexOf('evaluateAdvertorialFilter(');
  const secondAdv = runSrc.indexOf('evaluateAdvertorialFilter(', firstAdv + 1);
  assert.ok(firstAdv > 0 && secondAdv > firstAdv, 'run.ts debe filtrar publinotas pre y post parafraseo');

  const dna = CUENCA_VISUAL_DNA.toLowerCase();
  assert.ok(dna.includes('riverside trees') || dna.includes('tree'));
  assert.ok(dna.includes('tomebamba'));
  assert.ok(dna.includes('buses urbanos rojos de cuenca') || dna.includes('red urban city buses'));

  const aiSrc = readFileSync(resolve(PIPELINE_ROOT, 'src/media/aiEditorialImageGenerator.ts'), 'utf-8').toLowerCase();
  for (const banned of ['#132038', '#0f2626', '#0f172a', '#0b1120', '#111827', '#1c2434', 'teal-slate', 'blue-slate']) {
    assert.equal(aiSrc.includes(banned), false);
  }
});
