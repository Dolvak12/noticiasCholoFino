import { closeSync, existsSync, openSync, readFileSync, readSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import type { CalleDelMapa, LugarUbicado } from './lugarDelHecho.js';

/**
 * El mapa de Azuay y Cañar viaja con el motor: calles, ríos, casas, parques y sitios públicos (OpenStreetMap, ODbL).
 * Ubicar una esquina ya no depende de que un servidor ajeno esté libre. Lo arma scripts/preparar-mapa.mjs.
 *
 * El archivo está partido en celdas de unos 5 km y se abre solo la que hace falta: una esquina no carga toda la provincia.
 */

interface Cabeza { z: number; porCelda: number; lado: number; indice: Record<string, [number, number]> }
interface Celda {
  calles: Array<[string, CalleDelMapa['clase'], number[][]]>;
  casas: number[][];
  parques: Array<[0 | 1, number[]]>;
  sitios: Array<[string, string, number, number]>;
}
export interface SitioDelMapa { tipo: string; nombre: string; lat: number; lon: number }

const METROS = 111_320;
const archivoDe = (repoRoot: string) => resolve(repoRoot, 'apps/pipeline/assets/mapa/azuay-canar.mapa');
let abierta: { ruta: string; cabeza: Cabeza; desde: number } | null = null;

function cabezaDe(repoRoot: string): NonNullable<typeof abierta> | null {
  const ruta = archivoDe(repoRoot);
  if (abierta?.ruta === ruta) return abierta;
  if (!existsSync(ruta)) return null;
  const f = openSync(ruta, 'r');
  try {
    const largo = Buffer.alloc(4);
    readSync(f, largo, 0, 4, 0);
    const texto = Buffer.alloc(largo.readUInt32LE(0));
    readSync(f, texto, 0, texto.length, 4);
    abierta = { ruta, cabeza: JSON.parse(texto.toString('utf-8')) as Cabeza, desde: 4 + texto.length };
    return abierta;
  } catch {
    return null;
  } finally {
    closeSync(f);
  }
}

/** Celdas que tocan un cuadro alrededor de un punto, una por una: nunca hay dos abiertas a la vez. */
function* celdas(repoRoot: string, lat: number, lon: number, radio: number): Generator<{ celda: Celda; aGeo: (x: number, y: number) => [number, number] }> {
  const m = cabezaDe(repoRoot);
  if (!m) return;
  const { z, porCelda, lado, indice } = m.cabeza;
  const n = 2 ** z / porCelda;
  const enX = (l: number) => ((l + 180) / 360) * n;
  const enY = (a: number) => ((1 - Math.asinh(Math.tan((a * Math.PI) / 180)) / Math.PI) / 2) * n;
  const dLat = radio / METROS;
  const dLon = dLat / Math.cos((lat * Math.PI) / 180);
  const f = openSync(m.ruta, 'r');
  try {
    for (let cx = Math.floor(enX(lon - dLon)); cx <= Math.floor(enX(lon + dLon)); cx++) for (let cy = Math.floor(enY(lat + dLat)); cy <= Math.floor(enY(lat - dLat)); cy++) {
      const sitio = indice[`${cx}/${cy}`];
      if (!sitio) continue;
      const b = Buffer.alloc(sitio[1]);
      readSync(f, b, 0, b.length, m.desde + sitio[0]);
      const total = porCelda * lado;
      yield {
        celda: JSON.parse(gunzipSync(b).toString('utf-8')) as Celda,
        aGeo: (x, y) => [(Math.atan(Math.sinh(Math.PI * (1 - (2 * (cy + y / total)) / n))) * 180) / Math.PI, ((cx + x / total) / n) * 360 - 180],
      };
    }
  } finally {
    closeSync(f);
  }
}

/** Puntos guardados como diferencias, en metros desde el origen. */
function puntos(d: readonly number[], aGeo: (x: number, y: number) => [number, number], lat: number, lon: number): Array<[number, number]> {
  const coseno = Math.cos((lat * Math.PI) / 180);
  const sale: Array<[number, number]> = [];
  let [x, y] = [0, 0];
  for (let i = 0; i < d.length; i += 2) {
    x += d[i]!;
    y += d[i + 1]!;
    const [la, lo] = aGeo(x, y);
    sale.push([(lo - lon) * METROS * coseno, (lat - la) * METROS]);
  }
  return sale;
}

const cerca = (pts: ReadonlyArray<readonly [number, number]>, radio: number): boolean =>
  // También cuenta la avenida recta que cruza el círculo sin dejar un vértice dentro.
  pts.some(([x, y], i) => {
    if (Math.hypot(x, y) <= radio) return true;
    const q = pts[i + 1];
    if (!q) return false;
    const [dx, dy] = [q[0] - x, q[1] - y];
    const t = Math.max(0, Math.min(1, -(x * dx + y * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(x + dx * t, y + dy * t) <= radio;
  });

export const hayMapaPropio = (repoRoot: string, lat: number, lon: number): boolean => {
  for (const _ of celdas(repoRoot, lat, lon, 10)) return true;
  return false;
};

/** Calles y ríos alrededor de un punto. `sirve` escoge por nombre y clase antes de convertir: ahorra trabajo en toda la ciudad. */
export function callesCerca(repoRoot: string, lat: number, lon: number, radio: number, sirve: (nombre: string, clase: CalleDelMapa['clase']) => boolean = () => true): CalleDelMapa[] {
  const sale: CalleDelMapa[] = [];
  for (const { celda, aGeo } of celdas(repoRoot, lat, lon, radio)) for (const [nombre, clase, tramos] of celda.calles) {
    if (!sirve(nombre, clase)) continue;
    for (const d of tramos) {
      const pts = puntos(d, aGeo, lat, lon);
      if (cerca(pts, radio)) sale.push({ nombre, clase, pts });
    }
  }
  return sale;
}

/** Tipos que se pueden rotular junto a un hecho. Una escuela o un barrio sirven para buscar, no para señalarlos. */
const ROTULABLE = /^(park|place_of_worship|hospital|police|fire_station|bus_station|townhall|marketplace|library|theatre|museum|stadium|cemetery|monument|tram_stop|courthouse|university)$/;

/** "Tranvía - Nº 2 - El Salado" es la parada El Salado; "ESTADIO_MOLLETURO", el Estadio Molleturo. */
export function presentable(nombre: string): string {
  const n = nombre.replace(/_/g, ' ').replace(/^Tranv[ií]a\s*-\s*N[º°o]?\s*\d+\s*-\s*/i, 'Parada ').replace(/["“”]/g, '').replace(/\s+/g, ' ').trim();
  return n === n.toUpperCase() ? n.toLowerCase().replace(/(^|\s)(?!(?:de|del|la|las|los|el|y)\s)\p{L}/gu, (c) => c.toUpperCase()) : n;
}

export function manzanaCerca(repoRoot: string, lat: number, lon: number, radio: number): Required<Pick<LugarUbicado, 'manzana' | 'sitios'>> {
  const manzana: NonNullable<LugarUbicado['manzana']> = [];
  const sitios: Array<{ nombre: string; x: number; y: number }> = [];
  for (const { celda, aGeo } of celdas(repoRoot, lat, lon, radio)) {
    for (const [cortado, d] of celda.parques) {
      const pts = puntos(d, aGeo, lat, lon);
      if (cerca(pts, radio)) manzana.push({ parque: true, pts, ...(cortado ? { cortado: true } : {}) });
    }
    for (const d of celda.casas) {
      const pts = puntos(d, aGeo, lat, lon);
      if (cerca(pts, radio)) manzana.push({ parque: false, pts });
    }
    for (const [tipo, crudo, x, y] of celda.sitios) {
      const [p] = puntos([x, y], aGeo, lat, lon);
      const nombre = presentable(crudo);
      if (sitios.some((s) => s.nombre === nombre)) continue;
      if (ROTULABLE.test(tipo) && nombre.length >= 4 && nombre.length <= 34 && Math.hypot(...p!) <= radio) sitios.push({ nombre, x: p![0], y: p![1] });
    }
  }
  return { manzana, sitios: sitios.sort((a, b) => Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y)) };
}

/** Como suena, para que "Huizhil" y "Huishil" sean el mismo barrio. */
const palabras = (s: string): string[] =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter((p) => p && !/^(?:de|del|la|las|los|el|y|en|a|al)$/.test(p))
    .map((p) => p.replace(/h/g, '').replace(/ll/g, 'y').replace(/[zs]+|c(?=[ei])/g, 's').replace(/v/g, 'b').replace(/qu(?=[ei])|c/g, 'k'));
const suena = (lista: string): ReadonlySet<string> => new Set(lista.split(' ').flatMap(palabras));
/** Lo que dice qué es, no cómo se llama. */
const GENERICA = suena('sector parroquia barrio comunidad recinto ciudadela cdla urbanizacion urb zona centro parque plaza mercado iglesia escuela colegio unidad educativa basica educacion hospital regional cementerio estadio cuenca azuay canar');
/** Si la nota dice qué es, el mapa tiene que decirlo también: "Parque X" no es "Mercado X". */
const QUE_ES = suena('parque plaza mercado iglesia escuela colegio unidad hospital cementerio estadio pista puente teatro museo catedral terminal');

/**
 * Busca un sitio o un barrio por su nombre. Tiene que coincidir y ser uno solo:
 * si hay dos lejos entre sí, no se adivina cuál es. Un punto falso es peor que no tener punto.
 */
export function buscarSitio(repoRoot: string, nombre: string, lat: number, lon: number, radio: number, soloPoblados = false): SitioDelMapa | null {
  const pedido = palabras(nombre);
  const propio = pedido.filter((p) => !GENERICA.has(p));
  const queEs = pedido.filter((p) => QUE_ES.has(p));
  if (propio.join('').length < 4) return null;
  const esParroquia = /\bparroquia\b/i.test(nombre);
  const cabeceras: Array<[number, number]> = [];
  const hallados: Array<SitioDelMapa & { igual: boolean; justo: boolean; x: number; y: number }> = [];
  for (const { celda, aGeo } of celdas(repoRoot, lat, lon, radio)) for (const [tipo, n, x, y] of celda.sitios) {
    if (soloPoblados && tipo !== 'lugar' && !(esParroquia && tipo === 'administrative')) continue;
    const suyas = palabras(n);
    const suyo = suyas.filter((p) => !GENERICA.has(p));
    const igual = suyo.join(' ') === propio.join(' ');
    // "Parque Calderón" también puede ser el "Parque Abdón Calderón": cuenta como otro candidato.
    if (!igual && !(queEs.length > 0 && propio.every((p) => suyo.includes(p)))) continue;
    if (queEs.some((p) => !suyas.includes(p))) continue;
    const [la, lo] = aGeo(x, y);
    const [q] = puntos([x, y], aGeo, lat, lon);
    const lejos = Math.hypot(...q!);
    if (igual && tipo === 'administrative') cabeceras.push(q!);
    if (soloPoblados && tipo !== 'lugar') continue;
    // El rótulo de una parroquia rural cae en medio del cerro, no en el pueblo.
    if (lejos <= radio && !(tipo === 'administrative' && lejos > 7000)) hallados.push({ tipo, nombre: n, lat: la, lon: lo, igual, justo: suyas.join(' ') === pedido.join(' '), x: q![0], y: q![1] });
  }
  // La parroquia Santa Ana no es el barrio Santa Ana del centro: el pueblo tiene que estar dentro de su parroquia.
  const suyos = esParroquia && cabeceras.length > 0 ? hallados.filter((h) => cabeceras.some(([x, y]) => Math.hypot(h.x - x, h.y - y) < 6000)) : hallados;
  // Sin decir qué es, se busca primero el barrio o el pueblo.
  const poblados = queEs.length === 0 ? suyos.filter((h) => h.tipo === 'lugar') : [];
  const reales = suyos.filter((h) => h.tipo !== 'administrative');
  const candidatos = poblados.length > 0 ? poblados : reales.length > 0 ? reales : suyos;
  const justos = candidatos.filter((h) => h.justo);
  const lista = justos.length > 0 ? justos : candidatos;
  const uno = lista.find((h) => h.igual) ?? lista[0];
  if (!uno || lista.some((h) => Math.hypot(h.x - uno.x, h.y - uno.y) > 900)) return null;
  return { tipo: uno.tipo, nombre: uno.nombre, lat: uno.lat, lon: uno.lon };
}

/**
 * Una avenida entera, cuando la nota la nombra y no dice en qué parte. Se queda con el trazo continuo más largo;
 * si hay otra calle del mismo nombre casi igual de larga, no se elige ninguna.
 */
export function viaEntera(calles: readonly CalleDelMapa[]): { x: number; y: number; ancho: number; w: number; h: number } | null {
  const grupos: Array<{ pts: Array<[number, number]>; largo: number }> = [];
  for (const c of calles) {
    const largo = c.pts.slice(1).reduce((a, p, i) => a + Math.hypot(p[0] - c.pts[i]![0], p[1] - c.pts[i]![1]), 0);
    const juntos = grupos.filter((g) => g.pts.some((p) => c.pts.some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 160)));
    const nuevo = { pts: [...c.pts, ...juntos.flatMap((g) => g.pts)], largo: largo + juntos.reduce((a, g) => a + g.largo, 0) };
    for (const g of juntos) grupos.splice(grupos.indexOf(g), 1);
    grupos.push(nuevo);
  }
  grupos.sort((a, b) => b.largo - a.largo);
  const [una, otra] = grupos;
  if (!una || una.largo < 250 || (otra && otra.largo > una.largo * 0.4)) return null;
  const [xs, ys] = [una.pts.map((p) => p[0]), una.pts.map((p) => p[1])];
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  // La hoja es apaisada: lo alto pesa más.
  const ancho = Math.max(x1 - x0, (y1 - y0) * 1.62) * 1.25;
  return ancho > 11_000 ? null : { x: (x0 + x1) / 2, y: (y0 + y1) / 2, ancho: Math.max(900, ancho), w: x1 - x0, h: y1 - y0 };
}

/** Solo para las pruebas: qué dice la cabeza del archivo. */
export const fuenteDelMapa = (repoRoot: string): string => {
  const b = readFileSync(archivoDe(repoRoot));
  return (JSON.parse(b.subarray(4, 4 + b.readUInt32LE(0)).toString('utf-8')) as { fuente: string }).fuente;
};
