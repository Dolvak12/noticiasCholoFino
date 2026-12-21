import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  isRelaxedCuencaBrollCompatible,
  type CuencaBrollEntry,
} from '../media/cuencaBrollBank.js';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');

const baseEntry = (overrides: Partial<CuencaBrollEntry>): CuencaBrollEntry => ({
  id: 'clip-1',
  file: 'clip.mp4',
  r2Url: 'https://example.org/clip.mp4',
  durationSec: 10,
  neighborhood: 'Cuenca',
  topics: ['cuenca'],
  creditLabel: 'Cholofino',
  timeOfDay: 'day',
  ...overrides,
});

test('isRelaxedCuencaBrollCompatible blocks airport, stadium, and rural river clips on urban motorcycle news', () => {
  const motoNews = 'cuenca desde este 16 de diciembre rige la prohibicion de dos ocupantes en motocicleta multa 15 por ciento';

  const airportClip = baseEntry({
    id: 'aeropuerto-1',
    neighborhood: 'Av. España / Aeropuerto',
    topics: ['aeropuerto mariscal la mar', 'vuelos', 'avenida espana'],
  });
  const stadiumClip = baseEntry({
    id: 'estadio-1',
    neighborhood: 'Estadio Alejandro Serrano Aguilar',
    topics: ['estadio', 'futbol', 'deportivo cuenca'],
  });
  const pauteClip = baseEntry({
    id: 'paute-1',
    neighborhood: 'Paute',
    topics: ['paute', 'rio paute', 'azuay'],
  });
  const gualaceoClip = baseEntry({
    id: 'gualaceo-1',
    neighborhood: 'Gualaceo',
    topics: ['gualaceo', 'rio santa barbara'],
  });
  const ordonezClip = baseEntry({
    id: 'ordonez-1',
    neighborhood: 'Av. Ordóñez Lasso',
    topics: ['avenida', 'trafico', 'movilidad', 'cuenca'],
  });
  const monayClip = baseEntry({
    id: 'monay-1',
    neighborhood: 'Autopista Cuenca-Azogues Monay',
    topics: ['autopista', 'monay', 'transito'],
  });

  assert.equal(isRelaxedCuencaBrollCompatible(airportClip, motoNews), false);
  assert.equal(isRelaxedCuencaBrollCompatible(stadiumClip, motoNews), false);
  assert.equal(isRelaxedCuencaBrollCompatible(pauteClip, motoNews), false);
  assert.equal(isRelaxedCuencaBrollCompatible(gualaceoClip, motoNews), false);
  assert.equal(isRelaxedCuencaBrollCompatible(ordonezClip, motoNews), true);
  assert.equal(isRelaxedCuencaBrollCompatible(monayClip, motoNews), true);
});

test('isRelaxedCuencaBrollCompatible allows airport clips for flight news and rural clips for matching canton/river news', () => {
  const airportClip = baseEntry({
    id: 'aeropuerto-1',
    neighborhood: 'Av. España / Aeropuerto',
    topics: ['aeropuerto mariscal la mar', 'vuelos'],
  });
  const pauteClip = baseEntry({
    id: 'paute-1',
    neighborhood: 'Paute',
    topics: ['paute', 'rio paute', 'azuay'],
  });

  assert.equal(
    isRelaxedCuencaBrollCompatible(airportClip, 'retrasos en vuelos del aeropuerto mariscal la mar en cuenca'),
    true
  );
  assert.equal(
    isRelaxedCuencaBrollCompatible(pauteClip, 'crecida del rio paute afecta puente en el canton paute'),
    true
  );
});

test('run.ts applies learned narration cap and videoGenerator skips foreign Pixabay when local Cuenca B-roll succeeded', () => {
  const runSrc = readFileSync(resolve(REPO_ROOT, 'apps/pipeline/src/run.ts'), 'utf8');
  assert.ok(runSrc.includes('readLearnedMaxNarrationChars(REPO_ROOT, 560)'));
  assert.ok(runSrc.includes('clipNarrationAtBoundary('));

  const vgSrc = readFileSync(resolve(REPO_ROOT, 'apps/pipeline/src/media/videoGenerator.ts'), 'utf8');
  assert.ok(vgSrc.includes('if (isCuencaOrAzuayStory && out.length >= 1)'));
});
