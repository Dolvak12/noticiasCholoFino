import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { extractArticleTextAndImage } from '../ingest/enricher.js';
import {
  detectFeaturedPeople,
  isVerifiedEcuadorianHumanEntity,
} from '../media/entityPortraitResolver.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../../..');

describe('PR #12 · Video Visual Diversity, Official Galleries & Dynamic Portraits', () => {
  it('extracts multiple unique editorial photo URLs from official articles', () => {
    const html = `<!doctype html><html><head>
      <meta property="og:image" content="https://www.azuay.gob.ec/wp-content/uploads/2026/12/foto-1.jpg" />
    </head><body><article>
      <p>La Prefectura del Azuay ejecutó obras de mejoramiento vial en Girón y Tarqui con más de 40 técnicos en territorio durante esta jornada.</p>
      <img src="/wp-content/uploads/2026/12/foto-1.jpg" />
      <img src="/wp-content/uploads/2026/12/foto-2.jpg" />
      <img src="/wp-content/uploads/2026/12/foto-3.webp" />
      <img src="/assets/logo-footer.png" />
    </article></body></html>`;

    const extracted = extractArticleTextAndImage(
      html,
      'https://www.azuay.gob.ec/2026/12/06/obra-vial/'
    );

    assert.equal(
      extracted.imageUrl,
      'https://www.azuay.gob.ec/wp-content/uploads/2026/12/foto-1.jpg'
    );
    assert.ok(extracted.imageUrls.length >= 3);
    assert.equal(new Set(extracted.imageUrls).size, extracted.imageUrls.length);
    assert.ok(
      extracted.imageUrls.includes(
        'https://www.azuay.gob.ec/wp-content/uploads/2026/12/foto-2.jpg'
      )
    );
    assert.ok(
      extracted.imageUrls.includes(
        'https://www.azuay.gob.ec/wp-content/uploads/2026/12/foto-3.webp'
      )
    );
    assert.equal(
      extracted.imageUrls.some((u) => u.includes('logo-footer')),
      false
    );
  });

  it('detects political and public figures dynamically from summary and LLM extras', () => {
    const detected = detectFeaturedPeople(
      'Inversión vial de USD 5,5 millones avanza en Cuenca y Girón',
      ['azuay', 'vialidad'],
      'La prefecta Alexandra Quintanilla recorrió los frentes de trabajo junto a técnicos del Ministerio de Finanzas.',
      ['Alexandra Quintanilla', ' Pref. Azuay ']
    );

    assert.ok(detected.includes('Alexandra Quintanilla'));
    assert.equal(detected.includes('Ministerio de Finanzas'), false);

    const fromSummaryOnly = detectFeaturedPeople(
      'Proyecto presupuestario entra a debate en el Legislativo',
      ['ecuador'],
      'El legislador Niels Olsen presentó observaciones al informe económico de la Prefectura del Azuay.'
    );
    assert.ok(fromSummaryOnly.includes('Niels Olsen'));
  });

  it('rejects non-Ecuadorian Wikidata homonyms and accepts Ecuadorian humans with valid P18 portraits', () => {
    // Simulated foreign homonym (Danish musician Niels Olsen Q12328869)
    const danishHomonym = isVerifiedEcuadorianHumanEntity({
      descriptions: { es: { value: 'músico danés' } },
      claims: {
        P31: [{ mainsnak: { datavalue: { value: { id: 'Q5' } } } }],
        P27: [{ mainsnak: { datavalue: { value: { id: 'Q35' } } } }],
        P18: [{ mainsnak: { datavalue: { value: 'Olsen brothers 2008.jpg' } } }],
      },
    });
    assert.equal(danishHomonym, undefined);

    // Valid Ecuadorian citizen portrait
    const ecuadorianPolitician = isVerifiedEcuadorianHumanEntity({
      descriptions: { es: { value: 'político ecuatoriano' } },
      claims: {
        P31: [{ mainsnak: { datavalue: { value: { id: 'Q5' } } } }],
        P27: [{ mainsnak: { datavalue: { value: { id: 'Q736' } } } }],
        P18: [{ mainsnak: { datavalue: { value: 'Autoridad_Ecuador_2026.jpg' } } }],
      },
    });
    assert.equal(ecuadorianPolitician, 'Autoridad_Ecuador_2026.jpg');

    // Rejects non-portrait SVG / emblem even for Ecuadorian entry
    const svgEmblem = isVerifiedEcuadorianHumanEntity({
      descriptions: { es: { value: 'político de Ecuador' } },
      claims: {
        P31: [{ mainsnak: { datavalue: { value: { id: 'Q5' } } } }],
        P27: [{ mainsnak: { datavalue: { value: { id: 'Q736' } } } }],
        P18: [{ mainsnak: { datavalue: { value: 'Escudo_Ecuador.svg' } } }],
      },
    });
    assert.equal(svgEmblem, undefined);
  });

  it('uses rotated photo4 for video scene 4 outro and R2 offloaded paths in run.ts', () => {
    const vgSrc = readFileSync(
      resolve(REPO_ROOT, 'apps/pipeline/src/media/videoGenerator.ts'),
      'utf-8'
    );
    assert.ok(vgSrc.includes('const photo4 = photo3 !== photo1 ? photo3 : photo2 !== photo1 ? photo2 : photo1;'));
    assert.ok(vgSrc.includes('await sharp(photo4)'));

    const runSrc = readFileSync(resolve(REPO_ROOT, 'apps/pipeline/src/run.ts'), 'utf-8');
    assert.ok(runSrc.includes('imagePath: offloadedMedia.storyCardLocalPath'));
    assert.ok(runSrc.includes('imagePath: offloadedMedia.fbCardLocalPath'));
  });
});
