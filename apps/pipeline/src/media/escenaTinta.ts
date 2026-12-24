import { soltarMemoria } from '../utils/soltarMemoria.js';
import { prepararPapel, type FotoEnPapel } from './papelArrugado.js';
import { esVuelco } from '../editorial/vuelcos.js';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { rmSync } from 'node:fs';
import { Resvg } from '@resvg/resvg-js';
import satori from 'satori';
import sharp from 'sharp';
import type { IncidentDiagramArchetype } from './incidentDiagramGenerator.js';
import type { LoadedFonts } from './videoGenerator.js';

/**
 * Escenas de sucesos dibujadas en tinta sobre papel crema, a pantalla completa y con movimiento.
 * Se dibujan por código (sin gastar créditos) y solo muestran lo que dicen los datos de la nota.
 */

export type EscenaTinta =
  | 'choque-poste'
  | 'choque-dos'
  | 'choque-moto'
  | 'atropello'
  | 'vehiculo'
  | 'incendio'
  | 'incendio-casa'
  | 'incendio-arbol'
  | 'incendio-monte'
  | 'incendio-auto'
  | 'derrumbe'
  | 'agua'
  | 'patrulla'
  | 'cinta'
  | 'robo'
  | 'vecinos'
  | 'carcel'
  | 'estafa'
  | 'denuncia'
  | 'ambulancia'
  | 'bomberos'
  | 'desvio'
  | 'juzgado'
  | 'camara'
  | 'urna'
  | 'calendario'
  | 'grifo'
  | 'dinero'
  | 'hospital'
  | 'bus'
  | 'cajas'
  | 'rio'
  | 'portada'
  | 'lluvia'
  | 'cancha'
  | 'musica'
  | 'escuela'
  | 'municipio'
  | 'obra'
  | 'foco'
  | 'navidad'
  | 'motos'
  | 'radio'
  | 'computadora'
  | 'cifra'
  | 'lugar'
  | 'papel'
  | 'grafiti'
  | 'limpieza'
  | 'reportar'
  | 'mineria'
  | 'planilla';

const TINTA = '#231D19';
const PAPEL = '#F6ECD6';
const TERRACOTA = '#B4532F';
const OCRE = '#D9A441';
const SALVIA = '#8C9C78';
const PIZARRA = '#6B7B80';
const CALLE = '#4B4541';
const HUESO = '#FFFAEE';

const W = 1080;
const H = 1920;
/** Donde se apoyan las ruedas y los pies: por encima de los subtítulos (y=1025 en adelante). */
const SUELO = 985;
/** Movimiento a 24 cuadros; el temblor del trazo sigue a 5 por segundo, como en la animación dibujada. */
const FPS_DIBUJO = 24;
/** Los dibujos no llevan texto suelto: cargar las fuentes del sistema en cada cuadro era tiempo perdido. */
const SIN_FUENTES = { font: { loadSystemFonts: false } };

const plano = (s: string) =>
  String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

const TIPO: Record<IncidentDiagramArchetype, EscenaTinta> = {
  traffic_crash: 'vehiculo',
  fire_rescue: 'incendio',
  road_blockade_landslide: 'derrumbe',
  police_operation: 'patrulla',
  homicide_investigation: 'cinta',
  moto_robbery: 'robo',
  community_lynching: 'vecinos',
  jail_riot_turi: 'carcel',
  fraud_scam_commerce: 'estafa',
  citizen_denuncia: 'denuncia',
};

/** Escena principal. Sin un detalle claro en el texto se queda en la versión que no afirma nada de más. */
function escenaPrincipal(archetype: IncidentDiagramArchetype, texto: string): EscenaTinta {
  const t = plano(texto);
  if (archetype === 'traffic_crash') {
    if (/\batropell/.test(t)) return 'atropello';
    if (/\b(poste|arbol|muro|pared|parterre|barrera|guardavia)\b/.test(t)) return 'choque-poste';
    if (/\b(moto|motos|motocicleta|motociclista)\b/.test(t)) return 'choque-moto';
    if (/\b(dos|tres|varios) (vehiculos|carros|autos|buses)|choque (entre|multiple|frontal)|colision/.test(t)) return 'choque-dos';
    return 'vehiculo';
  }
  if (archetype === 'fire_rescue') {
    // Los bomberos también rescatan perros y abren puertas: sin fuego en el texto no se dibuja fuego.
    if (!/\b(incendi\w*|fuego|llamas|explosi\w*|exploto|quem\w*|conato|flagelo)\b/.test(t)) return 'bomberos';
    // Qué se quemó tiene que salir del texto; si no lo dice, solo hay fuego y humo.
    if (/\barbol(es)? (de navidad|navide)/.test(t)) return 'incendio-arbol';
    if (/\b(forestal\w*|bosque\w*|pajonal\w*|paramo|montana|cerro|vegetacion|matorral\w*)\b/.test(t)) return 'incendio-monte';
    if (/\b(vehiculo|auto|carro|camioneta|bus|camion)\b/.test(t)) return 'incendio-auto';
    if (/\b(casas?|viviendas?|bodegas?|local|locales|edificio|edificacion|departamento|hotel|fabrica|mercado|inmuebles?|taller|talleres|estructural)\b/.test(t)) return 'incendio-casa';
    return 'incendio';
  }
  if (archetype === 'road_blockade_landslide' && /\b(desbord|inunda|aluvion|creciente)/.test(t)) return 'agua';
  // Un cierre por desfile u obra no es un derrumbe: las rocas solo salen si el texto las nombra.
  if (archetype === 'road_blockade_landslide' && !/\b(derrumb\w*|desliz\w*|deslav\w*|alud\w*|rocas?|talud\w*|socavon\w*|material en la via)\b/.test(t)) return 'desvio';
  if (archetype === 'moto_robbery' && !/\b(moto|motos|motocicleta|motochorr\w*)\b/.test(t)) return 'patrulla';
  return TIPO[archetype];
}

/** Para los pasos 2 y 3 manda el dato que se lee en pantalla. */
function escenaDelDato(dato: string): EscenaTinta | null {
  const t = plano(dato);
  if (/\b(fiscal\w*|juez|jueza|juzgado|audiencia|sentencia\w*|prision preventiva|tribunal|juicio)\b/.test(t)) return 'juzgado';
  if (/\b(bombero\w*|casaca roja)\b/.test(t)) return 'bomberos';
  if (/\b(herid\w*|lesionad\w*|paramedic\w*|ambulancia|hospital\w*|casa de salud|atencion medica)\b/.test(t)) return 'ambulancia';
  if (/\b(policia\w*|patruller\w*|detenid\w*|aprehen\w*|captur\w*|operativos? (?:de control|policial\w*|conjunto\w*)|agentes)\b/.test(t)) return 'patrulla';
  if (/\b(camara\w*|video|videos|grabacion\w*|grabad\w*)\b/.test(t)) return 'camara';
  if (/\b(desvio\w*|via cerrada|cierre|cerrad\w*|congestion\w*|transito|ruta alterna|circulacion|forma parcial|paso (parcial|restringido)|un carril)\b/.test(t)) return 'desvio';
  if (/\b(vehiculo\w*|automovil|carro|camioneta|conductor\w*|perdi\w+ (el control|pista))\b/.test(t)) return 'vehiculo';
  if (/\b(vecin\w*|morador\w*|comuner\w*|ciudadan\w*)\b/.test(t)) return 'vecinos';
  return null;
}

/** Temas que no son sucesos: servicios, trámites, votaciones, salud. Del más concreto al más general. */
const ESCENA_DE_TEMA: ReadonlyArray<readonly [RegExp, EscenaTinta]> = [
  [/\b(limpi\w*|limpiez\w*)\b.*\b(grafit\w*|arcos?|muros?|paredes?|fachadas?)\b|\b(solventes?|restaura\w*)\b/, 'limpieza'],
  [/\b(grafit\w*|grafiti\w*|vandal\w*|pintarraje\w*)\b/, 'grafiti'],
  [/\b(planillas?|facturas?|cobros?|cobraron|tasas? de (?:recoleccion|basura|aseo))\b/, 'planilla'],
  [/\b(consulta popular|eleccion\w*|votacion\w*|sufragio|referendum|papeleta\w*|urnas?|cne|consejo nacional electoral|candidat\w*)\b/, 'urna'],
  [/\b(mineri\w*|miner[oa]s?|bocamina\w*|motobombas?|extraccion de oro)\b/, 'mineria'],
  [/\b(futbol|deportivo cuenca|liga ?pro|partido|gol(?:es)?|campeon\w*|deportistas?|olimpiadas?|torneo|hexagonal|arbitraje|entrenador|atletic\w*)\b/, 'cancha'],
  [/\b(villancico\w*|orquesta|orchestra|musica\w*|concierto\w*|recital|festival|coro|banda)\b/, 'musica'],
  [/\b(agua potable|corte\w* de agua|suspension del servicio de agua|etapa ep|tuberia\w*)\b/, 'grifo'],
  [/\b(donacion\w*|centros? de acopio|damnificad\w*|ayuda humanitaria|viveres|kits?)\b/, 'cajas'],
  [/\b(desbord\w*|inunda\w*|aluvion\w*)\b/, 'agua'],
  [/\b(informatic\w*|digital\w*|hacke\w*|aplicacion movil|app|plataforma\w*|portal web|pagina web|internet|servidores|en linea)\b/, 'computadora'],
  [/\b(lluvias?|tormentas?|inamhi|temporal|precipitacion\w*|granizo|invernal|fenomeno de el nino)\b/, 'lluvia'],
  [/\b(dos (?:ocupantes|personas) en moto\w*|motocicletas?|motos?|motociclistas?)\b/, 'motos'],
  [/\b(luces|led|energia|luz electrica|apagon\w*|centrosur|cortes? de luz|planta solar)\b/, 'foco'],
  [/\bhorarios?\b/, 'calendario'],
  [/\b(navidad|navide\w*|pase del nino|papa noel|ano nuevo|fin de ano)\b/, 'navidad'],
  [/\b(bus|buses|tranvia|transporte (publico|urbano)|pasajes|(precio|tarifa|valor) del pasaje)\b/, 'bus'],
  [/\b(hospital\w*|centro de salud|clinica|medicamento\w*|pacientes?|vacuna\w*|gastroenter\w*|dengue|farmacia\w*|cirugia\w*)\b/, 'hospital'],
  [/\b(corte constitucional|corte nacional|dictamen|recusacion|demandas?|jueces|coip|delitos?|corrupcion|legal(?:es)?|multas?|reformas?)\b/, 'juzgado'],
  [/\b(escuela\w*|colegio\w*|unidad educativa|estudiant\w*|docente\w*|universidad\w*|clases|aulas?)\b/, 'escuela'],
  [/\b(radio|radial|medio de comunicacion|periodis\w*|programa radial|prensa)\b/, 'radio'],
  [/\b(dolares|usd|\d+ millones|presupuesto|impuesto\w*|credito\w*|precio\w*|tarifa\w*|tasas?|cobr(?:o|os|ado|aron|ar)|sueldo\w*|bono|predio\w*|decimos?|deuda)\b/, 'dinero'],
  [/\b(maquinaria|equipos camineros|excavadora\w*|obras?|construccion|avance del|rehabilitacion|asfalta\w*|mantenimiento)\b/, 'obra'],
  [/\b(rios?|cuencas? hidricas?|fuentes? (hidricas?|de agua)|paramos?|quebradas?)\b/, 'rio'],
  [/\b(via|vias|carretera\w*|autopista|puentes?(?! roto)|bache\w*|calzada)\b/, 'desvio'],
  [/\b(alcald\w*|vicealcald\w*|concej\w*|municipi\w*|prefect\w*|gobernador\w*|gobernacion|ordenanza\w*|asamble\w*|ministeri\w*|cabildo)\b/, 'municipio'],
  [/\b(horario\w*|feriado|plazo\w*|calendario|convocatoria|convoque|cronograma|inscripcion\w*|(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre) de 20\d\d)\b/, 'calendario'],
];

const escenaDeTema = (texto: string): EscenaTinta | null => ESCENA_DE_TEMA.find(([re]) => re.test(plano(texto)))?.[1] ?? null;

const temaSinAccidente = (titulo: string): EscenaTinta | null => {
  const e = escenaDelDato(titulo);
  return e && !SOLO_SI_ES_EL_HECHO.includes(e) ? e : null;
};

/** Dos escenas distintas para contar una nota en el resumen del día: qué pasó y el dato útil. */
export function escenasParaResumen(input: {
  archetype: IncidentDiagramArchetype | null;
  title: string;
  dato: string;
  textoCompleto: string;
}): { hecho: EscenaTinta; dato: EscenaTinta; colorVehiculo: string; volcado: boolean } {
  const hecho = input.archetype
    ? escenaPrincipal(input.archetype, input.textoCompleto)
    : escenaDeTema(input.title) ?? temaSinAccidente(input.title) ?? (cifraDestacada(input.title) ? 'cifra' : null) ?? 'lugar';
  // "No hubo heridos" no se ilustra con una ambulancia.
  const sinVictimas = /\b(no se (registr|report)\w+|no hubo|sin) (?:\w+ ){0,2}(herid|victima|fallecid|lesionad)/.test(plano(input.dato));
  const respaldo: EscenaTinta = hecho.startsWith('incendio') ? 'bomberos' : 'lugar';
  // Un "vehículo interceptado" no es un carro averiado: esas escenas solo salen si la noticia es de eso.
  const delDato = escenaDelDato(input.dato);
  const cabe = delDato && (!SOLO_SI_ES_EL_HECHO.includes(delDato) || hecho === 'vehiculo' || hecho.startsWith('choque'));
  const propuesta = sinVictimas ? respaldo : (cabe ? delDato : null) ?? escenaDeTema(input.dato) ?? respaldo;
  const dato = propuesta !== hecho ? propuesta : respaldo !== hecho ? respaldo : 'vecinos';
  return { hecho, dato, colorVehiculo: colorDelVehiculo(input.textoCompleto), volcado: esVuelco(input.textoCompleto) };
}

/** La cifra que vale la pena mostrar en grande. Los años y las fechas no cuentan. */
export function cifraDestacada(texto: string): string {
  const limpio = texto
    .replace(/\b\d{1,2}(?:\s(?:y|o|al)\s\d{1,2})?\s+de\s+(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|sept?iembre|octubre|noviembre|diciembre)\b/gi, ' ')
    .replace(/\b(?:1[5-9]|20)\d\d\b/g, ' ')
    .replace(/\b(?:km|kilómetros?)\s?\d+(?:\s(?:y|al|a|o)\s\d+)?/gi, ' ')
    .replace(/\b(?:ECU|E|artículo|art\.?|avenida|av\.?|calle|zona|línea)\s?\d+\b/gi, ' ');
  const m = limpio.match(/(\$|USD)?\s?(\d{1,3}(?:[.,]\d{3})+|\d+(?:[.,:]\d+)?)\s?(%)?/);
  if (!m) return '';
  const cifra = `${m[1] ? '$' : ''}${m[2]}${m[3] ?? ''}`;
  return cifra.length >= 2 && cifra.length <= 9 ? cifra : '';
}

/** Estas escenas afirman algo grave: solo salen si la noticia es de eso. */
const SOLO_SI_ES_EL_HECHO: readonly EscenaTinta[] = ['vehiculo', 'incendio', 'derrumbe', 'cinta', 'robo', 'atropello'];

/** Dibujo para una frase suelta, sin repetir los ya usados en el video. */
export function escenaParaFrase(frase: string, usadas: readonly EscenaTinta[]): EscenaTinta {
  const t = plano(frase);
  const sinVictimas = /\b(no se (registr|report)\w+|no hubo|sin) (?:\w+ ){0,2}(herid|victima|fallecid|lesionad)/.test(t);
  const deAccidente = usadas[0] === 'vehiculo' || Boolean(usadas[0]?.startsWith('choque'));
  const delDato = sinVictimas ? null : escenaDelDato(frase);
  const temas = ESCENA_DE_TEMA.filter(([re]) => re.test(t)).map(([, e]) => e);
  const candidatas: Array<EscenaTinta | null | false> = [
    // En un incendio sin víctimas se muestra a quienes lo apagaron.
    sinVictimas && Boolean(usadas[0]?.startsWith('incendio')) && 'bomberos',
    delDato && delDato !== 'vecinos' && (deAccidente || !SOLO_SI_ES_EL_HECHO.includes(delDato)) ? delDato : null,
    cifraDestacada(frase) && !temas.some((e) => e === 'dinero' || e === 'urna') ? 'cifra' : null,
    ...temas,
    /\b(sector|parroquia\w*|barrio|calle|avenida|av|plaza|mercado|canton|provincia|kilometro|km|centro historico|ubicad\w*|sede)\b/.test(t) && 'lugar',
    /\b(vecin\w*|ciudadan\w*|familias?|personas|usuarios?|poblacion|comunidad|afectad\w*|jovenes|ninos|menores|socios|expertos|participa\w*)\b/.test(t) && 'vecinos',
    'lugar',
    'vecinos',
    'calendario',
  ];
  return candidatas.find((e): e is EscenaTinta => Boolean(e) && !usadas.includes(e as EscenaTinta)) ?? usadas[0] ?? 'lugar';
}

export function elegirEscenaTinta(input: {
  archetype: IncidentDiagramArchetype;
  title: string;
  keyPoints?: readonly string[];
  paso: 1 | 2 | 3;
}): { escena: EscenaTinta; dato: string; colorVehiculo: string } {
  const datos = (input.keyPoints || []).map((k) => k.replace(/\s+/g, ' ').trim()).filter((k) => k.length >= 10);
  const todo = `${input.title}. ${datos.join('. ')}`;
  const principal = escenaPrincipal(input.archetype, todo);
  const usadas: EscenaTinta[] = [principal];
  let escena = principal;
  for (let p = 2; p <= input.paso; p++) {
    const propuesta = datos[p - 1] ? escenaDelDato(datos[p - 1]!) : null;
    // Sin dato visual propio: el paso 2 se acerca a la escena principal y el 3 muestra el lugar.
    escena = propuesta && !usadas.includes(propuesta) ? propuesta : p === 2 ? principal : 'lugar';
    usadas.push(escena);
  }
  return {
    escena,
    // Sin dato para este paso se repite el titular: nunca una frase inventada.
    dato: datos[input.paso - 1] || input.title.replace(/\s+/g, ' ').trim(),
    colorVehiculo: colorDelVehiculo(todo),
  };
}

const COLORES: Array<[RegExp, string]> = [
  [/verde/, '#6F8A5E'],
  [/roj[oa]/, '#B23A2A'],
  [/blanc[oa]/, '#F1EADC'],
  [/negr[oa]/, '#3A3532'],
  [/azul/, '#5C7690'],
  [/amarill[oa]/, '#E0B23E'],
  [/(gris|plom[oa]|plateado)/, '#9A9A94'],
];

function colorDelVehiculo(texto: string): string {
  const m = plano(texto).match(
    /\b(?:vehiculo|auto|automovil|carro|camioneta|chevrolet|kia|hyundai|toyota|mazda|nissan|suzuki|ford|jeep|trooper)\b[^.,;]{0,40}?\b(verde|roj[oa]|blanc[oa]|negr[oa]|azul|amarill[oa]|gris|plom[oa]|plateado)\b/
  );
  const color = m && COLORES.find(([re]) => re.test(m[1]!));
  return color ? color[1] : OCRE;
}

// ---------------------------------------------------------------------------------------------------------------------
// Trazo a mano: cada punto tiembla un poco y el temblor cambia pocas veces por segundo, como en la animación dibujada.

type P = readonly [number, number];

function azar(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

class Lapiz {
  private n = 0;
  constructor(private readonly hervor: number) {}

  private punto([x, y]: P, fuerza: number): P {
    this.n += 1;
    const s = this.n * 7.3 + this.hervor * 91.7;
    return [x + (azar(s) - 0.5) * fuerza, y + (azar(s + 3.1) - 0.5) * fuerza];
  }

  private ruta(pts: readonly P[], cerrada: boolean, suave: boolean, fuerza: number): string {
    const q = pts.map((p) => this.punto(p, fuerza));
    const f = (v: number) => v.toFixed(1);
    if (!suave) return `M${q.map(([x, y]) => `${f(x)} ${f(y)}`).join('L')}${cerrada ? 'Z' : ''}`;
    const n = q.length;
    const en = (i: number): P => (cerrada ? q[(i + n) % n]! : q[Math.max(0, Math.min(n - 1, i))]!);
    let d = `M${f(q[0]![0])} ${f(q[0]![1])}`;
    for (let i = 0; i < (cerrada ? n : n - 1); i++) {
      const [a, b, c, e] = [en(i - 1), en(i), en(i + 1), en(i + 2)];
      d += `C${f(b[0] + (c[0] - a[0]) / 6)} ${f(b[1] + (c[1] - a[1]) / 6)} ${f(c[0] - (e[0] - b[0]) / 6)} ${f(c[1] - (e[1] - b[1]) / 6)} ${f(c[0])} ${f(c[1])}`;
    }
    return cerrada ? `${d}Z` : d;
  }

  /** Mancha de color un poco corrida respecto de la línea, como una impresión en dos tintas. */
  forma(pts: readonly P[], color: string, o: { suave?: boolean; grosor?: number; corrida?: number; fuerza?: number } = {}): string {
    const d = this.ruta(pts, true, Boolean(o.suave), o.fuerza ?? 3.2);
    const c = o.corrida ?? 5;
    const g = o.grosor ?? 6;
    return `<path d="${d}" fill="${color}" transform="translate(${c} ${c})"/>${g ? `<path d="${d}" fill="none" stroke="${TINTA}" stroke-width="${g}" stroke-linejoin="round"/>` : ''}`;
  }

  linea(pts: readonly P[], grosor = 6, color = TINTA, suave = false): string {
    return `<path d="${this.ruta(pts, false, suave, 3)}" fill="none" stroke="${color}" stroke-width="${grosor}" stroke-linecap="round" stroke-linejoin="round"/>`;
  }

  caja(x: number, y: number, w: number, h: number, color: string, o: { grosor?: number; corrida?: number } = {}): string {
    return this.forma([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], color, o);
  }

  circulo(x: number, y: number, r: number, color: string, o: { grosor?: number; corrida?: number } = {}): string {
    const pts = Array.from({ length: 10 }, (_, i): P => {
      const a = (i / 10) * Math.PI * 2;
      return [x + Math.cos(a) * r, y + Math.sin(a) * r];
    });
    return this.forma(pts, color, { ...o, suave: true, fuerza: Math.min(3, r * 0.12) });
  }
}

const en = (x: number, y: number, contenido: string, o: { giro?: number; escala?: number; espejo?: boolean } = {}) =>
  `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${(o.giro ?? 0).toFixed(2)}) scale(${(o.espejo ? -1 : 1) * (o.escala ?? 1)} ${o.escala ?? 1})">${contenido}</g>`;

const entre = (v: number) => Math.max(0, Math.min(1, v));
const frena = (v: number) => 1 - (1 - entre(v)) ** 3;
const suaviza = (v: number) => entre(v) ** 2 * (3 - 2 * entre(v));
const acelera = (v: number) => entre(v) ** 1.6;

// ---------------------------------------------------------------------------------------------------------------------
// Objetos. Origen en el suelo, al centro del objeto.

function rueda(l: Lapiz, x: number, giro: number, r = 46): string {
  const rayos = [0, 60, 120]
    .map((a) => {
      const t = ((a + giro) * Math.PI) / 180;
      const [c, s] = [Math.cos(t) * r * 0.42, Math.sin(t) * r * 0.42];
      return l.linea([[x - c, -r - s], [x + c, -r + s]], 4);
    })
    .join('');
  return l.circulo(x, -r, r, '#38322E', { corrida: 0 }) + l.circulo(x, -r, r * 0.5, HUESO, { grosor: 4, corrida: 0 }) + rayos;
}

function auto(l: Lapiz, color: string, giro: number, o: { golpe?: number; alto?: boolean } = {}): string {
  const g = (o.golpe ?? 0) * 46;
  const t = o.alto ? 34 : 0;
  const carroceria: P[] = [
    [-262, -70], [-266, -150], [-238, -176], [-176, -184], [-128, -268 - t], [72, -268 - t], [136, -186],
    [226 - g * 0.6, -172 - g * 0.5], [262 - g, -146 - g * 0.2], [266 - g * 1.1, -70],
  ];
  return (
    l.forma(carroceria, color, { grosor: 7 }) +
    l.forma([[-150, -186], [-114, -248 - t], [-30, -248 - t], [-30, -186]], '#DCE3DC', { grosor: 5, corrida: 3 }) +
    l.forma([[-12, -186], [-12, -248 - t], [60, -248 - t], [104, -186]], '#DCE3DC', { grosor: 5, corrida: 3 }) +
    l.linea([[-20, -180], [-20, -84]], 5) +
    l.linea([[-2, -152], [24, -152]], 6) +
    l.linea([[-256, -112], [250 - g, -112]], 4) +
    l.forma([[232 - g, -150], [258 - g, -146], [258 - g, -124], [232 - g, -126]], '#F3D27A', { grosor: 4, corrida: 1 }) +
    l.forma([[-264, -150], [-244, -152], [-244, -122], [-264, -122]], TERRACOTA, { grosor: 4, corrida: 1 }) +
    rueda(l, -160, giro) +
    rueda(l, 158 - g * 0.3, giro)
  );
}

function sirena(l: Lapiz, x: number, y: number, t: number): string {
  const izq = Math.floor(t * 5) % 2 === 0;
  const rayos = [-150, -115, -65, -30]
    .map((a) => {
      const r = (a * Math.PI) / 180;
      return l.linea([[x + Math.cos(r) * 62, y - 14 + Math.sin(r) * 46], [x + Math.cos(r) * 104, y - 14 + Math.sin(r) * 82]], 7, izq ? TERRACOTA : PIZARRA);
    })
    .join('');
  return l.caja(x - 46, y - 24, 46, 24, izq ? '#D64B30' : HUESO, { corrida: 0, grosor: 5 }) + l.caja(x, y - 24, 46, 24, izq ? HUESO : '#5C7690', { corrida: 0, grosor: 5 }) + rayos;
}

function patrulla(l: Lapiz, giro: number, t: number): string {
  return (
    auto(l, HUESO, giro) +
    l.forma([[-256, -150], [244, -150], [250, -116], [-258, -116]], PIZARRA, { grosor: 4, corrida: 0 }) +
    l.linea([[-20, -180], [-20, -84]], 5) +
    sirena(l, -28, -270, t)
  );
}

function furgon(l: Lapiz, giro: number, t: number, tipo: 'ambulancia' | 'bomberos'): string {
  const color = tipo === 'ambulancia' ? HUESO : '#C24530';
  const cuerpo =
    l.forma([[-300, -70], [-300, -330], [96, -330], [96, -70]], color, { grosor: 7 }) +
    l.forma([[96, -70], [96, -282], [196, -282], [262, -178], [286, -168], [286, -70]], color, { grosor: 7 }) +
    l.forma([[122, -184], [122, -258], [184, -258], [230, -184]], '#DCE3DC', { grosor: 5, corrida: 3 }) +
    l.forma([[262, -150], [284, -148], [284, -122], [262, -122]], '#F3D27A', { grosor: 4, corrida: 1 });
  const detalle =
    tipo === 'ambulancia'
      ? l.caja(-300, -146, 396, 28, TERRACOTA, { corrida: 0, grosor: 4 }) +
        l.forma(
          [[-122, -300], [-82, -300], [-82, -264], [-46, -264], [-46, -226], [-82, -226], [-82, -190], [-122, -190], [-122, -226], [-158, -226], [-158, -264], [-122, -264]],
          TERRACOTA,
          { grosor: 5, corrida: 2 }
        )
      : l.caja(-272, -214, 336, 92, '#E9DDC4', { corrida: 0, grosor: 5 }) +
        [-188, -104, -20].map((x) => l.linea([[x, -210], [x, -126]], 5)).join('') +
        l.linea([[-316, -352], [120, -352]], 8) +
        l.linea([[-316, -378], [120, -378]], 8) +
        Array.from({ length: 9 }, (_, i) => l.linea([[-300 + i * 50, -352], [-300 + i * 50, -378]], 5)).join('');
  return cuerpo + detalle + sirena(l, 146, -284, t) + rueda(l, -196, giro, 50) + rueda(l, 178, giro, 50);
}

function moto(l: Lapiz, giro: number, conductor: string | null): string {
  const base =
    l.forma([[-92, -96], [-20, -124], [58, -124], [84, -92], [30, -58], [-46, -56]], '#38322E', { grosor: 6 }) +
    l.forma([[-6, -136], [58, -146], [80, -116], [6, -108]], TERRACOTA, { grosor: 5 }) +
    l.linea([[72, -128], [92, -176], [66, -188]], 8) +
    l.linea([[84, -120], [120, -48]], 9) +
    rueda(l, -108, giro, 46) +
    rueda(l, 120, giro, 46);
  if (!conductor) return base;
  return (
    base +
    l.forma([[-58, -126], [-46, -232], [4, -248], [30, -190], [4, -128]], conductor, { suave: true, grosor: 6 }) +
    l.linea([[4, -216], [52, -178], [74, -184]], 15) +
    l.linea([[-24, -128], [34, -108], [22, -48]], 17) +
    l.circulo(2, -286, 36, '#38322E') +
    l.forma([[12, -304], [40, -296], [38, -274], [10, -276]], '#DCE3DC', { grosor: 4, corrida: 1 })
  );
}

function persona(l: Lapiz, ropa: string, o: { paso?: number; brazo?: 'abajo' | 'telefono' | 'alto'; sombrero?: boolean; chaleco?: boolean } = {}): string {
  const a = Math.sin((o.paso ?? 0) * Math.PI * 2) * 26;
  const quieto = o.paso === undefined;
  const pie = quieto ? 17 : a;
  const brazo =
    o.brazo === 'telefono'
      ? l.linea([[36, -206], [66, -170], [50, -232]], 15) + l.caja(38, -262, 24, 40, '#38322E', { corrida: 0, grosor: 4 })
      : o.brazo === 'alto'
        ? l.linea([[36, -210], [82, -250], [96, -312]], 15)
        : l.linea([[36, -206], [50, -150], [44, -108]], 15);
  return (
    l.linea([[-14, -104], [-14 - pie * 0.5, -52], [-14 - pie, -4]], 20) +
    l.linea([[14, -104], [14 + pie * 0.5, -52], [14 + pie, -4]], 20) +
    l.linea([[-36, -206], [-52, -152], [-46, -110]], 15) +
    l.forma([[-40, -96], [-46, -200], [-24, -232], [24, -232], [46, -200], [40, -96]], ropa, { grosor: 6 }) +
    (o.chaleco ? l.linea([[-42, -168], [42, -168]], 11, '#F3D27A') + l.linea([[-41, -136], [41, -136]], 11, '#F3D27A') : l.linea([[0, -228], [0, -100]], 4)) +
    brazo +
    l.circulo(0, -266, 32, '#C58A62') +
    (o.sombrero
      ? l.forma([[-58, -278], [58, -278], [34, -290], [28, -326], [-28, -326], [-34, -290]], HUESO, { grosor: 5, corrida: 2 }) + l.linea([[-32, -291], [32, -291]], 8)
      : l.forma([[-34, -262], [-36, -290], [-8, -306], [26, -298], [36, -272], [14, -282]], '#38322E', { suave: true, grosor: 3, corrida: 0 }))
  );
}

function poste(l: Lapiz): string {
  return (
    l.forma([[-17, 0], [-11, -560], [11, -560], [17, 0]], '#C9C0AF', { grosor: 7 }) +
    l.forma([[-92, -528], [92, -528], [92, -510], [-92, -510]], '#8A6A4C', { grosor: 5 }) +
    [-76, 0, 76].map((x) => l.caja(x - 7, -552, 14, 24, HUESO, { corrida: 1, grosor: 4 })).join('')
  );
}

function casa(l: Lapiz, color: string, w = 330, h = 240): string {
  const m = w / 2;
  return (
    l.caja(-m, -h, w, h, color, { grosor: 7 }) +
    l.forma([[-m - 34, -h], [-m + 40, -h - 108], [m - 40, -h - 108], [m + 34, -h]], TERRACOTA, { grosor: 7 }) +
    Array.from({ length: 6 }, (_, i) => {
      const f = (i + 0.5) / 6;
      return l.linea([[-m + 48 + f * (w - 96), -h - 100], [-m - 18 + f * (w + 36), -h - 8]], 4);
    }).join('') +
    l.caja(-34, -128, 68, 128, '#7A5A41', { grosor: 5 }) +
    l.caja(-m + 34, -176, 66, 70, '#DCE3DC', { grosor: 5 }) +
    l.caja(m - 100, -176, 66, 70, '#DCE3DC', { grosor: 5 })
  );
}

function humo(l: Lapiz, t: number, o: { alto?: number; color?: string; cuantos?: number } = {}): string {
  const n = o.cuantos ?? 6;
  const alto = o.alto ?? 330;
  return Array.from({ length: n }, (_, i) => {
    const f = (t * 0.42 + i / n) % 1;
    const r = 22 + f * 58;
    return `<g opacity="${(0.92 * (1 - f * f)).toFixed(2)}">${l.circulo(Math.sin(f * 5 + i) * 26 + f * 60, -f * alto, r, o.color ?? '#A89F94', { grosor: 5, corrida: 3 })}</g>`;
  }).join('');
}

function llama(l: Lapiz, t: number, s: number, fase: number): string {
  const v = 1 + Math.sin(t * 13 + fase) * 0.13;
  const d = Math.sin(t * 9 + fase) * 12;
  return en(
    0, 0,
    l.forma([[-52, 0], [-60, -62], [-30, -98 * v], [-22 + d, -176 * v], [14, -118], [30 + d, -146 * v], [58, -66], [46, 0]], '#D8562B', { suave: true }) +
      l.forma([[-26, 0], [-30, -40], [-4 + d * 0.5, -96 * v], [24, -44], [22, 0]], '#F0BC4C', { suave: true, grosor: 4 }),
    { escala: s }
  );
}

function cono(l: Lapiz): string {
  return l.forma([[-30, -8], [-9, -92], [9, -92], [30, -8]], '#D8562B') + l.linea([[-20, -46], [20, -46]], 11, HUESO) + l.caja(-42, -12, 84, 12, '#D8562B', { corrida: 0 });
}

function cinta(l: Lapiz, x1: number, x2: number, y: number, t: number): string {
  const n = 16;
  const onda = (f: number) => Math.sin(f * Math.PI) * 26 + Math.sin(f * 9 + t * 5) * 7;
  const pasos = Array.from({ length: n + 1 }, (_, i) => i / n);
  const arriba = pasos.map((f): P => [x1 + (x2 - x1) * f, y + onda(f)]);
  const abajo = pasos.map((f): P => [x1 + (x2 - x1) * f, y + onda(f) + 40]).reverse();
  return (
    l.forma([...arriba, ...abajo], '#F0BC3F', { corrida: 0, grosor: 5 }) +
    pasos
      .slice(0, -1)
      .filter((_, i) => i % 2 === 0)
      .map((f) => {
        const x = x1 + (x2 - x1) * f;
        const y0 = y + onda(f);
        return `<path d="M${x + 24} ${y0 + 3}L${x + 46} ${y0 + 3}L${x + 26} ${y0 + 37}L${x + 4} ${y0 + 37}Z" fill="${TINTA}"/>`;
      })
      .join('')
  );
}

function impacto(l: Lapiz, x: number, y: number, f: number): string {
  if (f <= 0 || f >= 1) return '';
  return [-160, -128, -96, -60, -24, 12]
    .map((a, i) => {
      const r = (a * Math.PI) / 180;
      const r1 = 40 + f * 120;
      const r2 = r1 + 70 * (1 - f) + (i % 2) * 20;
      return l.linea([[x + Math.cos(r) * r1, y + Math.sin(r) * r1], [x + Math.cos(r) * r2, y + Math.sin(r) * r2]], 11, i % 2 ? TERRACOTA : TINTA);
    })
    .join('');
}

function roca(l: Lapiz, r: number, giro: number): string {
  return en(0, 0, l.forma([[-r, r * 0.2], [-r * 0.6, -r * 0.7], [r * 0.2, -r], [r, -r * 0.2], [r * 0.7, r * 0.7], [-r * 0.4, r * 0.8]], '#8A7B6A') + l.linea([[-r * 0.3, -r * 0.3], [r * 0.1, 0]], 4), { giro });
}

// ---------------------------------------------------------------------------------------------------------------------
// Fondo: papel, cerros, tejados y calle. Sin luces de estudio ni degradados.

export type FondoTinta = 'ciudad' | 'via' | 'cerros';

/** Franja de color arriba: sostiene el rótulo blanco de la marca. */
const aguada = (l: Lapiz) =>
  l.forma([[-40, -40], [W + 40, -40], [W + 40, 262], [860, 288], [640, 266], [420, 292], [190, 270], [-40, 284]], SALVIA, { suave: true, grosor: 0, corrida: 0, fuerza: 2 });

function fondo(l: Lapiz, tipo: FondoTinta, camara = 0, baja = 0, conAguada = true, vida = ''): string {
  const cerro = (y: number, alto: number, color: string, semilla: number, dx: number) => {
    const pts = Array.from({ length: 9 }, (_, i): P => [-120 + i * 165 + dx, y - alto * (0.35 + 0.65 * azar(semilla + i * 2.7))]);
    return l.forma([[-160, SUELO], ...pts, [W + 160, SUELO]], color, { suave: true, grosor: 5, corrida: 6 });
  };
  const casitas =
    tipo === 'ciudad'
      ? [70, 226, 372, 700, 846, 1004]
          .map((x, i) => {
            const h = 96 + azar(i + 4) * 74;
            const w = 128 + azar(i + 9) * 34;
            const c = [HUESO, '#E8C98F', '#E3D3B4', '#D9A68A'][i % 4]!;
            return en(
              x + camara, 886,
              l.caja(-w / 2, -h, w, h, c, { grosor: 5, corrida: 4 }) +
                l.forma([[-w / 2 - 14, -h], [-w / 2 + 20, -h - 44], [w / 2 - 20, -h - 44], [w / 2 + 14, -h]], TERRACOTA, { grosor: 5, corrida: 4 }) +
                l.caja(-w / 2 + 20, -h + 26, 26, 34, '#DCE3DC', { grosor: 4, corrida: 1 }) +
                l.caja(w / 2 - 46, -h + 26, 26, 34, '#DCE3DC', { grosor: 4, corrida: 1 })
            );
          })
          .join('')
      : tipo === 'via'
        ? [40, 190, 900, 1040]
            .map((x, i) => en(x + camara, 890, l.linea([[0, 0], [0, -70]], 9) + l.circulo(0, -104, 44 + azar(i) * 16, SALVIA, { grosor: 5 })))
            .join('')
        : '';
  return (
    `<rect width="${W}" height="${H}" fill="${PAPEL}"/>` +
    (conAguada ? aguada(l) : '') +
    `<g transform="translate(0 ${baja})">` +
    vida +
    cerro(800, 170, '#C9CDB2', 11, camara * 0.25) +
    cerro(870, 130, SALVIA, 37, camara * 0.5) +
    casitas +
    l.forma([[-40, 886], [W + 40, 886], [W + 40, 940], [-40, 940]], '#E3CFA4', { grosor: 6, corrida: 0 }) +
    `<rect y="940" width="${W}" height="${H - 940}" fill="${CALLE}"/>` +
    l.linea([[-20, 940], [W + 20, 940]], 7) +
    Array.from({ length: 7 }, (_, i) => {
      const x = i * 220 - 220;
      return `<rect x="${x.toFixed(1)}" y="1366" width="118" height="15" rx="5" fill="#D9C58F" opacity="0.75"/>`;
    }).join('') +
    '</g>'
  );
}

// ---------------------------------------------------------------------------------------------------------------------

/** Números trazados a mano, en una caja de 60 por 100. */
const TRAZOS: Record<string, readonly (readonly P[])[]> = {
  '0': [[[30, 0], [54, 18], [56, 52], [50, 84], [30, 100], [10, 84], [4, 50], [8, 16], [30, 0]]],
  '1': [[[12, 22], [34, 0], [34, 100]], [[14, 100], [54, 100]]],
  '2': [[[6, 24], [16, 4], [40, 0], [54, 20], [46, 46], [6, 100], [56, 100]]],
  '3': [[[8, 6], [40, 0], [52, 20], [42, 42], [24, 46], [48, 54], [54, 78], [36, 100], [6, 92]]],
  '4': [[[42, 100], [42, 0], [4, 66], [58, 66]]],
  '5': [[[52, 0], [14, 0], [10, 42], [38, 38], [54, 62], [44, 92], [22, 100], [6, 90]]],
  '6': [[[46, 2], [20, 22], [6, 62], [20, 96], [44, 94], [54, 70], [40, 50], [18, 54], [8, 70]]],
  '7': [[[6, 0], [54, 0], [26, 100]]],
  '8': [[[30, 46], [10, 28], [22, 2], [44, 6], [48, 28], [30, 46], [8, 68], [16, 96], [42, 98], [54, 74], [30, 46]]],
  '9': [[[50, 40], [30, 52], [8, 36], [14, 6], [40, 0], [52, 22], [50, 60], [34, 100]]],
  '%': [[[54, 0], [6, 100]], [[14, 4], [24, 14], [14, 26], [4, 14], [14, 4]], [[46, 74], [56, 86], [46, 98], [36, 86], [46, 74]]],
  '$': [[[52, 20], [30, 8], [8, 24], [28, 48], [52, 70], [32, 92], [6, 80]], [[30, -8], [30, 108]]],
  '.': [[[8, 96], [10, 100]]],
  ',': [[[12, 94], [4, 114]]],
  ':': [[[10, 34], [12, 38]], [[10, 76], [12, 80]]],
};

function numeroAMano(l: Lapiz, texto: string, ancho: number, alto: number, avance: number): string {
  const paso = (c: string) => (/[.,:]/.test(c) ? 30 : 74);
  const total = [...texto].reduce((a, c) => a + paso(c), 0) - 14;
  const k = Math.min(ancho / total, alto / 100);
  let x = (-total * k) / 2;
  return [...texto]
    .map((c, i) => {
      const f = frena(avance * 1.6 - i * 0.14);
      const g = (TRAZOS[c] ?? []).map((tr) => l.linea(tr.map(([a, b]): P => [x + a * k, (b - 50) * k + (1 - f) * 40]), 15 * Math.max(0.8, Math.min(1.7, k)), TERRACOTA)).join('');
      x += paso(c) * k;
      return f > 0 ? `<g opacity="${f.toFixed(2)}">${g}</g>` : '';
    })
    .join('');
}

/** Muro de piedra, con arcos si es un puente, y rayones que aparecen o se borran. */
function muroRayado(l: Lapiz, arcos: boolean, rayado: number, alReves: boolean): string {
  const [x0, x1, arriba, base] = [-60, W + 60, 610, SUELO + 8];
  const piedras = Array.from({ length: 34 }, (_, i) => {
    const x = x0 + 40 + azar(i + 3) * (x1 - x0 - 80);
    const y = arriba + 84 + azar(i + 51) * (base - arriba - 110);
    const r = 13 + azar(i + 21) * 13;
    return l.forma([[x - r, y], [x - r * 0.5, y - r * 0.7], [x + r * 0.7, y - r * 0.6], [x + r, y + r * 0.2], [x, y + r * 0.7]], i % 3 ? '#A9AFA6' : '#C9B18A', { suave: true, grosor: 3, corrida: 1 });
  }).join('');
  const medioPunto = (x: number, r: number) => Array.from({ length: 11 }, (_, i): P => [x - Math.cos((i * Math.PI) / 10) * r, base - 112 - Math.sin((i * Math.PI) / 10) * r]);
  const huecos = arcos
    ? [150, 540, 930].map((x) => l.forma([[x - 146, base], ...medioPunto(x, 146), [x + 146, base]], '#D9B98A', { grosor: 5, corrida: 0 }) + l.forma([[x - 122, base], ...medioPunto(x, 122), [x + 122, base]], '#5D5650', { grosor: 8, corrida: 0 })).join('')
    : '';
  // Garabatos: no forman letras ni firmas de nadie.
  const garabatos: Array<[number, number, string, P[]]> = [
    [90, 846, '#C24530', [[0, 40], [22, -44], [44, 40], [64, -40], [84, 44], [112, -30], [128, 30]]],
    [300, 742, '#3F6E9A', [[0, 0], [30, -40], [66, -6], [30, 34], [74, 48], [120, -30], [150, 36]]],
    [486, 868, '#E0B23E', [[0, 30], [10, -46], [52, -30], [18, 2], [62, 34], [96, -44], [128, 30]]],
    [684, 744, '#C24530', [[0, -30], [40, 40], [74, -44], [104, 38], [140, -20], [160, 24]]],
    [866, 850, '#3F6E9A', [[0, 30], [36, -46], [66, 34], [98, -36], [140, 36]]],
  ];
  const trazos = garabatos.map(([x, y, c, pts], i) => {
    const mio = entre(rayado * garabatos.length - (alReves ? garabatos.length - 1 - i : i));
    const n = Math.ceil(mio * pts.length);
    if (n < 2) return '';
    const ver = alReves ? pts.slice(pts.length - n) : pts.slice(0, n);
    return l.linea(ver.map(([a, b]): P => [x + a, y + b]), 17, TINTA, true) + l.linea(ver.map(([a, b]): P => [x + a, y + b]), 10, c, true);
  }).join('');
  return (
    l.caja(x0, arriba + 56, x1 - x0, base - arriba - 56, '#8E938B', { grosor: 8, corrida: 0 }) +
    l.caja(x0, arriba, x1 - x0, 60, '#C8744E', { grosor: 8, corrida: 0 }) +
    Array.from({ length: 15 }, (_, i) => l.caja(x0 + 34 + i * 80, arriba + 16, 26, 30, '#7A3524', { grosor: 4, corrida: 0 })).join('') +
    piedras + huecos + trazos
  );
}

/** Nubes que pasan detrás de los cerros. */
function nubes(l: Lapiz, t: number): string {
  const nube = (x: number, y: number, s: number) =>
    en(x, y, l.forma([[-96, 14], [-84, -14], [-44, -20], [-24, -46], [22, -48], [44, -22], [86, -18], [98, 14]], HUESO, { suave: true, grosor: 4, corrida: 3 }), { escala: s });
  return (
    nube(((180 + t * 16) % 1320) - 100, 668, 0.82) +
    nube(((880 + t * 10) % 1320) - 100, 640, 0.62)
  );
}

/** Pájaros que cruzan aleteando por delante de los cerros. */
function pajaros(t: number): string {
  const ave = (x: number, y: number, fase: number) => {
    const ala = 9 + Math.sin(t * 9 + fase) * 11;
    return `<path d="M${(x - 26).toFixed(1)} ${(y - ala).toFixed(1)}Q${(x - 11).toFixed(1)} ${(y - ala * 0.7).toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)}Q${(x + 11).toFixed(1)} ${(y - ala * 0.7).toFixed(1)} ${(x + 26).toFixed(1)} ${(y - ala).toFixed(1)}" fill="none" stroke="${TINTA}" stroke-width="5" stroke-linecap="round"/>`;
  };
  return [0, 1, 2].map((i) => ave(980 - t * 52 + i * 60, 690 + i * 18 + Math.sin(t * 2 + i) * 8, i * 1.7)).join('');
}

/** Chispas que suben del fuego. */
function chispas(l: Lapiz, x: number, y: number, ancho: number, t: number): string {
  return Array.from({ length: 9 }, (_, i) => {
    const f = (t * (0.5 + azar(i) * 0.35) + i / 9) % 1;
    return `<g opacity="${(1 - f * f).toFixed(2)}">${l.circulo(x + (azar(i + 3) - 0.5) * ancho + Math.sin(f * 7 + i) * 22, y - f * 330, 5 + (1 - f) * 5, i % 2 ? '#F0BC4C' : '#D8562B', { grosor: 2, corrida: 0 })}</g>`;
  }).join('');
}

/** Un cuadro de la escena en el segundo `t`. */
export function dibujarEscenaTinta(input: {
  escena: EscenaTinta;
  t: number;
  colorVehiculo?: string;
  volcado?: boolean;
  /** Plano cerrado de la misma escena. */
  cerca?: boolean;
  /** Segundos que dura: en escenas largas la cámara se acerca a mitad de camino. */
  duracion?: number;
  /** Número que muestra el cartel de la escena 'cifra'. */
  cifra?: string;
  /** El muro dibujado es un puente de arcos. */
  arcos?: boolean;
  /** Altura donde termina el titular: hasta ahí se ve papel limpio. */
  textoHasta?: number;
}): string {
  const { t } = input;
  const l = new Lapiz(Math.floor(t * 5) % 3);
  const color = input.colorVehiculo || OCRE;
  const llega = (desde: number, hasta: number, dur = 1.1) => desde + (hasta - desde) * frena(t / dur);
  const giroLlegada = (dur = 1.1) => frena(t / dur) * 900;
  let tipoFondo: FondoTinta = 'ciudad';
  let sacude = 0;
  let cuerpo = '';

  switch (input.escena) {
    case 'choque-poste': {
      tipoFondo = 'via';
      const golpe = 0.7;
      const f = entre((t - golpe) / 0.5);
      const x = t < golpe ? -330 + 760 * acelera(t / golpe) : 430 - 26 * frena(f);
      sacude = t >= golpe ? 1 - f : 0;
      cuerpo =
        l.linea([[-20, 566], [760, 546 + f * 24], [W + 20, 566]], 4, TINTA, true) +
        en(748, SUELO - 6, poste(l), { giro: frena(f) * 10, escala: 0.8 }) +
        en(x, SUELO + 18, auto(l, color, t < golpe ? t * 900 : 640, { golpe: f, alto: true }), { giro: input.volcado ? -13 * frena(f) : -4 * frena(f), escala: 1.18 }) +
        (t > golpe ? en(700, SUELO - 190, humo(l, t - golpe, { cuantos: 5, alto: 260 })) : '') +
        impacto(l, 726, SUELO - 130, (t - golpe) / 0.55);
      break;
    }
    case 'choque-dos':
    case 'choque-moto': {
      const golpe = 0.7;
      const f = entre((t - golpe) / 0.5);
      const avance = acelera(t / golpe);
      sacude = t >= golpe ? 1 - f : 0;
      const izq = t < golpe ? -340 + 590 * avance : 250 - 22 * frena(f);
      const esMoto = input.escena === 'choque-moto';
      const der = t < golpe ? W + 340 - (esMoto ? 560 : 510) * avance : (esMoto ? 860 : 910) - 60 + 24 * frena(f);
      cuerpo =
        en(izq, SUELO + 18, auto(l, color, t * 700, { golpe: f }), { escala: 0.98 }) +
        en(der, SUELO + 18, esMoto ? moto(l, -t * 700, null) : auto(l, '#8E9AA0', -t * 700, { golpe: f }), {
          escala: esMoto ? 1.2 : 0.98,
          espejo: true,
          giro: esMoto ? 16 * frena(f) : 0,
        }) +
        (t > golpe ? en(560, SUELO - 150, humo(l, t - golpe, { cuantos: 5, alto: 240 })) : '') +
        impacto(l, 560, SUELO - 130, (t - golpe) / 0.55);
      break;
    }
    case 'atropello': {
      const x = llega(-320, 300, 1);
      cuerpo =
        Array.from({ length: 5 }, (_, i) => `<path d="M${640 + i * 88} 948L${692 + i * 88} 948L${724 + i * 96} 1040L${658 + i * 96} 1040Z" fill="${HUESO}"/>`).join('') +
        en(x, SUELO + 18, auto(l, color, giroLlegada(1)), { escala: 1.08, giro: t < 1 ? 1.5 : 0 }) +
        [690, 850, 1000].map((cx, i) => (t > 1 + i * 0.16 ? en(cx, SUELO + 34 - 60 * (1 - frena((t - 1 - i * 0.16) / 0.25)), cono(l)) : '')).join('');
      break;
    }
    case 'vehiculo': {
      tipoFondo = 'via';
      cuerpo =
        (input.volcado
          ? en(430, SUELO - 300, auto(l, color, t * 240, { golpe: 0.9 }), { escala: 1.2, giro: 176 })
          : en(430, SUELO + 18, auto(l, color, 0, { golpe: 0.9 }), { escala: 1.2, giro: -2 })) +
        en(650, SUELO - 180, humo(l, t, { cuantos: 5, alto: 260 })) +
        [840, 980].map((cx, i) => (t > 0.35 + i * 0.2 ? en(cx, SUELO + 34 - 60 * (1 - frena((t - 0.35 - i * 0.2) / 0.25)), cono(l), { escala: 1.15 }) : '')).join('');
      break;
    }
    case 'incendio':
      cuerpo =
        en(560, SUELO - 120, humo(l, t, { cuantos: 8, alto: 330, color: '#7D746B' })) +
        [[330, 0.8], [470, 1.15], [620, 1.35], [760, 0.95]].map(([x, s], i) => en(x!, SUELO + 6, llama(l, t, s! * (0.6 + 0.4 * frena(t / 0.6)), i * 2))).join('') +
        chispas(l, 540, SUELO - 60, 520, t);
      break;
    case 'incendio-casa':
      cuerpo =
        en(620, SUELO - 330, humo(l, t, { cuantos: 7, alto: 170, color: '#7D746B' })) +
        en(560, SUELO - 20, casa(l, '#E8C98F', 520, 270)) +
        [[380, 300, 0.72], [560, 318, 0.95], [730, 300, 0.8]].map(([x, y, s], i) => en(x!, SUELO - y!, llama(l, t, s! * (0.6 + 0.4 * frena(t / 0.6)), i * 2))).join('') +
        [[402, 0.62], [718, 0.62]].map(([x, s], i) => en(x!, SUELO - 112, llama(l, t, s!, i + 4))).join('') +
        chispas(l, 560, SUELO - 340, 420, t);
      break;
    case 'incendio-arbol':
      cuerpo =
        en(600, SUELO - 280, humo(l, t, { cuantos: 7, alto: 220, color: '#7D746B' })) +
        en(540, SUELO,
          l.caja(-22, -60, 44, 60, '#7A5A41') +
          [[190, -60, -190], [150, -160, -290], [104, -262, -392]].map(([w, y0, y1]) => l.forma([[-w!, y0!], [0, y1!], [w!, y0!]], '#5F7A52', { grosor: 7 })).join('') +
          [[-90, -92], [40, -100], [112, -84], [-48, -190], [62, -200], [-10, -290]].map(([x, y], i) => l.circulo(x!, y!, 14, i % 2 ? OCRE : TERRACOTA, { grosor: 4, corrida: 1 })).join('')
        ) +
        [[450, 40, 0.8], [640, 60, 0.95], [540, 210, 0.75]].map(([x, y, s], i) => en(x!, SUELO - y!, llama(l, t, s! * (0.55 + 0.45 * frena(t / 0.6)), i * 2))).join('') +
        chispas(l, 540, SUELO - 260, 240, t);
      break;
    case 'incendio-monte':
      tipoFondo = 'cerros';
      cuerpo =
        en(420, 760, humo(l, t, { cuantos: 7, alto: 220, color: '#7D746B' })) +
        en(760, 740, humo(l, t + 1.3, { cuantos: 6, alto: 200, color: '#8E847A' })) +
        [130, 960].map((x) => en(x, 900, l.linea([[0, 0], [0, -80]], 10) + l.circulo(0, -118, 56, '#6C7F5B'))).join('') +
        [[250, 0.7], [390, 1], [540, 1.2], [690, 1.05], [830, 0.75]].map(([x, s], i) => en(x!, 900, llama(l, t, s! * (0.6 + 0.4 * frena(t / 0.6)), i * 2))).join('') +
        chispas(l, 540, 880, 640, t);
      break;
    case 'incendio-auto':
      tipoFondo = 'via';
      cuerpo =
        en(610, SUELO - 260, humo(l, t, { cuantos: 7, alto: 220, color: '#7D746B' })) +
        en(500, SUELO + 18, auto(l, color, 0), { escala: 1.2 }) +
        [[640, 196, 0.85], [740, 180, 0.7], [540, 300, 0.6]].map(([x, y, s], i) => en(x!, SUELO - y!, llama(l, t, s! * (0.6 + 0.4 * frena(t / 0.6)), i * 2))).join('') +
        chispas(l, 640, SUELO - 260, 240, t);
      break;
    case 'derrumbe': {
      tipoFondo = 'cerros';
      sacude = t > 0.5 && t < 1.5 ? 0.55 * (1.5 - t) : 0;
      const cae = (i: number) => entre((t - 0.15 - i * 0.14) / 0.75);
      cuerpo =
        l.forma([[-60, SUELO + 20], [-60, 520], [120, 540], [250, 640], [360, 800], [520, SUELO + 20]], '#9B7B58', { suave: false, grosor: 7 }) +
        l.linea([[60, 620], [180, 760], [250, 900]], 5) +
        l.linea([[150, 610], [270, 780], [360, 930]], 5) +
        [[620, 62], [470, 78], [760, 46], [560, 40], [880, 34], [690, 84]]
          .map(([x, r], i) => {
            const f = cae(i);
            return en(230 + (x! - 230) * f, 640 + (SUELO + 20 - r! * 0.6 - 640) * f * f, roca(l, r!, f * 320 + i * 40));
          })
          .join('') +
        en(620, SUELO - 20, `<g opacity="${(0.8 * entre(t - 0.7)).toFixed(2)}">${humo(l, t, { cuantos: 4, alto: 130, color: '#CDB893' })}</g>`) +
        (t > 1.2 ? en(960, SUELO + 36, cono(l), { escala: 1.2 }) : '');
      break;
    }
    case 'agua': {
      const nivel = SUELO + 60 - 130 * frena(t / 2.4);
      const olas = (dy: number, fase: number): P[] => Array.from({ length: 13 }, (_, i): P => [-60 + i * 100, nivel + dy + Math.sin(i * 1.3 + t * 4 + fase) * 13]);
      cuerpo =
        en(330, SUELO - 20, casa(l, '#E8C98F', 380, 260)) +
        en(800, SUELO - 20, casa(l, HUESO, 330, 230)) +
        l.forma([...olas(0, 0), [W + 60, 1330], [-60, 1330]], '#7C8E90', { suave: true, grosor: 7 }) +
        l.linea(olas(56, 2), 6, HUESO, true) +
        l.linea(olas(104, 4), 5, HUESO, true) +
        en(600, nivel + 20 + Math.sin(t * 3) * 8, l.forma([[-74, 0], [-66, -34], [70, -26], [78, 6]], '#8A6A4C'), { giro: Math.sin(t * 2) * 8 });
      break;
    }
    case 'patrulla':
      cuerpo =
        en(llega(-340, 420), SUELO + 18, patrulla(l, giroLlegada(), t), { escala: 1.2 }) +
        (t > 0.9 ? en(llega(1200, 900, 1.9), SUELO + 14, persona(l, PIZARRA, { chaleco: true, ...(t < 1.9 ? { paso: t * 1.6 } : {}) }), { espejo: true, escala: 1.12 }) : '');
      break;
    case 'cinta':
      cuerpo =
        en(600, SUELO - 24, patrulla(l, 0, t), { escala: 0.92 }) +
        en(90, SUELO + 40, l.caja(-13, -270, 26, 270, '#8A6A4C')) +
        en(990, SUELO + 40, l.caja(-13, -270, 26, 270, '#8A6A4C')) +
        cinta(l, 92, 92 + 898 * frena(t / 0.9), SUELO - 170, t) +
        (t > 0.5 ? cinta(l, 990 - 898 * frena((t - 0.5) / 0.9), 990, SUELO - 74, t + 2) : '');
      break;
    case 'robo':
      cuerpo =
        en(790, SUELO + 10, persona(l, OCRE, { brazo: t > 1 ? 'alto' : 'telefono' }), { escala: 1.2, espejo: true }) +
        en(-220 + 620 * frena(t / 1.4) + Math.max(0, t - 1.4) * 34, SUELO + 24, moto(l, t * 800, '#6B5B4E'), { escala: 1.36 }) +
        [0, 1, 2].map((i) => l.linea([[40 - i * 20, SUELO - 210 + i * 70], [150 - i * 14, SUELO - 210 + i * 70]], 8)).join('');
      break;
    case 'vecinos': {
      const ropas = [TERRACOTA, SALVIA, OCRE, PIZARRA, '#A86F52'];
      cuerpo = ropas
        .map((r, i) => {
          const f = frena((t - i * 0.12) / 0.9);
          const camina = f < 0.97;
          return en(-160 + (170 + i * 186 + 160) * f, SUELO + 12 - (i % 2) * 26, persona(l, r, { sombrero: i % 2 === 0, brazo: i === 3 ? 'telefono' : i === 1 && Math.floor(t * 3) % 2 ? 'alto' : 'abajo', ...(camina ? { paso: t * 1.8 + i * 0.3 } : {}) }), { escala: 1.16 });
        })
        .join('');
      break;
    }
    case 'carcel':
      tipoFondo = 'cerros';
      cuerpo =
        l.caja(-30, 690, W + 60, 290, '#D8CBB2', { grosor: 7 }) +
        [120, 330, 540, 750, 960].map((x) => l.caja(x - 40, 776, 80, 64, '#5A524B', { grosor: 5 }) + [-18, 0, 18].map((d) => l.linea([[x + d, 778], [x + d, 838]], 5)).join('')).join('') +
        l.linea(Array.from({ length: 28 }, (_, i): P => [-20 + i * 42, 676 + (i % 2) * -30]), 5, TINTA, true) +
        en(880, 700, l.caja(-58, -150, 116, 150, '#C9BB9E', { grosor: 7 }) + l.forma([[-84, -150], [0, -214], [84, -150]], TERRACOTA, { grosor: 7 }) + l.caja(-34, -118, 68, 46, '#F0D68A', { grosor: 5 })) +
        en(llega(-340, 330), SUELO + 24, patrulla(l, giroLlegada(), t), { escala: 0.9 });
      break;
    case 'estafa':
      cuerpo =
        l.caja(170, 590, 740, 400, '#E8C98F', { grosor: 7 }) +
        Array.from({ length: 7 }, (_, i) => l.forma([[150 + i * 111, 590], [261 + i * 111, 590], [257 + i * 111, 674], [205 + i * 111, 700], [154 + i * 111, 674]], i % 2 ? HUESO : TERRACOTA, { grosor: 5, corrida: 2 })).join('') +
        en(390, SUELO - 60, persona(l, SALVIA), { escala: 1.05 }) +
        l.caja(220, 880, 400, 112, '#8A6A4C', { grosor: 7 }) +
        en(llega(1200, 780, 1), SUELO + 14, persona(l, PIZARRA, { brazo: 'alto', ...(t < 1 ? { paso: t * 1.7 } : {}) }), { escala: 1.15, espejo: true }) +
        (t > 1 ? en(560 + Math.sin(t * 3) * 6, 780, l.caja(-66, -34, 132, 68, '#BFCBA4', { grosor: 5 }) + l.circulo(0, 0, 20, HUESO, { grosor: 4 }), { giro: -8 + Math.sin(t * 4) * 4 }) : '');
      break;
    case 'denuncia':
      cuerpo =
        l.forma([[520, 1000], [580, 962], [720, 956], [840, 978], [856, 1010], [760, 1040], [600, 1036]], '#2C2724', { suave: true, grosor: 7, corrida: 0 }) +
        [900, 480].map((x) => en(x, SUELO + 44, cono(l))).join('') +
        en(260, SUELO + 12, persona(l, TERRACOTA, { brazo: 'telefono' }), { escala: 1.26 }) +
        en(690, 860 - 90 * (1 - frena(t / 0.6)) + Math.sin(t * 4) * 9, l.forma([[0, 60], [-76, -56], [-62, -122], [0, -152], [62, -122], [76, -56]], TERRACOTA, { suave: true, grosor: 7 }) + l.circulo(0, -72, 28, HUESO));
      break;
    case 'ambulancia':
      cuerpo = en(llega(-380, 560, 1.3), SUELO + 18, furgon(l, giroLlegada(1.3), t, 'ambulancia'), { escala: 1.22 });
      break;
    case 'bomberos':
      cuerpo =
        en(llega(-380, 440, 1.3), SUELO + 18, furgon(l, giroLlegada(1.3), t, 'bomberos'), { escala: 1.1 }) +
        (t > 1.1 ? en(llega(1200, 910, 2), SUELO + 14, persona(l, '#D9A441', { chaleco: true, ...(t < 2 ? { paso: t * 1.6 } : {}) }), { escala: 1.1, espejo: true }) : '');
      break;
    case 'desvio':
      tipoFondo = 'via';
      cuerpo =
        [130, 360, 720, 950].map((x, i) => (t > i * 0.14 ? en(x, SUELO + 34 - 70 * (1 - frena((t - i * 0.14) / 0.25)), cono(l), { escala: 1.2 }) : '')).join('') +
        en(540, SUELO + 10,
          l.linea([[-150, 0], [-150, -210]], 14) + l.linea([[150, 0], [150, -210]], 14) +
          l.caja(-250, -330, 500, 128, '#E9A03B', { grosor: 7 }) +
          [0, 1, 2].map((i) => {
            const enc = Math.floor(t * 4) % 3 === i;
            return l.linea([[-150 + i * 120, -306], [-96 + i * 120, -266], [-150 + i * 120, -226]], 20, enc ? TINTA : '#B97A24');
          }).join('')
        );
      break;
    case 'juzgado':
      cuerpo = en(540, SUELO - 20 + 26 * (1 - frena(t / 0.7)),
        l.caja(-360, -40, 720, 40, '#D8CBB2', { grosor: 7 }) + l.caja(-326, -76, 652, 36, '#E3D8C2', { grosor: 7 }) +
        [-262, -132, 0, 132, 262].map((x) => l.caja(x - 26, -300, 52, 224, HUESO, { grosor: 6 }) + l.linea([[x - 6, -286], [x - 6, -90]], 4) + l.linea([[x + 10, -286], [x + 10, -90]], 4)).join('') +
        l.caja(-332, -340, 664, 40, '#E3D8C2', { grosor: 7 }) +
        l.forma([[-352, -340], [0, -470], [352, -340]], TERRACOTA, { grosor: 7 }) +
        en(0, -372, l.linea([[0, -52], [0, 14]], 7) + en(0, -44, l.linea([[-58, 0], [58, 0]], 7) + l.linea([[-58, 0], [-74, 34], [-42, 34], [-58, 0]], 4) + l.linea([[58, 0], [42, 34], [74, 34], [58, 0]], 4), { giro: Math.sin(t * 2.4) * 9 }))
      );
      break;
    case 'camara':
      cuerpo =
        en(200, SUELO - 6, poste(l), { escala: 0.8 }) +
        en(290, 610, en(0, 0, l.caja(-70, -46, 190, 92, '#C9C0AF', { grosor: 7 }) + l.circulo(132, 0, 36, '#38322E') + l.circulo(132, 0, 14, '#8FA5A8', { grosor: 3 }) + l.circulo(-44, -20, 9, Math.floor(t * 3) % 2 ? '#D8562B' : '#7A3524', { grosor: 3, corrida: 0 }), { giro: 24 + Math.sin(t * 1.5) * 12 })) +
        `<path d="M405 668L${760 + Math.sin(t * 1.5) * 90} ${SUELO + 30}L${1080 + Math.sin(t * 1.5) * 90} ${SUELO + 30}Z" fill="#F0BC3F" opacity="0.32"/>` +
        en(llega(1300, 780, 1.8), SUELO + 18, auto(l, color, -giroLlegada(1.8)), { escala: 0.92, espejo: true });
      break;
    case 'urna': {
      const cae = frena((t - 0.5) / 0.9);
      cuerpo =
        en(250, SUELO + 12, persona(l, SALVIA, { brazo: 'alto' }), { escala: 1.24 }) +
        en(900, SUELO + 12, persona(l, TERRACOTA), { escala: 1.12, espejo: true }) +
        en(570, 540 + 122 * cae + (t > 1.4 ? 34 * frena((t - 1.4) / 0.5) : 0), l.caja(-62, -84, 124, 150, HUESO, { grosor: 6 }) + l.linea([[-34, -44], [34, -44]], 5) + l.linea([[-34, -14], [34, -14]], 5) + l.linea([[-22, 20], [-4, 40], [30, 0]], 9, TERRACOTA)) +
        en(570, SUELO + 6,
          l.caja(-166, -290, 332, 290, '#E8C98F', { grosor: 8 }) + l.caja(-184, -322, 368, 40, '#D9A441', { grosor: 7 }) + l.caja(-76, -310, 152, 14, TINTA, { grosor: 0, corrida: 0 }) +
          l.circulo(0, -142, 62, HUESO) + l.linea([[-28, -144], [-6, -118], [32, -168]], 13, TERRACOTA)
        );
      break;
    }
    case 'calendario': {
      const marca = frena((t - 0.6) / 0.5);
      cuerpo = en(540, SUELO - 10 + 40 * (1 - frena(t / 0.5)),
        l.caja(-250, -420, 500, 420, HUESO, { grosor: 8 }) + l.caja(-250, -420, 500, 88, TERRACOTA, { grosor: 8 }) +
        [-140, 140].map((x) => l.caja(x - 11, -452, 22, 62, '#8A7B6A', { grosor: 5 })).join('') +
        Array.from({ length: 15 }, (_, i) => l.caja(-212 + (i % 5) * 88, -300 + Math.floor(i / 5) * 92, 64, 62, i % 5 === 4 ? '#E3CFA4' : '#EFE4CB', { grosor: 4, corrida: 2 })).join('') +
        (marca > 0 ? en(-4, -177, l.circulo(0, 0, 54 * marca, 'none', { grosor: 11 }) + l.linea([[-20, 2], [-4, 20], [26, -18]], 11, TERRACOTA)) : '')
      );
      break;
    }
    case 'grifo': {
      const gota = (i: number) => (t * 0.9 + i / 3) % 1;
      cuerpo =
        en(480, SUELO - 250,
          l.caja(-420, -112, 250, 64, PIZARRA, { grosor: 7 }) + l.forma([[-190, -128], [60, -128], [124, -70], [124, 30], [44, 30], [44, -34], [-190, -34]], PIZARRA, { grosor: 8 }) +
          l.caja(-60, -196, 30, 70, '#8A7B6A', { grosor: 6 }) + l.forma([[-140, -224], [50, -224], [50, -192], [-140, -192]], TERRACOTA, { grosor: 7 })
        ) +
        [0, 1, 2].map((i) => en(564, SUELO - 200 + gota(i) * 170, `<g opacity="${(1 - gota(i) ** 4).toFixed(2)}">${l.forma([[0, -34], [20, 2], [0, 22], [-20, 2]], '#7FA0AC', { suave: true, grosor: 5 })}</g>`)).join('') +
        en(564, SUELO + 26, l.forma([[-130, -96], [130, -96], [104, 0], [-104, 0]], '#C9C0AF', { grosor: 8 }) + l.linea([[-116, -66 + Math.sin(t * 5) * 4], [116, -66 - Math.sin(t * 5) * 4]], 7, '#7FA0AC', true));
      break;
    }
    case 'dinero':
      cuerpo =
        en(540, SUELO - 300 + Math.sin(t * 2.2) * 8, l.caja(-270, -96, 540, 200, '#BFCBA4', { grosor: 8 }) + l.caja(-244, -72, 488, 152, '#CFD8B8', { grosor: 4, corrida: 0 }) + l.circulo(0, 4, 62, HUESO) + l.linea([[24, -22], [-4, -32], [-24, -14], [22, 16], [4, 38], [-24, 28]], 9, TINTA, true) + l.linea([[0, -46], [0, 52]], 7), { giro: -5 + Math.sin(t * 1.7) * 2 }) +
        [[260, 3], [420, 5], [620, 4], [790, 6]].map(([x, n], c) => Array.from({ length: n! }, (_, i) => {
          const f = frena((t - c * 0.12 - i * 0.09) / 0.35);
          return f > 0 ? en(x!, SUELO + 24 - i * 28 - 160 * (1 - f), l.forma([[-66, -12], [66, -12], [66, 16], [-66, 16]], OCRE, { suave: false, grosor: 6, corrida: 2 })) : '';
        }).join('')).join('');
      break;
    case 'hospital':
      cuerpo =
        en(540, SUELO - 10,
          l.caja(-350, -290, 700, 290, HUESO, { grosor: 8 }) + l.caja(-150, -430, 300, 430, '#E8C98F', { grosor: 8 }) +
          [-300, -220, 196, 276].map((x) => l.caja(x - 22, -238, 52, 58, '#DCE3DC', { grosor: 5 }) + l.caja(x - 22, -130, 52, 58, '#DCE3DC', { grosor: 5 })).join('') +
          l.caja(-54, -132, 108, 132, '#7A5A41', { grosor: 6 }) + l.linea([[0, -128], [0, -4]], 5) +
          en(0, -300, l.forma([[-22, -72], [22, -72], [22, -22], [72, -22], [72, 22], [22, 22], [22, 72], [-22, 72], [-22, 22], [-72, 22], [-72, -22], [-22, -22]], TERRACOTA, { grosor: 7 }), { escala: 1 + Math.sin(t * 4) * 0.05 })
        ) +
        en(llega(-160, 170, 1.6), SUELO + 26, persona(l, OCRE, t < 1.6 ? { paso: t * 1.6 } : {}), { escala: 1.08 });
      break;
    case 'bus':
      cuerpo =
        en(llega(-620, 480, 1.4), SUELO + 18,
          l.forma([[-370, -66], [-370, -322], [-330, -346], [330, -346], [372, -300], [380, -66]], TERRACOTA, { grosor: 8 }) +
          [-300, -170, -40, 90].map((x) => l.caja(x, -292, 104, 100, '#DCE3DC', { grosor: 6 })).join('') + l.caja(236, -292, 112, 210, '#DCE3DC', { grosor: 6 }) +
          l.linea([[-366, -148], [222, -148]], 12, HUESO) + l.forma([[352, -128], [378, -126], [378, -98], [352, -98]], '#F3D27A', { grosor: 4, corrida: 1 }) +
          rueda(l, -220, giroLlegada(1.4), 52) + rueda(l, 214, giroLlegada(1.4), 52)
        ) +
        en(960, SUELO + 14, persona(l, OCRE, { brazo: t > 0.8 ? 'alto' : 'abajo' }), { escala: 1.1, espejo: true });
      break;
    case 'cajas':
      cuerpo =
        [[330, 0], [540, 0], [750, 0], [435, 1], [645, 1], [540, 2]].map(([x, fila], i) => {
          const f = frena((t - i * 0.16) / 0.35);
          return f > 0 ? en(x!, SUELO + 26 - fila! * 142 - 200 * (1 - f), l.caja(-98, -138, 196, 138, i % 2 ? '#E3CFA4' : '#D9B27A', { grosor: 7 }) + l.linea([[0, -134], [0, -88]], 14, HUESO) + l.linea([[-50, -40], [50, -40]], 6)) : '';
        }).join('') +
        en(960, SUELO + 14, persona(l, SALVIA, { brazo: 'alto' }), { escala: 1.12, espejo: true }) +
        en(130, SUELO + 14, persona(l, TERRACOTA), { escala: 1.12 });
      break;
    case 'rio': {
      tipoFondo = 'cerros';
      const onda = (y: number, fase: number): P[] => Array.from({ length: 12 }, (_, i): P => [-60 + i * 110, y + Math.sin(i * 1.2 + t * 3 + fase) * 12]);
      cuerpo =
        [90, 230, 880, 1010].map((x, i) => en(x, 896, l.linea([[0, 0], [0, -86]], 10) + l.circulo(0, -124, 52 + azar(i) * 18, i % 2 ? SALVIA : '#6C7F5B', { grosor: 6 }))).join('') +
        l.forma([...onda(900, 0), [W + 60, H + 60], [-60, H + 60]], '#5E7F8B', { suave: true, grosor: 7 }) +
        [948, 996].map((y, i) => l.linea(onda(y, i * 2 + 1), 6, HUESO, true)).join('') +
        [[300, 40], [640, 54], [830, 34]].map(([x, r], i) => en(x!, 940 + i * 14, roca(l, r!, i * 50))).join('');
      break;
    }
    case 'computadora':
      cuerpo =
        en(540, SUELO + 6, l.forma([[-300, 0], [-350, 42], [350, 42], [300, 0]], '#C9C0AF', { grosor: 8 }) + l.caja(-270, -340, 540, 340, '#38322E', { grosor: 9 }) + l.caja(-240, -312, 480, 284, '#DCE3DC', { grosor: 5 }) +
          l.caja(-240, -312, 480, 44, TERRACOTA, { grosor: 5 }) + [0, 1, 2, 3].map((i) => { const f = frena(((t * 0.8 + 4 - i * 0.35) % 4) / 0.8); return l.linea([[-206, -228 + i * 48], [-206 + 40 + f * (i % 2 ? 210 : 330), -228 + i * 48]], 13, i === 1 ? OCRE : PIZARRA); }).join('') +
          en(130 + Math.sin(t * 1.4) * 60, -96 + Math.cos(t * 1.4) * 30, l.forma([[0, 0], [0, 62], [16, 48], [28, 76], [42, 70], [30, 42], [50, 40]], HUESO, { grosor: 6 })));
      break;
    case 'cifra':
      cuerpo =
        en(540, SUELO - 250 + 30 * (1 - frena(t / 0.5)), l.linea([[-250, 130], [-250, 268]], 14) + l.linea([[250, 130], [250, 268]], 14) + l.caja(-350, -160, 700, 300, HUESO, { grosor: 10 }) + l.caja(-326, -136, 652, 252, '#FBF1DC', { grosor: 4, corrida: 0 }) + (input.cifra ? en(0, -10, numeroAMano(l, input.cifra, 540, 168, t)) : '')) +
        en(llega(1240, 985, 1.4), SUELO + 18, persona(l, SALVIA, t < 1.4 ? { paso: t * 1.6 } : { brazo: 'alto' }), { escala: 1, espejo: true });
      break;
    case 'portada': {
      const ladrillo = '#C8744E';
      cuerpo =
        en(330, SUELO - 10,
          l.caja(-250, -250, 500, 250, ladrillo, { grosor: 8 }) + [-250, 170].map((x) => l.caja(x, -330, 80, 330, ladrillo, { grosor: 8 })).join('') +
          [[-120, 0.8], [0, 1.1], [120, 0.8]].map(([x, k]) => en(x!, -250, l.forma([[-62, 0], [-66, -48], [-36, -96], [0, -112], [36, -96], [66, -48], [62, 0]], '#7FB0BC', { suave: true, grosor: 7 }) + l.linea([[0, -112], [0, -146]], 7), { escala: k! })).join('') +
          l.forma([[-56, 0], [-56, -110], [0, -168], [56, -110], [56, 0]], '#7A5A41', { grosor: 7 }) + [-160, 116].map((x) => l.forma([[x, -70], [x, -150], [x + 22, -178], [x + 44, -150], [x + 44, -70]], '#DCE3DC', { grosor: 5 })).join('') + l.circulo(0, -208, 24, '#DCE3DC', { grosor: 5 })
        ) +
        en(800, SUELO - 190, l.caja(-26, -214, 52, 40, '#8A7B6A', { grosor: 6 }) + l.circulo(0, 0, 172, HUESO, { grosor: 11 }) +
          Array.from({ length: 12 }, (_, i) => { const a = (i * Math.PI) / 6; return l.linea([[Math.sin(a) * 132, -Math.cos(a) * 132], [Math.sin(a) * 150, -Math.cos(a) * 150]], i % 3 ? 5 : 10); }).join('') +
          l.linea([[0, 0], [Math.sin(t * 3.1) * 118, -Math.cos(t * 3.1) * 118]], 11, TERRACOTA) + l.circulo(0, 0, 13, TINTA, { corrida: 0 }));
      break;
    }
    case 'lluvia':
      cuerpo =
        [[230, 700, 1.5], [560, 664, 1.9], [880, 706, 1.4]].map(([x, y, k], i) => en(x! + Math.sin(t + i) * 12, y!, l.forma([[-96, 24], [-88, -14], [-44, -22], [-24, -52], [26, -54], [46, -24], [90, -18], [100, 24]], '#8E9AA0', { suave: true, grosor: 5 }), { escala: k! })).join('') +
        Array.from({ length: 34 }, (_, i) => { const f = (t * (1.1 + azar(i) * 0.5) + azar(i + 7)) % 1; const x = 40 + azar(i + 21) * 1000 - f * 34; const y = 740 + f * 250; return l.linea([[x, y], [x - 9, y + 36]], 6, '#5E8696'); }).join('') +
        en(500 + Math.min(t, 6) * 22, SUELO + 14, persona(l, OCRE, { paso: t * 1.1 }) + l.linea([[44, -170], [44, -322]], 8) + l.forma([[-84, -308], [-54, -364], [44, -392], [142, -364], [172, -308]], TERRACOTA, { suave: false, grosor: 7 }), { escala: 1.06 });
      break;
    case 'cancha': {
      tipoFondo = 'cerros';
      const vuelo = entre((t - 0.7) / 0.9);
      const px = 372 + 420 * frena(vuelo);
      const py = SUELO - 22 - Math.sin(vuelo * Math.PI * 0.72) * 240;
      cuerpo =
        `<rect x="-60" y="900" width="${W + 120}" height="${H}" fill="#7F9A66"/>` + l.linea([[-20, 900], [W + 20, 900]], 7) + l.linea([[-20, 1010], [W + 20, 1010]], 9, HUESO) +
        en(850, SUELO + 6, l.linea([[-190, 0], [-190, -300], [190, -300], [190, 0]], 15, HUESO) + Array.from({ length: 6 }, (_, i) => l.linea([[-154 + i * 62, -294], [-154 + i * 62, -4]], 3, '#DCE3DC')).join('') + Array.from({ length: 4 }, (_, i) => l.linea([[-184, -236 + i * 64], [184, -236 + i * 64]], 3, '#DCE3DC')).join('')) +
        en(t < 0.7 ? -60 + 360 * (t / 0.7) : 300, SUELO + 12, persona(l, TERRACOTA, t < 1 ? { paso: t * 2.2 } : { brazo: vuelo >= 1 ? 'alto' : 'abajo' }), { escala: 1.2 }) +
        en(px, py, l.circulo(0, 0, 31, HUESO) + l.forma([[0, -13], [12, -4], [8, 11], [-8, 11], [-12, -4]], TINTA, { grosor: 0, corrida: 0 }), { giro: t * 380 });
      break;
    }
    case 'musica':
      cuerpo =
        [[250, TERRACOTA], [430, SALVIA], [650, OCRE], [830, PIZARRA]].map(([x, c], i) => en(x as number, SUELO + 12 - Math.abs(Math.sin(t * 4 + i)) * 12, persona(l, c as string, i % 2 ? { brazo: 'alto' } : {}), { escala: 1.14 })).join('') +
        en(540, SUELO + 20, l.linea([[0, 0], [0, -190]], 9) + l.linea([[-34, 0], [34, 0]], 9) + l.circulo(0, -206, 22, '#38322E')) +
        [0, 1, 2, 3, 4].map((i) => { const f = (t * 0.36 + i / 5) % 1; return en(230 + i * 158 + Math.sin(f * 6 + i) * 24, 760 - f * 140, `<g opacity="${(1 - f ** 3).toFixed(2)}">${l.circulo(0, 0, 17, TINTA, { corrida: 0 }) + l.linea([[15, 0], [15, -68], [46, -56]], 8)}</g>`); }).join('');
      break;
    case 'escuela':
      cuerpo =
        en(560, SUELO - 14, l.caja(-330, -230, 660, 230, '#E8C98F', { grosor: 8 }) + l.forma([[-110, -230], [-110, -330], [0, -410], [110, -330], [110, -230]], '#E3D3B4', { grosor: 8 }) + l.circulo(0, -308, 34, HUESO) + l.linea([[0, -308], [0, -330]], 6) + l.linea([[0, -308], [16, -300]], 6) +
          [-270, -170, 116, 216].map((x) => l.caja(x, -170, 62, 72, '#DCE3DC', { grosor: 5 })).join('') + l.caja(-46, -134, 92, 134, '#7A5A41', { grosor: 6 }) + l.linea([[0, -410], [0, -500]], 7) + l.forma([[4, -498], [84 + Math.sin(t * 5) * 7, -486], [4, -452]], OCRE, { grosor: 5 })) +
        [[-120, TERRACOTA, 1.7], [-280, PIZARRA, 2]].map(([x, c, d]) => en(llega(x as number, (x as number) + 340, d as number), SUELO + 18, persona(l, c as string, t < (d as number) ? { paso: t * 1.8 } : {}), { escala: 0.86 })).join('');
      break;
    case 'municipio':
      cuerpo =
        en(520, SUELO - 14, l.caja(-340, -260, 680, 260, '#E3D3B4', { grosor: 8 }) + l.caja(-360, -292, 720, 36, HUESO, { grosor: 7 }) + l.caja(-92, -376, 184, 88, HUESO, { grosor: 7 }) + l.circulo(0, -332, 28, '#DCE3DC') + l.linea([[0, -332], [Math.sin(t) * 18, -332 - Math.cos(t) * 18]], 5) +
          [-292, -196, 134, 230].map((x) => l.caja(x, -220, 58, 78, '#DCE3DC', { grosor: 5 }) + l.linea([[x - 8, -134], [x + 66, -134]], 7)).join('') + [-292, -196, 134, 230].map((x) => l.forma([[x, 0], [x, -76], [x + 29, -106], [x + 58, -76], [x + 58, 0]], '#8A6A4C', { grosor: 5 })).join('') + l.forma([[-56, 0], [-56, -128], [0, -176], [56, -128], [56, 0]], '#7A5A41', { grosor: 7 }) +
          l.linea([[0, -376], [0, -486]], 7) + [['#E0B23E', 0], ['#3F6E9A', 22], ['#C24530', 34]].map(([c, y]) => l.forma([[4, -482 + (y as number)], [96 + Math.sin(t * 5) * 6, -476 + (y as number)], [96 + Math.sin(t * 5) * 6, -464 + (y as number)], [4, -470 + (y as number)]], c as string, { grosor: 3, corrida: 0 })).join('')) +
        en(llega(1200, 950, 1.5), SUELO + 18, persona(l, PIZARRA, t < 1.5 ? { paso: t * 1.6 } : {}), { escala: 1.02, espejo: true });
      break;
    case 'obra': {
      const pala = Math.sin(t * 1.5);
      cuerpo =
        l.forma([[700, SUELO + 20], [790, 890], [900, 850], [1010, 900], [1120, SUELO + 20]], '#9B7B58', { suave: true, grosor: 7 }) +
        en(360, SUELO + 12, l.forma([[-190, 0], [-214, -34], [-190, -70], [150, -70], [176, -34], [150, 0]], '#38322E', { grosor: 7 }) + [-140, -60, 20, 100].map((x) => l.circulo(x, -35, 23, '#8A7B6A', { grosor: 5 })).join('') + l.caja(-160, -190, 270, 120, OCRE, { grosor: 8 }) + l.caja(-20, -300, 130, 120, OCRE, { grosor: 8 }) + l.caja(2, -282, 88, 76, '#DCE3DC', { grosor: 5 }) +
          en(104, -170, l.linea([[0, 0], [130, -190]], 32, TINTA) + l.linea([[0, 0], [130, -190]], 20, OCRE) + en(130, -190, l.linea([[0, 0], [150, 120]], 28, TINTA) + l.linea([[0, 0], [150, 120]], 17, OCRE) + en(150, 120, l.forma([[-26, -10], [34, -16], [58, 46], [6, 66], [-30, 36]], '#8A7B6A', { grosor: 7 }), { giro: pala * 26 }), { giro: pala * 9 }), { giro: pala * 6 })) +
        en(980, SUELO + 18, persona(l, OCRE, { chaleco: true, brazo: 'alto' }), { escala: 1.04, espejo: true });
      break;
    }
    case 'foco': {
      const brillo = 0.55 + 0.45 * Math.abs(Math.sin(t * 2.2));
      cuerpo = en(540, 760, Array.from({ length: 12 }, (_, i) => { const a = (i * Math.PI) / 6; return l.linea([[Math.sin(a) * 158, -Math.cos(a) * 158], [Math.sin(a) * (178 + brillo * 44), -Math.cos(a) * (178 + brillo * 44)]], 9, OCRE); }).join('') + l.forma([[-52, 118], [-60, 74], [-112, 8], [-94, -84], [0, -126], [94, -84], [112, 8], [60, 74], [52, 118]], '#F3D27A', { suave: true, grosor: 9 }) + l.linea([[-30, 104], [-34, 10], [0, 42], [34, 10], [30, 104]], 7, TERRACOTA) + l.caja(-52, 118, 104, 74, '#8A7B6A', { grosor: 7 }) + [140, 164].map((y) => l.linea([[-48, y], [48, y]], 5)).join(''));
      break;
    }
    case 'navidad':
      cuerpo =
        en(540, SUELO + 6, l.caja(-24, -64, 48, 64, '#7A5A41') + [[206, -60, -206], [164, -172, -312], [114, -282, -420]].map(([w, y0, y1]) => l.forma([[-w!, y0!], [0, y1!], [w!, y0!]], '#5F7A52', { grosor: 8 })).join('') +
          [[-120, -92], [-20, -104], [92, -90], [-70, -204], [54, -214], [-20, -318], [30, -160], [-96, -140]].map(([x, y], i) => l.circulo(x!, y!, 14, Math.floor(t * 3 + i) % 2 ? OCRE : TERRACOTA, { grosor: 4, corrida: 1 })).join('') +
          en(0, -434, l.forma([[0, -44], [12, -14], [44, -12], [18, 8], [28, 40], [0, 20], [-28, 40], [-18, 8], [-44, -12], [-12, -14]], OCRE, { grosor: 5 }), { escala: 1 + Math.sin(t * 5) * 0.08 })) +
        [[210, TERRACOTA, 1], [330, SALVIA, 0.74], [860, OCRE, 1.04]].map(([x, c, k], i) => en(x as number, SUELO + 16, persona(l, c as string, { brazo: i === 1 ? 'alto' : 'abajo' }), { escala: k as number })).join('');
      break;
    case 'motos':
      tipoFondo = 'via';
      cuerpo = en(llega(-320, 520, 1.6), SUELO + 22, en(-66, 0, l.forma([[-40, -128], [-30, -226], [18, -240], [44, -186], [18, -128]], SALVIA, { suave: true, grosor: 6 }) + l.linea([[-8, -128], [30, -100], [18, -46]], 17) + l.circulo(-6, -280, 36, '#7A3524')) + moto(l, giroLlegada(1.6), OCRE), { escala: 1.42 }) +
        (t > 1.3 ? en(llega(1220, 930, 2.3), SUELO + 16, persona(l, PIZARRA, { chaleco: true, brazo: 'alto', ...(t < 2.3 ? { paso: t * 1.6 } : {}) }), { escala: 1.1, espejo: true }) : '');
      break;
    case 'radio':
      cuerpo =
        en(540, SUELO + 4, l.caja(-280, -250, 560, 250, '#C8744E', { grosor: 9 }) + l.circulo(-142, -122, 92, '#38322E') + l.circulo(-142, -122, 52 + Math.sin(t * 12) * 5, '#8A7B6A', { grosor: 5 }) + l.caja(-12, -214, 256, 72, HUESO, { grosor: 6 }) + l.linea([[40 + ((t * 26) % 170), -206], [40 + ((t * 26) % 170), -150]], 7, TERRACOTA) + [36, 116, 196].map((x) => l.circulo(x, -72, 26, OCRE, { grosor: 5 })).join('') + l.linea([[210, -250], [300, -420]], 8) + l.circulo(300, -424, 11, TERRACOTA)) +
        [0, 1, 2].map((i) => { const f = (t * 0.6 + i / 3) % 1; return `<path d="M${840 + f * 60} ${560 + 40 - f * 60}A${60 + f * 90} ${60 + f * 90} 0 0 1 ${840 + f * 60} ${560 + 90 + f * 60}" fill="none" stroke="${TERRACOTA}" stroke-width="8" stroke-linecap="round" opacity="${(1 - f).toFixed(2)}"/>`; }).join('');
      break;
    case 'papel':
      break;
    case 'grafiti':
    case 'limpieza': {
      const limpia = input.escena === 'limpieza';
      // Al rayar, los trazos aparecen de izquierda a derecha; al limpiar, se van en el mismo orden.
      const avance = entre((t - 0.25) / (limpia ? Math.max(2, (input.duracion ?? 3.6) - 1) : 1.5));
      cuerpo =
        muroRayado(l, Boolean(input.arcos), limpia ? 1 - avance : avance, limpia) +
        en(150 + 760 * avance, SUELO + 30, persona(l, limpia ? SALVIA : PIZARRA, { brazo: 'alto', chaleco: limpia, ...(avance > 0 && avance < 1 ? { paso: t * 1.5 } : {}) }), { escala: 1.08 }) +
        (avance > 0 && avance < 1
          ? [0, 1, 2, 3, 4].map((i) => {
              const f = (t * 2.2 + i / 5) % 1;
              return l.circulo(262 + 760 * avance + f * 30, SUELO - 312 + (azar(i) - 0.5) * 70 + f * 24, limpia ? 9 + f * 12 : 5 + f * 7, limpia ? HUESO : TERRACOTA, { grosor: limpia ? 3 : 0, corrida: 0 });
            }).join('')
          : '');
      break;
    }
    case 'planilla': {
      // La planilla entra, y la lupa baja por los renglones hasta el valor a pagar.
      const entra = frena(t / 0.45);
      const y = -360 + 300 * suaviza((t - 0.7) / 1.1);
      const marca = frena((t - 1.7) / 0.35);
      cuerpo = en(500, SUELO + 40 + (1 - entra) * 420,
        l.caja(-215, -510, 430, 510, HUESO, { grosor: 9 }) + l.caja(-215, -510, 430, 84, TERRACOTA, { grosor: 8 }) +
          l.linea([[-176, -468], [40, -468]], 13, HUESO) +
          [-370, -314, -258, -202].map((f, i) => l.linea([[-176, f], [-30 + (i % 2) * 40, f]], 9, '#8A7B6A') + l.linea([[96, f], [172, f]], 9, '#8A7B6A')).join('') +
          l.linea([[-176, -146], [176, -146]], 6) +
          l.caja(-176, -112, 352, 76, marca > 0 ? OCRE : '#EADFC4', { grosor: 6, corrida: 0 }) +
          l.linea([[-150, -74], [-30, -74]], 11) +
          l.linea([[118, -94], [96, -100], [80, -88], [116, -66], [98, -50], [76, -58]], 8, TINTA, true) + l.linea([[98, -106], [98, -44]], 6),
        { giro: -3 + Math.sin(t * 1.5) * 1.2, escala: 0.88 }) +
        en(690, SUELO + 40 + y, l.linea([[58, 58], [150, 150]], 34, TINTA) + l.linea([[62, 62], [146, 146]], 20, '#7A5A41') + `<circle r="84" fill="#DCE3DC" fill-opacity="0.45" stroke="${TINTA}" stroke-width="13"/>`, { escala: entra });
      break;
    }
    case 'mineria': {
      tipoFondo = 'cerros';
      const bombea = Math.sin(t * 9) * 5;
      const chorro = (i: number) => ((t * 1.6 + i / 5) % 1);
      cuerpo =
        l.forma([[-60, SUELO + 20], [-60, 700], [120, 560], [330, 520], [560, 640], [720, 860], [790, SUELO + 20]], '#9B7B58', { suave: true, grosor: 8 }) +
        l.linea([[90, 660], [200, 780], [180, 900]], 5) + l.linea([[470, 660], [560, 800]], 5) +
        en(330, SUELO + 12, l.forma([[-130, 0], [-130, -150], [-70, -230], [70, -230], [130, -150], [130, 0]], '#231D19', { grosor: 9 }) + l.linea([[-140, 0], [-140, -160]], 22, '#7A5A41') + l.linea([[140, 0], [140, -160]], 22, '#7A5A41') + l.linea([[-160, -168], [160, -168]], 24, '#7A5A41')) +
        l.linea([[380, SUELO - 10], [520, SUELO + 26], [650, SUELO - 30]], 20, '#6B7B80') +
        en(740, SUELO + 24 + bombea, l.caja(-90, -120, 190, 110, TERRACOTA, { grosor: 8 }) + l.circulo(-30, -66, 34, HUESO, { grosor: 6 }) + l.caja(20, -168, 60, 52, '#8A7B6A', { grosor: 6 })) +
        Array.from({ length: 5 }, (_, i) => l.circulo(850 + chorro(i) * 170, SUELO - 70 + chorro(i) ** 2 * 110, 13, '#A9B8B4', { grosor: 4, corrida: 1 })).join('') +
        humo(l, t, { cuantos: 2, alto: 90, color: '#CDB893' });
      break;
    }
    case 'reportar': {
      const sube = 1 - frena(t / 0.5);
      const pin = frena((t - 0.75) / 0.4);
      const enviado = frena((t - 1.35) / 0.35);
      cuerpo =
        en(270, SUELO + 24, persona(l, TERRACOTA, { brazo: 'telefono', sombrero: true }), { escala: 1.34 }) +
        en(690, SUELO + 34 + sube * 520,
          l.forma([[-150, 0], [-150, -500], [150, -500], [150, 0]], '#38322E', { grosor: 9 }) +
          l.caja(-128, -468, 256, 420, HUESO, { grosor: 5, corrida: 0 }) +
          l.linea([[-126, -330], [-30, -350], [126, -300]], 13, '#E3CFA4') +
          l.linea([[-40, -466], [-20, -340], [-60, -200], [-50, -134]], 13, '#E3CFA4') +
          l.linea([[60, -466], [70, -320], [126, -220]], 10, '#E3CFA4') +
          l.linea([[-126, -200], [126, -170]], 13, '#C9D6CF') +
          (pin > 0 ? en(20, -236 - (1 - pin) * 220, l.forma([[0, 0], [-46, -72], [-40, -116], [0, -138], [40, -116], [46, -72]], TERRACOTA, { suave: true, grosor: 7 }) + l.circulo(0, -88, 18, HUESO, { grosor: 5 })) : '') +
          l.caja(-104, -118, 208, 58, enviado > 0 ? SALVIA : TERRACOTA, { grosor: 5, corrida: 0 }) +
          (enviado > 0 ? l.linea([[-22, -90], [-6, -74], [26, -106]], 9, HUESO) : l.linea([[-60, -89], [60, -89]], 8, HUESO))
        ) +
        [0, 1, 2].map((i) => {
          const f = (t * 0.8 + i / 3) % 1;
          return t > 1.35 ? `<circle cx="690" cy="${SUELO - 300}" r="${(200 + f * 150).toFixed(0)}" fill="none" stroke="${TERRACOTA}" stroke-width="7" opacity="${((1 - f) * 0.5).toFixed(2)}"/>` : '';
        }).join('');
      break;
    }
    case 'lugar':
    default: {
      const cae = frena(t / 0.55);
      cuerpo =
        en(540, SUELO + 6, `<ellipse rx="${(150 + ((t * 90) % 150)).toFixed(0)}" ry="${(30 + ((t * 18) % 30)).toFixed(0)}" fill="none" stroke="${HUESO}" stroke-width="7" opacity="${(1 - ((t * 0.6) % 1)).toFixed(2)}"/>`) +
        en(540, SUELO - 420 * (1 - cae), l.forma([[0, 0], [-128, -196], [-112, -314], [0, -370], [112, -314], [128, -196]], TERRACOTA, { suave: true, grosor: 9 }) + l.circulo(0, -236, 50, HUESO, { grosor: 7 }));
      break;
    }
  }

  const sx = sacude > 0 ? (azar(t * 97) - 0.5) * 34 * sacude : 0;
  const sy = sacude > 0 ? (azar(t * 53) - 0.5) * 26 * sacude : 0;
  // El papel de arriba se funde sobre la escena: ni llamas ni humo tapan el titular.
  // Cámara: avance suave y, a mitad del plano, un acercamiento rápido: algo cambia aunque el dibujo siga.
  const mitad = input.duracion && input.duracion > 2.6 ? input.duracion * 0.52 : Infinity;
  const zoom = (input.cerca ? 1.24 : 1) + Math.min(t, 8) * 0.012 + ((input.textoHasta ?? 0) > 490 ? 0.05 : 0.1) * suaviza((t - mitad) / 0.28);
  const camara = 26 - Math.min(t, 8) * 9;
  const alto = input.textoHasta ? input.textoHasta + 30 - 240 : 0;
  const papel = alto
    ? `<defs><linearGradient id="papel" x1="0" y1="0" x2="0" y2="1"><stop offset="${((alto - 34) / alto).toFixed(3)}" stop-color="${PAPEL}"/><stop offset="1" stop-color="${PAPEL}" stop-opacity="0"/></linearGradient></defs><rect y="240" width="${W}" height="${alto}" fill="url(#papel)"/>`
    : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><g transform="translate(${(sx + W / 2).toFixed(1)} ${(sy + SUELO).toFixed(1)}) scale(${zoom.toFixed(4)}) translate(${-W / 2} ${-SUELO})">${fondo(new Lapiz(0), tipoFondo, camara, 0, false, nubes(l, t))}${pajaros(t)}${cuerpo}</g>${papel}${aguada(new Lapiz(0))}</svg>`;
}

/** Portada horizontal sin letras: la escena del suceso o, si no es suceso, el paisaje. */
export async function renderPortadaTinta(input: {
  archetype: IncidentDiagramArchetype | null;
  title: string;
  width: number;
  height: number;
}): Promise<Buffer> {
  const e = input.archetype ? elegirEscenaTinta({ archetype: input.archetype, title: input.title, paso: 1 }) : null;
  const svg = e
    ? dibujarEscenaTinta({ escena: e.escena, t: 2.6, colorVehiculo: e.colorVehiculo, volcado: esVuelco(input.title) })
    : `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${fondo(new Lapiz(1), 'ciudad')}</svg>`;
  const alto = Math.round((W * input.height) / input.width);
  return sharp(new Resvg(svg, { fitTo: { mode: 'zoom', value: input.width / W } }).render().asPng())
    .extract({ left: 0, top: Math.round(((e ? 1062 - alto : 300) * input.width) / W), width: input.width, height: input.height })
    .png()
    .toBuffer();
}

/** Fondo de reserva para cuando una nota no tiene foto: paisaje en tinta, nunca una pantalla oscura con luces. */
export async function renderFondoTinta(input: { width: number; height: number; tipo: FondoTinta; baja?: number }): Promise<Buffer> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${fondo(new Lapiz(1), input.tipo, 0, input.baja ?? 0)}</svg>`;
  const png = new Resvg(svg).render().asPng();
  // En horizontal interesa la franja de cerros y tejados, no el centro (que es calle).
  const base = sharp(png);
  if (input.width > input.height) {
    const alto = Math.min(H, Math.round((W * input.height) / input.width));
    base.extract({ left: 0, top: Math.max(0, Math.round(790 - alto / 2)), width: W, height: alto });
  }
  return base.resize(input.width, input.height, { fit: 'cover' }).png().toBuffer();
}

/** Placa con los datos clave, legible en un teléfono: papel, letra grande y el paisaje abajo. */
export async function renderDatosTinta(input: { outPath: string; etiqueta: string; datos: readonly string[]; fonts: LoadedFonts }): Promise<boolean> {
  const datos = input.datos.map((d) => datoParaRotulo(d, 88)).filter((d) => d.length >= 10).slice(0, 3);
  if (datos.length < 2) return false;
  const svg = await satori(
    {
      type: 'div',
      props: {
        style: { width: `${W}px`, height: '500px', display: 'flex', flexDirection: 'column', paddingTop: '14px', paddingLeft: '64px', fontFamily: 'Outfit' },
        children: [
          { type: 'div', props: { style: { fontSize: '22px', fontWeight: 900, letterSpacing: '0.12em', color: TERRACOTA, marginBottom: '14px' }, children: input.etiqueta.slice(0, 60) } },
          ...datos.map((d, i) => ({
            type: 'div',
            props: {
              style: { display: 'flex', width: '950px', marginBottom: '16px' },
              children: [
                { type: 'div', props: { style: { width: '64px', fontSize: '46px', fontWeight: 900, lineHeight: 1, color: TERRACOTA }, children: String(i + 1) } },
                { type: 'div', props: { style: { width: '880px', fontSize: datos.length === 3 ? '38px' : '46px', fontWeight: 700, lineHeight: 1.16, color: TINTA }, children: d } },
              ],
            },
          })),
        ],
      },
    } as unknown as Parameters<typeof satori>[0],
    {
      width: W,
      height: 500,
      fonts: [
        { name: 'Outfit', data: input.fonts.sansRegular, weight: 400, style: 'normal' },
        { name: 'Outfit', data: input.fonts.sansBold, weight: 700, style: 'normal' },
        { name: 'Outfit', data: input.fonts.sansBlack, weight: 900, style: 'normal' },
      ],
    }
  );
  await sharp(await renderFondoTinta({ width: W, height: H, tipo: 'ciudad', baja: 60 }))
    .composite([{ input: new Resvg(svg).render().asPng(), left: 0, top: 296 }])
    .jpeg({ quality: 90 })
    .toFile(input.outPath);
  return true;
}

/** Una dirección web no se parte en dos líneas: baja de tamaño hasta caber. */
const letraDelRotulo = (dato: string) => (dato.length > 14 && !dato.includes(' ') ? Math.min(104, Math.floor(1640 / dato.length)) : dato.length < 25 ? 104 : dato.length > 118 ? 38 : dato.length > 96 ? 42 : dato.length > 70 ? 48 : dato.length > 44 ? 56 : 66);

/** Borde inferior del titular, contando las líneas que ocupa. */
function finDelRotulo(dato: string): number {
  const size = letraDelRotulo(dato);
  return 350 + Math.ceil((dato.length * size * 0.43) / 900) * size * 1.14;
}

async function rotuloPng(dato: string, etiqueta: string, fonts: LoadedFonts, tope = 104): Promise<Buffer> {
  const size = Math.min(tope, letraDelRotulo(dato));
  const familia = fonts.serifBold ? 'Playfair Display' : 'Outfit';
  const svg = await satori(
    {
      type: 'div',
      props: {
        style: { width: `${W}px`, height: '330px', display: 'flex', flexDirection: 'column', paddingTop: '14px', paddingLeft: '64px', fontFamily: 'Outfit' },
        children: [
          {
            type: 'div',
            props: {
              style: { fontSize: '26px', fontWeight: 900, letterSpacing: '0.1em', color: TERRACOTA, marginBottom: '8px' },
              children: etiqueta,
            },
          },
          {
            type: 'div',
            props: {
              style: { width: '940px', fontFamily: familia, fontSize: `${size}px`, fontWeight: 700, lineHeight: 1.14, color: TINTA, letterSpacing: '-0.01em' },
              children: dato,
            },
          },
        ],
      },
    } as unknown as Parameters<typeof satori>[0],
    {
      width: W,
      height: 330,
      fonts: [
        ...(fonts.serifBold ? [{ name: 'Playfair Display', data: fonts.serifBold, weight: 700 as const, style: 'normal' as const }] : []),
        { name: 'Outfit', data: fonts.sansRegular, weight: 400, style: 'normal' },
        { name: 'Outfit', data: fonts.sansBold, weight: 700, style: 'normal' },
        { name: 'Outfit', data: fonts.sansBlack, weight: 900, style: 'normal' },
      ],
    }
  );
  return new Resvg(svg).render().asPng();
}

/** Corta en frase o palabra completa, sin puntos suspensivos ni conectores colgando. */
export function datoParaRotulo(dato: string, max = 104): string {
  const limpio = dato.replace(/\s+/g, ' ').trim().replace(/[.;:,]+$/, '');
  if (limpio.length <= max) return limpio;
  const corte = limpio.slice(0, max);
  // Mejor cerrar en una coma o antes de otra acción ("… y trasladaron …") que a media idea.
  const otraAccion = [...corte.matchAll(/ y (?=[a-záéíóú]+(?:ron|ó|aba|ían) )/gi)].pop()?.index ?? -1;
  const pausa = Math.max(corte.lastIndexOf(', '), corte.lastIndexOf('; '), otraAccion);
  let r = pausa > max * 0.45 ? corte.slice(0, pausa) : corte.slice(0, corte.lastIndexOf(' '));
  const sinColgantes = (x: string) => {
    let y = x;
    while (/\s(?:en|de|del|a|al|la|el|los|las|un|una|y|o|que|se|su|por|para|con|sin|tras|contra|sobre|entre|según)$/i.test(y)) y = y.slice(0, y.lastIndexOf(' '));
    return y;
  };
  r = sinColgantes(r);
  // "por trabajos | de mantenimiento": lo que sigue completa la última palabra, así que esa palabra también se va.
  if (/^ (?:de|del) /i.test(limpio.slice(r.length))) r = sinColgantes(r.slice(0, r.lastIndexOf(' ')));
  return r.replace(/[.;:,]+$/, '');
}

type OpcionesEscena = {
  archetype: IncidentDiagramArchetype;
  title: string;
  keyPoints?: readonly string[];
  locationLabel?: string;
  paso: 1 | 2 | 3;
  etiqueta: string;
  fonts: LoadedFonts;
  outPath: string;
};

function preparar(input: OpcionesEscena) {
  const e = elegirEscenaTinta(input);
  const dato = datoParaRotulo(e.escena === 'lugar' && input.locationLabel && !input.keyPoints?.[input.paso - 1] ? input.locationLabel : e.dato);
  const volcado = esVuelco(`${input.title}. ${(input.keyPoints || []).join('. ')}`);
  const cerca = input.paso === 2 && e.escena === elegirEscenaTinta({ ...input, paso: 1 }).escena;
  return { ...e, dato, volcado, cerca };
}

/** Imagen fija de la escena (la usan los motores sin video y la revisión visual). */
export async function renderEscenaTintaFija(input: OpcionesEscena): Promise<string> {
  const { escena, dato, colorVehiculo, volcado, cerca } = preparar(input);
  const base = new Resvg(dibujarEscenaTinta({ escena, t: 2.6, colorVehiculo, volcado, cerca, textoHasta: finDelRotulo(dato) })).render().asPng();
  await sharp(base)
    .composite([{ input: await rotuloPng(dato, input.etiqueta, input.fonts), left: 0, top: 296 }])
    .jpeg({ quality: 90 })
    .toFile(input.outPath);
  return input.outPath;
}

/** La misma escena en movimiento. Devuelve la duración real del clip. */
export async function renderEscenaTintaAnimada(input: OpcionesEscena & { durationSec: number }): Promise<number> {
  return animarEscenaTinta({ ...input, ...preparar(input) });
}

/** Anima una escena ya elegida, con su rótulo. Devuelve la duración real del clip. */
export async function animarEscenaTinta(input: {
  escena: EscenaTinta;
  dato: string;
  etiqueta: string;
  colorVehiculo?: string;
  volcado?: boolean;
  cerca?: boolean;
  arcos?: boolean;
  /** Foto que sale de una bola de papel, y el segundo en que el plano termina. */
  foto?: FotoEnPapel & { hastaSec: number };
  durationSec: number;
  fonts: LoadedFonts;
  outPath: string;
}): Promise<number> {
  const { dato, colorVehiculo, volcado, cerca, arcos } = input;
  const papel = input.foto ? await prepararPapel(input.foto, input.fonts) : null;
  const cifra = cifraDestacada(dato);
  // Un cartel sin número no dice nada.
  const escena = input.escena === 'cifra' && !cifra ? 'lugar' : input.escena;
  const duracion = Math.min(12, input.durationSec);
  const cuadros = Math.max(FPS_DIBUJO, Math.ceil(duracion * FPS_DIBUJO));
  const textoHasta = papel ? 440 : finDelRotulo(dato);
  const rotulo = `${input.outPath}.rotulo.png`;
  // Con foto, el rótulo va en una línea: la hoja empieza justo debajo.
  await sharp(await rotuloPng(dato, input.etiqueta, input.fonts, papel ? 62 : undefined)).toFile(rotulo);
  // Cada cuadro pasa directo al video, sin acumularse en disco ni en memoria: el servidor puede tardar, pero no pierde calidad.
  const ff = spawn(
    'ffmpeg',
    [
      '-y', '-loglevel', 'error',
      '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-r', String(FPS_DIBUJO), '-i', 'pipe:0',
      // Medio segundo alcanza para que aparezca; después se repite el último cuadro sin volver a abrir la imagen.
      '-loop', '1', '-framerate', String(FPS_DIBUJO), '-t', '0.5', '-i', rotulo,
      // El rótulo entra deslizándose y aparece en un cuarto de segundo.
      '-filter_complex',
      `[1:v]format=rgba,fade=t=in:st=0.05:d=0.25:alpha=1[r];[0:v][r]overlay=x='-70*pow(1-min(1,t/0.35),3)':y=296:eof_action=repeat,format=yuv420p[v]`,
      '-map', '[v]', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17', '-threads', '1', '-an', input.outPath,
    ],
    { stdio: ['pipe', 'ignore', 'pipe'] }
  );
  let error = '';
  ff.stderr.on('data', (d: Buffer) => (error += d.toString()));
  ff.stdin.on('error', () => undefined);
  const fin = new Promise<number | null>((listo, falla) => {
    ff.on('error', falla);
    ff.on('close', listo);
  });
  fin.catch(() => undefined);
  try {
    for (let i = 0; i < cuadros && ff.exitCode === null && !ff.stdin.destroyed; i++) {
      const t = i / FPS_DIBUJO;
      const { pixels } = new Resvg(dibujarEscenaTinta({ escena, t, colorVehiculo, volcado, cerca, arcos, duracion, textoHasta, cifra }), SIN_FUENTES).render();
      if (papel) papel.pintar(pixels, W, H, t, input.foto!.hastaSec);
      // Node no cuenta estos cuadros de 8 MB como suyos, así que no los limpia a tiempo.
      if (i % FPS_DIBUJO === FPS_DIBUJO - 1) soltarMemoria();
      if (!ff.stdin.write(pixels)) await Promise.race([once(ff.stdin, 'drain').catch(() => undefined), fin]);
    }
    ff.stdin.end();
    if ((await fin) !== 0) throw new Error(`No se pudo animar el dibujo: ${error.slice(-300)}`);
  } finally {
    ff.kill();
    rmSync(rotulo, { force: true });
  }
  return cuadros / FPS_DIBUJO;
}
