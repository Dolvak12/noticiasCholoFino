import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  resolveCloudflareFlux2Model,
} from '../media/aiEditorialImageGenerator.js';
import {
  pickCuencaBankReferencePhotos,
} from '../media/cuencaPhotoBank.js';
import {
  buildExpressDigestDescription,
  buildExpressDigestHeadline,
  buildExpressDigestScript,
  buildDigestOutro,
} from '../generateDigestVideo.js';
import {
  resolveContextualDenunciaPrompt,
  VALID_REPORT_CATEGORY_IDS,
} from '../../../web/src/lib/cuencaGeo.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '../../../..');
const WEB_PUBLIC_DIR = resolve(REPO_ROOT, 'apps/web/public');

test('PR #117 · pickCuencaBankReferencePhotos retorna 2 referencias distintas y Parque Calderón no menciona palmeras', () => {
  const refs = pickCuencaBankReferencePhotos({
    title: 'Operativo de buses urbanos en el Centro Histórico de Cuenca',
    summary: 'Movilidad revisa rutas en arterias del centro durante el día.',
    category: 'Actualidad',
    zone: 'Cuenca',
    slug: 'pr117-cuenca-bus-centro',
    webPublicDir: WEB_PUBLIC_DIR,
    maxRefs: 2,
  });

  assert.equal(refs.length, 2, 'Debe devolver 2 referencias distintas de Cuenca');
  assert.notEqual(refs[0]!.id, refs[1]!.id);
  assert.notEqual(refs[0]!.filePath, refs[1]!.filePath);

  const photoBankSrc = readFileSync(
    resolve(REPO_ROOT, 'apps/pipeline/src/media/cuencaPhotoBank.ts'),
    'utf-8'
  );
  assert.equal(/palm trees/i.test(photoBankSrc), false, 'No debe inyectar palm trees en Cuenca');
  assert.ok(photoBankSrc.includes('Andean Araucaria pines'));
});

test('PR #117 · resolveCloudflareFlux2Model respeta tope diario en 9B y usa 4B en estándar o secundaria', () => {
  assert.equal(
    resolveCloudflareFlux2Model({
      tier: 'featured',
      variantAngle: 'primary',
      usedToday: 0,
      dailyMax: 3,
    }),
    '@cf/black-forest-labs/flux-2-klein-9b'
  );
  assert.equal(
    resolveCloudflareFlux2Model({
      tier: 'featured',
      variantAngle: 'primary',
      usedToday: 3,
      dailyMax: 3,
    }),
    '@cf/black-forest-labs/flux-2-klein-4b'
  );
  assert.equal(
    resolveCloudflareFlux2Model({
      tier: 'featured',
      variantAngle: 'secondary',
      usedToday: 0,
      dailyMax: 3,
    }),
    '@cf/black-forest-labs/flux-2-klein-4b'
  );
  assert.equal(
    resolveCloudflareFlux2Model({
      tier: 'standard',
      variantAngle: 'primary',
      usedToday: 0,
      dailyMax: 3,
    }),
    '@cf/black-forest-labs/flux-2-klein-4b'
  );
});

test('PR #117 · Digest Express ~30s reduce duración verbal, personaliza titular y cierra con pregunta local', () => {
  const top3 = [
    {
      title: 'Cierre vial en el km 96 de la Cuenca-Molleturo por deslizamiento de tierra',
      summary: 'El Ministerio de Transporte recomendó tomar la vía Zhud-Cochancay mientras limpia la calzada.',
    },
    {
      title: 'ETAPA ejecuta mantenimiento programado de agua potable en Yanuncay y El Vergel',
      summary: 'Los trabajos se extenderán por cuatro horas durante la tarde.',
    },
    {
      title: 'Tranvía de Cuenca ajusta frecuencias por jornada comercial en el Centro Histórico',
      summary: 'Unidades circularán cada seis minutos en horas pico.',
    },
  ];

  const segments = buildExpressDigestScript(top3);
  assert.equal(segments.length, 3);
  const cierre = buildDigestOutro(top3);
  const totalWords = [...segments.flatMap((x) => [x.titular, x.dato]), cierre.voz].join(' ').split(/\s+/).filter(Boolean).length;
  assert.ok(totalWords <= 90, `El guion express debe tener <=90 palabras (actual=${totalWords})`);
  assert.match(cierre.voz, /¿Cuál te afecta más: 1, 2 o 3\?/);

  const headline = buildExpressDigestHeadline(top3);
  assert.equal(/Las 3 noticias clave/i.test(headline), false);
  assert.ok(headline.includes('Cuenca en 60 segundos'));
  assert.ok(headline.includes('Molleturo'));

  const desc = buildExpressDigestDescription(top3);
  assert.equal(/Las 3 noticias clave de Cuenca y Ecuador hoy:/i.test(desc), false);
  assert.match(desc.split('\n')[0]!, /Molleturo/);
  assert.doesNotMatch(desc, /Lo que pasó hoy en Cuenca y Azuay|cholofino\.com/);
  // Así se reconoce si el resumen de hoy ya salió en Facebook.
  assert.match(desc, /Cuenca en 60 segundos/);
});

test('PR #117 · paraphraser.ts exige guion ágil de 30-40 palabras que abre con la pregunta de quien mira', () => {
  const src = readFileSync(resolve(REPO_ROOT, 'apps/pipeline/src/ai/paraphraser.ts'), 'utf-8');
  assert.ok(src.includes('30 a 40 palabras en notas diarias'));
  assert.ok(src.includes('Consumidores cuestionan...'));
  assert.ok(src.includes('Si hay muertes, violencia sexual o menores de edad, NO preguntes'));
  assert.ok(src.includes('Abre con la pregunta exacta que se haría quien lo ve'));
});

test('PR #117 · resolveContextualDenunciaPrompt mapea las 5 categorías específicas de Cuenca y fallback válido', () => {
  const cases = [
    {
      input: { title: 'Operativo de tránsito EMOV y cierre vial en Molleturo', zone: 'Cuenca' },
      expectedCat: 'transito_vias',
      expectedHref: '/denuncias/?cat=transito_vias',
    },
    {
      input: { title: 'Detenidos tras presunto robo en local comercial del centro', zone: 'Cuenca' },
      expectedCat: 'robo_asalto',
      expectedHref: '/denuncias/?cat=robo_asalto',
    },
    {
      input: { title: 'Planilla de EMAC y corte de agua ETAPA en Cuenca', zone: 'Cuenca' },
      expectedCat: 'servicios_basicos',
      expectedHref: '/denuncias/?cat=servicios_basicos',
    },
    {
      input: { title: 'Crecida del río Tomebamba por fuertes lluvias en Azuay', zone: 'Cuenca' },
      expectedCat: 'emergencia_clima',
      expectedHref: '/denuncias/?cat=emergencia_clima',
    },
    {
      input: { title: 'Vecinos de Ricaurte reclaman luminarias apagadas en su barrio', zone: 'Cuenca' },
      expectedCat: 'seguridad_barrio',
      expectedHref: '/denuncias/?cat=seguridad_barrio',
    },
    {
      input: { title: 'Asamblea analiza proyecto tributario anual', zone: 'Ecuador' },
      expectedCat: 'otro',
      expectedHref: '/denuncias/',
    },
  ] as const;

  for (const c of cases) {
    const res = resolveContextualDenunciaPrompt(c.input);
    assert.equal(res.categoryId, c.expectedCat);
    assert.equal(res.href, c.expectedHref);
    assert.equal(VALID_REPORT_CATEGORY_IDS.has(res.categoryId), true);
  }
});
