import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import {
  isCuencaAzuayOrHighImpact,
  isForeignNonEcuadorStory,
  normalizeForMatch,
  stripHydrographicCuenca,
} from '@cholofino/shared';
import { distillBreakingSignal } from '../ingest/signalDistiller.js';
import {
  buildEditorialPrompt,
  resolveEditorialVisualGenre,
} from '../media/aiEditorialImageGenerator.js';
import { evaluateEditorialQuality } from '../editorial/qualityBenchmark.js';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');
const PARAPHRASER_TS = readFileSync(
  resolve(REPO_ROOT, 'apps/pipeline/src/ai/paraphraser.ts'),
  'utf8'
);

test('PR #165: blocks leaked Chile Los Bronces story and generic river basins without blocking Cuenca Ecuador', () => {
  const chileTitle = 'Alerta sanitaria en Chile tras derrame de solución ácida en la mina Los Bronces';
  const chileSummary =
    'El Gobierno chileno decretó alerta sanitaria en la Región Metropolitana tras una descarga de 340 litros por segundo hacia la cuenca del río Mapocho.';
  const chileUrl = 'https://aceroyroca.com/2026/12/20/noticias-derrame-en-los-bronces-rio-mapocho-chile/';

  const stripped = stripHydrographicCuenca(normalizeForMatch(chileSummary));
  assert.doesNotMatch(stripped, /\bcuenca\b/, 'Generic "cuenca del río Mapocho" must be stripped');

  assert.equal(isForeignNonEcuadorStory(chileTitle, chileSummary, chileUrl), true);

  const policyDecision = isCuencaAzuayOrHighImpact({
    title: chileTitle,
    rawSummary: chileSummary,
    defaultZone: 'Ecuador',
    sourceType: 'verified-media',
  });
  assert.equal(policyDecision.accepted, false);

  const distilled = distillBreakingSignal({
    title: chileTitle,
    summary: chileSummary,
    link: chileUrl,
    publishedAt: new Date().toISOString(),
    origin: 'rsshub-social',
  });
  assert.equal(distilled.accepted, false);
  assert.equal(distilled.tier, 'DROP_NOISE');

  // Local Cuenca and national Ecuador stories MUST remain accepted
  assert.equal(
    isForeignNonEcuadorStory(
      'Crecida en la cuenca del río Tomebamba en Cuenca activa monitoreo municipal',
      'ETAPA EP y Bomberos revisan riberas en El Barranco y Parque Lineal.'
    ),
    false
  );
  assert.equal(
    isForeignNonEcuadorStory(
      'ETAPA EP anuncia corte programado de agua en Ricaurte',
      'La suspensión iniciará a las 08:00 en varios sectores del norte de Cuenca.'
    ),
    false
  );
  assert.equal(
    isForeignNonEcuadorStory(
      'SRI actualiza el calendario del formulario 104 en Ecuador',
      'Contribuyentes deberán presentar la declaración mensual según su noveno dígito.'
    ),
    false
  );
});

test('PR #165: adds ink_watercolor_editorial genre for visual variety and clean watercolor prompt', () => {
  const justiceGenre = resolveEditorialVisualGenre({
    title: 'Azuay se consagra campeón de las XVII Olimpiadas del Arbitraje Ecuatoriano',
    category: 'actualidad',
  });
  assert.equal(justiceGenre, 'ink_watercolor_editorial');

  const prompt = buildEditorialPrompt({
    title: 'Tribunal analiza ordenanza municipal sobre bibliotecas y educación pública',
    category: 'politica',
    zone: 'Cuenca',
  });
  assert.match(prompt, /#FAF3E0/);
  assert.match(prompt, /pen-and-ink and flat gouache watercolor/i);
  assert.doesNotMatch(prompt, /35mm documentary/i);

  const genres = new Set([
    resolveEditorialVisualGenre({
      title: 'Ecuador: trámites y obligaciones tributarias pendientes ante el SRI antes del cierre de 2026',
      category: 'negocios',
    }),
    resolveEditorialVisualGenre({
      title: 'Tribunal resuelve apelación por ordenanza de educación en Cuenca',
      category: 'politica',
    }),
    resolveEditorialVisualGenre({
      title: 'Tranvía de Cuenca proyecta reducir su déficit operativo a menos de USD 2 millones',
      category: 'actualidad',
    }),
    resolveEditorialVisualGenre({
      title: 'El Mesías de Händel llega a Cuenca en el Teatro Pumapungo',
      category: 'cultura',
    }),
    resolveEditorialVisualGenre({
      title: 'Recicladores de Cuenca exigen celeridad en obras del centro de acopio',
      category: 'actualidad',
    }),
  ]);
  assert.equal(genres.size, 5, 'All 5 editorial visual genres should be actively reachable');
});

test('PR #165: paraphraser prompt enforces richer 420-680 word depth, hard figures, and 4-6 factBox items', () => {
  assert.match(PARAPHRASER_TS, /420-680 palabras/);
  assert.match(PARAPHRASER_TS, /DENSIDAD DE DATOS Y PROFUNDIDAD PERIODÍSTICA/);
  assert.match(PARAPHRASER_TS, /entre 4 y 6 pares clave-valor/);
  assert.match(PARAPHRASER_TS, /ancladas en datos duros/);

  const thinReport = evaluateEditorialQuality({
    title: 'Nuevo ajuste municipal en Cuenca entra en vigor esta semana',
    summary: 'El Municipio informó cambios generales en el sector centro.',
    bodyParagraphs: ['El Municipio de Cuenca informó que realizará cambios administrativos sin detallar cifras aún.'],
    factBox: [{ label: 'Ciudad', value: 'Cuenca' }],
    sources: [{ name: 'Municipio de Cuenca' }],
  });
  assert.ok(
    thinReport.recommendations.some((r) => /al menos 4 datos verificables en factBox/i.test(r)),
    'Thin article without enough data should recommend enriching factBox and figures'
  );
});
