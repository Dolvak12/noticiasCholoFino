import test from 'node:test';
import assert from 'node:assert/strict';
import { creditoLegible } from '../../../web/src/lib/creditos.js';

test('el crédito de una ilustración dice que es IA y no muestra el nombre del generador', () => {
  for (const c of [
    'Ilustración editorial Cholofino · Archivo referencial (cloudflare-flux-2-ref)',
    'Ilustración editorial Cholofino · Archivo referencial',
  ]) {
    const v = creditoLegible(c);
    assert.match(v, /hecha con IA/);
    assert.match(v, /No es una foto del hecho/);
    assert.doesNotMatch(v, /flux|\(/);
  }
});

test('los créditos de fotos reales quedan intactos', () => {
  const foto = 'Archivo Cuenca · Wikimedia Commons (Jen, CC BY-SA 3.0) · Fuente informativa: Diario El Mercurio';
  assert.equal(creditoLegible(foto), foto);
});
