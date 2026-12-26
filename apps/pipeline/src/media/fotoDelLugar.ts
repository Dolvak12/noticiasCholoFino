import { existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { BOT_USER_AGENT } from '../config/sources.js';
import { buscarFotoDelHecho } from './fotoDelHecho.js';
import { hablaDeOtroPais, leerLugar, ubicarLugar, vistaDeCuenca, type LugarUbicado } from './lugarDelHecho.js';
import { ubicarEnElPais } from './mapaDelPais.js';
import type { FotoEnPapel } from './papelArrugado.js';

/**
 * Elige sola la imagen real que sale del papel arrugado: foto del lugar nombrado en la nota o mapa de la zona.
 * En sucesos: la foto oficial del hecho si pasó la revisión; si no, el mapa con la esquina que dice la nota; si la nota no la
 * dice, la ciudad sin marcar un punto. Nunca una foto de archivo en un suceso, para no asociar a nadie con un hecho.
 */

const plano = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/**
 * Fotos del banco revisadas a ojo una por una. Los temas del manifiesto no bastan: varios nombran un lugar que la foto no muestra.
 */
const BANCO: ReadonlyArray<{ re: RegExp; nombre: string; archivo: string; credito: string; etiqueta?: string }> = [
  { re: /\bcatedral (nueva|de la inmaculada)\b|\bcupulas de la catedral\b/, nombre: 'Catedral Nueva', archivo: 'parque-calderon-cuenca.jpg', credito: 'Foto de archivo: Martín Vasco · CC BY-SA 4.0' },
  { re: /\b(?:parque nacional (?:el )?|el |macizo del |via al )cajas\b/, nombre: 'Parque Nacional Cajas', archivo: 'cajas-agua-azuay.jpg', credito: 'Foto de archivo: amalavida.tv · CC BY-SA 2.0' },
  { re: /\bestadio (alejandro )?serrano aguilar\b/, nombre: 'Estadio Serrano Aguilar', archivo: 'estadio-cuenca.jpg', credito: 'Foto de archivo: Qenknorojo · CC BY-SA 4.0' },
  { re: /\btranvia\b/, nombre: 'Tranvía de Cuenca', archivo: 'tranvia-cuenca.jpg', credito: 'Foto de archivo: Jfbeltranr · CC BY-SA 4.0', etiqueta: 'FOTO REAL DE ARCHIVO' },
  { re: /\brio tomebamba\b/, nombre: 'Río Tomebamba', archivo: 'puente-roto-cuenca.jpg', credito: 'Foto de archivo: obvio171 · CC BY-SA 2.0' },
];

/** Vistas de la ciudad, también revisadas a ojo, para notas de Cuenca que no nombran un lugar. No dicen que el hecho fue ahí. */
const CIUDAD: ReadonlyArray<{ archivo: string; credito: string; lugar: string }> = [
  { archivo: 'panoramica-cuenca-turi.jpg', credito: 'Foto de archivo: Mihai · CC BY 2.0', lugar: 'Cuenca, desde Turi' },
  { archivo: 'parque-calderon-cuenca.jpg', credito: 'Foto de archivo: Martín Vasco · CC BY-SA 4.0', lugar: 'Cuenca, Catedral Nueva' },
];

const TIPO = 'puente|parque|plaza|plazoleta|mercado|museo|iglesia|bas[ií]lica|santuario|monasterio|estadio|coliseo|mirador|laguna|terminal|aeropuerto|hospital|teatro|universidad|r[ií]o|barranco';
const NOMBRE = "[A-ZÁÉÍÓÚÑ][a-záéíóúñü']+";
const LUGAR_NOMBRADO = new RegExp(`(?<![\\p{L}])((?:${TIPO})|(?:${TIPO.replace(/(^|\|)(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase())}))((?:\\s+(?:de\\s+la|de\\s+los|de\\s+las|del|de|la|el|los|las)){0,1}\\s+(?:${NOMBRE}|\\d{1,2}(?=\\s+de\\s+${NOMBRE}))(?:\\s+(?:(?:de\\s+la|de\\s+los|del|de|y)\\s+)?${NOMBRE}){0,3})`, 'u');

/** "Puente Roto" en "Nuevos grafitis dañan los arcos del Puente Roto en Cuenca". Vacío si no se nombra un lugar propio. */
export function lugarNombrado(texto: string): string {
  const m = texto.match(LUGAR_NOMBRADO);
  if (!m) return '';
  const nombre = `${m[1]}${m[2]}`.replace(/\s+/g, ' ').replace(/\s+(?:de\s+|del\s+)?(?:Cuenca|Azuay|Ecuador)$/i, '').trim();
  return nombre.split(' ').length > 1 ? nombre[0]!.toUpperCase() + nombre.slice(1) : '';
}

export interface PaginaCommons {
  title?: string;
  imageinfo?: Array<{
    thumburl?: string;
    mime?: string;
    width?: number;
    height?: number;
    extmetadata?: Record<string, { value?: string } | undefined>;
  }>;
}

/** Palabras que solo dicen desde dónde se tomó la foto. Cualquier otra en el título indica que muestra algo más. */
const DE_VISTA = new Set(
  'cuenca ecuador azuay the of in at and from seen view views above below side front general panorama panoramic aerial night evening day north south east west northwest northeast southwest southeast a an de del la las el los en y desde vista vistas panoramica general aerea noche nocturna dia lado frente entrada fachada exterior jpg jpeg png'.split(' ')
);
const CON_GENTE_O_HECHOS = /\b(police|protest|demonstration|strike|brutality|politic|people|portrait|festival|concert|music|event|election|army|religious procession|interior|collage|montage|paintings?|accident|policia|protestas?|paro nacional)/i;

/** Fotos libres de Wikimedia que muestran el lugar y nada más, la más reciente primero. */
export function fotosQueSirven(paginas: readonly PaginaCommons[], lugar: string): Array<{ url: string; credito: string; anio: number }> {
  const nombre = plano(lugar).split(/[^a-z0-9]+/).filter((p) => p.length > 2);
  const sale: Array<{ url: string; credito: string; anio: number }> = [];
  for (const p of paginas) {
    const f = p.imageinfo?.[0];
    const dato = (k: string) => (f?.extmetadata?.[k]?.value || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const titulo = plano((p.title || '').replace(/^File:/i, ''));
    const palabras = titulo.split(/[^a-z0-9]+/).filter(Boolean);
    const licencia = dato('LicenseShortName');
    const contexto = plano(`${titulo} ${dato('ImageDescription')} ${dato('Categories')}`);
    if (!f?.thumburl?.startsWith('https://') || !/^image\/(jpeg|png)$/.test(f.mime || '')) continue;
    // La hoja es horizontal: una foto vertical perdería más de la mitad.
    const forma = (f.width ?? 0) / Math.max(1, f.height ?? 0);
    if ((f.width ?? 0) < 1100 || forma < 1.2 || forma > 2.1) continue;
    if (!/^(cc0|cc by(-sa)? \d|public domain|pd\b)/i.test(licencia)) continue;
    if (!nombre.every((n) => palabras.includes(n))) continue;
    if (palabras.some((w) => !nombre.includes(w) && !DE_VISTA.has(w) && !/^\d+$/.test(w))) continue;
    if (!/\becuador\b/.test(contexto) || !/\b(cuenca|azuay)\b/.test(contexto) || CON_GENTE_O_HECHOS.test(contexto)) continue;
    const anio = Number(dato('DateTimeOriginal').match(/\b(19|20)\d{2}\b/)?.[0] ?? 0);
    const autor = dato('Artist').slice(0, 28) || 'Wikimedia Commons';
    sale.push({ url: f.thumburl, credito: `Foto de archivo${anio ? `, ${anio}` : ''}: ${autor} · ${licencia}`, anio });
  }
  return sale.sort((a, b) => b.anio - a.anio);
}

export async function buscarEnCommons(lugar: string, workDir: string, archivo = 'foto-del-lugar.jpg'): Promise<FotoEnPapel | undefined> {
  const pide = { headers: { 'User-Agent': BOT_USER_AGENT }, signal: AbortSignal.timeout(9000) };
  const url =
    'https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrlimit=30&prop=imageinfo&iiprop=url|size|mime|extmetadata&iiurlwidth=1280&format=json&formatversion=2' +
    `&gsrsearch=${encodeURIComponent(`"${lugar}" Cuenca Ecuador`)}`;
  const r = await fetch(url, pide);
  if (!r.ok) return undefined;
  const datos = (await r.json()) as { query?: { pages?: PaginaCommons[] } };
  for (const f of fotosQueSirven(datos.query?.pages ?? [], lugar).slice(0, 2)) {
    const img = await fetch(f.url, { ...pide, signal: AbortSignal.timeout(15000) });
    if (!img.ok) continue;
    const path = resolve(workDir, archivo);
    writeFileSync(path, await sharp(Buffer.from(await img.arrayBuffer())).rotate().jpeg({ quality: 92 }).toBuffer());
    return { path, credito: f.credito, lugar };
  }
  return undefined;
}

export async function elegirFotoDelLugar(input: {
  title: string;
  /** Lugar que resolvió el mapa. */
  locationLabel?: string;
  lugarPreciso: boolean;
  suceso: boolean;
  /** Zona de la nota. Con "Cuenca", si no hay lugar ni mapa, sale una vista de la ciudad. */
  zona?: string;
  mapa?: { path: string; credito: string };
  /** Datos de la nota para leer la esquina, y las imágenes que publicó la institución. Sin esto no se busca. */
  nota?: { summary?: string; keyPoints?: readonly string[]; factBox?: ReadonlyArray<{ label: string; value: string }>; fotosOficiales?: readonly string[] };
  /** Menores, violencia sexual o suicidio: ni punto ni foto del hecho. */
  reservado?: boolean;
  repoRoot?: string;
  webPublicDir: string;
  workDir: string;
}): Promise<FotoEnPapel | undefined> {
  const enMapa = (l: LugarUbicado, etiqueta: string): FotoEnPapel => ({ path: '', credito: 'Mapa: © colaboradores de OpenStreetMap', lugar: l.nombre, etiqueta, mapa: l });
  const conPunto = Boolean(input.nota && input.repoRoot && !input.reservado);
  if (conPunto && input.nota!.fotosOficiales?.length) {
    const foto = await buscarFotoDelHecho({ urls: input.nota!.fotosOficiales, titulo: input.title, workDir: input.workDir });
    if (foto) return foto;
  }
  const leido = conPunto ? leerLugar({ title: input.title, ...input.nota! }) : null;
  if (leido && leido.tipo !== 'sitio') {
    const l = await ubicarLugar(leido, input.repoRoot!).catch(() => null);
    if (l) return enMapa(l, !input.suceso ? 'DÓNDE ES' : l.exacto ? 'LUGAR DEL HECHO' : 'ZONA DEL HECHO');
  }
  if (!input.suceso) {
    const lugar = lugarNombrado(input.title) || lugarNombrado(input.locationLabel || '');
    const enBanco = BANCO.find((b) => b.re.test(plano(input.title)));
    const archivo = enBanco && resolve(input.webPublicDir, 'images/cuenca-bank', enBanco.archivo);
    if (enBanco && archivo && existsSync(archivo)) {
      return { path: archivo, credito: enBanco.credito, // El rótulo dice lo que la foto muestra, no el lugar de la nota: la del tranvía salía como "Parque Calderón".
        lugar: lugar && enBanco.re.test(plano(lugar)) ? lugar : enBanco.nombre, ...(enBanco.etiqueta ? { etiqueta: enBanco.etiqueta } : {}) };
    }
    if (lugar) {
      const foto = await buscarEnCommons(lugar, input.workDir).catch(() => undefined);
      if (foto) return foto;
    }
  }
  if (leido?.tipo === 'sitio') {
    const l = await ubicarLugar(leido, input.repoRoot!).catch(() => null);
    if (l) return enMapa(l, input.suceso ? 'ZONA DEL HECHO' : 'DÓNDE ES');
  }
  if (input.mapa && input.lugarPreciso && existsSync(input.mapa.path)) {
    // Recorta alrededor del pin: los letreros del mapa ya van en el rótulo y en el pie de la hoja.
    const path = resolve(input.workDir, 'mapa-en-papel.jpg');
    const { width = 1200, height = 675 } = await sharp(input.mapa.path).metadata();
    const alto = Math.round(height * 0.78);
    const ancho = Math.min(width, Math.round(alto * 1.62));
    await sharp(input.mapa.path)
      .extract({ left: Math.round((width - ancho) / 2), top: Math.round(height * 0.125), width: ancho, height: alto })
      .jpeg({ quality: 92 })
      .toFile(path);
    return { path, credito: input.mapa.credito, etiqueta: 'UBICACIÓN APROXIMADA' };
  }
  if (!input.suceso && /^cuenca$/i.test((input.zona ?? '').trim())) {
    const letras = [...input.title].reduce((a, c) => a + c.charCodeAt(0), 0);
    const vista = CIUDAD[letras % CIUDAD.length]!;
    const path = resolve(input.webPublicDir, 'images/cuenca-bank', vista.archivo);
    if (existsSync(path)) return { path, credito: vista.credito, lugar: vista.lugar, etiqueta: 'FOTO DE ARCHIVO', general: true };
  }
  // Noticias de otras provincias: el país con el punto, para que quien mira sepa de dónde le hablan.
  if (conPunto && !/^(?:cuenca|azuay)$/i.test((input.zona ?? '').trim()) && !hablaDeOtroPais([input.title, input.nota!.summary ?? '', ...(input.nota!.keyPoints ?? [])].join('. '))) {
    const l = ubicarEnElPais(input.title, input.locationLabel ?? '', input.nota!.summary ?? '');
    if (l) return enMapa(l, input.suceso ? 'DE DÓNDE ES LA NOTICIA' : 'DÓNDE ES');
  }
  // El papel sale siempre: si un suceso de Cuenca no dice dónde fue, se ve la ciudad y se dice que es una vista general.
  if (input.suceso && conPunto && /^cuenca$/i.test((input.zona ?? '').trim())) {
    const l = await vistaDeCuenca(input.repoRoot!).catch(() => null);
    if (l) return enMapa(l, 'VISTA GENERAL · SIN PUNTO EXACTO');
  }
  return undefined;
}
