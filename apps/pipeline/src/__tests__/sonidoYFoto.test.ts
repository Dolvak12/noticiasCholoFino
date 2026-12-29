import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { it } from 'node:test';
import { elegirFotoDelLugar, fotosQueSirven, lugarNombrado, type PaginaCommons } from '../media/fotoDelLugar.js';
import { bajadaPorVoz, componerMusica, crujido, cuerda, dado, HZ, medirSonoridad, mezclarSonido } from '../media/sonido.js';
import { CIERRE_CORTO, cierreDelVideo, enhanceBroadcastVoiceMp3, INVITACION_DENUNCIAS, toTtsSpokenText } from '../media/videoGenerator.js';

it('las cuerdas suenan afinadas', () => {
  for (const f of [98, 196, 440, 784]) {
    const s = cuerda(f, 1, 0.4, dado(5)).subarray(9600);
    const ocho = (HZ / f) * 8;
    let mejor = 0;
    let largo = 0;
    for (let l = Math.floor(ocho * 0.97); l <= ocho * 1.03; l++) {
      let c = 0;
      for (let i = 0; i < 8000; i++) c += s[i]! * s[i + l]!;
      if (c > mejor) [mejor, largo] = [c, l];
    }
    // Menos de cinco centésimas de semitono: nadie lo nota.
    assert.ok(Math.abs(1200 * Math.log2(ocho / largo)) < 5, `${f} Hz desafina`);
  }
});

it('la música dura lo mismo que el video, cambia con cada nota y no se corta de golpe', () => {
  const a = componerMusica({ duracion: 12, tono: 'city', semilla: 1 });
  const b = componerMusica({ duracion: 12, tono: 'city', semilla: 2 });
  assert.equal(a.izq.length, 12 * HZ);
  assert.ok(a.izq.every(Number.isFinite));
  assert.ok(a.izq.some((x, i) => Math.abs(x - b.izq[i]!) > 0.01));
  assert.ok(Math.abs(a.izq[a.izq.length - 1]!) < 0.001);
  assert.equal(crujido(0.5).length, HZ / 2);
});

it('la música baja con la voz y vuelve en las pausas', () => {
  const voz = new Float32Array(4 * HZ);
  for (let i = HZ; i < 2 * HZ; i++) voz[i] = 0.2 * Math.sin(i / 20);
  const g = bajadaPorVoz(voz, voz.length, 0.28);
  assert.ok(g[HZ / 2]! > 0.95);
  assert.ok(g[Math.round(1.5 * HZ)]! < 0.32);
  assert.ok(g[4 * HZ - 1]! > 0.95);
});

it('la mezcla sale en estéreo, a 48 kHz y con la sonoridad de Facebook', () => {
  const dir = mkdtempSync(resolve(tmpdir(), 'sonido-'));
  try {
    const voz = resolve(dir, 'voz.wav');
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', "aevalsrc='0.2*sin(2*PI*180*t)*(0.6+0.4*sin(2*PI*3*t))':s=48000:d=5", '-ac', '1', voz]);
    const sale = resolve(dir, 'audio.wav');
    mezclarSonido({ voz, planos: [{ escena: 'grafiti', texto: '', etiqueta: '', durationSec: 3 }, { escena: 'papel', texto: '', etiqueta: '', durationSec: 3 }], duracion: 6, tono: 'city', semilla: 'x', workDir: dir, sale });
    const { lufs, pico } = medirSonoridad(sale);
    assert.ok(Math.abs(lufs + 14) < 0.8, `quedó en ${lufs}`);
    assert.ok(pico < -1, `pico en ${pico}`);
    const datos = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=sample_rate,channels', '-of', 'csv=p=0', sale], { encoding: 'utf-8' });
    assert.equal(datos.trim(), '48000,2');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it('un suceso no lleva música, y una noticia seria solo cortina al abrir y al cerrar', () => {
  const dir = mkdtempSync(resolve(tmpdir(), 'serio-'));
  try {
    const voz = resolve(dir, 'voz.wav');
    // Un tono corto al centro deja oír qué suena antes y después.
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', "aevalsrc='0.2*sin(2*PI*180*t)*between(t,5,6)':s=48000:d=12", '-ac', '1', voz]);
    const fuerza = (tono: 'city' | 'breaking', desde: number) => {
      const sale = resolve(dir, `${tono}.wav`);
      mezclarSonido({ voz, planos: [{ escena: 'lugar', texto: '', etiqueta: '', durationSec: 9 }], duracion: 12, tono, semilla: 'x', workDir: dir, sale });
      const b = execFileSync('ffmpeg', ['-loglevel', 'error', '-ss', String(desde), '-t', '0.8', '-i', sale, '-ac', '1', '-f', 's16le', '-']);
      let suma = 0;
      for (let i = 0; i + 1 < b.length; i += 2) suma += b.readInt16LE(i) ** 2;
      return Math.sqrt(suma / (b.length / 2));
    };
    for (const t of [0.6, 4, 7.5, 10]) assert.ok(fuerza('breaking', t) < 5, `suena algo en el segundo ${t}`);
    assert.ok(fuerza('city', 0.6) > 200);
    assert.ok(fuerza('city', 7.5) < 5);
    assert.ok(fuerza('city', 10) > 200);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it('la voz queda a -16 LUFS sin aplastarse, en MP3 o sin comprimir', () => {
  const dir = mkdtempSync(resolve(tmpdir(), 'voz-'));
  try {
    const cruda = resolve(dir, 'cruda.wav');
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', "aevalsrc='0.05*sin(2*PI*200*t)*(0.6+0.4*sin(2*PI*2*t))+0.02*sin(2*PI*3100*t)':s=24000:d=4", '-ac', '1', cruda]);
    for (const nombre of ['voz.mp3', 'voz.wav']) {
      const sale = resolve(dir, nombre);
      enhanceBroadcastVoiceMp3(cruda, sale, 'broadcast', { recortar: 'bordes', quitarRuido: true });
      const { lufs } = medirSonoridad(sale);
      assert.ok(Math.abs(lufs + 16) < 0.8, `${nombre} quedó en ${lufs}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it('Denuncias tiene su propia dirección y el cierre sigue siendo cholofino.com', () => {
  assert.match(INVITACION_DENUNCIAS, /cholofino\.com\/denuncias/);
  assert.match(CIERRE_CORTO, /cholofino\.com\.$/);
  assert.equal(toTtsSpokenText('Repórtalo en cholofino.com/denuncias.'), 'Repórtalo en Cholo Fino punto com, barra denuncias.');
});

it('el cierre pide seguir a la página, menos cuando hay muertes', () => {
  assert.match(cierreDelVideo('Matriculación vehicular 2027: habrá una nueva contribución').voz, /^Síguenos\. .*cholofino\.com\.$/);
  assert.equal(cierreDelVideo('Hallan sin vida a un hombre en Cuenca').voz, CIERRE_CORTO);
  // Cada frase guarda su propio audio: con la misma clave saldría la grabación vieja.
  assert.notEqual(cierreDelVideo('Nueva tarifa').clave, cierreDelVideo('Hallan sin vida a un hombre').clave);
});

it('reconoce el lugar nombrado en el titular', () => {
  assert.equal(lugarNombrado('Nuevos grafitis dañan los arcos patrimoniales del Puente Roto en Cuenca'), 'Puente Roto');
  assert.equal(lugarNombrado('Feria navideña en el parque Calderón de Cuenca'), 'Parque Calderón');
  assert.equal(lugarNombrado('Obras en el mercado 10 de Agosto'), 'Mercado 10 de Agosto');
  assert.equal(lugarNombrado('Cuenca prohíbe la pirotecnia en el centro histórico'), '');
  assert.equal(lugarNombrado('El parque de la zona será renovado'), '');
});

// Respuestas reales de Wikimedia Commons del 23 de diciembre de 2026, recortadas a lo que se usa.
const pagina = (titulo: string, w: number, h: number, fecha: string, categorias: string, descripcion: string): PaginaCommons => ({
  title: `File:${titulo}`,
  imageinfo: [{ thumburl: `https://thumb.wikimedia.org/${encodeURIComponent(titulo)}`, mime: titulo.endsWith('.png') ? 'image/png' : 'image/jpeg', width: w, height: h, extmetadata: { Artist: { value: '<a href="x">Ymblanter</a>' }, LicenseShortName: { value: 'CC BY-SA 4.0' }, DateTimeOriginal: { value: fecha }, Categories: { value: categorias }, ImageDescription: { value: descripcion } } }],
});

it('de Wikimedia solo acepta fotos que muestran el lugar y nada más', () => {
  const puente = [
    pagina('Puente Roto Cuenca Ecuador.png', 2459, 2795, '2011-11-03', 'Police of Ecuador|Puente Roto, Cuenca, Ecuador', 'Painture exposition'),
    pagina('OPENING ROTOFEST 2014 -2.jpg', 1830, 1220, '2014-05-22', 'Rotofest', 'Puente Roto - Cuenca - Ecuador'),
    pagina('Cuenca House east of Puente Roto.jpg', 4000, 6000, '20 August 2023', 'Puente Roto, Cuenca, Ecuador', 'House east of Puente Roto'),
    pagina('Cuenca Puente Roto seen from above.jpg', 5832, 3856, '20 August 2023, 23:11:12', 'Puente Roto, Cuenca, Ecuador', 'Puente Roto seen from above, Cuenca, Azuay, Ecuador'),
  ];
  assert.deepEqual(fotosQueSirven(puente, 'Puente Roto').map((f) => f.credito), ['Foto de archivo, 2023: Ymblanter · CC BY-SA 4.0']);
  // El parque aparece sobre todo en fotos de protestas: ninguna sirve para ilustrar otra noticia.
  const parque = [
    pagina('Policias golpean y dispersan a manifestantes en el Parque Calderón de Cuenca, Ecuador.jpg', 4080, 2720, '2025-09-25', 'Police brutality in Ecuador', 'Photographic record of protests in Cuenca'),
    pagina('Parque Calderón Cuenca Ecuador.jpg', 4080, 2720, '2025-09-25', '2025 Ecuadorian protests', 'Cuenca'),
  ];
  assert.deepEqual(fotosQueSirven(parque, 'Parque Calderón'), []);
  // Y nada de la otra Cuenca.
  assert.deepEqual(fotosQueSirven([pagina('Puente Roto Cuenca.jpg', 4000, 2600, '2020', 'Bridges in Cuenca, Spain', 'Cuenca, España')], 'Puente Roto'), []);
});

it('en un suceso no hay foto del lugar: solo el mapa, y si no es preciso, nada', async () => {
  const mapa = { path: resolve('../../apps/web/public/images/news', readdirSync(resolve('../../apps/web/public/images/news')).find((f) => f.endsWith('-map.webp'))!), credito: 'Mapa: © Esri' };
  const workDir = mkdtempSync(resolve(tmpdir(), 'mapa-'));
  const base = { title: 'Asalto a un pasajero del tranvía', suceso: true, webPublicDir: resolve('../../apps/web/public'), workDir };
  assert.equal((await elegirFotoDelLugar({ ...base, mapa, lugarPreciso: true }))?.etiqueta, 'UBICACIÓN APROXIMADA');
  assert.equal(await elegirFotoDelLugar({ ...base, mapa, lugarPreciso: false }), undefined);
  assert.equal(await elegirFotoDelLugar({ ...base, lugarPreciso: true }), undefined);
  // Una vista de la ciudad solo cuando no es un suceso y la nota es de Cuenca.
  assert.equal(await elegirFotoDelLugar({ ...base, lugarPreciso: false, zona: 'Cuenca' }), undefined);
  const cobro = { ...base, title: 'EMAC aclara cobro doble', suceso: false, lugarPreciso: false };
  assert.equal((await elegirFotoDelLugar({ ...cobro, zona: 'Cuenca' }))?.etiqueta, 'FOTO DE ARCHIVO');
  assert.equal(await elegirFotoDelLugar({ ...cobro, zona: 'Azuay' }), undefined);
  rmSync(workDir, { recursive: true, force: true });
});
