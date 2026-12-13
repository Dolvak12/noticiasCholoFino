import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import {
  isCuencaAzuayOrHighImpact,
  isOtherCityMunicipalStory,
} from '@cholofino/shared';
import { selectCuencaBankPhotos } from '../media/cuencaPhotoBank.js';
import {
  computeHdMapCropBox,
  geocodeCuencaLocation,
} from '../media/osmMapGenerator.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PIPELINE_ROOT = resolve(__dirname, '../..');
const REPO_ROOT = resolve(PIPELINE_ROOT, '../..');

describe('PR #53 · Filtro estricto Guayaquil/Quito, mapas precisos de Cuenca, banco GPS+Vision y cero fuentes en tarjetas/videos', () => {
  it('bloquea notas municipales de Guayaquil y otras ciudades aunque mencionen vacunación o lluvias, pero permite Cuenca y temas nacionales reales', () => {
    const gyeVacunacion = isCuencaAzuayOrHighImpact({
      title: 'Guayaquil habilita 33 puntos de vacunación en jornada especial contra temporada invernal',
      rawSummary: 'Brigadas municipales atenderán en sectores del Puerto Principal ante el invierno.',
      defaultZone: 'Ecuador',
      sourceType: 'verified-media',
    });
    assert.equal(gyeVacunacion.accepted, false);
    assert.equal(
      isOtherCityMunicipalStory(
        'Guayaquil habilita 33 puntos de vacunación en jornada especial contra temporada invernal'
      ),
      true
    );

    const quitoMunicipal = isCuencaAzuayOrHighImpact({
      title: 'Quito activa cierres viales y desvíos en la avenida Amazonas por evento cultural',
      rawSummary: 'La AMT coordina el tránsito capitalino durante el fin de semana.',
      defaultZone: 'Ecuador',
      sourceType: 'verified-media',
    });
    assert.equal(quitoMunicipal.accepted, false);

    // Sí debe aceptar si conecta explícitamente con Cuenca o Molleturo
    const cuencaGye = isCuencaAzuayOrHighImpact({
      title: 'Vía Cuenca-Molleturo-Puerto Inca presenta paso controlado por neblina y lluvias',
      rawSummary: 'Conductores que viajan hacia Guayaquil deben circular con precaución.',
      defaultZone: 'Azuay',
      sourceType: 'official',
    });
    assert.equal(cuencaGye.accepted, true);

    // Sí debe aceptar temas estrictamente nacionales
    const nacional = isCuencaAzuayOrHighImpact({
      title: 'Asamblea Nacional aprueba reforma laboral y salario básico para Ecuador',
      rawSummary: 'La medida aplicará en todo el territorio ecuatoriano.',
      defaultZone: 'Ecuador',
      sourceType: 'official',
    });
    assert.equal(nacional.accepted, true);
  });

  it('rechaza "Ecuador" genérico en mapas, resuelve corredores exactos de Cuenca/Azuay sin derivar a Guayas y centra pin vertical', async () => {
    assert.equal(await geocodeCuencaLocation('Ecuador'), null);
    assert.equal(await geocodeCuencaLocation('Nacional'), null);

    const molleturo = await geocodeCuencaLocation(
      'Vía Cuenca - Molleturo - Puerto Inca, Jesús María'
    );
    assert.ok(molleturo);
    assert.ok(
      molleturo.lat < -2.6 && molleturo.lat > -3.1 && molleturo.lon < -79.2 && molleturo.lon > -79.6,
      `Coordenadas fuera de corredor Molleturo: ${JSON.stringify(molleturo)}`
    );

    const ordonez = await geocodeCuencaLocation('Av. Ordóñez Lasso, Cuenca');
    assert.ok(ordonez);
    assert.ok(ordonez.lat < -2.8 && ordonez.lat > -2.95);

    const shifted = computeHdMapCropBox(1280, 2304, 640, 1152, 1240, 2200, -120);
    assert.ok(shifted.pinInCropY < 1100, `Se esperaba pin centrado arriba de 1100, fue ${shifted.pinInCropY}`);
  });

  it('el banco local de Cuenca ignora etiquetas comodín, exige coincidencia real o cercanía GPS y respeta excludeKeys', async () => {
    const tmpWebPublic = join(tmpdir(), `cholofino-smart-bank-${Date.now()}`);
    try {
      const bankDir = resolve(tmpWebPublic, 'images/cuenca-bank');
      mkdirSync(bankDir, { recursive: true });
      const dummyImg = await sharp({
        create: { width: 120, height: 90, channels: 3, background: { r: 20, g: 50, b: 90 } },
      })
        .webp()
        .toBuffer();
      writeFileSync(resolve(bankDir, 'bus.webp'), dummyImg);
      writeFileSync(resolve(bankDir, 'cajas.webp'), dummyImg);

      writeFileSync(
        resolve(bankDir, 'manifest.json'),
        JSON.stringify([
          {
            id: 'bus-centro',
            file: 'bus.webp',
            topics: ['bus urbano', 'transporte', 'cuenca', 'actualidad'],
            creditLabel: 'Archivo propio · Cholofino Cuenca',
            lat: -2.8973,
            lon: -79.0054,
          },
          {
            id: 'cajas-agua',
            file: 'cajas.webp',
            topics: ['cajas', 'agua', 'laguna', 'cuenca'],
            creditLabel: 'Archivo propio · Cholofino Cuenca',
            lat: -2.838,
            lon: -79.2225,
          },
        ])
      );

      // Una noticia de salud/vacunas/tecnología sin relación con buses ni agua NO debe jalar fotos del banco por comodín "cuenca"
      const unrelated = selectCuencaBankPhotos({
        title: 'Universidad de Cuenca organiza simposio internacional de cardiología',
        summary: 'Médicos presentarán investigaciones clínicas.',
        category: 'actualidad',
        zone: 'Cuenca',
        slug: 'simposio-cardiologia',
        webPublicDir: tmpWebPublic,
      });
      assert.equal(unrelated.length, 0);

      // Cerca por GPS (<1.2km del Centro Histórico) sí activa coincidencia GPS
      const gpsMatch = selectCuencaBankPhotos({
        title: 'Corte de tránsito temporal en calle céntrica de Cuenca',
        category: 'actualidad',
        zone: 'Cuenca',
        slug: 'corte-centro',
        webPublicDir: tmpWebPublic,
        articleLat: -2.8974,
        articleLon: -79.0045,
      });
      assert.equal(gpsMatch.length, 1);
      assert.equal(gpsMatch[0]?.id, 'bus-centro');

      // excludeKeys evita repetir el archivo usado previamente
      const excluded = selectCuencaBankPhotos({
        title: 'Transporte público ajusta rutas de bus urbano',
        category: 'actualidad',
        zone: 'Cuenca',
        slug: 'rutas-bus-urbano',
        webPublicDir: tmpWebPublic,
        excludeKeys: new Set(['cuenca-bank:bus-centro']),
      });
      assert.equal(excluded.length, 0);
    } finally {
      rmSync(tmpWebPublic, { recursive: true, force: true });
    }
  });

  it('elimina menciones a fuentes externas en NewsCard.astro y videoGenerator.ts y habilita mapa interactivo sin define:vars', () => {
    const cardSrc = readFileSync(
      resolve(REPO_ROOT, 'apps/web/src/components/NewsCard.astro'),
      'utf-8'
    );
    assert.equal(cardSrc.includes('Fuente: {article.sourceName}'), false);
    assert.equal(cardSrc.includes('>{article.sourceName}<'), false);

    const videoGenSrc = readFileSync(
      resolve(PIPELINE_ROOT, 'src/media/videoGenerator.ts'),
      'utf-8'
    );
    assert.equal(videoGenSrc.includes('`Fuente: ${primarySourceShort}`'), false);
    assert.ok(videoGenSrc.includes('generateIncidentEditorialIllustration'));

    const slugSrc = readFileSync(
      resolve(REPO_ROOT, 'apps/web/src/pages/noticias/[slug].astro'),
      'utf-8'
    );
    assert.ok(slugSrc.includes('Ver mapa interactivo'));
    assert.ok(slugSrc.includes('buildOsmEmbedUrl'));
    assert.equal(slugSrc.includes('define:vars'), false);

    const vercelSrc = readFileSync(resolve(REPO_ROOT, 'vercel.json'), 'utf-8');
    assert.ok(vercelSrc.includes('https://www.openstreetmap.org'));
  });
});
