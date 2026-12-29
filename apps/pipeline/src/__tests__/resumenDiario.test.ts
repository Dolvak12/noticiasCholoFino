import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import type { ArticleFrontmatter } from '@cholofino/shared';
import { esHechoDuro } from '../editorial/hechosDuros.js';
import { buildDigestOutro, buildExpressDigestScript, LETRAS_DEL_RESUMEN, selectTopDigestArticles } from '../generateDigestVideo.js';
import { cifraDestacada, escenaParaFrase, escenasParaResumen } from '../media/escenaTinta.js';
import { classifyIncidentDiagramArchetype } from '../media/incidentDiagramGenerator.js';
import { planearReelDibujado, titularHablado } from '../media/reelDibujado.js';
import { datoUtil, ordenarPorPeso, paraVoz, planosDeNota } from '../media/resumenDiario.js';

const nota = (hora: string, title: string, summary: string, keyPoints: string[] = [], zone = 'Cuenca') =>
  ({ slug: `2026-12-22-${title.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').slice(0, 50)}`, title, summary, keyPoints, zone, publishedAt: `2026-12-22T${hora}:00.000Z` }) as unknown as ArticleFrontmatter;

const via = nota('22:18', 'Dos deslizamientos mantienen cerrada la vía Cuenca-Molleturo: cuál es la ruta alterna', 'El paso está cerrado en los kilómetros 97 y 103.', [
  'Los dos deslizamientos ocurrieron en los kilómetros 97 y 103.',
  'La ruta alterna recomendada es Cuenca-Cañar-Zhud-Cochancay.',
], 'Azuay');
const cenas = nota('19:05', 'Cuenca: excesos en cenas navideñas disparan las consultas por problemas digestivos', 'Especialistas recomiendan moderación.');
const consulta = nota('18:06', 'Santa Isabel tendrá consulta popular para prohibir la minería metálica en 2027', 'El proceso busca frenar la minería.', [], 'Azuay');
const derrumbes = nota('15:22', 'Vías de Azuay operan con paso parcial tras derrumbes preliminares por lluvias', 'Hay deslizamientos en las carreteras.', [], 'Azuay');
const incendio = nota('15:29', 'Incendio destruyó tres talleres y una vivienda en el sector Mollobamba de Cuenca', 'Un incendio consumió tres talleres. No se registraron personas heridas ni fallecidas tras la emergencia.');

describe('Resumen diario con el motor nuevo', () => {
  it('escoge por importancia: entra el incendio y queda fuera la nota de cenas, sin repetir derrumbes', () => {
    const elegidas = selectTopDigestArticles([via, cenas, consulta, derrumbes, incendio], '2026-12-22');
    assert.deepEqual(elegidas.map((a) => a.slug), [incendio.slug, via.slug, consulta.slug]);
  });

  it('abre con lo grave de Cuenca aunque el titular no nombre la ciudad, y Azogues no se rotula Azuay', () => {
    const choque = nota('09:21', 'Una persona falleció y tres resultaron heridas en choque en la avenida Los Andes', 'Un choque entre dos vehículos dejó una persona fallecida.');
    const troncal = nota('17:01', 'Cinco presuntos implicados en extorsión y robo son detenidos en La Troncal', 'Cinco personas fueron aprehendidas.', ['Una motocicleta recuperada y un vehículo interceptado'], 'Azuay');
    assert.equal(ordenarPorPeso([troncal, choque])[0], choque);
    const planos = planosDeNota({ nota: troncal, numero: 2, total: 3, duracionTitular: 4, duracionDato: 2 });
    assert.match(planos[0]!.etiqueta, /CAÑAR/);
    assert.notEqual(planos[1]?.escena, 'vehiculo');
  });

  it('los plurales también son hechos duros', () => {
    assert.equal(esHechoDuro('Dos deslizamientos mantienen cerrada la vía Cuenca-Molleturo'), true);
    assert.equal(esHechoDuro('Vías de Azuay con paso parcial tras derrumbes por lluvias'), true);
  });

  it('da la ruta alterna en vez de anunciarla, y nunca corta una frase', () => {
    const [v] = buildExpressDigestScript([via]);
    assert.equal(v!.titular, 'Dos deslizamientos mantienen cerrada la vía Cuenca-Molleturo.');
    assert.equal(v!.dato, 'La ruta alterna recomendada es Cuenca, Cañar, Zhud y Cochancay.');
    assert.equal(
      titularHablado('Gobernador del Azuay señala que sanción contra el alcalde Cristian Zamora aún no está cumplida'),
      'Gobernador del Azuay señala que sanción contra el alcalde Cristian Zamora aún no está cumplida'
    );
    // Solo la primera nota se detiene en su dato; las demás se dicen en una frase.
    assert.deepEqual(buildExpressDigestScript([via, via]).map((b) => Boolean(b.dato)), [true, false]);
    const largo = `Una frase ${'muy larga '.repeat(20)}que no cabe`;
    assert.equal(datoUtil({ title: 'Titular cualquiera de la nota', summary: largo }), '');
    assert.equal(paraVoz('Vía Cuenca-Girón-Pasaje cerrada'), 'Vía Cuenca-Girón-Pasaje cerrada');
  });

  it('dibuja lo que dice la nota y nada más', () => {
    const e = (title: string, dato = '') =>
      escenasParaResumen({ archetype: classifyIncidentDiagramArchetype(title), title, dato, textoCompleto: `${title}. ${dato}` });
    assert.deepEqual([e(incendio.title, datoUtil(incendio)).hecho, e(incendio.title, datoUtil(incendio)).dato], ['incendio-casa', 'bomberos']);
    assert.deepEqual([e(via.title, datoUtil(via)).hecho, e(via.title, datoUtil(via)).dato], ['derrumbe', 'desvio']);
    assert.equal(e(consulta.title).hecho, 'urna');
    assert.equal(e('Mayancela: Bomberos rescatan perrita y cachorro atrapados en drenaje').hecho, 'mascota-rescatada');
    assert.equal(e('Cuenca: Cierre vial en la calle Bolívar por el Pase del Niño de San Alfonso').hecho, 'desvio');
    assert.equal(e('Vía Cuenca-Girón-Pasaje: amplían plazo para presentar ofertas').hecho, 'desvio');
  });

  it('si el video se pasa de unos 20 segundos, el dato queda solo en el texto', () => {
    // Las tres notas del 27 de diciembre de 2026: el video duró 29,5 segundos y se vio 2,2.
    const largas = [
      nota('10:00', 'Vecinos denuncian ruido de discoteca hasta las 03:30 en la avenida Roberto Crespo', 'Hay quejas.', ['Afectación nocturna reportada hasta las 03:30 en el sector de la avenida Roberto Crespo y Alfonso Cordero']),
      nota('11:00', 'Lucas Mancinelli renovará un año más con Deportivo Cuenca para la temporada 2027', 'Sigue en el club.'),
      nota('12:00', 'Análisis en Cuenca examina los principales retos y escenarios previstos para el año 2026', 'Hubo un foro.'),
    ];
    assert.ok(datoUtil(largas[0]!));
    assert.deepEqual(buildExpressDigestScript(largas).map((b) => b.dato), ['', '', '']);
    assert.ok(LETRAS_DEL_RESUMEN <= 360);
  });

  it('con muertes no pregunta cuál afecta más', () => {
    assert.equal(buildDigestOutro([nota('10:00', 'Hallan sin vida a un hombre en Cuenca', 'La Policía investiga.')]).pregunta, '');
    assert.match(buildDigestOutro([via]).voz, /¿Cuál te afecta más: 1, 2 o 3\?/);
  });

  it('ningún programa que publica usa el armador viejo por su cuenta', () => {
    const src = resolve(import.meta.dirname, '..');
    for (const f of readdirSync(src).filter((x) => x.endsWith('.ts'))) {
      assert.doesNotMatch(readFileSync(resolve(src, f), 'utf-8'), /composeDynamicBeatsMp4|composeBroadcastMp4/, f);
    }
  });

  it('toda noticia se cuenta con dibujos distintos que cambian con la voz y suman la duración exacta', () => {
    const keyPoints = ['La alerta ingresó al ECU 911 a las 02:04 de este martes.', 'El fuego destruyó un taller de lubricantes y una carpintería.', 'No se registraron personas heridas.'];
    const planos = planearReelDibujado({
      title: incendio.title,
      summary: incendio.summary,
      keyPoints,
      lugar: 'Mollobamba',
      guion: 'Un incendio destruyó tres talleres en Mollobamba. La alerta entró al ECU 911 a las 02:04 de la madrugada. El fuego consumió un taller de lubricantes y una carpintería. No hay personas heridas. ¿Viste el humo desde tu casa?',
      duracion: 19,
    });
    assert.equal(planos[0]!.escena, 'incendio-casa');
    assert.equal(planos[0]!.texto, incendio.title);
    assert.equal(new Set(planos.map((p) => p.escena)).size, planos.length);
    assert.equal(new Set(planos.map((p) => p.texto)).size, planos.length);
    assert.ok(Math.abs(planos.reduce((a, p) => a + p.durationSec, 0) - 19) < 0.02);
    assert.ok(planos.every((p) => p.durationSec <= 9));
    assert.equal(planos.at(-1)!.texto, '¿Viste el humo desde tu casa?');
  });

  it('el cartel muestra la cifra que importa, no años, fechas ni kilómetros', () => {
    assert.equal(cifraDestacada('Gobierno habilita bono para más de 57.000 familias'), '57.000');
    assert.equal(cifraDestacada('Registra un avance del 27 % desde 2024'), '27%');
    assert.equal(cifraDestacada('La alerta ingresó al ECU 911 a las 02:04 de este martes 22 de diciembre'), '02:04');
    assert.equal(cifraDestacada('Ocurrieron en los kilómetros 97 y 103 el 22 de diciembre de 2026'), '');
  });

  it('un dato que menciona vehículos no dibuja un accidente si la noticia no es de eso', () => {
    assert.notEqual(escenaParaFrase('Los vehículos de la Guardia recorren el centro', ['patrulla']), 'vehiculo');
    assert.equal(escenaParaFrase('El vehículo perdió el control', ['choque-poste']), 'vehiculo');
  });

  it('el motor de las notas arma el video dibujado salvo que se pida la mezcla con tomas', () => {
    const src = readFileSync(resolve(import.meta.dirname, '../media/videoGenerator.ts'), 'utf-8');
    assert.match(src, /resolveVideoEngine\(\) === 'editorial' && process\.env\.VIDEO_MEZCLAR_TOMAS !== 'true'/);
  });
});
