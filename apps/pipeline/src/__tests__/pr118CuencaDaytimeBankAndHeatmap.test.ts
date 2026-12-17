import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  pickCuencaBankReferencePhotos,
  type CuencaBankPhotoEntry,
} from '../media/cuencaPhotoBank.js';
import {
  buildCuencaHeatmapDataset,
  classifyCuencaHeatmapCategory,
  classifyCuencaSector,
} from '../../../web/src/lib/cuencaHeatmap.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '../../../..');
const WEB_PUBLIC_DIR = resolve(REPO_ROOT, 'apps/web/public');
const BANK_DIR = resolve(WEB_PUBLIC_DIR, 'images/cuenca-bank');

test('PR #118 · banco fotográfico de Cuenca incluye fotos diurnas propias 2026-12-17 con visualCue y archivos válidos', () => {
  const manifest = JSON.parse(
    readFileSync(resolve(BANK_DIR, 'manifest.json'), 'utf-8')
  ) as CuencaBankPhotoEntry[];

  const ownDaytime20261217 = manifest.filter(
    (entry) =>
      entry.id.startsWith('cuenca-20261217_') &&
      entry.creditLabel === 'Archivo propio · Cholofino Cuenca' &&
      entry.timeOfDay === 'day'
  );

  assert.ok(
    ownDaytime20261217.length >= 10,
    `Se esperan al menos 10 fotos diurnas 2026-12-17 en manifest (actual=${ownDaytime20261217.length})`
  );

  for (const entry of ownDaytime20261217) {
    assert.ok(
      existsSync(resolve(BANK_DIR, entry.file)),
      `Falta archivo WebP referenciado en manifest: ${entry.file}`
    );
    assert.ok(
      typeof entry.visualCue === 'string' && entry.visualCue.trim().length >= 20,
      `Falta visualCue descriptivo en ${entry.id}`
    );
  }
});

test('PR #118 · pickCuencaBankReferencePhotos prioriza 2 referencias diurnas propias sin relight para notas diurnas de Cuenca', () => {
  const refs = pickCuencaBankReferencePhotos({
    title: 'Buses urbanos rojos y tranvía circulan por la avenida en jornada diurna de Cuenca',
    summary: 'Movilidad en el Centro Histórico y avenidas arboladas de Cuenca durante la tarde.',
    category: 'Actualidad',
    zone: 'Cuenca',
    slug: 'pr118-cuenca-bus-tranvia-diurno',
    webPublicDir: WEB_PUBLIC_DIR,
    maxRefs: 2,
  });

  assert.equal(refs.length, 2);
  assert.notEqual(refs[0]!.id, refs[1]!.id);
  assert.equal(refs[0]!.isUserOwnPhoto, true, 'Ref 1 debe ser foto propia del banco');
  assert.equal(refs[0]!.isNightShot, false, 'Ref 1 debe ser toma diurna');
  assert.equal(refs[0]!.relightToDaytime, false, 'Ref 1 diurna no debe requerir relight nocturno');
  assert.ok(refs[0]!.visualCue.length >= 20);
});

test('PR #118 · cuenca-broll-manifest.json registra los clips diurnos 2026-12-17 alojados en R2', () => {
  const broll = JSON.parse(
    readFileSync(resolve(REPO_ROOT, 'data/cuenca-broll-manifest.json'), 'utf-8')
  ) as Array<{ id: string; r2Url?: string; timeOfDay?: string; creditLabel?: string }>;

  const newClips = broll.filter(
    (clip) =>
      clip.id.startsWith('cuenca-vid-20261217_') &&
      clip.timeOfDay === 'day' &&
      String(clip.r2Url || '').startsWith('https://')
  );

  assert.ok(
    newClips.length >= 1,
    `Debe existir al menos 1 clip B-roll diurno 2026-12-17 con r2Url (actual=${newClips.length})`
  );
});

test('PR #118 · cuencaHeatmap.ts clasifica sectores de Cuenca, calcula calor por recencia y CuencaHeatmapRadar carece de define:vars', () => {
  assert.equal(
    classifyCuencaSector('Operativo EMOV en El Arenal y Feria Libre de Cuenca')?.id,
    'el-arenal'
  );
  assert.equal(
    classifyCuencaSector('Deslizamiento en el km 96 de la vía Cuenca-Molleturo')?.id,
    'via-molleturo'
  );
  assert.equal(
    classifyCuencaHeatmapCategory('Corte programado de agua potable de ETAPA en Yanuncay'),
    'servicios'
  );

  const nowMs = Date.parse('2026-12-17T22:00:00Z');
  const dataset = buildCuencaHeatmapDataset(
    [
      {
        slug: 'nota-arenal-1',
        title: 'Controles de tránsito EMOV en El Arenal dejan sanciones',
        category: 'Actualidad',
        zone: 'Cuenca',
        publishedAt: '2026-12-17T18:00:00Z',
        tags: ['transito', 'emov'],
      },
      {
        slug: 'nota-arenal-2',
        title: 'Vehículos retenidos en operativo vial en Feria Libre',
        category: 'Actualidad',
        zone: 'Cuenca',
        publishedAt: '2026-12-17T12:00:00Z',
        tags: ['vialidad'],
      },
      {
        slug: 'nota-arenal-3',
        title: 'Congestión en Avenida de las Américas sector El Arenal',
        category: 'Actualidad',
        zone: 'Cuenca',
        publishedAt: '2026-12-16T20:00:00Z',
        tags: ['movilidad'],
      },
      {
        slug: 'nota-quito',
        title: 'Tráfico en el norte de Quito',
        category: 'Actualidad',
        zone: 'Quito',
        publishedAt: '2026-12-17T15:00:00Z',
      },
    ],
    nowMs
  );

  assert.equal(dataset.totalPoints, 3, 'Solo debe mapear notas de Cuenca/Azuay');
  const arenal = dataset.sectors.find((s) => s.id === 'el-arenal');
  assert.ok(arenal);
  assert.equal(arenal.totalCount, 3);
  assert.equal(arenal.heatScore, 9);
  assert.equal(arenal.heatLevel, 'alto');
  assert.equal(arenal.topDenunciaHref, '/denuncias/?cat=transito_vias');

  const radarSrc = readFileSync(
    resolve(REPO_ROOT, 'apps/web/src/components/CuencaHeatmapRadar.astro'),
    'utf-8'
  );
  const cuencaHoySrc = readFileSync(
    resolve(REPO_ROOT, 'apps/web/src/pages/cuenca-hoy/index.astro'),
    'utf-8'
  );
  assert.equal(radarSrc.includes('define:vars'), false);
  assert.ok(radarSrc.includes('cuencaHeatmapCanvas'));
  assert.ok(cuencaHoySrc.includes('<CuencaHeatmapRadar'));
});
