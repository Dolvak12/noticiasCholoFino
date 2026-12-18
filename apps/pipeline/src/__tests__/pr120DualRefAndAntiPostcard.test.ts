import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { buildEditorialPrompt, CUENCA_VISUAL_DNA } from '../media/aiEditorialImageGenerator.js';
import { pickCuencaBankReferencePhotos } from '../media/cuencaPhotoBank.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const PIPELINE_ROOT = resolve(__dirname, '../..');
const WEB_PUBLIC_DIR = resolve(PIPELINE_ROOT, '../web/public');

test('PR #120 · pickCuencaBankReferencePhotos fuerza dual-ref (sujeto + calle real exterior limpia de Cuenca)', () => {
  const refs = pickCuencaBankReferencePhotos({
    title: 'Control y frecuencias de buses urbanos en avenidas de Cuenca',
    summary: 'Operativo municipal sobre buses urbanos rojos en calles céntricas de Cuenca.',
    category: 'Movilidad',
    zone: 'Cuenca',
    slug: 'pr120-dual-ref-bus-cuenca',
    webPublicDir: WEB_PUBLIC_DIR,
    maxRefs: 2,
  });

  assert.equal(refs.length, 2);
  assert.notEqual(refs[0]!.id, refs[1]!.id);
  assert.notEqual(refs[0]!.filePath, refs[1]!.filePath);
  assert.equal(refs[0]!.role, 'subject');
  assert.equal(refs[1]!.role, 'streetscape');

  const manifest = JSON.parse(
    readFileSync(resolve(WEB_PUBLIC_DIR, 'images/cuenca-bank/manifest.json'), 'utf-8')
  ) as Array<{ id: string; topics?: string[] }>;
  const streetEntry = manifest.find((e) => e.id === refs[1]!.id);
  assert.ok(streetEntry, 'Streetscape ref should exist in cuenca-bank manifest');
  const topicsLower = (streetEntry.topics || []).map((t) => t.toLowerCase());
  assert.ok(!topicsLower.includes('interior'));
  assert.ok(!topicsLower.includes('ventana'));
  assert.ok(!topicsLower.includes('valla publicitaria'));
});

test('PR #120 · CUENCA_VISUAL_DNA y buildEditorialPrompt aplican estética cotidiana anti-postal con anclajes hex', () => {
  const dna = CUENCA_VISUAL_DNA.toLowerCase();
  assert.ok(dna.includes('storefronts'));
  assert.ok(dna.includes('utility poles'));
  assert.ok(dna.includes('overhead'));
  assert.ok(dna.includes('#b81d24'));
  assert.ok(dna.includes('#e0b422'));
  assert.ok(dna.includes('zero tourist-postcard polish'));

  const busPrompt = buildEditorialPrompt({
    title: 'Operativo de buses urbanos en el Centro Histórico de Cuenca',
    category: 'Movilidad',
    zone: 'Cuenca',
  }).toLowerCase();
  assert.ok(busPrompt.includes('three-quarter right-side'));
  assert.ok(busPrompt.includes('storefronts'));
  assert.ok(busPrompt.includes('#b81d24'));
  assert.ok(busPrompt.includes('#e0b422'));
  assert.ok(busPrompt.includes('zero tourist-postcard polish'));
});

test('PR #120 · tryCloudflareFlux2Reference indexa image 1 e image 2 y amplía límite a 1150 chars', () => {
  const src = readFileSync(
    resolve(PIPELINE_ROOT, 'src/media/aiEditorialImageGenerator.ts'),
    'utf-8'
  );
  assert.ok(src.includes('from image 1'));
  assert.ok(src.includes('of image 2'));
  assert.ok(src.includes('.slice(\n          0,\n          1150\n        )'));
  assert.ok(!src.includes('0,\n          760'));
});
