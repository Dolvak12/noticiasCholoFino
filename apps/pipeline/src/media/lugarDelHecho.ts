import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { BOT_USER_AGENT } from '../config/sources.js';
import { buscarSitio, callesCerca, hayMapaPropio, manzanaCerca, viaEntera } from './mapaPropio.js';
import { geocodeCuencaLocation, lookupOfflineEcuadorCoord, lugarConocido } from './osmMapGenerator.js';

/**
 * Dónde pasó, con la mayor precisión que permita la nota: la esquina de dos calles, un tramo entre dos calles o un sitio con nombre.
 * El punto no se adivina: sale de cruzar los nombres con las calles reales de OpenStreetMap. Si no cruzan, no hay punto exacto.
 */

export type LugarLeido =
  | { tipo: 'cruce'; calles: [string, string]; canton: string }
  | { tipo: 'tramo'; calles: [string, string, string]; canton: string }
  | { tipo: 'sitio'; nombre: string; canton: string };

const plano = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const PALABRA = "[A-ZÁÉÍÓÚÑ][\\p{L}'.]*";
const NEXO = '(?:de\\s+las|de\\s+los|de\\s+la|del|de|las|los|la|el)';
const VIA = '(?:[Aa]v(?:enida|\\.)?|[Cc]alles?|[Pp]aseo|[Cc]alzada|[Aa]utopista)';
/** "Av. 24 de Mayo", "De las Américas", "Francisco Ascázubi". */
const CALLE = `(?:${VIA}\\s+)?(?:(?:${NEXO}|De\\s+las?|De\\s+los|Del)\\s+)?(?:\\d{1,2}\\s+de\\s+${PALABRA}|${PALABRA}(?:\\s+(?:${NEXO}\\s+)?${PALABRA}){0,3})`;
const CRUCE = new RegExp(`(${CALLE})\\s+(?:y|e|con|intersecci[oó]n con)\\s+(?:la\\s+|el\\s+)?(${CALLE})`, 'u');
const TRAMO = new RegExp(`(${CALLE}),?\\s+entre\\s+(?:las\\s+calles\\s+|la\\s+)?(${CALLE})\\s+y\\s+(?:la\\s+)?(${CALLE})`, 'u');

const CANTONES = ['azogues', 'gualaceo', 'paute', 'giron', 'santa isabel', 'sigsig', 'chordeleg', 'biblian', 'canar', 'la troncal', 'nabon'];
/** Otras ciudades y países: sus calles no se buscan en Cuenca. */
const DE_AFUERA = /\b(quito|guayaquil|loja|machala|ambato|riobamba|latacunga|esmeraldas|manta|portoviejo|ibarra|santo domingo|babahoyo|quevedo|pichincha|guayas|manabi|el oro|tungurahua|cotopaxi|chimborazo|imbabura|los rios|santa elena|galapagos|colombia|peru|mexico|venezuela|argentina|chile|brasil|espana|estados unidos|panama|bolivia|uruguay|paraguay|ecatepec|cuenca del|cuencas? hidrografica)\b/;
/** Nombres que son zonas y no calles: "Cuenca y Azuay" no es una esquina. */
const ES_ZONA = /^(?:(?:el |la )?(?:cuenca|azuay|ecuador|canar|azogues|gualaceo|paute|giron|sigsig|molleturo|chaucha|centro historico|nacional|provincia|canton|parroquia|sector|barrio|plaza|parque|mercado|estadio|puente|iglesia|hospital|policia|municipio|prefectura|fiscalia|emov|etapa|bomberos)\b.*|zona .*)$/;

const PAIS_AJENO = /\b(colombia|colombian[oa]s?|peru|peruan[oa]s?|mexico|mexican[oa]s?|venezuela|argentina|chile|brasil|espana|espanol(?:es|as?)?|estados unidos|panama|bolivia|uruguay|paraguay|guatemala|honduras|el salvador|nicaragua|costa rica|cuba|haiti|italia|francia|alemania|china|rusia|ucrania|israel|ecatepec|sinaloa|jalisco|michoacan|papaloapan|parana|bogota|medellin|cali|lima|caracas|buenos aires|madrid|barcelona)\b/;
const ES_DE_AQUI = /\b(ecuador|ecuatorian[oa]s?|azuay|cuencan[oa]s?|quito|guayaquil|azogues|canar|loja|machala|gualaceo|paute|sigsig|molleturo|emov|etapa|ecu ?911|cuenca(?! del? | hidrografica| alta| baja| media))\b/;

/** La nota ocurre en otro país: lo nombra y no menciona nada del Ecuador. */
export const hablaDeOtroPais = (texto: string): boolean => {
  const t = plano(texto).replace(/(?:calles?|av\w*\.?) (?:de )?(?:mexico|argentina|chile|brasil|espana|estados unidos|paraguay|uruguay)/g, '');
  return PAIS_AJENO.test(t) && !ES_DE_AQUI.test(t);
};

const limpia = (s: string) => s.replace(/\s+/g, ' ').replace(/[.,;:]+$/, '').trim();
/** El nombre que tendría la calle en el mapa: sin "avenida" ni artículos. */
export const nombreDeCalle = (s: string): string =>
  limpia(s).replace(new RegExp(`^${VIA}\\s+`, 'u'), '').replace(/^(?:de\s+las?|de\s+los|del|las|los)\s+/i, '');

const cantonDe = (t: string) => CANTONES.find((c) => new RegExp(`\\b${c}\\b`).test(plano(t).replace(/autopista (?:cuenca|azogues)\s*-\s*(?:cuenca|azogues)/g, ''))) ?? 'cuenca';

function enTexto(texto: string, exigeVia: boolean): LugarLeido | null {
  const t = texto.replace(/\s+/g, ' ');
  if (DE_AFUERA.test(plano(t).replace(/calles? (?:quito|loja|guayaquil)|av\w*\.? (?:loja|mexico)/g, ''))) return null;
  const canton = cantonDe(t);
  const tramo = t.match(TRAMO);
  if (tramo) {
    const calles = [tramo[1]!, tramo[2]!, tramo[3]!].map(limpia) as [string, string, string];
    if (calles.every((c) => !ES_ZONA.test(plano(c)))) return { tipo: 'tramo', calles, canton };
  }
  const cruce = t.match(CRUCE);
  if (cruce && (!exigeVia || new RegExp(`\\b${VIA}\\s`, 'u').test(cruce[0]) || /\b(?:intersecci[oó]n|esquina|cruce)\b/i.test(t.slice(Math.max(0, cruce.index! - 40), cruce.index! + 5)))) {
    const calles = [cruce[1]!, cruce[2]!].map(limpia) as [string, string];
    if (calles.every((c) => !ES_ZONA.test(plano(c))) && plano(calles[0]) !== plano(calles[1])) return { tipo: 'cruce', calles, canton };
  }
  return null;
}

/** Lee el lugar del hecho. Los datos rotulados mandan; dónde detuvieron a alguien o dónde está preso no es dónde pasó. */
export function leerLugar(nota: { title: string; summary?: string; keyPoints?: readonly string[]; factBox?: ReadonlyArray<{ label: string; value: string }> }): LugarLeido | null {
  const rotulados = (nota.factBox ?? []).filter(
    (f) => /\b(zona|ubicaci[oó]n|lugar|sector|direcci[oó]n|punto|intersecci[oó]n|sede)\b/i.test(f.label) && !/captura|aprehensi|detenci|procesad|acopio|entidad|fecha|afectad[oa]s|priori/i.test(f.label)
  );
  for (const f of rotulados) {
    const l = enTexto(f.value, false);
    if (l) return l;
  }
  for (const s of [nota.title, nota.summary ?? '', ...(nota.keyPoints ?? [])]) {
    const l = enTexto(s, true);
    if (l) return l;
  }
  for (const f of rotulados) {
    const v = limpia(f.value);
    const p = plano(v);
    if (/alcance/i.test(f.label) || v.length < 6 || v.length > 70 || DE_AFUERA.test(p) || /\b(km|kilometros?|provincias?|cantones|parroquias|varios|sectores|zonas?|vias?|calles y)\b|[-–/]/.test(p)) continue;
    // Lo primero que nombra, si es más que la ciudad.
    const nombre = limpia(v.split(/,| y /)[0]!);
    if (nombre.length < 5 || /^(?:(?:el |la )?(?:canton |provincia (?:del? )?|ciudad de |centro (?:historico )?(?:de )?|norte de |sur de )?(?:cuenca|azuay|ecuador|canar|azogues)|centro historico|cuenca .*)$/.test(plano(nombre))) continue;
    return { tipo: 'sitio', nombre, canton: cantonDe(v) };
  }
  return null;
}

export interface CalleDelMapa {
  nombre: string;
  /** 3 avenida principal, 2 secundaria, 1 calle, 0 río o quebrada. */
  clase: 0 | 1 | 2 | 3;
  /** Metros hacia el este y hacia el sur desde el punto. */
  pts: Array<[number, number]>;
}

export interface LugarUbicado {
  lat: number;
  lon: number;
  /** "Av. de las Américas y Francisco Ascázubi". */
  nombre: string;
  /** El punto es la esquina o el tramo que dice la nota; si no, el sitio o la zona. */
  exacto: boolean;
  /** Calles que se resaltan. */
  principales: string[];
  calles: CalleDelMapa[];
  /** Contornos reales de casas y parques, y sitios conocidos que ayudan a ubicarse. */
  manzana?: Array<{ parque: boolean; pts: Array<[number, number]>; cortado?: boolean }>;
  sitios?: Array<{ nombre: string; x: number; y: number }>;
  /** Noticias de otras provincias: el país con uno a tres puntos. */
  pais?: Array<{ nombre: string; lat: number; lon: number }>;
  /** Metros que abarca el mapa cuando se ve una avenida entera. */
  anchoM?: number;
  /** Vista general de la ciudad: no marca ningún punto. */
  general?: true;
}

const SONIDO: ReadonlyArray<readonly [RegExp, string]> = [
  [/^ll|^y/, '(ll|y|i)'], [/^qu(?=[ei])/, '(qu|k)'], [/^c(?=[ei])|^[sz]/, '[szc]{1,2}'], [/^[ckq]/, '[ckq]'], [/^[bv]/, '[bv]'], [/^g(?=[ei])|^j/, '[gj]'],
  [/^a/, '[aá]'], [/^e/, '[eé]'], [/^i/, '[iíy]'], [/^o/, '[oó]'], [/^u/, '[uúüw]'], [/^n/, '[nñ]'],
];
/** Una palabra como suena: "Yanahurco" encuentra "Yana Urco" y "Ascásubi", "Ascázubi". Muchas calles de Cuenca tienen nombre kichwa y cada quien las escribe distinto. */
function comoSuena(palabra: string): string {
  const sale: string[] = [];
  let resto = palabra.replace(/h/g, '').replace(/ss|zz|nn|cc|tt/g, (d) => d[0]!);
  while (resto) {
    const [re, clase] = SONIDO.find(([x]) => x.test(resto)) ?? [/^./, resto[0]!];
    sale.push(clase);
    resto = resto.replace(re, '');
  }
  return sale.join('[ h-]{0,2}');
}
/** El mapa dice "3 de Noviembre" y la nota "Tres de Noviembre", o al revés. */
const NUMEROS: ReadonlyArray<readonly string[]> = [['1', 'uno', 'primero'], ['2', 'dos'], ['3', 'tres'], ['5', 'cinco'], ['6', 'seis'], ['8', 'ocho'], ['9', 'nueve'], ['10', 'diez'], ['11', 'once'], ['12', 'doce'], ['24', 'veinticuatro']];

/** Busca el nombre sin depender de tildes ni de "Avenida": Overpass distingue ambas cosas. */
const patron = (s: string) =>
  // Palabras enteras: "Lamar" no es "La Marcela".
  '(^|[ .])h?' + plano(nombreDeCalle(s)).replace(/[^a-z0-9 ]/g, ' ').trim().split(/\s+/).map((p) => { const n = NUMEROS.find((v) => v.includes(p)); return n ? `(${n.join('|')})` : comoSuena(p); }).join('.{1,8}h?') + '($|[ ,.])';
/** "Gabriel García Moreno" puede estar como "García Moreno": se prueba también sin el primer nombre. */
const variantes = (s: string): string[] => {
  const p = nombreDeCalle(s).split(' ');
  return [patron(s), ...(p.length > 2 && !/^\d/.test(p[0]!) && p[1]!.length > 3 ? [patron(p.slice(1).join(' '))] : [])];
};

/** Se declara poco tiempo y poca memoria: el servidor acepta antes las preguntas pequeñas. */
const CABEZA = '[out:json][timeout:15][maxsize:67108864];';
const RADIO = 430;
const VIAS = '^(motorway|trunk|primary|secondary|tertiary|residential|unclassified|living_street|pedestrian)$';

export function consultaDelCruce(calles: readonly [string, string], caja: string): string {
  const via = (c: string) => `way["highway"]["name"~"${variantes(c).join('|')}",i](${caja})`;
  return `${CABEZA}${via(calles[0])}->.a;${via(calles[1])}->.b;node(w.a)(w.b);out skel 12;`;
}

/** Las dos calles completas, para cuando se acercan pero en el mapa no comparten un punto. */
export function consultaDeLasDos(calles: readonly [string, string], caja: string): string {
  const via = (c: string) => `way["highway"]["name"~"${variantes(c).join('|')}",i](${caja});`;
  return `${CABEZA}(${via(calles[0])}${via(calles[1])});out tags geom;`;
}

/** Sin negocios: en un suceso, el nombre de un local en el mapa lo señala sin motivo. */
const SITIOS = '^(school|university|college|hospital|marketplace|place_of_worship|police|fire_station|bus_station|townhall|theatre|library)$';

export const consultaDeAlrededor = (lat: number, lon: number): string => {
  const cerca = `around:${RADIO},${lat.toFixed(6)},${lon.toFixed(6)}`;
  return `${CABEZA}(way(${cerca})["highway"~"${VIAS}"];way(${cerca})["waterway"~"^(river|stream)$"];);out tags geom;`;
};

/** Casas, parques y sitios conocidos de la manzana. Es adorno: si no llega, el mapa sale igual. */
export const consultaDeLaManzana = (lat: number, lon: number): string => {
  const en = `${lat.toFixed(6)},${lon.toFixed(6)}`;
  return (
    `${CABEZA}(way(around:260,${en})["leisure"~"^(park|pitch|garden|playground)$"];way(around:190,${en})["building"];);out tags geom;` +
    `nwr(around:190,${en})["amenity"~"${SITIOS}"]["name"];out tags center 12;`
  );
};

type Elemento = { type: string; center?: { lat: number; lon: number }; lat?: number; lon?: number; tags?: Record<string, string>; geometry?: Array<{ lat: number; lon: number } | null> };

const SERVIDORES = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];

/** Pregunta al mapa abierto. Cada respuesta queda guardada: la misma esquina no se pide dos veces. */
async function preguntar(consulta: string, repoRoot: string, vueltas = 2): Promise<Elemento[] | null> {
  const carpeta = resolve(repoRoot, 'apps/pipeline/out/cache/calles');
  const archivo = resolve(carpeta, `${createHash('sha1').update(consulta).digest('hex')}.json`);
  if (existsSync(archivo)) return JSON.parse(readFileSync(archivo, 'utf-8')) as Elemento[];
  const datos = await pedir(consulta, vueltas);
  if (datos) {
    mkdirSync(carpeta, { recursive: true });
    writeFileSync(archivo, JSON.stringify(datos));
  }
  return datos;
}

async function pedir(consulta: string, vueltas: number, esperaMs = 12_000): Promise<Elemento[] | null> {
  // Son servidores comunitarios y a veces están llenos: piden esperar unos segundos y volver a probar una vez.
  for (const [vuelta, servidor] of Array.from({ length: vueltas }, () => SERVIDORES).flat().entries()) {
    if (vuelta > 0 && vuelta % SERVIDORES.length === 0) await new Promise((r) => setTimeout(r, 11_000));
    try {
      const r = await fetch(servidor, {
        method: 'POST',
        headers: { 'User-Agent': BOT_USER_AGENT, 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: `data=${encodeURIComponent(consulta)}`,
        signal: AbortSignal.timeout(esperaMs),
      });
      if (!r.ok || !/json/.test(r.headers.get('content-type') ?? '')) continue;
      const datos = (await r.json()) as { elements?: Elemento[]; remark?: string };
      // Con `remark` la búsqueda se cortó a medias: no se guarda ni se usa.
      if (!datos.elements || datos.remark) continue;
      return datos.elements;
    } catch {
      // Se prueba el siguiente servidor.
    }
  }
  return null;
}

const METROS = 111_320;
export const metros = (lat: number, lon: number, lat0: number, lon0: number): [number, number] => [
  Math.round((lon - lon0) * METROS * Math.cos((lat0 * Math.PI) / 180)),
  Math.round((lat0 - lat) * METROS),
];

/** Los nodos de una esquina con calzadas dobles están juntos. Si hay cruces lejos entre sí, no se sabe cuál es. */
export function centroDelCruce(nodos: ReadonlyArray<{ lat?: number; lon?: number }>): { lat: number; lon: number } | null {
  const n = nodos.filter((x): x is { lat: number; lon: number } => typeof x.lat === 'number' && typeof x.lon === 'number');
  if (n.length === 0) return null;
  const lat = n.reduce((a, x) => a + x.lat, 0) / n.length;
  const lon = n.reduce((a, x) => a + x.lon, 0) / n.length;
  return n.every((x) => Math.hypot(...metros(x.lat, x.lon, lat, lon)) < 90) ? { lat, lon } : null;
}

/** Dónde se tocan o casi se tocan dos calles, en metros desde el origen. */
export function acercamientos(a: readonly CalleDelMapa[], b: readonly CalleDelMapa[], tope = 40): Array<[number, number]> {
  const sale: Array<[number, number]> = [];
  const alTramo = (p: readonly [number, number], q: readonly [number, number], r: readonly [number, number]): [number, number] => {
    const [dx, dy] = [r[0] - q[0], r[1] - q[1]];
    const f = Math.max(0, Math.min(1, ((p[0] - q[0]) * dx + (p[1] - q[1]) * dy) / (dx * dx + dy * dy || 1)));
    return [q[0] + dx * f, q[1] + dy * f];
  };
  const mirar = (x: readonly CalleDelMapa[], y: readonly CalleDelMapa[]) => {
    for (const c of x) for (const p of c.pts) for (const d of y) for (let i = 0; i < d.pts.length - 1; i++) {
      const q = alTramo(p, d.pts[i]!, d.pts[i + 1]!);
      if (Math.hypot(q[0] - p[0], q[1] - p[1]) <= tope) sale.push([(q[0] + p[0]) / 2, (q[1] + p[1]) / 2]);
    }
  };
  mirar(a, b);
  mirar(b, a);
  // Dos calles rectas se pueden cruzar sin que ninguna tenga un vértice cerca.
  for (const c of a) for (let i = 0; i < c.pts.length - 1; i++) for (const d of b) for (let j = 0; j < d.pts.length - 1; j++) {
    const [p, r, q, u] = [c.pts[i]!, c.pts[i + 1]!, d.pts[j]!, d.pts[j + 1]!];
    const [ax, ay, bx, by] = [r[0] - p[0], r[1] - p[1], u[0] - q[0], u[1] - q[1]];
    const den = ax * by - ay * bx;
    if (Math.abs(den) < 1e-9) continue;
    const [t, k] = [((q[0] - p[0]) * by - (q[1] - p[1]) * bx) / den, ((q[0] - p[0]) * ay - (q[1] - p[1]) * ax) / den];
    if (t >= 0 && t <= 1 && k >= 0 && k <= 1) sale.push([p[0] + ax * t, p[1] + ay * t]);
  }
  return sale;
}

const claseDeVia = (tags: Record<string, string> | undefined): CalleDelMapa['clase'] =>
  tags?.waterway ? 0 : /^(motorway|trunk|primary)$/.test(tags?.highway ?? '') ? 3 : /^(secondary|tertiary)$/.test(tags?.highway ?? '') ? 2 : 1;

export function callesDelMapa(elementos: readonly Elemento[], lat: number, lon: number): CalleDelMapa[] {
  const sale: CalleDelMapa[] = [];
  for (const e of elementos) {
    if (e.type !== 'way' || !e.geometry || (!e.tags?.highway && !e.tags?.waterway)) continue;
    const pts = e.geometry.filter((g): g is { lat: number; lon: number } => Boolean(g)).map((g) => metros(g.lat, g.lon, lat, lon));
    if (pts.length < 2) continue;
    sale.push({ nombre: e.tags?.name ?? '', clase: claseDeVia(e.tags), pts });
  }
  return sale;
}

export const contornos = (elementos: readonly Elemento[], lat: number, lon: number): NonNullable<LugarUbicado['manzana']> =>
  elementos.flatMap((e) => {
    const parque = Boolean(e.tags?.leisure);
    if (e.type !== 'way' || !e.geometry || (!parque && !e.tags?.building) || e.geometry.some((g) => !g)) return [];
    const pts = e.geometry.map((g) => metros(g!.lat, g!.lon, lat, lon));
    return pts.length >= 4 ? [{ parque, pts }] : [];
  }).slice(0, 420);

export const sitiosConocidos = (elementos: readonly Elemento[], lat: number, lon: number): NonNullable<LugarUbicado['sitios']> =>
  elementos.flatMap((e) => {
    const [la, lo] = [e.lat ?? e.center?.lat, e.lon ?? e.center?.lon];
    const nombre = e.tags?.name ?? '';
    if (nombre.length < 4 || nombre.length > 34) return [];
    const g = e.tags?.leisure === 'park' ? (e.geometry ?? []).filter((q): q is { lat: number; lon: number } => Boolean(q)) : [];
    if (g.length > 0) return [{ nombre, x: Math.round(g.reduce((a, q) => a + metros(q.lat, q.lon, lat, lon)[0], 0) / g.length), y: Math.round(g.reduce((a, q) => a + metros(q.lat, q.lon, lat, lon)[1], 0) / g.length) }];
    if (!e.tags?.amenity || la === undefined || lo === undefined) return [];
    const [x, y] = metros(la, lo, lat, lon);
    return [{ nombre, x, y }];
  }).sort((a, b) => Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y));

const corto = (s: string) => limpia(s).replace(/^[Aa]venida\s+/, 'Av. ').replace(/^[Cc]alles?\s+/, '').replace(/^De ([Ll]as?|[Ll]os) /, 'Av. de $1 ').replace(/\bDe (Las?|Los)\b/g, (m) => m.toLowerCase()).replace(/\bde (Las?|Los)\b/g, (m) => m.toLowerCase());

/** La esquina de dos calles: primero donde se tocan; si el mapa no las une (redondel, paso elevado), donde quedan juntas. */
export function esquinaDe(calles: readonly CalleDelMapa[], a: string, b: string, lat0: number, lon0: number): { lat: number; lon: number } | null {
  const [unas, otras] = [calles.filter((c) => c.clase > 0 && mismaCalle(a, c.nombre)), calles.filter((c) => c.clase > 0 && mismaCalle(b, c.nombre) && !mismaCalle(a, c.nombre))];
  const tocan = acercamientos(unas, otras, 3);
  const juntas = tocan.length > 0 ? tocan : acercamientos(unas, otras);
  return centroDelCruce(juntas.map(([x, y]) => ({ lat: lat0 - y / METROS, lon: lon0 + x / (METROS * Math.cos((lat0 * Math.PI) / 180)) })));
}

async function cruzar(a: string, b: string, caja: string, repoRoot: string, vueltas: number): Promise<{ lat: number; lon: number } | null> {
  const nodos = await preguntar(consultaDelCruce([a, b], caja), repoRoot, vueltas);
  if (!nodos) return null;
  if (nodos.length > 0) return centroDelCruce(nodos);
  // Pasa con redondeles y pasos elevados: se ven juntas, pero el mapa no las une.
  const dos = await preguntar(consultaDeLasDos([a, b], caja), repoRoot, vueltas);
  if (!dos?.length) return null;
  const [lat0, lon0] = [dos[0]!.geometry!.find(Boolean)!.lat, dos[0]!.geometry!.find(Boolean)!.lon];
  return esquinaDe(callesDelMapa(dos, lat0, lon0), a, b, lat0, lon0);
}

const conocidoDeAqui = (nombre: string) => {
  const c = lugarConocido(nombre);
  return c && Math.hypot(...metros(c.lat, c.lon, -2.9, -79)) < 70_000 ? { lat: c.lat, lon: c.lon, nombre } : null;
};

/** De lo leído en la nota al punto en el mapa, con las calles de alrededor. */
export async function ubicarLugar(leido: LugarLeido, repoRoot: string): Promise<LugarUbicado | null> {
  const base = lookupOfflineEcuadorCoord(leido.canton) ?? { lat: -2.9001, lon: -79.0059 };
  const lado = leido.canton === 'cuenca' ? 0.085 : 0.05;
  const caja = [base.lat - lado, base.lon - lado, base.lat + lado, base.lon + lado].map((v) => v.toFixed(3)).join(',');
  // Primero el mapa propio: responde siempre. Solo si no halla la esquina se pregunta afuera, por si la calle es nueva.
  const propio = hayMapaPropio(repoRoot, base.lat, base.lon);
  const alcance = lado * METROS;
  const esquina = async (a: string, b: string) =>
    (propio ? esquinaDe(callesCerca(repoRoot, base.lat, base.lon, alcance, (n, c) => c > 0 && (mismaCalle(a, n) || mismaCalle(b, n))), a, b, base.lat, base.lon) : null) ??
    (await cruzar(a, b, caja, repoRoot, propio ? 1 : 2));
  let punto: { lat: number; lon: number } | null = null;
  let nombre = '';
  let exacto = true;
  let principales: string[] = [];
  if (leido.tipo === 'cruce') {
    punto = await esquina(leido.calles[0], leido.calles[1]);
    nombre = `${corto(leido.calles[0])} y ${corto(leido.calles[1])}`;
    principales = [...leido.calles];
  } else if (leido.tipo === 'tramo') {
    const [via, desde, hasta] = leido.calles;
    const p = await esquina(via, desde);
    const q = await esquina(via, hasta);
    // Con una sola de las dos esquinas se sabe la zona, no el punto.
    if (p && !q) punto = p;
    if (q && !p) punto = q;
    exacto = Boolean(p && q);
    if (p && q && Math.hypot(...metros(p.lat, p.lon, q.lat, q.lon)) < 900) punto = { lat: (p.lat + q.lat) / 2, lon: (p.lon + q.lon) / 2 };
    nombre = `${corto(via)}, entre ${corto(desde)} y ${corto(hasta)}`;
    principales = [via, desde, hasta];
  } else if (propio && new RegExp(`^${VIA}\\s`, 'u').test(leido.nombre)) {
    // "En la avenida Solano", sin decir dónde: se ve la avenida completa y no se inventa un punto.
    const suyas = callesCerca(repoRoot, base.lat, base.lon, alcance, (n, c) => c > 0 && mismaCalle(leido.nombre, n));
    const v = viaEntera(suyas);
    if (!v) return null;
    const centro = { lat: base.lat - v.y / METROS, lon: base.lon + v.x / (METROS * Math.cos((base.lat * Math.PI) / 180)) };
    const minima = v.ancho > 4500 ? 3 : v.ancho > 1800 ? 2 : 1;
    const enElTrazo = (c: CalleDelMapa) => !mismaCalle(leido.nombre, c.nombre) || c.pts.some(([x, y]) => Math.abs(x) <= v.w / 2 + 80 && Math.abs(y) <= v.h / 2 + 80);
    const calles = callesCerca(repoRoot, centro.lat, centro.lon, v.ancho * 0.62, (n, c) => c >= minima || (c === 0 && /^r[ií]o /i.test(n)) || mismaCalle(leido.nombre, n)).filter(enElTrazo);
    return { ...centro, nombre: corto(leido.nombre), exacto: false, principales: [leido.nombre], calles, general: true, anchoM: v.ancho };
  } else {
    const enCasa = conocidoDeAqui(leido.nombre) ?? buscarSitio(repoRoot, leido.nombre, base.lat, base.lon, alcance) ?? (leido.canton === 'cuenca' ? buscarSitio(repoRoot, leido.nombre, base.lat, base.lon, 60_000, true) : null);
    const hallado = enCasa ? { lat: enCasa.lat, lon: enCasa.lon, shortLabel: enCasa.nombre } : await geocodeCuencaLocation(`${leido.nombre}, ${leido.canton[0]!.toUpperCase()}${leido.canton.slice(1)}`);
    // Lo hallado tiene que llamarse parecido: "Sala 5B" no puede acabar en cualquier parte.
    const deEl = plano(leido.nombre.split('(')[0]!).split(/[^a-z0-9]+/).filter((p) => p.length > 4 && !/^(?:sector|parroquia|barrio|comunidad|recinto|calle|avenida|plaza|parque|cuenca)$/.test(p));
    punto = hallado && (enCasa || deEl.some((p) => plano(hallado.shortLabel).includes(p))) ? { lat: hallado.lat, lon: hallado.lon } : null;
    // Si solo encontró la ciudad, no encontró el sitio.
    if (punto && Math.hypot(...metros(punto.lat, punto.lon, base.lat, base.lon)) < 60) punto = null;
    nombre = leido.nombre;
    exacto = false;
  }
  if (!punto) return null;
  const cubierto = hayMapaPropio(repoRoot, punto.lat, punto.lon);
  const calles = cubierto ? callesCerca(repoRoot, punto.lat, punto.lon, RADIO) : callesDelMapa((await preguntar(consultaDeAlrededor(punto.lat, punto.lon), repoRoot)) ?? [], punto.lat, punto.lon);
  if (calles.filter((c) => c.clase > 0).length < 3) return null;
  if (cubierto) return { ...punto, nombre, exacto, principales, calles, ...manzanaCerca(repoRoot, punto.lat, punto.lon, 290) };
  const alrededor = (await preguntar(consultaDeLaManzana(punto.lat, punto.lon), repoRoot, 1)) ?? [];
  return { ...punto, nombre, exacto, principales, calles, manzana: contornos(alrededor, punto.lat, punto.lon), sitios: sitiosConocidos(alrededor, punto.lat, punto.lon) };
}

/** ¿Es la misma calle? "Av. De Las Américas" en la nota, "Avenida de las Américas" en el mapa. */
export function mismaCalle(enNota: string, enMapa: string): boolean {
  return Boolean(enMapa) && variantes(enNota).some((v) => new RegExp(v, 'i').test(enMapa));
}

export const consultaDeCiudad = (lat: number, lon: number): string => {
  const cerca = `around:3600,${lat.toFixed(4)},${lon.toFixed(4)}`;
  return `${CABEZA}(way(${cerca})["highway"~"^(motorway|trunk|primary|secondary)$"];way(${cerca})["waterway"="river"];);out tags geom;`;
};

/** Cuando la nota no da un punto: las avenidas y los ríos de Cuenca, sin marcar nada. */
export async function vistaDeCuenca(repoRoot: string): Promise<LugarUbicado | null> {
  const [lat, lon] = [-2.9012, -79.0052];
  const calles = hayMapaPropio(repoRoot, lat, lon)
    ? callesCerca(repoRoot, lat, lon, 3600, (n, c) => c === 3 || (c === 2 && n !== '') || (c === 0 && /^r[ií]o /i.test(n)))
    : callesDelMapa((await preguntar(consultaDeCiudad(lat, lon), repoRoot)) ?? [], lat, lon);
  return calles.length < 12 ? null : { lat, lon, nombre: 'Cuenca', exacto: false, principales: [], calles, general: true };
}
