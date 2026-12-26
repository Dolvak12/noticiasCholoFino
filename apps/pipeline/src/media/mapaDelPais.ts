import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';
import { HUESO, Lapiz, OCRE, TERRACOTA, TINTA, en, entre, frena, suaviza, type P } from './lapiz.js';
import type { LugarUbicado } from './lugarDelHecho.js';
import { letrero } from './mapaDeTinta.js';
import type { LoadedFonts } from './videoGenerator.js';

/**
 * El Ecuador dibujado a mano, para las noticias que no son del Azuay: se ve el país y el papel se acerca a la provincia.
 * El contorno y los límites son de OpenStreetMap (assets/mapa/ecuador.json, lo arma scripts/preparar-ecuador.mjs).
 */

const ARCHIVO = fileURLToPath(new URL('../../assets/mapa/ecuador.json', import.meta.url));
const MAR = '#BCD0D1';
const TIERRA = '#EFE3C6';

/** Provincia, su capital y dónde queda. Galápagos no entra en el dibujo. */
const PROVINCIAS: ReadonlyArray<readonly [string, string, number, number]> = [
  ['Azuay', 'Cuenca', -2.9, -79.0], ['Cañar', 'Azogues', -2.74, -78.85], ['Loja', 'Loja', -3.99, -79.2], ['El Oro', 'Machala', -3.26, -79.96],
  ['Zamora Chinchipe', 'Zamora', -4.07, -78.95], ['Morona Santiago', 'Macas', -2.31, -78.12], ['Guayas', 'Guayaquil', -2.19, -79.89], ['Santa Elena', 'Santa Elena', -2.23, -80.86],
  ['Los Ríos', 'Babahoyo', -1.8, -79.53], ['Bolívar', 'Guaranda', -1.59, -79.0], ['Chimborazo', 'Riobamba', -1.67, -78.65], ['Tungurahua', 'Ambato', -1.24, -78.62],
  ['Pastaza', 'Puyo', -1.49, -78.0], ['Cotopaxi', 'Latacunga', -0.93, -78.62], ['Manabí', 'Portoviejo', -1.05, -80.45], ['Santo Domingo', 'Santo Domingo', -0.25, -79.17],
  ['Pichincha', 'Quito', -0.18, -78.47], ['Napo', 'Tena', -0.99, -77.81], ['Orellana', 'Francisco de Orellana', -0.46, -76.99], ['Sucumbíos', 'Nueva Loja', 0.08, -76.89],
  ['Esmeraldas', 'Esmeraldas', 0.97, -79.65], ['Imbabura', 'Ibarra', 0.35, -78.12], ['Carchi', 'Tulcán', 0.81, -77.72],
];
/** Otras ciudades que suelen dar noticia. */
const CIUDADES: ReadonlyArray<readonly [string, number, number]> = [
  ['Atacames', 0.87, -79.85], ['Manta', -0.95, -80.72], ['Quevedo', -1.03, -79.46], ['Durán', -2.17, -79.83], ['Milagro', -2.13, -79.59], ['Otavalo', 0.23, -78.26],
  ['Salinas', -2.21, -80.95], ['La Libertad', -2.23, -80.91], ['Baños de Agua Santa', -1.4, -78.42], ['Huaquillas', -3.48, -80.23], ['Echeandía', -1.43, -79.28], ['Pedernales', 0.07, -80.05],
  ['Chone', -0.7, -80.09], ['Jipijapa', -1.35, -80.58], ['Naranjal', -2.67, -79.62], ['Sangolquí', -0.33, -78.45], ['Cayambe', 0.04, -78.14], ['Lago Agrio', 0.08, -76.89],
];

/** Los lugares del país que nombra un texto, con mayúscula: "medalla de oro" no es El Oro. Una calle Loja tampoco es Loja. */
export function lugaresDelPais(texto: string): Array<{ nombre: string; lat: number; lon: number }> {
  const t = texto.replace(/\b(?:[Aa]v(?:enida|\.)?|[Cc]alles?|[Pp]arque|[Bb]arrio|[Cc]iudadela|[Uu]niversidad|[Ss]im[oó]n|[Mm]ercado)\s+(?:de\s+|del\s+|la\s+)*\p{Lu}\p{L}+/gu, ' ');
  const sale: Array<{ nombre: string; lat: number; lon: number; i: number }> = [];
  const mirar = (nombre: string, patron: string, lat: number, lon: number) => {
    const i = t.search(new RegExp(`(?<![\\p{L}])${patron}(?![\\p{L}])`, 'u'));
    // Lo que queda pegado (Esmeraldas y Atacames) va con un solo punto: a esta escala se taparían.
    if (i >= 0) sale.push({ nombre, lat, lon, i });
  };
  for (const [provincia, capital, lat, lon] of PROVINCIAS) {
    const seguro = provincia === 'Bolívar' ? '(?:provincia de|en) Bolívar' : provincia === 'Santo Domingo' ? 'Santo Domingo' : provincia;
    if (capital !== provincia) mirar(capital, capital, lat, lon);
    mirar(provincia, seguro, lat, lon);
  }
  for (const [c, lat, lon] of CIUDADES) mirar(c, c === 'Manta' || c === 'Milagro' || c === 'Salinas' ? `(?:en|de|desde|a) ${c}` : c, lat, lon);
  sale.sort((a, b) => a.i - b.i);
  // Este mapa es para lo que pasa fuera: "ex Cuenca" o "la Cuenca del Papaloapan" no son el lugar.
  const deFuera = sale.filter((l) => l.nombre !== 'Cuenca' && l.nombre !== 'Azuay');
  return deFuera.filter((l, k) => !deFuera.slice(0, k).some((o) => Math.hypot(o.lat - l.lat, o.lon - l.lon) < 0.42)).map(({ nombre, lat, lon }) => ({ nombre, lat, lon }));
}

/**
 * Manda el titular. Si no nombra ningún lugar, vale el que dan a la vez el resumen y la ficha: un aviso nacional que
 * cita a Quito de paso no ocurre en Quito. Con más de tres, la noticia es de todo el país y un punto engañaría.
 */
export function ubicarEnElPais(titulo: string, ficha = '', resumen = ''): LugarUbicado | null {
  if (!existsSync(ARCHIVO)) return null;
  const enTitulo = lugaresDelPais(titulo);
  const nacional = /\b(?:en|del?) (?:el |todo el )?(?:Ecuador|pa[ií]s)\b|\b(?:nacional|provincias)\b/i.test(titulo);
  const enResumen = lugaresDelPais(resumen);
  const l = enTitulo.length > 0 ? enTitulo : nacional || enResumen.length !== 1 ? [] : lugaresDelPais(ficha).filter((x) => enResumen.some((o) => Math.hypot(o.lat - x.lat, o.lon - x.lon) < 0.42));
  if (l.length === 0 || l.length > 3) return null;
  const nombres = l.map((x) => x.nombre);
  return { lat: l[0]!.lat, lon: l[0]!.lon, nombre: nombres.length > 1 ? `${nombres.slice(0, -1).join(', ')} y ${nombres.at(-1)}` : nombres[0]!, exacto: false, principales: [], calles: [], general: true, pais: l };
}

export async function prepararMapaDelPais(lugares: NonNullable<LugarUbicado['pais']>, ancho: number, alto: number, fonts: LoadedFonts): Promise<(f: number) => Uint8Array> {
  const m = JSON.parse(readFileSync(ARCHIVO, 'utf-8')) as Record<'tierra' | 'provincias' | 'paises', number[][]>;
  const pares = (l: readonly number[]): P[] => Array.from({ length: l.length / 2 }, (_, i): P => [l[i * 2]!, -l[i * 2 + 1]!]);
  const [tierra, provincias, paises] = [m.tierra.map(pares), m.provincias.map(pares), m.paises.map(pares)];
  // Primero todo el país; luego, los puntos con sus vecinos.
  const lejos = { x: -78.77, y: 1.85, escala: alto / 7 };
  const [xs, ys] = [lugares.map((l) => l.lon), lugares.map((l) => -l.lat)];
  const [medioX, medioY] = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
  const cerca = { x: medioX, y: medioY, escala: Math.min(ancho / (Math.max(...xs) - Math.min(...xs) + 3), alto / (Math.max(...ys) - Math.min(...ys) + 2.1)) };
  const aqui = (x: number, y: number): P => [ancho / 2 + (x - cerca.x) * cerca.escala, alto / 2 + (y - cerca.y) * cerca.escala];

  const ocupados: Array<{ x: number; y: number; w: number }> = [];
  const libre = (x: number, y: number, w: number) => x > w / 2 + 8 && x < ancho - w / 2 - 8 && y > 26 && y < alto - 26 && !ocupados.some((o) => Math.abs(o.x - x) < (o.w + w) / 2 + 6 && Math.abs(o.y - y) < 46);
  const marcas = [];
  for (const l of lugares) {
    const [x, y] = aqui(l.lon, -l.lat);
    ocupados.push({ x, y: y - 40, w: 70 }, { x, y, w: 40 });
    const r = await letrero(l.nombre, true, fonts);
    marcas.push({ l, x, y, r });
  }
  const nombres: Array<{ l: (typeof lugares)[number]; r: Awaited<ReturnType<typeof letrero>>; dx: number; dy: number }> = [];
  for (const { r, x, y, l } of marcas) {
    const lado = [[0, 34], [r.ancho / 2 + 44, -34], [-r.ancho / 2 - 44, -34]].map(([dx, dy]) => [x + dx!, y + dy!] as const).find(([a, b]) => libre(a, b, r.ancho)) ?? [Math.max(r.ancho / 2 + 10, Math.min(ancho - r.ancho / 2 - 10, x)), y + 34] as const;
    ocupados.push({ x: lado[0], y: lado[1], w: r.ancho });
    nombres.push({ l, r, dx: lado[0] - x, dy: lado[1] - y });
  }
  // Los vecinos, chiquitos, para ubicarse.
  const vecinos: Array<{ r: Awaited<ReturnType<typeof letrero>>; lon: number; lat: number }> = [];
  for (const [provincia, , lat, lon] of PROVINCIAS) {
    if (lugares.some((l) => Math.hypot(l.lat - lat, l.lon - lon) < 0.42)) continue;
    const [x, y] = aqui(lon, -lat);
    const r = await letrero(provincia, false, fonts);
    if (!libre(x, y, r.ancho)) continue;
    ocupados.push({ x, y, w: r.ancho });
    vecinos.push({ r, lon, lat });
  }

  const alrededores = await Promise.all(([['ECUADOR', -78.1, -1.25, true], ['Colombia', -75.6, 1.7, false], ['Perú', -75.9, -3.9, false], ['Océano Pacífico', -82.4, -1.4, false]] as const).map(async ([n, lon, lat, grande]) => ({ r: await letrero(n, grande, fonts, grande ? 30 : 22), lon, lat })));

  return (f) => {
    const l = new Lapiz(0);
    const z = suaviza(entre(f / 0.72));
    const escala = lejos.escala * (cerca.escala / lejos.escala) ** z;
    // El centro viaja junto con el acercamiento, para que el lugar no se salga de la hoja a mitad de camino.
    const viaje = (1 / escala - 1 / lejos.escala) / (1 / cerca.escala - 1 / lejos.escala || 1);
    const [cx, cy] = [lejos.x + (cerca.x - lejos.x) * viaje, lejos.y + (cerca.y - lejos.y) * viaje];
    const a = ([x, y]: P): P => [ancho / 2 + (x - cx) * escala, alto / 2 + (y - cy) * escala];
    const trazo = (p: readonly P[]) => `M${p.map(a).map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L')}`;
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="${ancho}" height="${alto}" viewBox="0 0 ${ancho} ${alto}"><rect width="${ancho}" height="${alto}" fill="${MAR}"/>` +
      `<path d="${tierra.map((p) => `${trazo(p)}Z`).join('')}" fill="${TIERRA}" stroke="${TIERRA}" stroke-width="1.5"/>` +
      `<g fill="none" stroke-linejoin="round" stroke-linecap="round"><path d="${provincias.map(trazo).join('')}" stroke="${TINTA}" stroke-width="${(2 + z * 1.6).toFixed(1)}" opacity="0.62"/>` +
      `<path d="${paises.map(trazo).join('')}" stroke="${TINTA}" stroke-width="${(5 + z * 3).toFixed(1)}"/><path d="${paises.map(trazo).join('')}" stroke="${OCRE}" stroke-width="${(1.6 + z * 1.4).toFixed(1)}"/></g>` +
      (z > 0.55 ? `<g opacity="${entre((z - 0.55) / 0.35).toFixed(2)}">${vecinos.map((v) => { const [x, y] = a([v.lon, -v.lat]); return `<g transform="translate(${(x - v.r.ancho / 2).toFixed(1)} ${(y - 20).toFixed(1)})">${v.r.svg}</g>`; }).join('')}</g>` : '') +
      (z < 0.5 ? `<g opacity="${(1 - z * 2).toFixed(2)}">${alrededores.map((v) => { const [x, y] = a([v.lon, -v.lat]); return `<g transform="translate(${(x - v.r.ancho / 2).toFixed(1)} ${(y - 20).toFixed(1)})">${v.r.svg}</g>`; }).join('')}</g>` : '') +
      nombres.map(({ l: q, r, dx, dy }, i) => {
        const [x, y] = a([q.lon, -q.lat]);
        const cae = frena((f - 0.3 - i * 0.09) / 0.3);
        const sale = frena((f - 0.7 - i * 0.05) / 0.2);
        return (cae > 0 ? en(x, y - (1 - cae) * 190, l.forma([[0, 0], [-24, -38], [-21, -62], [0, -73], [21, -62], [24, -38]], TERRACOTA, { suave: true, grosor: 5 }) + l.circulo(0, -46, 9, HUESO, { grosor: 4 })) : '') +
          (sale > 0 ? en(x + dx, y + dy, l.caja(-r.ancho / 2 + 2, -21, r.ancho - 4, 42, HUESO, { grosor: 4, corrida: 0 }) + `<g transform="translate(${-r.ancho / 2} -20)">${r.svg}</g>`, { escala: sale }) : '');
      }).join('') +
      '</svg>';
    const { pixels } = new Resvg(svg, { font: { loadSystemFonts: false } }).render();
    const rgb = new Uint8Array(ancho * alto * 3);
    for (let i = 0, j = 0; i < pixels.length; i += 4, j += 3) { rgb[j] = pixels[i]!; rgb[j + 1] = pixels[i + 1]!; rgb[j + 2] = pixels[i + 2]!; }
    return rgb;
  };
}
