import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { anotarRetenida, revisarSuceso, sigueRetenida } from '../editorial/revisionAutomatica.js';

const nota = (primerParrafo: string) => ({
  title: 'Operativo por presunto robo en el sector Feria Libre de Cuenca',
  summary: 'Un presunto robo movilizó a 12 uniformados el lunes 21 de diciembre en la Feria Libre de Cuenca.',
  keyPoints: ['Ocurrió en la Feria Libre.', 'Participaron 12 uniformados.', 'No hubo personas heridas.'],
  bodyParagraphs: [
    primerParrafo,
    'El operativo duró cerca de dos horas en la avenida de las Américas, en el oeste de Cuenca, y no dejó personas heridas. El tránsito en la zona se normalizó a las 20:00 y los locales comerciales reabrieron el martes.',
    'Los comerciantes pueden reportar cualquier novedad al 911 y denunciar los robos en las primeras horas para que se conserven las grabaciones.',
  ],
  factBox: [
    { label: 'Lugar', value: 'Feria Libre, Cuenca' },
    { label: 'Uniformados', value: '12' },
    { label: 'Fecha', value: '21 de diciembre' },
  ],
  citizenImpact: 'Quienes compran en la Feria Libre pueden reportar emergencias al 911.',
  locationQuery: 'Feria Libre, Cuenca',
  category: 'actualidad' as const,
  zone: 'Cuenca' as const,
});
const prensa = { link: 'https://medio.example/nota', sourceType: 'media' as never };
const CON_AUTORIDAD = nota('La Policía Nacional informó que atendió un presunto robo el lunes 21 de diciembre a las 18:00.');
const SIN_AUTORIDAD = nota('Vecinos informaron de un presunto robo el lunes 21 de diciembre a las 18:00, según contaron.');

describe('Revisión automática de sucesos', () => {
  it('aprueba sola la nota que cita a una autoridad', () => {
    assert.deepEqual(revisarSuceso(CON_AUTORIDAD, prensa, ['Medio local']), { aprobada: true, motivos: [] });
  });

  it('retiene la nota sin autoridad y la aprueba cuando hay una segunda fuente', () => {
    assert.equal(revisarSuceso(SIN_AUTORIDAD, prensa, ['Medio local']).aprobada, false);
    assert.equal(revisarSuceso(SIN_AUTORIDAD, prensa, ['Medio local', 'Otro medio']).aprobada, true);
  });

  it('retiene la nota que nombra a una persona particular, aunque la fuente sea oficial', () => {
    for (const frase of [
      'La Policía informó que el sospechoso fue identificado como Juan Pérez Mora el lunes 21 de diciembre.',
      'La Policía informó que detuvo a alias “Chino” el lunes 21 de diciembre.',
      'La Policía informó que Juan Pérez, de 34 años, fue detenido el lunes 21 de diciembre.',
    ]) {
      const r = revisarSuceso(nota(frase), { link: 'https://www.policia.gob.ec/x' }, ['Policía Nacional']);
      assert.ok(r.motivos.some((m) => m.includes('persona particular')), frase);
    }
  });

  it('no rehace una nota retenida hasta que la cubren más fuentes', () => {
    const raiz = mkdtempSync(join(tmpdir(), 'cholofino-revision-'));
    try {
      assert.equal(sigueRetenida(raiz, prensa.link, 1), false);
      anotarRetenida(raiz, prensa.link, 1, ['Sin respaldo']);
      assert.equal(sigueRetenida(raiz, prensa.link, 1), true);
      assert.equal(sigueRetenida(raiz, prensa.link, 2), false);
    } finally {
      rmSync(raiz, { recursive: true, force: true });
    }
  });
});
