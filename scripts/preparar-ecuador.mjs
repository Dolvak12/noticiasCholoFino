#!/usr/bin/env node
/**
 * Prepara el contorno del Ecuador continental con sus provincias (apps/pipeline/assets/mapa/ecuador.json).
 * A mano, igual que preparar-mapa.mjs. Hacen falta dos provincias que juntas cubran el norte y el sur de la línea ecuatorial:
 *
 *   node scripts/preparar-ecuador.mjs azuay.pmtiles esmeraldas.pmtiles
 *
 * Datos de OpenStreetMap: © colaboradores de OpenStreetMap, licencia ODbL.
 */
import { open } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PMTiles } from 'pmtiles';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';

const SALE = resolve(dirname(fileURLToPath(import.meta.url)), '../apps/pipeline/assets/mapa/ecuador.json');
const Z = 6;
const n = 2 ** Z;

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

/** Quita los puntos que no cambian la forma. */
function simple(p, tol) {
  if (p.length < 3) return p;
  let [peor, i] = [0, 0];
  const [a, b] = [p[0], p[p.length - 1]];
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  for (let k = 1; k < p.length - 1; k++) {
    const t = Math.max(0, Math.min(1, ((p[k][0] - a[0]) * dx + (p[k][1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    const d = Math.hypot(p[k][0] - a[0] - dx * t, p[k][1] - a[1] - dy * t);
    if (d > peor) [peor, i] = [d, k];
  }
  return peor <= tol ? [a, b] : [...simple(p.slice(0, i + 1), tol).slice(0, -1), ...simple(p.slice(i), tol)];
}

/** Al recortar en el borde quedan idas y vueltas sin ancho que se verían como un pelo sobre el mar. */
function sinPelos(p) {
  const q = p.filter((a, i) => i === 0 || a[0] !== p[i - 1][0] || a[1] !== p[i - 1][1]);
  for (let i = 1; i < q.length - 1; ) {
    const [u, v] = [[q[i - 1][0] - q[i][0], q[i - 1][1] - q[i][1]], [q[i + 1][0] - q[i][0], q[i + 1][1] - q[i][1]]];
    if (Math.abs(u[0] * v[1] - u[1] * v[0]) < 1e-9 && u[0] * v[0] + u[1] * v[1] >= 0) { q.splice(i, 1); i = Math.max(1, i - 1); } else i++;
  }
  return q;
}

const [sur, norte] = process.argv.slice(2);
const sale = { fuente: '© colaboradores de OpenStreetMap, ODbL', tierra: [], provincias: [], paises: [] };
for (const [ruta, y] of [[sur, 32], [norte, 31]]) for (const x of [17, 18]) {
  const p = new PMTiles(new Archivo(resolve(ruta)));
  const t = await p.getZxy(Z, x, y);
  if (!t) throw new Error(`falta el cuadro ${Z}/${x}/${y} en ${ruta}`);
  const capas = new VectorTile(new PbfReader(new Uint8Array(t.data))).layers;
  const geo = (q) => {
    const [gx, gy] = [Math.max(0, Math.min(4096, q.x)), Math.max(0, Math.min(4096, q.y))];
    return [Number((((x + gx / 4096) / n) * 360 - 180).toFixed(4)), Number(((Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + gy / 4096)) / n))) * 180) / Math.PI).toFixed(4))];
  };
  const fuera = (g) => g.every(([lo, la]) => lo < -82.5 || lo > -74 || la > 2.6 || la < -5.6);
  for (const [capa, tipo] of [['earth', 3], ['boundaries', 2]]) for (let i = 0; capas[capa] && i < capas[capa].length; i++) {
    const f = capas[capa].feature(i);
    if (f.type !== tipo) continue;
    // El corte entre cuadros no es un límite: se quitan los pedazos que corren pegados al borde.
    const enBorde = (q, w) => (q.x <= 0 && w.x <= 0) || (q.x >= 4096 && w.x >= 4096) || (q.y <= 0 && w.y <= 0) || (q.y >= 4096 && w.y >= 4096);
    const partes = tipo === 3 ? f.loadGeometry() : f.loadGeometry().flatMap((g) => {
      const sale = [[g[0]]];
      for (let k = 1; k < g.length; k++) if (enBorde(g[k - 1], g[k])) sale.push([g[k]]); else sale[sale.length - 1].push(g[k]);
      return sale.filter((q) => q.length > 1);
    });
    for (const g of partes) {
      const linea = simple(tipo === 3 ? sinPelos(g.map(geo)) : g.map(geo), 0.006);
      if (linea.length < (tipo === 3 ? 4 : 2) || fuera(linea)) continue;
      (capa === 'earth' ? sale.tierra : f.properties.kind === 'country' ? sale.paises : f.properties.kind === 'region' ? sale.provincias : []).push(linea.flat());
    }
  }
}
writeFileSync(SALE, JSON.stringify(sale));
console.log(sale.tierra.length, 'trozos de tierra,', sale.provincias.length, 'límites de provincia,', sale.paises.length, 'de país,', JSON.stringify(sale).length, 'bytes');
