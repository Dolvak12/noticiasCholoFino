import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import type { ArticleFrontmatter } from '@cholofino/shared';
import {
  isGenericDigestFillerTitle,
  isTextPlateArticle,
  pickDistinctCuencaBankPhoto,
  selectTopDigestArticles,
} from '../generateDigestVideo.js';
import { buildEditorialPrompt } from '../media/aiEditorialImageGenerator.js';
import { isGenericYoutubeLivestreamWrapper } from '../runYoutube.js';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');

function makeArticle(overrides: Partial<ArticleFrontmatter>): ArticleFrontmatter {
  return {
    id: 'a1',
    slug: '2026-12-14-nota-de-prueba',
    title: 'Nota local verificada en Cuenca',
    summary: 'Resumen concreto con datos verificados en el cantón Cuenca.',
    category: 'actualidad',
    zone: 'Cuenca',
    badge: 'Cuenca',
    publishedAt: '2026-12-14T20:00:00+00:00',
    author: 'Redacción Cholofino',
    sourceName: 'El Mercurio Cuenca',
    sourceUrl: 'https://elmercurio.com.ec/nota-de-prueba',
    sourceType: 'verified-media',
    coverImage: '/images/cuenca-bank/parque-calderon-cuenca.jpg',
    imageCredit: 'Fotografía real · Cuenca',
    featured: false,
    readingMinutes: 2,
    tags: ['cuenca', 'actualidad'],
    ...overrides,
  };
}

describe('PR #84: Nuevo logo, Cuenca en 60s con B-roll y bloqueo de placas azules', () => {
  it('reemplaza SVG y PNGs del logo oficial sin banda roja en el sombrero', () => {
    const svgPath = resolve(REPO_ROOT, 'apps/web/public/images/cholofino-logo.svg');
    const svg = readFileSync(svgPath, 'utf-8');
    assert.ok(svg.includes('#040C1B'), 'El logo SVG debe usar el azul marino #040C1B');
    assert.equal(
      /<rect[^>]+fill="#B91C1C"/.test(svg),
      false,
      'El sombrero no debe tener cinta roja horizontal'
    );
    assert.ok(existsSync(resolve(REPO_ROOT, 'apps/web/public/images/cholofino-logo-512.png')));
    assert.ok(existsSync(resolve(REPO_ROOT, 'apps/web/public/images/cholofino-logo-192.png')));
    assert.ok(existsSync(resolve(REPO_ROOT, 'apps/web/public/images/cholofino-logo.webp')));
    assert.ok(existsSync(resolve(REPO_ROOT, 'apps/web/public/images/sponsors/choloFino-icon.webp')));
  });

  it('compacta Header.astro en móvil manteniendo masthead carbón neutro (#141413) y actualiza CACHE_NAME en sw.js', () => {
    const header = readFileSync(resolve(REPO_ROOT, 'apps/web/src/components/Header.astro'), 'utf-8');
    // PR #151 eliminó el azulado-negro (#0b1120) y fijó carbón neutro (#141413)
    assert.ok(header.toLowerCase().includes('#141413'));
    assert.equal(header.toLowerCase().includes('#0b1120'), false);
    assert.ok(header.includes('text-[20px] min-[390px]:text-[23px]'));
    assert.ok(header.includes('h-8 w-8 sm:h-11 sm:w-11'));
    assert.ok(header.includes('/images/cholofino-logo.svg?v=2'));

    const manifestRaw = readFileSync(resolve(REPO_ROOT, 'apps/web/public/manifest.webmanifest'), 'utf-8');
    assert.ok(manifestRaw.includes('/images/cholofino-logo-512.png?v=3'));
    assert.ok(manifestRaw.includes('/images/pwa/screenshot-mobile.png?v=3'));

    const sw = readFileSync(resolve(REPO_ROOT, 'apps/web/public/sw.js'), 'utf-8');
    assert.ok(sw.includes("const CACHE_NAME = 'cholofino-v6'"));
  });

  it('filtra transmisiones genéricas y prioriza notas sin placa azul en Cuenca en 60s', () => {
    assert.equal(
      isGenericYoutubeLivestreamWrapper(
        'Cuenca: Resumen de la jornada informativa del 14 de diciembre de 2026',
        'La emisión informativa abordó los acontecimientos más relevantes.'
      ),
      true
    );
    assert.equal(
      isGenericDigestFillerTitle({
        title: 'Cuenca: Resumen de la jornada informativa del 14 de diciembre de 2026',
        summary: 'Resumen de noticias locales.',
      }),
      true
    );

    const filler = makeArticle({
      id: 'filler',
      slug: '2026-12-14-resumen-jornada',
      title: 'Cuenca: Resumen de la jornada informativa del 14 de diciembre de 2026',
      publishedAt: '2026-12-14T23:00:00+00:00',
      imageCredit: 'Placa editorial Cholofino · Fuente informativa: Unsión TV Cuenca',
    });
    const plateNote = makeArticle({
      id: 'plate',
      slug: '2026-12-14-placa',
      title: 'Nota con placa editorial sin foto',
      publishedAt: '2026-12-14T22:30:00+00:00',
      imageCredit: 'Placa editorial Cholofino · Fuente informativa: Redacción',
    });
    const clean1 = makeArticle({
      id: 'c1',
      slug: '2026-12-14-nota-1',
      title: 'Vía Cuenca-Girón-Pasaje habilitada tras trabajos',
      publishedAt: '2026-12-14T21:00:00+00:00',
    });
    const clean2 = makeArticle({
      id: 'c2',
      slug: '2026-12-14-nota-2',
      title: 'Acción Social Municipal recepta donaciones para damnificados',
      publishedAt: '2026-12-14T20:00:00+00:00',
    });
    const clean3 = makeArticle({
      id: 'c3',
      slug: '2026-12-14-nota-3',
      title: 'VIII Festival de Villancicos convoca a 19 instituciones',
      publishedAt: '2026-12-14T19:00:00+00:00',
    });

    assert.equal(isTextPlateArticle(plateNote), true);
    assert.equal(isTextPlateArticle(clean1), false);

    const picked = selectTopDigestArticles([filler, plateNote, clean1, clean2, clean3]);
    assert.deepEqual(
      picked.map((p) => p.id),
      ['c1', 'c2', 'c3']
    );
  });

  it('selecciona fotos distintas de cuenca-bank y mejora prompts IA para solidaridad y resúmenes', () => {
    const webPublicDir = resolve(REPO_ROOT, 'apps/web/public');
    const used = new Set<string>();
    const p1 = pickDistinctCuencaBankPhoto(webPublicDir, 'nota-a', used);
    assert.ok(p1);
    used.add(p1);
    const p2 = pickDistinctCuencaBankPhoto(webPublicDir, 'nota-a', used);
    assert.ok(p2);
    assert.notEqual(p1, p2);

    const promptSolidarity = buildEditorialPrompt({
      title: 'Acción Social Municipal recepta donaciones para damnificados por el fenómeno El Niño',
      category: 'actualidad',
      zone: 'Cuenca',
    });
    assert.ok(promptSolidarity.includes('humanitarian relief supplies'));

    const heroRaw = readFileSync(
      resolve(
        REPO_ROOT,
        'apps/web/src/content/news/2026-12-14-cuenca-resumen-de-la-jornada-informativa-del-14-de-diciembre-de-2026.md'
      ),
      'utf-8'
    );
    assert.ok(heroRaw.includes('/images/cuenca-bank/catedral-nueva-cuenca.jpg'));
    assert.equal(heroRaw.includes('Placa editorial Cholofino'), false);

    const villancicosRaw = readFileSync(
      resolve(
        REPO_ROOT,
        'apps/web/src/content/news/2026-12-15-cuenca-viii-festival-de-villancicos-convoca-a-19-instituciones-educativas.md'
      ),
      'utf-8'
    );
    assert.ok(villancicosRaw.includes('/images/cuenca-bank/parque-calderon-cuenca.jpg'));
    assert.equal(villancicosRaw.includes('Placa editorial Cholofino'), false);

    const digestSrc = readFileSync(
      resolve(REPO_ROOT, 'apps/pipeline/src/generateDigestVideo.ts'),
      'utf-8'
    );
    assert.ok(digestSrc.includes('`cuenca-broll:${hit.id}`'));
    assert.ok(digestSrc.includes('hit.dedupKey'));
  });
});
