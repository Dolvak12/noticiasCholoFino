#!/usr/bin/env node
/**
 * Prepara el mapa propio de Azuay y Cañar que usa el motor (apps/pipeline/assets/mapa/azuay-canar.mapa).
 * No corre en el servidor: se usa a mano cuando se quiera renovar el mapa.
 *
 *   npm i --no-save pmtiles @mapbox/vector-tile pbf
 *   node scripts/preparar-mapa.mjs azuay.pmtiles canar.pmtiles
 *
 * Los .pmtiles por provincia (esquema de Protomaps, zoom 15) salen de https://github.com/tupakmalku/insituo-mapas/releases
 * y llevan datos de OpenStreetMap: © colaboradores de OpenStreetMap, licencia ODbL.
 */
import { open } from 'node:fs/promises';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { PMTiles } from 'pmtiles';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';

const SALE = resolve(dirname(fileURLToPath(import.meta.url)), '../apps/pipeline/assets/mapa/azuay-canar.mapa');
const Z = 15;
/** Cada celda junta 4 x 4 cuadros: unos 5 km de lado. */
const POR_CELDA = 4;
/** Un cuadro mide 4096 unidades; se guardan de cuatro en cuatro, algo más de un metro. */
const LADO = 1024;

class Archivo {
  constructor(ruta) { this.ruta = ruta; }
  getKey() { return this.ruta; }
  async getBytes(desde, largo) {
    this.f ??= await open(this.ruta);
    const b = Buffer.alloc(largo);
    await this.f.read(b, 0, largo, desde);
    return { data: b.buffer.slice(b.byteOffset, b.byteOffset + largo) };
  }
}

const n = 2 ** Z;
const cuadroX = (lon) => Math.floor(((lon + 180) / 360) * n);
const cuadroY = (lat) => Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n);

const claseDe = (q) => {
  const d = String(q.kind_detail ?? '');
  if (/^(motorway|trunk|primary)(_link)?$/.test(d)) return 3;
  if (/^(secondary|tertiary)(_link)?$/.test(d)) return 2;
  if (/^(residential|unclassified|living_street|pedestrian)$/.test(d)) return 1;
  // Caminos, gradas y pasajes: solo si tienen nombre, que es cuando una nota los puede citar.
  return q.name && /^(service|track|path|steps|footway)$/.test(d) ? 1 : null;
};
/** Sitios públicos. Negocios no: su nombre no debe quedar junto a un suceso. */
const SITIOS = /^(school|university|college|hospital|police|fire_station|bus_station|townhall|marketplace|place_of_worship|library|theatre|museum|stadium|park|community_centre|cemetery|monument|tram_stop|peak|courthouse|heritage|planetarium|archaeological_site|prison|track|sports_centre|recreation_ground|attraction|viewpoint|aerodrome|pedestrian|mall|bridge|administrative|nature_reserve|garden|arts_centre)$/;

/** Recorta una línea al cuadro, para que lo repetido entre cuadros vecinos no se guarde dos veces. */
function recortar(linea) {
  const sale = [];
  let tramo = [];
  for (let i = 0; i < linea.length - 1; i++) {
    const [a, b] = [linea[i], linea[i + 1]];
    let [t0, t1] = [0, 1];
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    let fuera = false;
    for (const [p, q] of [[-dx, a.x], [dx, 4096 - a.x], [-dy, a.y], [dy, 4096 - a.y]]) {
      if (p === 0) { if (q < 0) fuera = true; continue; }
      const r = q / p;
      if (p < 0) t0 = Math.max(t0, r); else t1 = Math.min(t1, r);
    }
    if (fuera || t0 > t1) { if (tramo.length > 1) sale.push(tramo); tramo = []; continue; }
    const punto = (t) => ({ x: a.x + dx * t, y: a.y + dy * t });
    if (tramo.length === 0) tramo.push(punto(t0));
    tramo.push(punto(t1));
    if (t1 < 1) { sale.push(tramo); tramo = []; }
  }
  if (tramo.length > 1) sale.push(tramo);
  return sale;
}
const area = (r) => r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p.x * q.y - q.x * p.y; }, 0) / 2;

const celdas = new Map();
const celdaDe = (x, y) => {
  const clave = `${Math.floor(x / POR_CELDA)}/${Math.floor(y / POR_CELDA)}`;
  if (!celdas.has(clave)) celdas.set(clave, { calles: new Map(), casas: [], parques: [], sitios: new Map() });
  return celdas.get(clave);
};

const vistos = new Set();
for (const ruta of process.argv.slice(2)) {
  const p = new PMTiles(new Archivo(resolve(ruta)));
  const h = await p.getHeader();
  for (let x = cuadroX(h.minLon); x <= cuadroX(h.maxLon); x++) for (let y = cuadroY(h.maxLat); y <= cuadroY(h.minLat); y++) {
    // Las dos provincias comparten cuadros en el límite.
    if (vistos.has(`${x}/${y}`)) continue;
    const t = await p.getZxy(Z, x, y);
    if (!t) continue;
    vistos.add(`${x}/${y}`);
    const capas = new VectorTile(new PbfReader(new Uint8Array(t.data))).layers;
    const c = celdaDe(x, y);
    const [ox, oy] = [(x % POR_CELDA) * LADO, (y % POR_CELDA) * LADO];
    /** Primer punto entero y luego diferencias: comprime mucho mejor. */
    const guardar = (pts) => {
      const sale = [];
      let [px, py] = [0, 0];
      for (const q of pts) {
        const [ix, iy] = [ox + Math.round(q.x / 4), oy + Math.round(q.y / 4)];
        if (sale.length && ix === px && iy === py) continue;
        sale.push(ix - px, iy - py);
        [px, py] = [ix, iy];
      }
      return sale;
    };
    const cada = (nombre, fn) => { const l = capas[nombre]; for (let i = 0; l && i < l.length; i++) { const f = l.feature(i); fn(f, f.properties); } };
    const via = (nombre, clase, f) => {
      for (const g of f.loadGeometry()) for (const tramo of recortar(g)) {
        const pts = guardar(tramo);
        if (pts.length < 4) continue;
        const clave = `${clase}|${nombre}`;
        c.calles.set(clave, [...(c.calles.get(clave) ?? []), pts]);
      }
    };
    cada('roads', (f, q) => { const clase = claseDe(q); if (clase !== null && f.type === 2) via(q.name ?? '', clase, f); });
    cada('water', (f, q) => { if (f.type === 2 && /^(river|stream)$/.test(q.kind)) via(q.name ?? '', 0, f); });
    cada('buildings', (f) => {
      if (f.type !== 3) return;
      for (const g of f.loadGeometry()) {
        const s = area(g);
        // Huecos y casetas fuera. La casa que pisa dos cuadros se queda en el que tiene su centro.
        if (s <= 180 || g.length < 4) continue;
        const [mx, my] = [g.reduce((a, q) => a + q.x, 0) / g.length, g.reduce((a, q) => a + q.y, 0) / g.length];
        if (mx < 0 || mx >= 4096 || my < 0 || my >= 4096) continue;
        c.casas.push(guardar(g));
      }
    });
    cada('landuse', (f, q) => {
      if (f.type !== 3 || !/^(park|pitch|garden|playground|recreation_ground)$/.test(q.kind)) return;
      for (const g of f.loadGeometry()) if (area(g) > 400) c.parques.push([g.some((a) => a.x < 0 || a.x > 4096 || a.y < 0 || a.y > 4096) ? 1 : 0, guardar(g)]);
    });
    const sitio = (tipo, nombre, f) => {
      const q = f.loadGeometry()[0]?.[0];
      if (!q || q.x < 0 || q.x >= 4096 || q.y < 0 || q.y >= 4096) return;
      const [ix, iy] = [ox + Math.round(q.x / 4), oy + Math.round(q.y / 4)];
      c.sitios.set(`${nombre}|${Math.round(ix / 80)}|${Math.round(iy / 80)}`, [tipo, nombre, ix, iy]);
    };
    cada('pois', (f, q) => { if (q.name && SITIOS.test(q.kind)) sitio(q.kind, q.name, f); });
    cada('places', (f, q) => { if (q.name && /^(locality|macrohood|neighbourhood)$/.test(q.kind)) sitio('lugar', q.name, f); });
  }
}

const indice = {};
const partes = [];
let desde = 0;
for (const [clave, c] of [...celdas].sort(([a], [b]) => (a < b ? -1 : 1))) {
  const calles = [...c.calles].map(([k, tramos]) => { const i = k.indexOf('|'); return [k.slice(i + 1), Number(k.slice(0, i)), tramos]; });
  if (!calles.length && !c.casas.length && !c.sitios.size) continue;
  const b = gzipSync(JSON.stringify({ calles, casas: c.casas, parques: c.parques, sitios: [...c.sitios.values()] }), { level: 9 });
  indice[clave] = [desde, b.length];
  partes.push(b);
  desde += b.length;
}
const cabeza = Buffer.from(JSON.stringify({ fuente: '© colaboradores de OpenStreetMap, ODbL', z: Z, porCelda: POR_CELDA, lado: LADO, indice }));
const largo = Buffer.alloc(4);
largo.writeUInt32LE(cabeza.length);
mkdirSync(dirname(SALE), { recursive: true });
writeFileSync(SALE, Buffer.concat([largo, cabeza, ...partes]));
console.log(`${partes.length} celdas, ${((desde + cabeza.length) / 1e6).toFixed(2)} MB, la mayor ${Math.max(...partes.map((b) => b.length))} bytes`);
