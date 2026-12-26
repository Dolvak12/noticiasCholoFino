import { existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { BOT_USER_AGENT } from '../config/sources.js';
import { buscarEnCommons, lugarNombrado } from './fotoDelLugar.js';
import { REVISORES, type Revisor } from './fotoDelHecho.js';
import type { FotoEnPapel } from './papelArrugado.js';
import { fetchPexelsPhotos, fetchPixabayPhotos } from './pixabayClient.js';

/**
 * Fotos según lo que se está diciendo (pedido del dueño, 25 dic 2026): si la voz nombra el tranvía sale el tranvía, y si nombra
 * el Parque Calderón sale el Parque Calderón. Recupera las fuentes del motor anterior (banco propio, Wikimedia, Pexels y
 * Pixabay), pero cada foto se rotula con lo que muestra y ninguna de archivo general sale sin que un revisor la mire.
 */

const plano = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export interface FotoPropia { re: RegExp; nombre: string; archivos: readonly string[]; credito?: string; desdeArriba?: boolean }

const PROPIA = 'Foto: archivo propio de Cholofino';

/** El banco propio, mirado foto por foto el 25 de diciembre de 2026. Los temas de `manifest.json` no dicen siempre lo que se ve. */
export const BANCO_PROPIO: readonly FotoPropia[] = [
  { re: /\bparadas? del tranvia\b/, nombre: 'Parada del tranvía', archivos: ['cuenca-20261211_192143.webp'] },
  { re: /\btranvia\w*\b/, nombre: 'Tranvía de Cuenca', archivos: ['cuenca-20261217_150957.webp', 'cuenca-20261217_145040.webp'] },
  { re: /\b(?:bicicletas? publicas?|ciclovias?)\b/, nombre: 'Bicicletas públicas de Cuenca', archivos: ['cuenca-20261211_193436.webp'] },
  { re: /\b(?:bus(?:es)?|transporte (?:publico|urbano)|pasaje urbano)\b/, nombre: 'Bus urbano de Cuenca', archivos: ['cuenca-20261217_145252_0.webp', 'cuenca-20261217_145253.webp', 'cuenca-20261217_145252.webp'] },
  { re: /\b(?:aeropuerto|mariscal la ?mar|vuelos?|aerolinea\w*)\b/, nombre: 'Aeropuerto Mariscal La Mar', archivos: ['cuenca-20261211_192124.webp'] },
  { re: /\bparque (?:abdon )?calderon\b/, nombre: 'Parque Calderón', archivos: ['cuenca-20261211_193915.webp'] },
  { re: /\b(?:catedral (?:nueva|de la inmaculada|de cuenca)|cupulas de la catedral)\b/, nombre: 'Catedral Nueva', archivos: ['cuenca-20261217_152451.webp'] },
  { re: /\b(?:iglesia|plazoleta|plaza) (?:de )?santo domingo\b/, nombre: 'Iglesia de Santo Domingo', archivos: ['cuenca-20261211_193439.webp'] },
  { re: /\b(?:corte (?:provincial )?de justicia(?: de(?:l)? (?:azuay|cuenca))?|palacio de justicia)\b/, nombre: 'Corte de Justicia de Cuenca', archivos: ['cuenca-20261217_152659.webp'], desdeArriba: true },
  { re: /\bcentro historico\b/, nombre: 'Centro Histórico de Cuenca', archivos: ['cuenca-20261217_151923.webp'] },
  { re: /\b(?:aceras?|veredas?)\b/, nombre: 'Una vereda de Cuenca', archivos: ['cuenca-20261217_060623.webp'] },
  { re: /\b(?:semaforos?|semaforizacion|intersecciones)\b/, nombre: 'Un cruce de Cuenca', archivos: ['cuenca-20261217_144147.webp'] },
  { re: /\b(?:trafico vehicular|congestion vehicular|hora pico|horas pico|parque automotor)\b/, nombre: 'Tránsito en Cuenca', archivos: ['cuenca-20261217_144151.webp'] },
  { re: /\b(?:estadio (?:alejandro )?serrano aguilar|deportivo cuenca)\b/, nombre: 'Estadio Serrano Aguilar', archivos: ['estadio-cuenca.jpg'], credito: 'Foto de archivo: Qenknorojo · CC BY-SA 4.0' },
  { re: /\b(?:parque nacional (?:el )?|el |macizo del )cajas\b/, nombre: 'Parque Nacional Cajas', archivos: ['cajas-agua-azuay.jpg'], credito: 'Foto de archivo: amalavida.tv · CC BY-SA 2.0' },
  { re: /\brio tomebamba\b/, nombre: 'Río Tomebamba', archivos: ['puente-roto-cuenca.jpg'], credito: 'Foto de archivo: obvio171 · CC BY-SA 2.0' },
  { re: /\bmirador de turi\b/, nombre: 'Cuenca, desde Turi', archivos: ['panoramica-cuenca-turi.jpg'], credito: 'Foto de archivo: Mihai · CC BY 2.0' },
];

/** Temas que en el banco propio no hay. Solo cosas, nunca un hecho: una inundación de otro país engañaría. */
export const TEMAS: ReadonlyArray<{ re: RegExp; nombre: string; busca: string; muestra: string }> = [
  { re: /\b(?:gasolina|diesel|combustibles?|ecopais|gasolineras?)\b/, nombre: 'Combustible', busca: 'fuel pump nozzle', muestra: 'una pistola o un surtidor de combustible' },
  { re: /\b(?:medicamentos?|medicinas|farmacos?)\b/, nombre: 'Medicamentos', busca: 'medicine pills blister', muestra: 'medicamentos o pastillas' },
  { re: /\b(?:vacunas?|vacunacion)\b/, nombre: 'Vacunas', busca: 'vaccine vial syringe', muestra: 'una vacuna o jeringa sin pinchar a nadie' },
  { re: /\b(?:agua potable|corte de agua|cortes de agua)\b/, nombre: 'Agua potable', busca: 'water tap faucet', muestra: 'un grifo o agua saliendo de una llave' },
  { re: /\b(?:cortes? de luz|servicio electrico|energia electrica|tarifa electrica|electricidad)\b/, nombre: 'Red eléctrica', busca: 'power lines electricity', muestra: 'cables, postes o torres de luz' },
  { re: /\b(?:decimos?|sueldos?|salarios?|bono|remuneracion\w*|pensiones)\b/, nombre: 'Dinero', busca: 'us dollar bills cash', muestra: 'billetes de dólar' },
  { re: /\b(?:impuestos?|declaracion(?:es)? tributaria\w*|facturas?|iva|sri)\b/, nombre: 'Cuentas y facturas', busca: 'calculator invoice paper', muestra: 'una calculadora, facturas o papeles de cuentas' },
  { re: /\b(?:lacteos?|leche|quesos?)\b/, nombre: 'Lácteos', busca: 'milk cheese dairy', muestra: 'leche o quesos' },
  { re: /\b(?:ganado|ganader\w+|vacas|bovinos?)\b/, nombre: 'Ganado', busca: 'dairy cows pasture', muestra: 'vacas en el campo' },
  { re: /\b(?:libros?|biblioteca\w*|lectura)\b/, nombre: 'Libros', busca: 'books library shelf', muestra: 'libros' },
  { re: /\b(?:clases|ano lectivo|aulas?|unidades educativas)\b/, nombre: 'Aula', busca: 'empty classroom desks', muestra: 'un aula o pupitres, sin niños' },
  { re: /\b(?:hospital\w*|quirofanos?|camas hospitalarias)\b/, nombre: 'Hospital', busca: 'hospital corridor empty', muestra: 'un pasillo, cama o equipo de hospital sin pacientes' },
  { re: /\b(?:maquinaria|asfalt\w+|bacheo|repavimentacion)\b/, nombre: 'Maquinaria vial', busca: 'excavator road works', muestra: 'maquinaria de obra o una vía en arreglo' },
  { re: /\b(?:recoleccion de basura|basura|reciclaje|residuos)\b/, nombre: 'Residuos', busca: 'recycling garbage bins', muestra: 'basureros, reciclaje o residuos' },
  { re: /\b(?:frutas|verduras|hortalizas|canasta basica|cebolla|choclo)\b/, nombre: 'Alimentos', busca: 'market vegetables fruits', muestra: 'frutas o verduras' },
  { re: /\b(?:orquideas?|vivero\w*|reforestacion|arboles nativos)\b/, nombre: 'Plantas', busca: 'plants nursery seedlings', muestra: 'plantas, flores o árboles' },
  { re: /\b(?:pirotecnia|fuegos artificiales|juegos pirotecnicos)\b/, nombre: 'Pirotecnia', busca: 'fireworks night', muestra: 'fuegos artificiales en el cielo' },
  { re: /\b(?:ciberdelit\w+|contrasenas?|estafas? (?:en linea|digital\w*)|compras (?:en linea|por internet))\b/, nombre: 'Compras en línea', busca: 'laptop credit card online', muestra: 'una computadora o tarjeta, sin caras' },
];

const sumaLetras = (s: string) => [...s].reduce((a, c) => a + c.charCodeAt(0), 0);

/** De qué habla una frase: la primera cosa concreta que nombra. */
export function temaDeLaFrase(frase: string): { clave: string; propia?: FotoPropia; lugar?: string; tema?: (typeof TEMAS)[number] } | null {
  const t = plano(frase);
  const donde = (re: RegExp) => t.search(re);
  const primero = <T extends { re: RegExp }>(xs: readonly T[]) => xs.map((x) => ({ x, en: donde(x.re) })).filter((x) => x.en >= 0).sort((a, b) => a.en - b.en)[0]?.x;
  const propia = primero(BANCO_PROPIO);
  if (propia) return { clave: propia.nombre, propia };
  const lugar = lugarNombrado(frase);
  if (lugar) return { clave: lugar, lugar };
  const tema = primero(TEMAS);
  return tema ? { clave: tema.nombre, tema } : null;
}

const preguntaDeReferencia = (muestra: string) =>
  `Eres editor gráfico de un diario de Cuenca, Ecuador. Esta foto de archivo acompañará una frase que habla de: ${muestra}. Responde SOLO "SI" o "NO: motivo breve" (máximo 10 palabras). Responde SI únicamente si es una fotografía real y se ve claramente ${muestra}. Responde NO si se reconoce la cara de una persona, si hay menores, heridos o armas, si se leen marcas, letreros, banderas o placas de otro país, si es un dibujo, montaje o imagen generada por computadora, o si tienes cualquier duda.`;

/** Solo un "SI" claro la deja pasar; sin revisor disponible no hay foto. */
async function muestraEso(img: Buffer, muestra: string, revisores: readonly Revisor[]): Promise<boolean> {
  const chica = await sharp(img).resize(768, 768, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
  for (const r of revisores) {
    const texto = (await r(chica, preguntaDeReferencia(muestra)).catch(() => null))?.text.trim() ?? '';
    if (/^S[IÍ]\b/i.test(texto)) return true;
    if (/^NO\b/i.test(texto)) return false;
  }
  return false;
}

const DE_ARCHIVO = /^https:\/\/(?:images\.pexels\.com|(?:cdn\.)?pixabay\.com)\//;

async function buscarDeArchivo(tema: (typeof TEMAS)[number], input: { slug: string; title: string; repoRoot?: string; workDir: string; revisores?: readonly Revisor[] }): Promise<FotoEnPapel | undefined> {
  const revisores = input.revisores ?? REVISORES;
  const halladas = [
    ...(await fetchPexelsPhotos(tema.busca).catch(() => [])),
    ...(await fetchPixabayPhotos({ query: tema.busca, repoRoot: input.repoRoot, articleTitle: input.title }).catch(() => [])),
  ].filter((f) => DE_ARCHIVO.test(f.url));
  if (halladas.length === 0) return undefined;
  // Empieza en otra foto en cada nota, para que dos notas de gasolina no lleven la misma.
  const desde = sumaLetras(input.slug) % Math.min(6, halladas.length);
  for (const f of [...halladas.slice(desde), ...halladas.slice(0, desde)].slice(0, 3)) {
    try {
      const r = await fetch(f.url, { headers: { 'User-Agent': BOT_USER_AGENT }, signal: AbortSignal.timeout(9000) });
      if (!r.ok || !/^image\/(jpeg|png|webp)/i.test(r.headers.get('content-type') ?? '')) continue;
      const img = Buffer.from(await r.arrayBuffer());
      if (img.byteLength > 8 * 1024 * 1024) continue;
      const { width = 0, height = 1 } = await sharp(img).metadata();
      if (width < 800 || width / height < 1.15 || width / height > 2.2) continue;
      if (!(await muestraEso(img, tema.muestra, revisores))) continue;
      const path = resolve(input.workDir, `contexto-${plano(tema.nombre).replace(/[^a-z]+/g, '-')}.jpg`);
      writeFileSync(path, await sharp(img).rotate().resize(1280, 1280, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 90 }).toBuffer());
      return { path, credito: f.creditLabel, lugar: tema.nombre, etiqueta: 'IMAGEN REFERENCIAL' };
    } catch {
      // Se prueba la siguiente.
    }
  }
  return undefined;
}

/**
 * Hasta dos fotos, cada una para la frase que la nombra. Si una frase no nombra nada que se pueda mostrar, puede llevar la del
 * asunto de la nota. En sucesos y casos reservados no se usa: ahí solo valen la foto oficial y el mapa.
 */
export async function elegirFotosDeContexto(input: {
  frases: readonly string[];
  title: string;
  slug: string;
  webPublicDir: string;
  workDir: string;
  repoRoot?: string;
  max?: number;
  revisores?: readonly Revisor[];
}): Promise<Array<{ frase: string; foto: FotoEnPapel }>> {
  const max = input.max ?? 2;
  const usadas = new Set<string>();
  const sale: Array<{ frase: string; foto: FotoEnPapel }> = [];
  const conseguir = async (hallado: ReturnType<typeof temaDeLaFrase>): Promise<FotoEnPapel | undefined> => {
    if (!hallado || usadas.has(hallado.clave)) return undefined;
    usadas.add(hallado.clave);
    if (hallado.propia) {
      const p = hallado.propia;
      const archivo = p.archivos[sumaLetras(input.slug) % p.archivos.length]!;
      const path = resolve(input.webPublicDir, 'images/cuenca-bank', archivo);
      return existsSync(path) ? { path, credito: p.credito ?? PROPIA, lugar: p.nombre, etiqueta: 'FOTO REAL DE ARCHIVO', ...(p.desdeArriba ? { desdeArriba: true } : {}) } : undefined;
    }
    if (hallado.lugar) {
      const f = await buscarEnCommons(hallado.lugar, input.workDir, `lugar-${usadas.size}.jpg`).catch(() => undefined);
      return f && { ...f, etiqueta: 'FOTO REAL DE ARCHIVO' };
    }
    return buscarDeArchivo(hallado.tema!, input);
  };
  for (const frase of input.frases) {
    if (sale.length >= max) break;
    const foto = await conseguir(temaDeLaFrase(frase));
    if (foto) sale.push({ frase, foto });
  }
  if (sale.length < max) {
    const libre = input.frases.find((f) => !sale.some((s) => s.frase === f) && !temaDeLaFrase(f));
    const foto = libre && (await conseguir(temaDeLaFrase(input.title)));
    if (libre && foto) sale.push({ frase: libre, foto });
  }
  return sale;
}
