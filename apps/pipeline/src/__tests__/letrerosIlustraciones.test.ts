import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { medidasRevision } from '../media/visionQa.js';

test('las ilustraciones de IA se revisan con tamaño suficiente para leer un letrero', () => {
  assert.ok(medidasRevision('ai').ancho >= 1024);
  assert.ok(medidasRevision('stock').ancho < medidasRevision('ai').ancho);
});

test('ninguna instrucción pide fachadas comerciales sin aclarar que van sin letras', () => {
  const fuente = readFileSync(new URL('../media/aiEditorialImageGenerator.ts', import.meta.url), 'utf8');
  assert.equal(fuente.match(/storefronts(?! with blank unlettered facades)/g), null);
});
