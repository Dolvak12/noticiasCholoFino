import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import { estadoVisible, leerPromesas, PromesaSchema } from '@cholofino/shared';

const CONFIG = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../../../apps/web/src/content/promesas.json'), 'utf-8'));
const fuente = { nombre: 'Diario de prueba', url: 'https://ejemplo.ec/nota', fecha: '2026-12-05' };
const base = { id: 'prueba-uno', titulo: 'Construir un puente de prueba', detalle: 'Detalle de prueba suficientemente largo.', fuente };
const prueba = { ...fuente, queMuestra: 'El puente ya está abierto al paso.' };
const ASUMEN = '2027-05-14';

describe('¿Cumplieron?', () => {
  it('las promesas del sitio pasan la revisión y todas tienen fuente', () => {
    const { datos, errores } = leerPromesas(CONFIG);
    assert.deepEqual(errores, []);
    assert.equal(datos!.autoridades.length, CONFIG.autoridades.length);
    assert.equal(datos!.autoridades.filter((a) => a.provincia === 'Azuay').length, 16, '15 alcaldías y la Prefectura');
    assert.equal(datos!.autoridades.filter((a) => a.provincia === 'Cañar').length, 8, '7 alcaldías y la Prefectura');
  });

  it('nadie queda como cumplido, incumplido o en marcha sin una prueba', () => {
    for (const estado of ['cumplida', 'incumplida', 'en-marcha']) {
      assert.equal(PromesaSchema.safeParse({ ...base, estado }).success, false, estado);
      assert.equal(PromesaSchema.safeParse({ ...base, estado, pruebas: [prueba] }).success, true, estado);
    }
  });

  it('el plazo vence al día siguiente del último día, no antes', () => {
    const p = PromesaSchema.parse({ ...base, plazo: 'Primeros 90 días', fechaLimite: '2027-08-12' });
    assert.equal(estadoVisible(p, ASUMEN, '2027-05-13'), 'sin-asumir');
    assert.equal(estadoVisible(p, ASUMEN, '2027-05-14'), 'pendiente');
    assert.equal(estadoVisible(p, ASUMEN, '2027-08-12'), 'pendiente');
    assert.equal(estadoVisible(p, ASUMEN, '2027-08-13'), 'plazo-vencido');
    assert.equal(estadoVisible({ ...p, estado: 'cumplida' }, ASUMEN, '2027-08-13'), 'cumplida');
  });

  it('una entrada mala no tumba las demás, y se avisan fechas falsas e ids repetidos', () => {
    const a = { id: 'uno', nombre: 'Persona Uno', cargo: 'Alcaldía de Uno', lugar: 'Uno', provincia: 'Azuay', promesas: [] };
    const r = leerPromesas({ asumen: ASUMEN, actualizado: '2026-12-29', autoridades: [a, a, { id: 'x' }] });
    assert.equal(r.datos!.autoridades.length, 1);
    assert.match(r.errores.join(), /id repetido "uno"/);
    assert.match(r.errores.join(), /autoridad 3/);
    assert.equal(PromesaSchema.safeParse({ ...base, plazo: 'Un plazo', fechaLimite: '2027-02-30' }).success, false);
  });
});
