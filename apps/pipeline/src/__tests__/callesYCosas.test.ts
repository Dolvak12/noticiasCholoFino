import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { actoDe } from '../editorial/quienActua.js';
import { callesDeCasa, compactar, cuartos, guardarCallesDeCuenca, type ViaDelMapa } from '../media/callesDeCasa.js';
import { cosaDe, NOMBRES_DE_COSAS } from '../media/cosas.js';
import { dibujarEscenaTinta, escenasParaResumen, unidadDe } from '../media/escenaTinta.js';
import { genteParaFrase } from '../media/gente.js';
import { classifyIncidentDiagramArchetype } from '../media/incidentDiagramGenerator.js';
import { arboles } from '../media/mapaDeTinta.js';
import { acercamientos, callesDelMapa, contornos, enMetros, esquinaDe, mismaCalle, sitiosConocidos } from '../media/lugarDelHecho.js';

const real = JSON.parse(readFileSync(new URL('./fixtures/americas-ascazubi.json', import.meta.url), 'utf-8')) as { alrededor: ViaDelMapa[]; manzana: ViaDelMapa[] };
const ESQUINA = { lat: -2.91496, lon: -79.03778 };

describe('Calles de Cuenca guardadas en casa', () => {
  it('halla la esquina sin internet, aunque la nota escriba la calle de otra forma', () => {
    const calles = enMetros(compactar(real.alrededor), ESQUINA.lat, ESQUINA.lon);
    for (const otra of ['Francisco Ascázubi', 'Francisco Ascásubi']) {
      const p = esquinaDe(calles, 'Av. De Las Américas', otra, ESQUINA.lat, ESQUINA.lon)!;
      assert.ok(Math.hypot(p.lat - ESQUINA.lat, p.lon - ESQUINA.lon) < 0.0004, otra);
    }
    assert.equal(esquinaDe(calles, 'Av. De Las Américas', 'Gran Colombia', ESQUINA.lat, ESQUINA.lon), null);
  });

  it('las calles que casi se tocan valen; las que van lejos, no', () => {
    const via = (nombre: string, pts: Array<[number, number]>) => ({ nombre, clase: 2 as const, pts });
    assert.ok(acercamientos([via('a', [[-100, 0], [-20, 0]])], [via('b', [[0, -100], [0, 100]])]).length > 0);
    assert.equal(acercamientos([via('a', [[-300, 0], [-90, 0]])], [via('b', [[0, -100], [0, 100]])]).length, 0);
  });

  it('reconoce el nombre como suena, por palabras enteras', () => {
    for (const [a, b] of [['Yanahurco', 'Avenida Yana Urco'], ['Huaynacápac', 'Avenida Huayna-Cápac'], ['Ordóñez Lasso', 'Avenida Ordoñez Lazo'], ['Turuhuayco', 'Avenida Turuhuaico'], ['Lamar', 'Mariscal Lamar']]) assert.ok(mismaCalle(a!, b!), a);
    for (const [a, b] of [['Lamar', 'La Marcela'], ['Loja', 'Alejandro'], ['Los Andes', 'Francisco Ascázubi']]) assert.ok(!mismaCalle(a!, b!), a);
  });

  it('se baja por cuartos: si uno falla se reintenta, y solo sirve completa', async () => {
    const raiz = mkdtempSync(join(tmpdir(), 'calles-'));
    const vias = Array.from({ length: 80 }, (_, i): ViaDelMapa => ({ type: 'way', id: i + 1, tags: { highway: 'residential', name: `Calle ${i}` }, geometry: [{ lat: -2.9, lon: -79 }, { lat: -2.901, lon: -79 }] }));
    let pedidos = 0;
    assert.equal(await guardarCallesDeCuenca(raiz, 'x', async () => (++pedidos === 2 ? null : vias)), 1, 'con los servidores llenos no insiste');
    assert.equal(callesDeCasa(raiz), null);
    assert.equal(await guardarCallesDeCuenca(raiz, 'x', async () => { pedidos++; return vias; }), 4);
    assert.equal(pedidos, 5, 'lo ya bajado no se vuelve a pedir');
    assert.equal(callesDeCasa(raiz)!.length, 80, 'una calle que pasa por dos cuartos cuenta una vez');
    // Vieja y sin servidor: se queda la que había.
    const viejo = new Date(Date.now() - 200 * 86_400_000);
    for (let i = 0; i < 4; i++) utimesSync(join(raiz, `apps/pipeline/out/cache/calles/cuenca-${i}.json`), viejo, viejo);
    assert.equal(await guardarCallesDeCuenca(raiz, 'x', async () => []), 4);
    assert.equal(callesDeCasa(raiz)!.length, 80);
    assert.equal(new Set(cuartos('x')).size, 4);
    rmSync(raiz, { recursive: true });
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
