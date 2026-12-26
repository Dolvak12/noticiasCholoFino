import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import sharp from 'sharp';
import { institucionDe, laAprueba, preguntaDeRevision } from '../media/fotoDelHecho.js';
import { callesDelMapa, centroDelCruce, consultaDelCruce, hablaDeOtroPais, leerLugar, metros, mismaCalle, type LugarUbicado } from '../media/lugarDelHecho.js';
import { prepararMapaDeTinta } from '../media/mapaDeTinta.js';
import { enUnaLinea, planearReelDibujado } from '../media/reelDibujado.js';
import { loadFonts } from '../media/videoGenerator.js';

const real = JSON.parse(readFileSync(new URL('./fixtures/americas-ascazubi.json', import.meta.url), 'utf-8')) as { cruce: Array<{ lat: number; lon: number }>; alrededor: Parameters<typeof callesDelMapa>[0] };
const centro = centroDelCruce(real.cruce)!;
const lugar: LugarUbicado = { ...centro, nombre: 'Av. de las Américas y Francisco Ascázubi', exacto: true, principales: ['Av. De Las Américas', 'Francisco Ascázubi'], calles: callesDelMapa(real.alrededor, centro.lat, centro.lon) };
const dato = (label: string, value: string) => leerLugar({ title: 'Nota de prueba', factBox: [{ label, value }] });

describe('Lugar exacto del hecho', () => {
  it('lee la esquina y el tramo que dice la nota', () => {
    assert.deepEqual(dato('Zona exacta', 'Av. De Las Américas y Francisco Ascázubi, Cuenca'), { tipo: 'cruce', calles: ['Av. De Las Américas', 'Francisco Ascázubi'], canton: 'cuenca' });
    assert.deepEqual(dato('Zona exacta', 'Paseo Tres de Noviembre, entre Los Cedros y Nogales'), { tipo: 'tramo', calles: ['Paseo Tres de Noviembre', 'Los Cedros', 'Nogales'], canton: 'cuenca' });
    assert.equal(dato('Ubicación', 'Calle Azuay y Benigno Malo, Azogues, Cañar')?.canton, 'azogues');
  });

  it('dónde capturaron a alguien no es dónde pasó, y una zona no es una esquina', () => {
    assert.equal(dato('Lugar de captura', 'Gabriel García Moreno y Juan José Flores'), null);
    for (const v of ['Cuenca y Azuay', 'Cuenca, Gualaceo y Paute (Azuay)', 'Centro Histórico de Cuenca', 'Cuenca, Azuay']) assert.equal(dato('Zona exacta', v), null, v);
    assert.equal(leerLugar({ title: 'María Pérez y Juan Torres ganan el concurso' }), null);
  });

  it('una noticia de otro país no se ubica en una calle de Cuenca con ese nombre', () => {
    assert.equal(hablaDeOtroPais('Homicidios del 24 de diciembre bajaron 22% en Colombia según la Policía Nacional'), true);
    assert.equal(hablaDeOtroPais('Detenido en Paraná tras intentar vender un arma de fuego por WhatsApp'), true);
    assert.equal(hablaDeOtroPais('Ecuador y Colombia firman acuerdo en Quito'), false);
    assert.equal(hablaDeOtroPais('Choque en la avenida México de Cuenca'), false);
    assert.equal(hablaDeOtroPais('Conductor detenido en la avenida De las Américas'), false);
  });

  it('el punto sale del cruce real y no del centro del barrio', () => {
    const [x, y] = metros(-2.8955, -79.0185, centro.lat, centro.lon);
    // El mapa anterior marcaba esta nota a unos tres kilómetros de la esquina.
    assert.ok(Math.hypot(x, y) > 2500);
    assert.equal(centroDelCruce([]), null);
    assert.equal(centroDelCruce([{ lat: -2.9, lon: -79 }, { lat: -2.92, lon: -79.02 }]), null, 'dos cruces lejanos: no se adivina');
  });

  it('busca sin depender de tildes ni de números en letras', () => {
    assert.ok(mismaCalle('Paseo Tres de Noviembre', 'Paseo 3 de Noviembre'));
    assert.ok(mismaCalle('Av. De Las Américas', 'Avenida de las Américas'));
    assert.ok(mismaCalle('Gabriel García Moreno', 'García Moreno'));
    assert.ok(!mismaCalle('Francisco Ascázubi', 'Nicolás de Rocha'));
    assert.ok(!/["\\]\s*\)/.test(consultaDelCruce(['A"];out;', 'B'], '0,0,1,1').match(/"name"~"([^"]*)"/)![1]!));
  });

  it('el mapa se acerca, marca la esquina y no se sale de su recuadro', async () => {
    const pintar = await prepararMapaDeTinta(lugar, 434, 269, loadFonts());
    const [barrio, esquina] = [pintar(0), pintar(1)];
    assert.equal(barrio.length, 434 * 269 * 3);
    const rojos = (b: Uint8Array) => { let n = 0; for (let i = 0; i < b.length; i += 3) if (b[i]! > 160 && b[i + 1]! < 100 && b[i + 2]! < 70) n++; return n; };
    assert.equal(rojos(barrio), 0);
    assert.ok(rojos(esquina) > 500);
    assert.equal(rojos((await prepararMapaDeTinta({ ...lugar, general: true, principales: [] }, 434, 269, loadFonts()))(1)), 0, 'la vista general no marca un punto');
  });

  it('el papel se abre cuando la voz nombra el lugar', () => {
    const planos = planearReelDibujado({
      title: 'Conductor de transporte mixto fue detenido ebrio en Cuenca', keyPoints: ['El conductor marcó 0,42 g/L de alcohol en un control'], lugar: 'Cuenca', duracion: 20,
      guion: '¿Subirías a una camioneta si el chofer está ebrio? La EMOV detuvo a un chofer este viernes. Lo pararon en la avenida De las Américas y Francisco Ascázubi. Marcó 0,42 gramos de alcohol, cuatro veces el límite. ¿Te parece suficiente?',
      foto: { path: '', credito: 'Mapa: © OpenStreetMap', lugar: lugar.nombre, etiqueta: 'LUGAR DEL HECHO', mapa: lugar },
    });
    const i = planos.findIndex((p) => p.escena === 'papel');
    assert.equal(i, 2);
    assert.ok(planos[i]!.texto.length <= 34 && /Ascázubi$/.test(planos[i]!.texto));
  });

  it('el nombre del lugar no queda cortado a media palabra', () => {
    assert.equal(enUnaLinea('Av. de las Américas y Francisco Ascázubi'), 'Av. de las Américas y F. Ascázubi');
    assert.equal(enUnaLinea('Paseo Tres de Noviembre, entre Los Cedros y Nogales'), 'Paseo Tres de Noviembre');
    assert.ok(enUnaLinea('Universidad Nacional de Loja sede principal de la ciudad').length <= 34);
  });
});

describe('Foto del hecho', () => {
  it('solo de instituciones de la lista', () => {
    assert.equal(institucionDe('https://www.ecu911.gob.ec/wp-content/uploads/a.jpg'), 'ECU 911');
    for (const u of ['https://elmercurio.com.ec/a.jpg', 'https://ecu911.gob.ec.sitio.com/a.jpg', 'http://www.ecu911.gob.ec/a.jpg', 'no es una url']) assert.equal(institucionDe(u), '', u);
  });

  it('sin un SI claro no sale, y un NO no se vuelve a preguntar', async () => {
    const img = await sharp({ create: { width: 900, height: 600, channels: 3, background: '#888' } }).jpeg().toBuffer();
    const dice = (t: string | null) => async () => (t === null ? null : { text: t });
    let segunda = 0;
    assert.equal(await laAprueba(img, 't', [dice('SI')]), true);
    assert.equal(await laAprueba(img, 't', [dice('NO: se ve la cara'), async () => { segunda++; return { text: 'SI' }; }]), false);
    assert.equal(segunda, 0);
    assert.equal(await laAprueba(img, 't', [dice(null), dice('quizás')]), false);
    assert.equal(await laAprueba(img, 't', []), false);
    assert.equal(await laAprueba(img, 't', [async () => { throw new Error('caído'); }]), false);
    assert.match(preguntaDeRevision('t'), /herida, fallecida, detenida/);
  });
});
