import assert from 'node:assert/strict';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import sharp from 'sharp';
import { dibujarEscenaTinta } from '../media/escenaTinta.js';
import { BANCO_PROPIO, elegirFotosDeContexto, temaDeLaFrase } from '../media/fotosDeContexto.js';
import { planearReelDibujado } from '../media/reelDibujado.js';

const WEB = resolve(import.meta.dirname, '../../../../apps/web/public');
const carpeta = () => mkdtempSync(join(tmpdir(), 'contexto-'));
const base = (extra: object) => ({ frases: [], title: 'x', slug: 's', webPublicDir: WEB, workDir: carpeta(), ...extra });

describe('Cada frase saca su propia foto', () => {
  const original = globalThis.fetch;
  const claves = { p: process.env.PEXELS_API_KEY, x: process.env.PIXABAY_API_KEY };
  afterEach(() => {
    globalThis.fetch = original;
    for (const [k, v] of [['PEXELS_API_KEY', claves.p], ['PIXABAY_API_KEY', claves.x]] as const) v === undefined ? delete process.env[k] : (process.env[k] = v);
  });

  it('las fotos del banco propio existen', () => {
    for (const b of BANCO_PROPIO) for (const a of b.archivos) assert.ok(existsSync(resolve(WEB, 'images/cuenca-bank', a)), a);
  });

  it('habla del parque y sale el parque; habla del tranvía y sale el tranvía', async () => {
    const frases = ['Parque Calderón, 9 de Octubre y Feria Libre tuvieron la mayor demanda.', 'El intervalo bajó a seis minutos por la tarde.'];
    const r = await elegirFotosDeContexto(base({ frases, title: 'El Tranvía de Cuenca supera los 50 mil pasajeros' }));
    assert.deepEqual(r.map((x) => [x.frase, x.foto.lugar]), [[frases[0], 'Parque Calderón'], [frases[1], 'Tranvía de Cuenca']]);
    const planos = planearReelDibujado({
      title: 'El Tranvía de Cuenca supera los 50 mil pasajeros', keyPoints: ['Más de 50.000 pasajeros viajaron entre viernes y domingo'], lugar: 'Cuenca',
      guion: `¿Cuánta gente subió al tranvía? Más de 50.000 pasajeros viajaron el fin de semana. ${frases.join(' ')} ¿Tú usas el tranvía?`, duracion: 18, contexto: r,
    });
    assert.deepEqual(planos.filter((p) => p.escena === 'papel').map((p) => p.texto), ['Parque Calderón', 'Tranvía de Cuenca']);
  });

  it('las palabras parecidas no confunden', () => {
    assert.equal(temaDeLaFrase('Un jurado eligió las tarjetas ganadoras'), null);
    assert.equal(temaDeLaFrase('Entregan cajas a las familias'), null);
    assert.equal(temaDeLaFrase('Estudia medicina en la universidad')?.clave === 'Medicamentos', false);
    assert.equal(temaDeLaFrase('Los ganaderos piden más vigilancia')?.clave, 'Ganado');
  });

  it('una foto de archivo general solo sale si el revisor dice que sí, y va rotulada como referencial', async () => {
    process.env.PEXELS_API_KEY = 'x';
    delete process.env.PIXABAY_API_KEY;
    const jpg = await sharp({ create: { width: 1200, height: 750, channels: 3, background: '#888' } }).jpeg().toBuffer();
    globalThis.fetch = (async (u: string | URL) =>
      String(u).includes('api.pexels.com')
        ? new Response(JSON.stringify({ photos: [{ id: 1, src: { large: 'https://images.pexels.com/1.jpg' }, photographer: 'Ana' }] }))
        : new Response(new Uint8Array(jpg), { headers: { 'content-type': 'image/jpeg' } })) as typeof fetch;
    const pide = (texto: string | null) =>
      elegirFotosDeContexto(base({ frases: ['La gasolina sube desde enero en todo el país.'], title: 'Sube la gasolina', revisores: [async () => (texto === null ? null : { text: texto })] }));
    const si = await pide('SI');
    assert.equal(si[0]?.foto.etiqueta, 'IMAGEN REFERENCIAL');
    assert.match(si[0]!.foto.credito, /Ana/);
    assert.equal((await pide('NO: letrero de otro país')).length, 0);
    assert.equal((await pide(null)).length, 0);
  });

  it('nadie tiene ojos: ni en la ventanilla ni el monigote', () => {
    for (const escena of ['fila', 'ano-viejo', 'aula', 'venta', 'si-o-no'] as const) {
      const svg = dibujarEscenaTinta({ escena, t: 2.2, duracion: 4, textoHasta: 470 });
      assert.doesNotMatch(svg, /<circle[^>]*r="(?:3\.5|4|5|6|7)"[^>]*fill="#231D19"/, escena);
    }
  });
});
