import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { BOT_USER_AGENT } from '../config/sources.js';
import { geocodeCuencaLocation, lookupOfflineEcuadorCoord } from './osmMapGenerator.js';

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
  /** Vista general de la ciudad: no marca ningún punto. */
  general?: true;
}

const VOCAL: Record<string, string> = { a: '[aá]', e: '[eé]', i: '[ií]', o: '[oó]', u: '[uúü]', n: '[nñ]' };
/** El mapa dice "3 de Noviembre" y la nota "Tres de Noviembre", o al revés. */
const NUMEROS: ReadonlyArray<readonly string[]> = [['1', 'uno', 'primero'], ['2', 'dos'], ['3', 'tres'], ['5', 'cinco'], ['6', 'seis'], ['8', 'ocho'], ['9', 'nueve'], ['10', 'diez'], ['11', 'once'], ['12', 'doce'], ['24', 'veinticuatro']];

/** Busca el nombre sin depender de tildes ni de "Avenida": Overpass distingue ambas cosas. */
const patron = (s: string) =>
  plano(nombreDeCalle(s)).replace(/[^a-z0-9 ]/g, ' ').trim().split(/\s+/).map((p) => { const n = NUMEROS.find((v) => v.includes(p)); return n ? `(${n.join('|')})` : p.replace(/[aeioun]/g, (c) => VOCAL[c]!); }).join('.{1,8}');
/** "Gabriel García Moreno" puede estar como "García Moreno": se prueba también sin el primer nombre. */
const variantes = (s: string): string[] => {
  const p = nombreDeCalle(s).split(' ');
  return [patron(s), ...(p.length > 2 && !/^\d/.test(p[0]!) && p[1]!.length > 3 ? [patron(p.slice(1).join(' '))] : [])];
};

const RADIO = 430;
const VIAS = '^(motorway|trunk|primary|secondary|tertiary|residential|unclassified|living_street|pedestrian)$';

export function consultaDelCruce(calles: readonly [string, string], caja: string): string {
  const via = (c: string) => `way["highway"]["name"~"${variantes(c).join('|')}",i](${caja})`;
  return `[out:json][timeout:25];${via(calles[0])}->.a;${via(calles[1])}->.b;node(w.a)(w.b);out skel 12;`;
}

export const consultaDeAlrededor = (lat: number, lon: number): string => {
  const cerca = `around:${RADIO},${lat.toFixed(6)},${lon.toFixed(6)}`;
  return `[out:json][timeout:25];(way(${cerca})["highway"~"${VIAS}"];way(${cerca})["waterway"~"^(river|stream)$"];);out tags geom;`;
};

type Elemento = { type: string; lat?: number; lon?: number; tags?: Record<string, string>; geometry?: Array<{ lat: number; lon: number } | null> };

const SERVIDORES = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];

/** Pregunta al mapa abierto. Cada respuesta queda guardada: la misma esquina no se pide dos veces. */
async function preguntar(consulta: string, repoRoot: string): Promise<Elemento[] | null> {
  const carpeta = resolve(repoRoot, 'apps/pipeline/out/cache/calles');
  const archivo = resolve(carpeta, `${createHash('sha1').update(consulta).digest('hex')}.json`);
  if (existsSync(archivo)) return JSON.parse(readFileSync(archivo, 'utf-8')) as Elemento[];
  // Son servidores comunitarios y a veces están llenos: piden esperar unos segundos y volver a probar una vez.
  for (const [vuelta, servidor] of [...SERVIDORES, ...SERVIDORES].entries()) {
    if (vuelta === SERVIDORES.length) await new Promise((r) => setTimeout(r, 11_000));
    try {
      const r = await fetch(servidor, {
        method: 'POST',
        headers: { 'User-Agent': BOT_USER_AGENT, 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: `data=${encodeURIComponent(consulta)}`,
        signal: AbortSignal.timeout(12000),
      });
      if (!r.ok || !/json/.test(r.headers.get('content-type') ?? '')) continue;
      const datos = (await r.json()) as { elements?: Elemento[]; remark?: string };
      // Con `remark` la búsqueda se cortó a medias: no se guarda ni se usa.
      if (!datos.elements || datos.remark) continue;
      mkdirSync(carpeta, { recursive: true });
      writeFileSync(archivo, JSON.stringify(datos.elements));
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

export function callesDelMapa(elementos: readonly Elemento[], lat: number, lon: number): CalleDelMapa[] {
  const sale: CalleDelMapa[] = [];
  for (const e of elementos) {
    if (e.type !== 'way' || !e.geometry) continue;
    const pts = e.geometry.filter((g): g is { lat: number; lon: number } => Boolean(g)).map((g) => metros(g.lat, g.lon, lat, lon));
    if (pts.length < 2) continue;
    const h = e.tags?.highway ?? '';
    const clase = e.tags?.waterway ? 0 : /^(motorway|trunk|primary)$/.test(h) ? 3 : /^(secondary|tertiary)$/.test(h) ? 2 : 1;
    sale.push({ nombre: e.tags?.name ?? '', clase, pts });
  }
  return sale;
}

const corto = (s: string) => limpia(s).replace(/^[Aa]venida\s+/, 'Av. ').replace(/^[Cc]alles?\s+/, '').replace(/^De ([Ll]as?|[Ll]os) /, 'Av. de $1 ').replace(/\bDe (Las?|Los)\b/g, (m) => m.toLowerCase()).replace(/\bde (Las?|Los)\b/g, (m) => m.toLowerCase());

async function cruzar(a: string, b: string, caja: string, repoRoot: string): Promise<{ lat: number; lon: number } | null> {
  const nodos = await preguntar(consultaDelCruce([a, b], caja), repoRoot);
  return nodos ? centroDelCruce(nodos) : null;
}

/** De lo leído en la nota al punto en el mapa, con las calles de alrededor. */
export async function ubicarLugar(leido: LugarLeido, repoRoot: string): Promise<LugarUbicado | null> {
  const base = lookupOfflineEcuadorCoord(leido.canton) ?? { lat: -2.9001, lon: -79.0059 };
  const lado = leido.canton === 'cuenca' ? 0.085 : 0.05;
  const caja = [base.lat - lado, base.lon - lado, base.lat + lado, base.lon + lado].map((v) => v.toFixed(3)).join(',');
  let punto: { lat: number; lon: number } | null = null;
  let nombre = '';
  let exacto = true;
  let principales: string[] = [];
  if (leido.tipo === 'cruce') {
    punto = await cruzar(leido.calles[0], leido.calles[1], caja, repoRoot);
    nombre = `${corto(leido.calles[0])} y ${corto(leido.calles[1])}`;
    principales = [...leido.calles];
  } else if (leido.tipo === 'tramo') {
    const [via, desde, hasta] = leido.calles;
    const p = await cruzar(via, desde, caja, repoRoot);
    const q = await cruzar(via, hasta, caja, repoRoot);
    // Con una sola de las dos esquinas se sabe la zona, no el punto.
    if (p && !q) punto = p;
    if (q && !p) punto = q;
    exacto = Boolean(p && q);
    if (p && q && Math.hypot(...metros(p.lat, p.lon, q.lat, q.lon)) < 900) punto = { lat: (p.lat + q.lat) / 2, lon: (p.lon + q.lon) / 2 };
    nombre = `${corto(via)}, entre ${corto(desde)} y ${corto(hasta)}`;
    principales = [via, desde, hasta];
  } else {
    const hallado = await geocodeCuencaLocation(`${leido.nombre}, ${leido.canton[0]!.toUpperCase()}${leido.canton.slice(1)}`);
    // Lo hallado tiene que llamarse parecido: "Sala 5B" no puede acabar en cualquier parte.
    const deEl = plano(leido.nombre).split(/[^a-z0-9]+/).filter((p) => p.length > 4 && !/^(?:sector|parroquia|barrio|comunidad|recinto|calle|avenida|plaza|parque|cuenca)$/.test(p));
    punto = hallado && deEl.some((p) => plano(hallado.shortLabel).includes(p)) ? hallado : null;
    // Si solo encontró la ciudad, no encontró el sitio.
    if (punto && Math.hypot(...metros(punto.lat, punto.lon, base.lat, base.lon)) < 60) punto = null;
    nombre = leido.nombre;
    exacto = false;
  }
  if (!punto) return null;
  const alrededor = await preguntar(consultaDeAlrededor(punto.lat, punto.lon), repoRoot);
  if (!alrededor) return null;
  const calles = callesDelMapa(alrededor, punto.lat, punto.lon);
  if (calles.filter((c) => c.clase > 0).length < 3) return null;
  return { ...punto, nombre, exacto, principales, calles };
}

/** ¿Es la misma calle? "Av. De Las Américas" en la nota, "Avenida de las Américas" en el mapa. */
export function mismaCalle(enNota: string, enMapa: string): boolean {
  return Boolean(enMapa) && variantes(enNota).some((v) => new RegExp(v, 'i').test(enMapa));
}

export const consultaDeCiudad = (lat: number, lon: number): string => {
  const cerca = `around:3600,${lat.toFixed(4)},${lon.toFixed(4)}`;
  return `[out:json][timeout:25];(way(${cerca})["highway"~"^(motorway|trunk|primary|secondary)$"];way(${cerca})["waterway"="river"];);out tags geom;`;
};

/** Cuando la nota no da un punto: las avenidas y los ríos de Cuenca, sin marcar nada. */
export async function vistaDeCuenca(repoRoot: string): Promise<LugarUbicado | null> {
  const [lat, lon] = [-2.9012, -79.0052];
  const elementos = await preguntar(consultaDeCiudad(lat, lon), repoRoot);
  if (!elementos) return null;
  const calles = callesDelMapa(elementos, lat, lon);
  return calles.length < 12 ? null : { lat, lon, nombre: 'Cuenca', exacto: false, principales: [], calles, general: true };
}
