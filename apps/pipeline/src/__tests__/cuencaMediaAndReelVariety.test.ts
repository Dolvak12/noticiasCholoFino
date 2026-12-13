import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import sharp from 'sharp';
import { selectCuencaLocalBrollClips } from '../media/cuencaBrollBank.js';
import { selectCuencaBankPhotos } from '../media/cuencaPhotoBank.js';
import {
  selectReelOpeningStyle,
  type ReelOpeningStyle,
} from '../media/editorialLiteRenderer.js';
import {
  classifyIncidentDiagramArchetype,
  renderIncidentDiagramScene,
} from '../media/incidentDiagramGenerator.js';
import {
  getOsmTileCacheDir,
  lookupOfflineEcuadorCoord,
} from '../media/osmMapGenerator.js';
import type { LoadedFonts } from '../media/videoGenerator.js';

const require = createRequire(import.meta.url);
const __dirname = dirname(fileURLToPath(import.meta.url));
const PIPELINE_ROOT = resolve(__dirname, '../..');
const REPO_ROOT = resolve(PIPELINE_ROOT, '../..');
const WEB_PUBLIC_DIR = resolve(REPO_ROOT, 'apps/web/public');

function loadTestFonts(): LoadedFonts {
  const playfairPkg = dirname(require.resolve('@fontsource/playfair-display/package.json'));
  const outfitPkg = dirname(require.resolve('@fontsource/outfit/package.json'));
  return {
    serifBold: readFileSync(resolve(playfairPkg, 'files/playfair-display-latin-700-normal.woff')),
    sansRegular: readFileSync(resolve(outfitPkg, 'files/outfit-latin-400-normal.woff')),
    sansBold: readFileSync(resolve(outfitPkg, 'files/outfit-latin-700-normal.woff')),
    sansBlack: readFileSync(resolve(outfitPkg, 'files/outfit-latin-900-normal.woff')),
  };
}

describe('Paso 2 · Media real de Cuenca, mapas por barrios, escena esquemática y 3 aperturas Reels', () => {
  it('resuelve coordenadas urbanas exactas de barrios y avenidas de Cuenca y ruta de caché OSM', () => {
    const cases: Array<[string, string]> = [
      ['Asalto en la avenida Ordóñez Lasso en Cuenca', 'Ordóñez Lasso'],
      ['Accidente en la Remigio Crespo', 'Remigio Crespo'],
      ['Operativo en la Feria Libre de Cuenca', 'Feria Libre'],
      ['Cierre vial en Gapal', 'Gapal'],
      ['Marcha en el Parque Calderón', 'Parque Calderón'],
    ];
    for (const [query, expected] of cases) {
      const hit = lookupOfflineEcuadorCoord(query);
      assert.ok(hit, `Debe resolver ${query}`);
      assert.ok(
        hit.shortLabel.includes(expected),
        `Se esperaba "${expected}" en "${hit.shortLabel}"`
      );
      assert.ok(hit.lat < -2.7 && hit.lat > -3.1);
      assert.ok(hit.lon < -78.8 && hit.lon > -79.3);
    }

    const cacheDir = getOsmTileCacheDir(REPO_ROOT);
    assert.ok(cacheDir.endsWith('osm-tiles'));
  });

  it('clasifica incidentes graves y renderiza escena esquemática independiente 1080x1920 JPEG válida', async () => {
    assert.equal(
      classifyIncidentDiagramArchetype('Asalto en moto en la avenida Remigio Crespo'),
      'moto_robbery'
    );
    assert.equal(
      classifyIncidentDiagramArchetype('DINASED investiga intento de homicidio en Totoracocha'),
      'homicide_investigation'
    );
    assert.equal(
      classifyIncidentDiagramArchetype('Choque múltiple en la avenida España'),
      'traffic_crash'
    );
    assert.equal(
      classifyIncidentDiagramArchetype('Feria cultural en el Museo Pumapungo'),
      null
    );

    const tmpDir = join(tmpdir(), `cholofino-diagram-${Date.now()}`);
    mkdirSync(tmpDir, { recursive: true });
    try {
      const fonts = loadTestFonts();
      const outMoto = resolve(tmpDir, 'diagram-moto.jpg');
      await renderIncidentDiagramScene({
        archetype: 'moto_robbery',
        title: 'Sujetos en moto asaltaron a transeúnte en la Remigio Crespo',
        locationLabel: 'Av. Remigio Crespo, Cuenca',
        keyPoints: ['Dos ocupantes interceptaron a víctima en plena tarde.'],
        zone: 'Cuenca',
        outPath: outMoto,
        fonts,
      });
      const meta = await sharp(readFileSync(outMoto)).metadata();
      assert.equal(meta.format, 'jpeg');
      assert.equal(meta.width, 1080);
      assert.equal(meta.height, 1920);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('rota entre los 3 estilos de apertura de Reels para evitar arranques idénticos', () => {
    const seen = new Set<ReelOpeningStyle>();
    const samples = [
      'Nueva frecuencia de buses urbanos empieza este lunes en Cuenca',
      'Municipio ajusta horarios de recolección en cinco parroquias',
      'Agenda cultural de diciembre suma conciertos gratuitos en el Centro',
      'Vecinos reportan baja presión de agua en el sur de la ciudad',
      'Azuay prepara ferias gastronómicas para el fin de semana',
      'Estudiantes presentan proyectos de movilidad limpia en la ciudad',
      'ETAPA habilita puntos de pago adicionales en el sector sur',
      'Comercio del Centro Histórico extiende horarios por temporada navideña',
      'Parque Calderón recibe iluminación artística desde este viernes',
      'Vía Cuenca Molleturo registra lloviznas y neblina en el sector Cajas',
      'Deportivo Cuenca confirma refuerzos para la siguiente temporada',
      'Río Tomebamba mantiene caudal normal tras las lluvias de la noche',
    ];
    for (const hook of samples) {
      seen.add(selectReelOpeningStyle({ hook, badgeLabel: 'Cuenca', isUrgent: false }));
    }
    assert.equal(seen.has('bicolor-card'), true);
    assert.equal(seen.has('breaking-banner'), true);
    assert.equal(seen.has('editorial-headline'), true);
  });

  it('recupera fotos propias recién ingeridas de Cuenca y respeta excludeKeys en B-roll local R2', async () => {
    const photos = selectCuencaBankPhotos({
      title: 'EMOV y transporte urbano refuerzan controles nocturnos en el Centro Histórico de Cuenca',
      summary: 'Recorridos en buses urbanos y estaciones de bicicleta pública.',
      category: 'actualidad',
      zone: 'Cuenca',
      slug: 'test-cuenca-real-bank',
      webPublicDir: WEB_PUBLIC_DIR,
      count: 6,
    });
    assert.ok(photos.length >= 4);
    assert.ok(photos.some((p) => p.creditLabel.includes('Cholofino') && existsSync(p.filePath)));

    const tmpRepo = join(tmpdir(), `cholofino-broll-bank-${Date.now()}`);
    try {
      const dataDir = resolve(tmpRepo, 'data');
      const cacheDir = resolve(tmpRepo, 'apps/pipeline/out/cache/cuenca-broll');
      mkdirSync(dataDir, { recursive: true });
      mkdirSync(cacheDir, { recursive: true });

      writeFileSync(
        resolve(dataDir, 'cuenca-broll-manifest.json'),
        JSON.stringify([
          {
            id: 'cuenca-vid-1',
            file: 'cuenca-vid-1.mp4',
            r2Url: 'https://cdn.example.com/broll/cuenca/cuenca-vid-1.mp4',
            durationSec: 6.5,
            neighborhood: 'Centro Histórico',
            topics: ['emov', 'movilidad', 'cuenca'],
            creditLabel: 'Video propio · Cholofino Cuenca',
          },
          {
            id: 'cuenca-vid-2',
            file: 'cuenca-vid-2.mp4',
            r2Url: 'https://cdn.example.com/broll/cuenca/cuenca-vid-2.mp4',
            durationSec: 6,
            neighborhood: 'El Barranco',
            topics: ['barranco', 'cuenca', 'trafico'],
            creditLabel: 'Video propio · Cholofino Cuenca',
          },
        ])
      );
      writeFileSync(resolve(cacheDir, 'cuenca-vid-1.mp4'), Buffer.alloc(16_000, 1));
      writeFileSync(resolve(cacheDir, 'cuenca-vid-2.mp4'), Buffer.alloc(16_000, 2));

      const picked = await selectCuencaLocalBrollClips({
        title: 'Controles de EMOV en el Centro de Cuenca',
        zone: 'Cuenca',
        slug: 'test-pick',
        repoRoot: tmpRepo,
        excludeKeys: new Set(['cuenca-broll:cuenca-vid-1']),
        maxClips: 2,
      });

      assert.equal(picked.length, 1);
      assert.equal(picked[0]?.id, 'cuenca-vid-2');
      assert.equal(picked[0]?.dedupKey, 'cuenca-broll:cuenca-vid-2');
    } finally {
      rmSync(tmpRepo, { recursive: true, force: true });
    }
  });
});
