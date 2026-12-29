import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { alcanceDe, isCuencaAzuayOrHighImpact } from '@cholofino/shared';
import { cifraDestacada, escenaParaFrase } from '../media/escenaTinta.js';
import { elegirFotoDelLugar } from '../media/fotoDelLugar.js';
import * as cronMod from '../../../../api/cron-news.js';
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
    assert.match(lee('apps/pipeline/src/generateDigestVideo.ts'), /esDelEnfoque\(\{ \.\.\.a, enlace/);
    assert.match(lee('api/cron-news.ts'), /FUERA_DEL_AUSTRO_REGEX\.test/);
  });

  it('recuerda la descartada para no volver a redactarla', () => {
    const d = mkdtempSync(join(tmpdir(), 'enfoque-'));
    assert.equal(yaSalioDelEnfoque(d, 'https://x.ec/1'), false);
    recordarFueraDelEnfoque(d, 'https://x.ec/1');
    assert.equal(yaSalioDelEnfoque(d, 'https://x.ec/1'), true);
  });
});

describe('Dibujos propios de aquí', () => {
  const escena = (f: string) => escenaParaFrase(f, []);
  it('el tranvía no se dibuja como un bus', () => {
    assert.equal(escena('El Tranvía de Cuenca suma una parada nueva'), 'tranvia');
    assert.equal(escena('Los buses urbanos cambian de ruta'), 'bus');
  });
  it('el puente se cae en el dibujo solo si se cayó', () => {
    assert.equal(escena('La crecida destruyó el puente de Sulupali'), 'puente-caido');
    assert.notEqual(escena('Refuerzan el puente para evitar un colapso'), 'puente-caido');
    assert.notEqual(escena('Limpian los grafitis del Puente Roto'), 'puente-caido');
  });
  it('los años viejos tienen su monigote', () => {
    assert.equal(escena('Los barrios preparan sus monigotes para el concurso'), 'ano-viejo');
  });
  it('un cierre contable no es una vía cerrada ni el SRI una venta', () => {
    assert.notEqual(escena('Concilie sus facturas antes del cierre quincenal'), 'desvio');
    assert.notEqual(escena('SRI recuerda la declaración a los emprendedores'), 'venta');
    assert.equal(escena('Cierre total en la vía Cuenca-Molleturo'), 'desvio');
    assert.notEqual(escena('Gestión en curso para colocar los puentes Bailey'), 'aula');
  });
});

describe('Lo que se vio mal al revisar los videos', () => {
  it('la edad de una persona no va en un cartel', () => {
    assert.equal(cifraDestacada('Un adolescente de 17 años fue procesado como presunto implicado'), '');
    assert.equal(cifraDestacada('Un hombre de 45 años fue detenido'), '');
    assert.equal(cifraDestacada('La pena va de 22 a 26 años de cárcel') !== '', true);
    assert.equal(cifraDestacada('Más de 50.000 pasajeros viajaron'), '50.000');
  });
  it('en una nota de muertes nadie saluda junto a un número', () => {
    assert.notEqual(escenaParaFrase('La Policía halló 12 indicios', [], 'Investigan un sicariato en Azogues'), 'cifra');
  });
  it('las palabras de dos sentidos se dibujan por lo que quieren decir', () => {
    const e = (f: string) => escenaParaFrase(f, []);
    assert.notEqual(e('Tres estudiantes ganaron concursos de música de cámara'), 'camara');
    assert.notEqual(e('La Cámara de Comercio de Cuenca pide un plazo'), 'camara');
    assert.equal(e('Las cámaras del ECU 911 registraron el choque'), 'camara');
    assert.notEqual(e('El dibujante adaptó la obra y permite leerla como cómic'), 'obra');
    assert.equal(e('La obra vial avanza en la avenida Loja'), 'obra');
    assert.doesNotMatch(e('Retiran eucaliptos por riesgo de caída'), /:baja:/);
    assert.match(e('La caída de las ventas preocupa a los comerciantes'), /:baja:|venta/);
    assert.doesNotMatch(e('Piden mesas técnicas de seguridad alimentaria'), /candado/);
  });
  it('la foto del banco lleva el nombre de lo que muestra', async () => {
    const pide = (title: string, locationLabel?: string) =>
      elegirFotoDelLugar({ title, locationLabel, lugarPreciso: false, suceso: false, webPublicDir: resolve(import.meta.dirname, '../../../../apps/web/public'), workDir: tmpdir() });
    assert.equal((await pide('El tranvía suma pasajeros', 'Parque Calderón, Cuenca'))?.lugar, 'Tranvía de Cuenca');
    assert.doesNotMatch((await pide('Entregan cajas de víveres en la ciudad'))?.lugar ?? '', /Cajas/);
  });
});

describe('El respaldo de Vercel tampoco publica lo de otro país', () => {
  type Permite = (title: string, body: string, zone: string, link?: string) => boolean;
  const mod = cronMod as unknown as { isCronCandidateAllowed?: Permite; default?: { isCronCandidateAllowed?: Permite } };
  const permite = (mod.isCronCandidateAllowed ?? mod.default?.isCronCandidateAllowed) as Permite;
  // El 28 dic 2026 salió con zona "Ecuador" porque la fuente era de Cuenca.
  const habana = 'Estados Unidos bombardea base militar y astillero en La Habana';
  it('un medio de Cuenca no vuelve cuencana una noticia de afuera', () => {
    assert.equal(permite(habana, 'Aviones de combate atacaron el puerto de la capital cubana.', 'Cuenca', 'https://elmercurio.com.ec/x/'), false);
    assert.equal(permite(habana, 'Aviones atacaron el puerto. Diario de Cuenca, Ecuador.', 'Cuenca', 'https://elmercurio.com.ec/mundo-noticias/2026/12/28/eeuu-cuba-ataque-en-vivo/'), false);
  });
  it('lo de aquí sigue entrando', () => {
    assert.equal(permite('Crecida del río Tomebamba deja daños', 'ETAPA informó de sectores sin agua.', 'Cuenca', 'https://elmercurio.com.ec/cuenca/2026/12/29/a/'), true);
    assert.equal(permite('Vecinos piden arreglar una calle', 'Moradores de Totoracocha reclaman al Municipio.', 'Cuenca', 'https://elmercurio.com.ec/cuenca/a/'), true);
  });
});
