import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { alcanceDe, isCuencaAzuayOrHighImpact } from '@cholofino/shared';
import { recordarFueraDelEnfoque, yaSalioDelEnfoque } from '../ai/guard.js';

const de = (title: string, summary = '', zone = 'Ecuador', texto?: string) => alcanceDe({ title, summary, zone, texto }).alcance;

describe('Cholofino es de Cuenca y el Austro', () => {
  it('lo de otra provincia o de otro país no entra', () => {
    for (const t of [
      'CNEL suspende el servicio eléctrico en cuatro sectores de Esmeraldas y Atacames por inundaciones',
      'Dos reos fugan de la cárcel de Cotopaxi y tres custodios quedan detenidos',
      'Los Ríos extiende emergencia por El Niño 90 días: 56.000 afectados y puentes colapsados',
      'Loja notifica a contribuyentes incumplidos de patente municipal 2026',
      'Homicidios del 24 de diciembre bajaron 22% en Colombia según la Policía Nacional',
      'Aucas oficializa la renovación de Norberto Araujo para 2027',
      'Juan Dinenno, ex Cuenca, suena como refuerzo para el ataque de Aucas',
      'Sony lanza en Ecuador su línea de altavoces ULT POWER SOUND para fiestas',
    ])
      assert.equal(de(t), 'fuera', t);
  });

  it('lo que afecta al país entero sí entra', () => {
    for (const t of [
      'Ley de alivio financiero: el décimo de diciembre de 2026 no tendrá descuentos',
      'SRI suspende servicios de impuestos vehiculares en Ecuador durante la primera semana de enero',
      'Ecuador declara emergencia nacional por 980 millones ante el impacto del fenómeno de El Niño',
      'Reformas al COIP endurecen sanciones por conducir bajo efectos del alcohol en Ecuador',
      'Sube el precio de la gasolina extra en todo el país',
      'CNE habilita la emisión de certificados de votación provisionales en Ecuador',
    ])
      assert.equal(de(t), 'pais', t);
  });

  it('lo de aquí entra aunque el titular no diga Cuenca o se parezca a otra provincia', () => {
    assert.equal(de('Azogues: hallan un vehículo robado'), 'austro');
    assert.equal(de('Una persona falleció en choque en la avenida Los Andes', 'Hubo tres heridos.', 'Cuenca', 'Ocurrió en Cuenca.'), 'austro');
    assert.equal(de('Cristian Zamora: nueva fecha para audiencia', 'La defensa pidió diferirla.', 'Cuenca'), 'austro');
    assert.equal(de('La plazoleta de Santo Domingo se ilumina por Navidad', 'Hay luces nuevas.', 'Cuenca'), 'austro');
    assert.equal(de('Detienen en Machala a sospechoso de un robo', 'El asalto ocurrió en Cuenca.', 'Cuenca'), 'austro');
  });

  it('"cinco provincias" vale solo si una es la nuestra', () => {
    const t = 'Inamhi pronostica lluvias fuertes en cinco provincias del país';
    assert.equal(de(t, '', 'Ecuador', 'Habrá lluvias en Azuay, Loja y Guayas.'), 'pais');
    assert.equal(de(t, '', 'Ecuador', 'Habrá lluvias en Manabí y Guayas.'), 'fuera');
  });

  it('un medio de Cuenca que cuenta algo de fuera no lo vuelve local, y lo nacional no cuenta como local', () => {
    const v = (title: string) => isCuencaAzuayOrHighImpact({ title, rawSummary: '', defaultZone: 'Cuenca' });
    assert.equal(v('Incendio consume una bodega en el centro de Riobamba').accepted, false);
    assert.equal(v('Aprueban en Ecuador una reforma al impuesto a la renta').localScore < 2, true);
    assert.equal(v('Bomberos atienden incendio en una vivienda de Totoracocha').localScore >= 2, true);
  });

  it('la regla está en la revisión final, la cola de Facebook, el resumen y el respaldo', () => {
    const raiz = resolve(import.meta.dirname, '../../../..');
    const lee = (f: string) => readFileSync(resolve(raiz, f), 'utf-8');
    assert.match(lee('apps/pipeline/src/ai/guard.ts'), /alcanceDe\(/);
    assert.match(lee('apps/pipeline/src/flushOutbox.ts'), /fuera-del-enfoque/);
    assert.match(lee('apps/pipeline/src/generateDigestVideo.ts'), /esDelEnfoque\(a\)/);
    assert.match(lee('api/cron-news.ts'), /FUERA_DEL_AUSTRO_REGEX\.test/);
  });

  it('recuerda la descartada para no volver a redactarla', () => {
    const d = mkdtempSync(join(tmpdir(), 'enfoque-'));
    assert.equal(yaSalioDelEnfoque(d, 'https://x.ec/1'), false);
    recordarFueraDelEnfoque(d, 'https://x.ec/1');
    assert.equal(yaSalioDelEnfoque(d, 'https://x.ec/1'), true);
  });
});
