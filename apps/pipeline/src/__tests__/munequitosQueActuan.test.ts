import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Resvg } from '@resvg/resvg-js';
import { actoDe, ibaManejando } from '../editorial/quienActua.js';
import { ACTOS } from '../media/actos.js';
import { grafoDelTramo, seVe } from '../media/armadoPorPartes.js';
import { dibujarEscenaTinta, escenaParaFrase, escenasParaResumen, type EscenaTinta } from '../media/escenaTinta.js';
import { esGente, genteParaFrase } from '../media/gente.js';
import { Lapiz } from '../media/lapiz.js';
import { DE_PIE, camina, con, esqueleto, muneco, paso } from '../media/muneco.js';

const acto = (frase: string, nota?: string) => actoDe(frase, nota)?.acto ?? null;

describe('Los muñequitos actúan lo que cuenta la nota', () => {
  it('el ebrio lleva botella, su vehículo se ve solo si iba manejando y luego sopla el alcotest', () => {
    const titulo = 'Conductor de transporte mixto fue detenido ebrio en la avenida De las Américas en Cuenca';
    const e = escenasParaResumen({ archetype: null, title: titulo, dato: 'El conductor marcó 0,42 g/L de alcohol en un control', textoCompleto: titulo });
    assert.deepEqual([e.hecho, e.dato], ['ebrio', 'alcotest']);
    assert.equal(ibaManejando(titulo), true);
    assert.equal(ibaManejando('Un hombre en estado de ebriedad gritaba en el parque'), false);
    assert.equal(acto('Un hombre en estado de ebriedad gritaba en el parque'), 'ebrio');
  });

  it('un intento de asalto no termina en robo consumado', () => {
    assert.equal(acto('Vecinos frustraron un intento de asalto en El Vergel'), 'asalto-frustrado');
    assert.equal(acto('Sujetos intentaron robar el celular a una joven en la 12 de Abril'), 'asalto-intento');
    assert.equal(acto('Asaltaron a una pareja y le quitaron los celulares'), 'asalto');
    assert.equal(acto('Asaltaron un departamento en el Paseo Tres de Noviembre'), 'asalto-susto');
  });

  it('no dibuja un delito que la frase niega, previene o solo cuenta como cifra', () => {
    for (const f of [
      'Campaña para evitar robos de celulares en el centro',
      'Taller contra la extorsión telefónica en Totoracocha',
      'La Policía refuerza controles ante posibles asaltos',
      'Las cifras de asaltos bajaron un 12 % en 2026',
      'Reformas al COIP endurecen sanciones por conducir ebrio',
    ]) assert.ok(!['asalto', 'asalto-intento', 'asalto-susto', 'asalto-frustrado', 'llamada-falsa', 'ebrio', 'pelea'].includes(acto(f) ?? ''), f);
    assert.equal(acto('Cero personas detenidas durante la intervención'), null);
  });

  it('con muertes, menores o violencia sexual no se recrea nada ni hay fiesta', () => {
    const duelo = 'Dos hombres fallecieron tras un asalto en un local';
    assert.equal(acto('Asaltaron el local a las 20:00', duelo), null);
    assert.equal(acto('La comparsa siguió su recorrido', duelo), null);
    assert.equal(acto('Un sospechoso fue detenido', duelo), 'detenido');
    assert.notEqual(acto('Agredieron a la víctima', 'Investigan violencia de género contra una adolescente'), 'pelea');
    assert.match(genteParaFrase('Celebran la inauguración', [], duelo), /:(?:revisa|mapa|conversa|fecha|llama|espera):/);
  });

  it('palabras con otro sentido no confunden', () => {
    assert.equal(acto('Daniel Beltrán quedó vicecampeón en 5 000 m marcha'), null);
    assert.notEqual(acto('Reparan una fuga de agua en Monay'), 'persecucion');
    assert.notEqual(acto('El Municipio lanza su firma electrónica'), 'firma');
    assert.notEqual(acto('Rescate del patrimonio cultural de Cuenca'), 'rescate');
  });

  it('es universal: cualquier frase tiene a alguien haciendo algo, sin repetir gesto', () => {
    const frases = ['Xyz abc', 'La medida rige desde el lunes', 'El precio aumentó en los mercados', 'Hay preocupación en el barrio', 'Se entregaron 40 becas', 'Todo sigue igual', 'Nada más se sabe'];
    const usadas: EscenaTinta[] = [];
    for (const f of frases) usadas.push(escenaParaFrase(f, usadas));
    assert.equal(usadas.length, frases.length);
    const gestos = usadas.filter(esGente).map((e) => e.split(':')[2]);
    assert.ok(gestos.length >= 5);
    assert.equal(new Set(gestos.slice(0, 5)).size, 5);
    assert.equal(genteParaFrase('La medida rige desde el lunes'), genteParaFrase('La medida rige desde el lunes'));
  });

  it('todas las escenas se dibujan completas y se mueven', () => {
    const gestos = ['mapa', 'fecha', 'revisa', 'entrega', 'sube', 'baja', 'preocupa', 'celebra', 'llama', 'celular', 'espera', 'camina', 'conversa'];
    for (const escena of [...(Object.keys(ACTOS) as EscenaTinta[]), ...gestos.map((g, i) => `gente:vecino:${g}:plaza:${i}` as EscenaTinta), 'dinero' as const, 'grifo' as const]) {
      const svg = (t: number) => dibujarEscenaTinta({ escena, t, duracion: 4, textoHasta: 470, conductor: true });
      for (const t of [0, 1.3, 3.9]) assert.ok(!/NaN|undefined|Infinity/.test(svg(t)), `${escena} en ${t}`);
      assert.notEqual(svg(1), svg(2));
      assert.ok(new Resvg(svg(1.3), { font: { loadSystemFonts: false }, fitTo: { mode: 'width', value: 54 } }).render().pixels.length > 0);
    }
  });

  it('van sin ojos y el ánimo cambia el dibujo', () => {
    const cara = (c: 'asustada' | 'tranquila') => muneco(new Lapiz(0, 1), DE_PIE, { ropa: '#000', cara: c });
    // Los ojos eran círculos rellenos de tinta: ya no hay ninguno.
    assert.ok(!/<circle[^>]*fill="#231D19"/.test(cara('tranquila')));
    assert.ok(cara('asustada').length > cara('tranquila').length);
  });

  it('los pies pisan el suelo y no patinan al caminar', () => {
    for (const p of [DE_PIE, paso(0.2), paso(0.6, 1.7), con({ torso: 30, piernaA: [18, 92], piernaF: [66, 84] })]) {
      const j = esqueleto(p);
      assert.ok(Math.abs(Math.max(j.pieA[1], j.pieF[1]) + 10) < 0.01);
    }
    const mitad = camina({ de: 0, a: 800, dura: 2, t: 1 });
    assert.ok(mitad.anda && Math.abs(mitad.x - 400) < 1);
  });
});

describe('Armado final con menos memoria', () => {
  it('abre solo las imágenes que se ven en cada tramo', () => {
    const logo = "[v][c]overlay=x='if(lt(t-21.020\\,0.52)\\,360\\,1)':y=390:eof_action=repeat:enable='between(t\\,21.020\\,24.328)'";
    assert.equal(seVe(logo, 0, 5.4), false);
    assert.equal(seVe(logo, 18, 21.5), true);
    const sombra = "[v][c]overlay=0:0:enable='not(between(t\\,0.000\\,3.307)+between(t\\,3.307\\,7.349))'";
    assert.equal(seVe(sombra, 0, 5), false);
    assert.equal(seVe(sombra, 5, 9), true);
    assert.equal(seVe('[v][c]overlay=0:0', 0, 5), true);
    assert.equal(seVe("[v][c]overlay=0:0:enable='gte(t,3)'", 0, 1), true);
    const { entradas, grafo } = grafoDelTramo(
      [{ inicioSec: 0, finSec: 5, entrada: ['-i', 'a.mp4'], filtro: 'null' }],
      [{ entrada: ['-i', 'logo.png'], filtro: (v, c) => `[${v}][${c}]overlay=0:0:enable='between(t\\,20\\,24)'` }, { entrada: ['-i', 'marco.png'], filtro: (v, c) => `[${v}][${c}]overlay=0:0` }],
      { desde: 0, hasta: 100, primerPlano: 0, ultimoPlano: 0 }, 24
    );
    assert.deepEqual(entradas, ['-i', 'a.mp4', '-i', 'marco.png']);
    assert.match(grafo, /\[base\]\[1:v\]overlay/);
  });
});
