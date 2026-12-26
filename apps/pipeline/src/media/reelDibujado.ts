import { rmSync } from 'node:fs';
import { normalizeForMatch } from '@cholofino/shared';
import { ibaManejando } from '../editorial/quienActua.js';
import { renderNewsReelEditorialLite } from './editorialLiteRenderer.js';
import { animarEscenaTinta, escenaParaFrase, escenasParaResumen, type EscenaTinta } from './escenaTinta.js';
import { classifyIncidentDiagramArchetype } from './incidentDiagramGenerator.js';
import type { RemotionNewsReelProps, RemotionSceneInput } from './remotionBridge.js';
import type { FotoEnPapel } from './papelArrugado.js';
import { revisarReel, type FallaReel } from './revisionReel.js';
import type { LoadedFonts, WordTiming } from './videoGenerator.js';

/**
 * Video de noticia contado de principio a fin con dibujos en tinta, por decisión del dueño (22 de diciembre de 2026).
 * Cada dibujo cambia cuando cambia la frase del locutor. La única imagen real es la foto o el mapa que sale del papel arrugado, con su crédito.
 */

export interface PlanoDibujado {
  escena: EscenaTinta;
  texto: string;
  etiqueta: string;
  durationSec: number;
  /** Foto real que sale de una bola de papel. */
  foto?: FotoEnPapel;
}

/** "¿Te ha pasado?" se contesta con sí o no; "¿Cuál te afecta más?", no. */
export const esDeSiONo = (pregunta: string): boolean => !/^¿?\s*(?:y\s+)?(?:a\s+|de\s+|por\s+|para\s+|en\s+|con\s+)?(?:qu[eé]|c[oó]mo|cu[aá]l(?:es)?|cu[aá]nt[oa]s?|d[oó]nde|cu[aá]ndo|qui[eé]n(?:es)?)\b/i.test(pregunta.trim()) && !/\b1,? 2|\bo\b/.test(pregunta);

/** El nombre del lugar entero en una línea. "Av. de las Américas y Francisco Ascázubi" pasa a "Américas y F. Ascázubi" antes que cortarse. */
export function enUnaLinea(lugar: string, max = 34): string {
  const s = lugar.replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  const via = s.split(/, entre /)[0]!;
  if (via !== s) return enUnaLinea(via, max);
  const inicial = s.replace(/(^|\by )(?!(?:Paseo|Calle|Parque|Plaza|Puente|Av|Avenida|Barrio|Sector|Parroquia|Teatro|Universidad)\b)(\p{Lu})\p{Ll}{3,} (?=\p{Lu})/gu, '$1$2. ');
  if (inicial.length <= max) return inicial;
  const sinVia = inicial.replace(/\bAv\. (?:de (?:las?|los) )?/g, '');
  if (sinVia.length <= max) return sinVia;
  let corte = sinVia.slice(0, max + 1).replace(/[\s,]+\S*$/, '');
  while (/[\s,]+(?:y|de|del|la|las|los)$/i.test(corte)) corte = corte.replace(/[\s,]+\S+$/, '');
  return corte;
}

const raices = (s: string) =>
  normalizeForMatch(s)
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((p) => p.length > 3 || /^\d+$/.test(p))
    .map((p) => p.slice(0, 6));

/** Con esta medida el rótulo ocupa como mucho cuatro líneas y no toca el dibujo. */
const MAX_ROTULO = 175;

/** Titular sin la coletilla que promete ("cuál es la ruta alterna") ni la fuente. Nunca se corta a media frase. */
export function titularHablado(titulo: string): string {
  return titulo
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/:\s*¿?(?:cu[aá]l|qu[eé]|c[oó]mo|d[oó]nde|cu[aá]ndo|qui[eé]n|conozca|conoce|mira|esto|lo que)\b.*$/i, '')
    .replace(/,\s*seg[uú]n\s+[^,]+$/i, '')
    .replace(/[.,:;]+$/, '');
}

/** Lo máximo que dura un dibujo. */
const MAX_PLANO_SEC = 6;
/** Lo que tarda el papel en abrirse, leerse y arrugarse. */
const PAPEL_SEC = 3.4;
/** Con mapa el papel dura un poco más: hay que alcanzar a ver el barrio, el acercamiento y la esquina marcada. */
const PAPEL_CON_MAPA_SEC = 4.4;

const esPreguntaSuelta = (t: { frase: string; desde: number; hasta: number }): boolean =>
  /^¿[^?]+\?$/.test(t.frase) && t.hasta - t.desde >= 0.8 && t.frase.length <= 72;

/** Frases del guion con el segundo en que empieza cada una. */
export function tramosDelGuion(guion: string, duracion: number, palabras?: readonly WordTiming[]): Array<{ frase: string; desde: number; hasta: number }> {
  const frases = guion.split(/(?<=[.!?…])\s+/).map((f) => f.trim()).filter(Boolean);
  const cuantas = frases.map((f) => f.split(/\s+/).length);
  const total = cuantas.reduce((a, b) => a + b, 0) || 1;
  let previas = 0;
  const suena = (w: string) => normalizeForMatch(w).toLowerCase().replace(/[^a-z0-9]/g, '');
  const inicios = cuantas.map((n, i) => {
    const parte = previas / total;
    previas += n;
    if (!palabras?.length) return parte * duracion;
    // La voz no siempre cuenta las palabras igual ("0,42" puede ser una o tres): se busca cerca la que abre la frase.
    const cerca = Math.min(palabras.length - 1, Math.round(parte * palabras.length));
    const abre = suena(frases[i]!.split(/\s+/)[0]!);
    const w = [0, 1, -1, 2, -2, 3, -3, 4, -4].map((d) => palabras[cerca + d]).find((x) => x && abre && suena(x.word) === abre) ?? palabras[cerca];
    return w ? w.start : parte * duracion;
  });
  inicios[0] = 0;
  const tramos = frases.map((frase, i) => ({ frase, desde: inicios[i]!, hasta: inicios[i + 1] ?? duracion }));
  // Una frase de menos de dos segundos no da tiempo a leer: se queda en el dibujo anterior.
  const juntos: typeof tramos = [];
  for (const t of tramos) {
    const ultimo = juntos[juntos.length - 1];
    // La pregunta a quien mira siempre tiene su propia pantalla, aunque sea corta. También la que abre el video.
    const pregunta = esPreguntaSuelta(t);
    if (ultimo && !pregunta && !esPreguntaSuelta(ultimo) && (t.hasta - t.desde < 2 || ultimo.hasta - ultimo.desde < 2)) {
      ultimo.frase = `${ultimo.frase} ${t.frase}`;
      ultimo.hasta = t.hasta;
    } else juntos.push({ ...t });
  }
  // La pregunta final entra un poco antes que la voz: hay que alcanzar a leerla y a pensar la respuesta.
  const [final, antes] = [juntos.at(-1), juntos.at(-2)];
  if (final && antes && esPreguntaSuelta(final) && antes.hasta - antes.desde > 3.2) {
    const adelanto = Math.max(0, Math.min(0.5, 2.6 - (final.hasta - final.desde)));
    antes.hasta -= adelanto;
    final.desde -= adelanto;
  }
  // La gente se va entre el segundo 3 y el 10 (48 reels medidos en diciembre de 2026): el dibujo cambia antes.
  // Hasta MAX_PLANO_SEC basta con el acercamiento de cámara a la mitad; más largo, se parte en dos dibujos.
  return juntos.flatMap((t) => {
    if (t.hasta - t.desde <= MAX_PLANO_SEC) return [t];
    const mitad = (t.desde + t.hasta) / 2;
    return [{ ...t, hasta: mitad }, { ...t, desde: mitad }];
  });
}

type Tramo = { frase: string; desde: number; hasta: number; abre?: true };

/**
 * El papel se abre en el momento en que la voz dice la esquina, no una frase después. Parte la frase ahí y, si lo que
 * queda es poco para ver el mapa, le toma hasta segundo y medio a la siguiente.
 */
function abrirAlNombrar(tramos: Tramo[], delLugar: ReadonlySet<string>, palabras?: readonly WordTiming[]): void {
  for (const [i, t] of tramos.entries()) {
    if (i === 0 || /\?$/.test(t.frase)) continue;
    const dichas = t.frase.split(/\s+/);
    const k = dichas.findIndex((w) => raices(w).some((p) => delLugar.has(p)));
    if (k < 0) continue;
    const dicha = palabras?.find((w) => w.start >= t.desde - 0.05 && w.start < t.hasta && raices(w.word).some((p) => delLugar.has(p)));
    const suena = (dicha?.start ?? t.desde + ((t.hasta - t.desde) * k) / dichas.length) - 0.3;
    // Con el titular en pantalla hay que dar dos segundos para leerlo. En las demás frases, si el lugar viene pronto,
    // el papel abre la frase: mientras se despliega, la voz llega a la esquina.
    const esElTitular = i === 1 && esPreguntaSuelta(tramos[0]!);
    if (!esElTitular && suena - t.desde < 3.2) return;
    const corte = Math.max(suena, t.desde + 2);
    const siguiente = tramos[i + 1];
    const presta = siguiente && !/\?$/.test(siguiente.frase) ? Math.max(0, Math.min(1.5, siguiente.hasta - siguiente.desde - 2.2)) : 0;
    const hasta = Math.max(t.hasta, Math.min(t.hasta + presta, corte + 3.6));
    if (corte - suena > 1.7 || hasta - corte < 3) return;
    tramos.splice(i, 1, { ...t, hasta: corte }, { frase: t.frase, desde: corte, hasta, abre: true });
    if (siguiente && hasta > t.hasta) siguiente.desde = hasta;
    return;
  }
}

export function planearReelDibujado(input: {
  title: string;
  summary?: string;
  keyPoints: readonly string[];
  lugar: string;
  guion: string;
  duracion: number;
  palabras?: readonly WordTiming[];
  foto?: FotoEnPapel;
  /** Fotos de lo que dice cada frase. */
  contexto?: ReadonlyArray<{ frase: string; foto: FotoEnPapel }>;
}): PlanoDibujado[] {
  const titular = titularHablado(input.title);
  const todo = [input.title, input.summary || '', ...input.keyPoints].join('. ');
  const principal = escenasParaResumen({
    archetype: classifyIncidentDiagramArchetype(input.title),
    title: input.title,
    dato: '',
    textoCompleto: todo,
  }).hecho;
  const datos = input.keyPoints.map((k) => k.replace(/\s+/g, ' ').trim().replace(/[.;:,]+$/, '')).filter((k) => k.length >= 15 && k.length <= MAX_ROTULO);
  const libres = [...datos];
  const usadas: EscenaTinta[] = [];
  const dichos = new Set<string>([titular]);
  const planos: PlanoDibujado[] = [];
  const tramos: Tramo[] = tramosDelGuion(input.guion, input.duracion, input.palabras);
  const delLugar = new Set(raices(input.foto?.lugar ?? '').filter((p) => !/^(?:aveni|calle|parque|plaza|cuenca|entre|sector|desde)$/.test(p)));
  if (input.foto?.mapa && delLugar.size > 0) abrirAlNombrar(tramos, delLugar, input.palabras);
  const lugar = input.lugar.toUpperCase().slice(0, 34);
  const preguntaAlFinal = /\?$/.test(tramos.at(-1)?.frase ?? '');
  const abreConPregunta = tramos.length > 2 && esPreguntaSuelta(tramos[0]!);
  const desdeDonde = abreConPregunta ? 2 : 1;
  // El papel necesita unos tres segundos para abrirse y leerse: usa el primer tramo que se los da o, si no hay, el más largo.
  const deContexto = (t: Tramo) => (t.abre || t.hasta - t.desde < 2.3 ? undefined : input.contexto?.find((c) => c.frase === t.frase)?.foto);
  const todos = tramos.map((t, i) => ({ i, dura: t.hasta - t.desde })).filter(({ i }) => i >= desdeDonde && !/\?$/.test(tramos[i]!.frase));
  // La foto de una frase manda en su frase; el papel principal busca otra. Solo si no queda ninguna, la comparte.
  const sinFoto = todos.filter(({ i }) => !deContexto(tramos[i]!));
  const candidatos = sinFoto.some((c) => c.dura >= 2.3) || !input.contexto?.length ? sinFoto : input.foto?.mapa ? todos : [];
  const nombraElLugar = (frase: string) => delLugar.size > 0 && raices(frase).some((p) => delLugar.has(p));
  const partido = tramos.findIndex((t) => t.abre);
  const tramoDelPapel = input.foto
    ? (// Lo mejor es que se abra cuando la voz nombra el lugar.
        (partido > 0 ? candidatos.find((c) => c.i === partido) : undefined) ??
        candidatos.filter((c) => c.dura >= 2.3).find((c) => nombraElLugar(tramos[c.i]!.frase)) ??
        (input.foto.mapa ? candidatos.find((c) => c.dura >= 4) : undefined) ?? candidatos.find((c) => c.dura >= 2.8) ?? candidatos.filter((c) => c.dura >= 2.3).sort((a, b) => b.dura - a.dura)[0])?.i
    : undefined;
  for (const [i, t] of tramos.entries()) {
    let durationSec = Number((t.hasta - t.desde).toFixed(3));
    if (i === 0) {
      usadas.push(principal);
      if (abreConPregunta) dichos.add(t.frase);
      planos.push({ escena: principal, texto: abreConPregunta ? t.frase : titular, etiqueta: lugar, durationSec });
      continue;
    }
    // Abierta la pregunta, el titular la contesta enseguida.
    if (abreConPregunta && i === 1) {
      const escena = escenaParaFrase(t.frase, usadas, todo);
      usadas.push(escena);
      planos.push({ escena, texto: titular, etiqueta: 'LO QUE PASÓ', durationSec });
      continue;
    }
    // Dicho el titular, la foto: quien mira ya sabe qué va a ver.
    const foto = i === tramoDelPapel ? input.foto : i >= desdeDonde ? deContexto(t) : undefined;
    if (foto) {
      usadas.push('papel');
      planos.push({ escena: 'papel', texto: enUnaLinea(foto.lugar || input.lugar.split(',')[0]!), etiqueta: foto.etiqueta || 'FOTO REAL DEL LUGAR', durationSec, foto });
      // Si la frase sigue, el papel se arruga a tiempo y lo que queda se cuenta con otro dibujo.
      const papelSec = foto.mapa ? PAPEL_CON_MAPA_SEC : PAPEL_SEC;
      if (durationSec < papelSec + 1.8) continue;
      planos[planos.length - 1]!.durationSec = papelSec;
      durationSec = Number((durationSec - papelSec).toFixed(3));
    }
    // El rótulo es el dato de la nota que más se parece a lo que se está diciendo.
    const deLaFrase = new Set(raices(t.frase));
    const parecido = (k: string) => {
      const r = raices(k);
      return r.filter((x) => deLaFrase.has(x)).length / Math.max(1, r.length);
    };
    const mejor = [...libres].sort((x, y) => parecido(y) - parecido(x))[0];
    const pregunta = t.frase.match(/¿[^?]+\?/)?.[0];
    const suelta = t.frase
      .split(/(?<=[.!?…])\s+/)
      .filter((f) => /[.!?…]$/.test(f))
      .map((f) => f.replace(/[.;:,]+$/, ''))
      .find((f) => f.length >= 15 && f.length <= MAX_ROTULO && !dichos.has(f));
    const esPregunta = Boolean(pregunta && t.frase.length - pregunta.length < 40 && !dichos.has(pregunta));
    const previo = planos[planos.length - 1]!;
    const texto =
      (esPregunta ? pregunta : mejor && parecido(mejor) >= 0.34 ? mejor : suelta ?? mejor) ??
      // Sin datos nuevos y con el dibujo ya largo, se vuelve al titular con otra escena.
      (previo.durationSec + durationSec > 9 ? titular : undefined);
    if (!texto) {
      // Sin nada nuevo que mostrar no se repite el titular: el dibujo anterior sigue, con la cámara acercándose.
      previo.durationSec = Number((previo.durationSec + durationSec).toFixed(3));
      continue;
    }
    dichos.add(texto);
    const pos = libres.indexOf(texto);
    if (pos >= 0) libres.splice(pos, 1);
    // Los vecinos se guardan para la pregunta final: dos veces seguidas parecería el mismo dibujo.
    const escena = esPregunta ? (esDeSiONo(texto) ? 'si-o-no' : 'vecinos') : escenaParaFrase(texto, preguntaAlFinal ? [...usadas, 'vecinos'] : usadas, todo);
    usadas.push(escena);
    planos.push({ escena, texto, etiqueta: esPregunta ? 'TÚ QUÉ DICES' : texto === titular ? input.lugar.toUpperCase().slice(0, 34) : 'LO QUE DEBES SABER', durationSec });
  }
  return planos;
}

/** Anima los planos y devuelve las escenas listas para el motor. */
export async function dibujarPlanos(input: {
  planos: readonly PlanoDibujado[];
  textoCompleto: string;
  workDir: string;
  fonts: LoadedFonts;
  sencillo?: boolean;
}): Promise<RemotionSceneInput[]> {
  const { colorVehiculo, volcado } = escenasParaResumen({ archetype: null, title: '', dato: '', textoCompleto: input.textoCompleto });
  const conductor = ibaManejando(input.textoCompleto);
  const arcos = /\b(puente|arcos)\b/i.test(input.textoCompleto);
  const salida: RemotionSceneInput[] = [];
  for (const [i, p] of input.planos.entries()) {
    const base = `${input.workDir}/incident_diagram_plano_${i + 1}`;
    const dibujar = (escena: EscenaTinta) =>
      animarEscenaTinta({
        escena,
        dato: p.texto,
        etiqueta: p.etiqueta,
        colorVehiculo,
        volcado,
        arcos,
        conductor,
        ...(p.foto && escena === 'papel' ? { foto: { ...p.foto, hastaSec: p.durationSec } } : {}),
        durationSec: p.durationSec + 0.6,
        fonts: input.fonts,
        outPath: `${base}.mp4`,
      });
    const videoDurationSec = input.sencillo
      ? await dibujar('lugar')
      : await dibujar(p.escena).catch((err: Error) => {
          console.warn(`[Video Dibujado] Se cambia un dibujo que falló: ${err.message}`);
          return dibujar('lugar');
        });
    salida.push({ imagePath: `${base}.jpg`, videoPath: `${base}.mp4`, videoStartSec: 0, videoDurationSec, durationSec: p.durationSec });
  }
  return salida;
}

/**
 * Arma el video, lo revisa y, si algo sale vacío o congelado, lo rehace con dibujos sencillos sin esperar a nadie.
 * Si ni así queda bien no se entrega: quien llama sigue con la nota.
 */
export async function armarYRevisar(input: {
  planos: readonly PlanoDibujado[];
  textoCompleto: string;
  props: Omit<RemotionNewsReelProps, 'scenes' | 'sinGancho'> & { outroStartSec: number };
  outroDurationSec: number;
  workDir: string;
  outMp4Path: string;
  fonts: LoadedFonts;
}): Promise<'passed' | 'repaired'> {
  const armar = async (sencillo: boolean): Promise<FallaReel[]> => {
    const scenes = await dibujarPlanos({ ...input, sencillo });
    // Bajo el cierre queda el último dibujo: la tarjeta de marca entra deslizándose sobre él.
    scenes.push({ ...scenes[scenes.length - 1]!, durationSec: input.outroDurationSec });
    await renderNewsReelEditorialLite({
      props: { ...input.props, scenes, sinGancho: true },
      workDir: input.workDir,
      outMp4Path: input.outMp4Path,
      fonts: input.fonts,
    });
    return revisarReel(input.outMp4Path, input.props.outroStartSec);
  };
  let fallas = await armar(false);
  if (fallas.length === 0) return 'passed';
  console.warn(`[Video Control] Se rehace solo: ${fallas.map((f) => `${f.tipo} en ${f.segundo}s`).join(', ')}`);
  fallas = await armar(true);
  if (fallas.length === 0) return 'repaired';
  rmSync(input.outMp4Path, { force: true });
  throw new Error(`El video no pasó la revisión automática: ${fallas.map((f) => `${f.tipo} en ${f.segundo}s`).join(', ')}`);
}
