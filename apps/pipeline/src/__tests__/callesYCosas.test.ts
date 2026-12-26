import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import { planearReelDibujado } from '../media/reelDibujado.js';
import { quitarDiaEquivocado } from '@cholofino/shared';
import { fileURLToPath } from 'node:url';
import { actoDe } from '../editorial/quienActua.js';
import { cosaDe, NOMBRES_DE_COSAS } from '../media/cosas.js';
import { dibujarEscenaTinta, escenasParaResumen, unidadDe } from '../media/escenaTinta.js';
import { genteParaFrase } from '../media/gente.js';
import { classifyIncidentDiagramArchetype } from '../media/incidentDiagramGenerator.js';
import { arboles, prepararMapaDeTinta } from '../media/mapaDeTinta.js';
import { lugaresDelPais, ubicarEnElPais } from '../media/mapaDelPais.js';
import { loadFonts } from '../media/videoGenerator.js';
import { buscarSitio, callesCerca, fuenteDelMapa, hayMapaPropio, manzanaCerca, presentable, viaEntera } from '../media/mapaPropio.js';
import { ECUADOR_KNOWN_COORDS, lugarConocido } from '../media/osmMapGenerator.js';
import { acercamientos, callesDelMapa, contornos, mismaCalle, sitiosConocidos, ubicarLugar, vistaDeCuenca } from '../media/lugarDelHecho.js';

const real = JSON.parse(readFileSync(new URL('./fixtures/americas-ascazubi.json', import.meta.url), 'utf-8')) as { manzana: Parameters<typeof callesDelMapa>[0] };
const RAIZ = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../../..');
const CENTRO = [-2.9001, -79.0059] as const;
const lejos = (a: { lat: number; lon: number }, lat: number, lon: number) => Math.hypot((a.lat - lat) * 111_320, (a.lon - lon) * 111_180);
/** Ninguna de estas pruebas puede salir a internet. */
async function sinInternet<T>(fn: () => Promise<T>): Promise<T> {
  const antes = globalThis.fetch;
  globalThis.fetch = (async () => { throw new Error('sin internet'); }) as typeof fetch;
  try { return await fn(); } finally { globalThis.fetch = antes; }
}
const ESQUINA = { lat: -2.91496, lon: -79.03778 };

describe('Mapa propio de Azuay y Cañar', () => {
  it('viaja con el motor, es ligero y dice de dónde sale', () => {
    assert.match(fuenteDelMapa(RAIZ), /OpenStreetMap, ODbL/);
    assert.ok(statSync(resolve(RAIZ, 'apps/pipeline/assets/mapa/azuay-canar.mapa')).size < 4_000_000);
    assert.ok(hayMapaPropio(RAIZ, ...CENTRO) && !hayMapaPropio(RAIZ, -0.18, -78.47), 'Quito no está');
  });

  it('halla las esquinas sin internet', async () => {
    const casos: Array<[string, string, string, number, number]> = [
      ['Av. De Las Américas', 'Francisco Ascázubi', 'cuenca', -2.91496, -79.03778],
      ['Simón Bolívar', 'Hermano Miguel', 'cuenca', -2.89755, -79.00197],
      ['Avenida Los Andes', 'Yanahurco', 'cuenca', -2.8932, -78.9758],
    ];
    await sinInternet(async () => {
      for (const [a, b, canton, lat, lon] of casos) {
        const l = await ubicarLugar({ tipo: 'cruce', calles: [a, b], canton }, RAIZ);
        assert.ok(l?.exacto && lejos(l, lat, lon) < 60, `${a} y ${b}`);
        assert.ok(l.calles.length > 20 && l.manzana!.length > 5);
      }
      assert.equal(await ubicarLugar({ tipo: 'cruce', calles: ['Gran Colombia', 'Avenida Los Andes'], canton: 'cuenca' }, RAIZ), null, 'no se cruzan');
    });
  });

  it('un punto falso es peor que ninguno', async () => {
    assert.equal(buscarSitio(RAIZ, 'San Vicente', ...CENTRO, 9400), null, 'hay varios');
    await sinInternet(async () => {
      const donde = (nombre: string) => ubicarLugar({ tipo: 'sitio', nombre, canton: 'cuenca' }, RAIZ);
      assert.ok(lejos((await donde('Parque Calderón'))!, -2.8974, -79.0045) < 60, 'no el de la ciudadela Calderón');
      assert.ok(lejos((await donde('Parroquia Santa Ana'))!, -2.9365, -78.9201) < 200, 'no el barrio Santa Ana');
      assert.ok(lejos((await donde('Huizhil'))!, -2.9083, -79.0673) < 200, 'en el mapa dice Huishil');
      for (const n of ['Unidad Educativa Manuel J. Calle', 'Sala 5B', 'Estero Piedras (Molleturo)']) assert.equal(await donde(n), null, n);
    });
  });

  it('de una avenida entera se ve la avenida, sin punto', async () => {
    const l = await sinInternet(() => ubicarLugar({ tipo: 'sitio', nombre: 'Avenida Solano', canton: 'cuenca' }, RAIZ));
    assert.ok(l?.general && !l.exacto && l.anchoM! > 2000 && l.anchoM! < 5000);
    assert.ok(l.calles.some((c) => /Solano/.test(c.nombre)));
    const recta = (x: number, largo: number) => ({ nombre: 'Bolívar', clase: 1 as const, pts: [[x, 0], [x + largo, 0]] as Array<[number, number]> });
    assert.equal(viaEntera([recta(0, 1000), recta(5000, 900)]), null, 'dos calles Bolívar parecidas');
    assert.ok(viaEntera([recta(0, 1000), recta(5000, 200)]));
  });

  it('la vista general lleva avenidas y ríos', async () => {
    const v = await sinInternet(() => vistaDeCuenca(RAIZ));
    assert.ok(v!.calles.some((c) => /Tomebamba/.test(c.nombre) && c.clase === 0) && v!.calles.some((c) => c.clase === 3));
  });

  it('las casas no son calles y los negocios no se rotulan', () => {
    const m = manzanaCerca(RAIZ, ESQUINA.lat, ESQUINA.lon, 290);
    assert.ok(m.manzana.some((x) => x.parque) && m.manzana.some((x) => !x.parque));
    assert.ok(m.sitios.every((s) => !/fogón|banco|cooperativa|farmacia|restaurant/i.test(s.nombre)));
  });

  it('los nombres del mapa se presentan limpios', () => {
    assert.equal(presentable('Tranvía - Nº 2 - El Salado'), 'Parada El Salado');
    assert.equal(presentable('ESTADIO_MOLLETURO'), 'Estadio Molleturo');
    assert.equal(presentable('Alcaldía de Cuenca'), 'Alcaldía de Cuenca');
  });

  it('las noticias de otras provincias llevan el país con el punto', async () => {
    const e = ubicarEnElPais('CNEL suspende el servicio eléctrico en cuatro sectores de Esmeraldas y Atacames');
    assert.deepEqual(e?.pais!.map((x) => x.nombre), ['Esmeraldas'], 'Atacames queda pegado');
    assert.equal(ubicarEnElPais('Detenidos en Guayaquil y Loja')?.nombre, 'Guayaquil y Loja');
    for (const t of ['Ganó la medalla de oro en Lima', 'Choque en la avenida Loja', 'Juan Dinenno, ex Cuenca, suena en Aucas', 'Ley rige en Ecuador']) assert.equal(ubicarEnElPais(t), null, t);
    assert.equal(ubicarEnElPais('53 centros de acopio habilitados en Ecuador', 'Quito, Pichincha', 'Quito concentra la mayoría'), null, 'es de todo el país');
    assert.equal(lugaresDelPais('Bolívar libertó a cinco naciones').length, 0);
    const pintar = await prepararMapaDeTinta(e!, 434, 269, loadFonts());
    for (const f of [0, 0.5, 1]) assert.equal(pintar(f).length, 434 * 269 * 3);
  });

  it('los lugares conocidos caen donde están', () => {
    for (const [n, lat, lon] of [['Hospital Vicente Corral Moscoso', -2.9113, -78.9927], ['Hospital José Carrasco Arteaga', -2.8987, -78.9701], ['Mercado 9 de Octubre', -2.8954, -79.0012]] as const) assert.ok(lejos(lugarConocido(n)!, lat, lon) < 60, n);
    assert.equal(lugarConocido('cerca del Parque Calderón'), null);
    // Cada avenida de la tabla tiene que estar sobre su avenida.
    for (const [k, v] of Object.entries(ECUADOR_KNOWN_COORDS).filter(([k]) => k.startsWith('av. '))) {
      const suya = callesCerca(RAIZ, v.lat, v.lon, 60, (n, c) => c > 0 && mismaCalle(v.shortLabel.split(',')[0]!, n));
      assert.ok(suya.length > 0, k);
    }
  });

  it('las calles que casi se tocan valen; las que van lejos, no', () => {
    const via = (nombre: string, pts: Array<[number, number]>) => ({ nombre, clase: 2 as const, pts });
    assert.ok(acercamientos([via('a', [[-100, 0], [-20, 0]])], [via('b', [[0, -100], [0, 100]])]).length > 0);
    assert.deepEqual(acercamientos([via('a', [[-500, 0], [500, 0]])], [via('b', [[0, -500], [0, 500]])], 3), [[0, 0]], 'dos rectas largas que se cruzan');
    assert.equal(acercamientos([via('a', [[-300, 0], [-90, 0]])], [via('b', [[0, -100], [0, 100]])]).length, 0);
  });

  it('reconoce el nombre como suena, por palabras enteras', () => {
    for (const [a, b] of [['Yanahurco', 'Avenida Yana Urco'], ['Huaynacápac', 'Avenida Huayna-Cápac'], ['Ordóñez Lasso', 'Avenida Ordoñez Lazo'], ['Turuhuayco', 'Avenida Turuhuaico'], ['Lamar', 'Mariscal Lamar']]) assert.ok(mismaCalle(a!, b!), a);
    for (const [a, b] of [['Lamar', 'La Marcela'], ['Loja', 'Alejandro'], ['Los Andes', 'Francisco Ascázubi']]) assert.ok(!mismaCalle(a!, b!), a);
  });

  it('casas, parques con árboles y sitios sin nombres de negocios', () => {
    const manzana = contornos(real.manzana, ESQUINA.lat, ESQUINA.lon);
    assert.equal(manzana.filter((m) => m.parque).length, 2);
    assert.equal(callesDelMapa(real.manzana, ESQUINA.lat, ESQUINA.lon).length, 0, 'una casa no es una calle');
    const nombres = sitiosConocidos(real.manzana, ESQUINA.lat, ESQUINA.lon).map((s) => s.nombre);
    assert.deepEqual([...nombres].sort(), ['Iglesia Cristiana de las Américas', 'Parque Española', 'Parque Nazaret']);
    const cuadro: Array<[number, number]> = [[0, 0], [300, 0], [300, 200], [0, 200]];
    const bosque = arboles(cuadro, 3);
    assert.ok(bosque.length >= 4 && bosque.every(([x, y]) => x > 0 && x < 300 && y > 0 && y < 200));
    assert.deepEqual(bosque, arboles(cuadro, 3));
  });
});

describe('Cosas dibujadas y escenas que dicen lo que dice la nota', () => {
  it('todas se dibujan sin números rotos en cualquier momento', () => {
    for (const c of NOMBRES_DE_COSAS) for (const t of [0, 0.4, 1.3, 4]) {
      const svg = dibujarEscenaTinta({ escena: `gente:vecino:muestra:plaza:2:${c}`, t, duracion: 4, textoHasta: 470, colorVehiculo: '#5E8A5A' });
      assert.ok(svg.length > 2000 && !/NaN|undefined|Infinity/.test(svg), `${c} en ${t}`);
    }
    for (const escena of ['si-o-no', 'camion-parado'] as const) for (const t of [0, 0.5, 2]) assert.doesNotMatch(dibujarEscenaTinta({ escena, t, duracion: 3, textoHasta: 600, colorVehiculo: '#5E8A5A' }), /NaN|undefined|Infinity/);
  });

  it('primero lo que se puede tocar', () => {
    assert.equal(cosaDe('Operativos contra la venta de musgos y bromelias'), 'flor');
    assert.equal(cosaDe('El árbol navideño costó 100.000 dólares'), 'regalo');
    assert.equal(cosaDe('El choque fue a la altura de la urbanización'), null);
    assert.equal(cosaDe('Un partido de fútbol', true), null, 'en un duelo no sale un balón');
  });

  it('un choque se reconoce aunque diga "se estrella", y un camión se ve como camión', () => {
    const titulo = 'Vehículo pesado se estrella contra un autolavado en San Pedro del Cebollar';
    assert.equal(classifyIncidentDiagramArchetype(titulo), 'traffic_crash');
    assert.equal(escenasParaResumen({ archetype: 'traffic_crash', title: titulo, dato: '', textoCompleto: titulo }).hecho, 'camion-parado');
    assert.equal(classifyIncidentDiagramArchetype('Ataque armado en Temazcal deja dos personas fallecidas'), 'homicide_investigation');
    assert.equal(classifyIncidentDiagramArchetype('Una estrella del fútbol llega a Cuenca'), null);
  });

  it('a un venado no lo rescatan como a una persona', () => {
    assert.equal(actoDe('El rescate se realizó en El Cabo', 'UPMA rescata venado de cola blanca. El rescate se realizó en El Cabo'), null);
    assert.equal(actoDe('El rescate duró una hora', 'Bomberos rescatan perrita en un drenaje. El rescate duró una hora')?.acto, 'mascota-rescatada');
    assert.equal(actoDe('Rescatan a un conductor en el río')?.acto, 'rescate');
  });

  it('lo fiscal de los impuestos y la demanda de usuarios no son un juzgado', () => {
    const escena = (dato: string) => escenasParaResumen({ archetype: null, title: 'Nota', dato, textoCompleto: dato }).dato;
    assert.notEqual(escena('Cubre obligaciones de los periodos fiscales de 2022 y 2023'), 'juzgado');
    assert.notEqual(escena('Las ferias concentraron la mayor demanda de usuarios'), 'juzgado');
    assert.equal(escena('La Fiscalía presentó los cargos'), 'juzgado');
  });

  it('sin luz, el foco se apaga', () => {
    const escena = (title: string) => escenasParaResumen({ archetype: null, title, dato: '', textoCompleto: title }).hecho;
    assert.equal(escena('CNEL suspende el servicio eléctrico en cuatro sectores'), 'apagon');
    assert.equal(escena('Centrosur invierte en electrificación rural'), 'foco');
  });

  it('el papel se abre cuando la voz dice la esquina, aunque sea en la primera frase', () => {
    const palabras = '¿Subirías con un chofer ebrio? La EMOV detuvo a uno en Simón Bolívar y Hermano Miguel, durante un control. Marcó cuatro veces el límite de alcohol permitido. ¿Te parece bien?'.split(' ').map((word, i) => ({ word, start: i * 0.42, end: i * 0.42 + 0.4 }));
    const mapa = { lat: 0, lon: 0, nombre: 'Simón Bolívar y Hermano Miguel', exacto: true, principales: [], calles: [] };
    const planos = planearReelDibujado({ title: 'Conductor detenido ebrio en Cuenca', keyPoints: ['Marcó cuatro veces el límite de alcohol permitido'], lugar: 'Cuenca', guion: palabras.map((p) => p.word).join(' '), duracion: palabras.length * 0.42, palabras, foto: { path: '', credito: '', lugar: mapa.nombre, mapa } });
    const i = planos.findIndex((p) => p.escena === 'papel');
    const empieza = planos.slice(0, i).reduce((a, p) => a + p.durationSec, 0);
    const dicho = palabras.find((p) => p.word === 'Simón')!.start;
    assert.ok(i > 0 && empieza - dicho > -0.6 && empieza - dicho < 1.5, `abre en ${empieza} y se dice en ${dicho}`);
    assert.ok(planos[i]!.durationSec >= 3);
    assert.ok(Math.abs(planos.reduce((a, p) => a + p.durationSec, 0) - palabras.length * 0.42) < 0.05, 'no se pierde ni se inventa tiempo');
  });

  it('un día de la semana que no corresponde a la fecha se quita', () => {
    const hoy = new Date('2026-12-26T00:30:00Z');
    assert.equal(quitarDiaEquivocado('este jueves 25 de diciembre de 2026', hoy), 'este 25 de diciembre de 2026');
    assert.equal(quitarDiaEquivocado('el jueves, 15 de diciembre', hoy), 'el 15 de diciembre');
    for (const bien of ['este viernes 25 de diciembre de 2026', 'el sábado 2 de enero', 'el miércoles 23 de diciembre', '31 de febrero']) assert.equal(quitarDiaEquivocado(bien, hoy), bien);
  });

  it('la cifra dice qué cuenta, y calla si no se lee claro', () => {
    assert.equal(unidadDe('Atiende a 19.000 familias', '19.000'), 'FAMILIAS');
    assert.equal(unidadDe('Subió 12% en un año', '12%'), '');
    assert.equal(unidadDe('El caso 45 de la lista', '45'), '');
  });

  it('un "no se logró" ni un delito se celebran', () => {
    for (const f of ['No se logró acreditar la autoría', 'Lograron vender la droga en dos barrios']) assert.doesNotMatch(genteParaFrase(f), /:celebra:/);
    assert.match(genteParaFrase('El equipo logró el ascenso'), /:celebra:/);
  });

  it('sin nada que mostrar en la frase, sirve el asunto del titular, una sola vez', () => {
    const nota = 'Venta de sombreros crece en Cuenca. La medida rige desde hoy';
    const uno = genteParaFrase('La medida rige desde hoy', [], nota);
    assert.match(uno, /:muestra:.*:sombrero$/);
    assert.doesNotMatch(genteParaFrase('La medida rige desde hoy', [uno], nota), /sombrero/);
  });
});
