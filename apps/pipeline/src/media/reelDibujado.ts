import { rmSync } from 'node:fs';
import { normalizeForMatch } from '@cholofino/shared';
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

/** Frases del guion con el segundo en que empieza cada una. */
export function tramosDelGuion(guion: string, duracion: number, palabras?: readonly WordTiming[]): Array<{ frase: string; desde: number; hasta: number }> {
  const frases = guion.split(/(?<=[.!?…])\s+/).map((f) => f.trim()).filter(Boolean);
  const cuantas = frases.map((f) => f.split(/\s+/).length);
  const total = cuantas.reduce((a, b) => a + b, 0) || 1;
  let previas = 0;
  const inicios = cuantas.map((n) => {
    const parte = previas / total;
    previas += n;
    const w = palabras?.length ? palabras[Math.min(palabras.length - 1, Math.round(parte * palabras.length))] : undefined;
    return w ? w.start : parte * duracion;
  });
  inicios[0] = 0;
  const tramos = frases.map((frase, i) => ({ frase, desde: inicios[i]!, hasta: inicios[i + 1] ?? duracion }));
  // Una frase de menos de dos segundos no da tiempo a leer: se queda en el dibujo anterior.
  const juntos: typeof tramos = [];
  for (const t of tramos) {
    const ultimo = juntos[juntos.length - 1];
    // La pregunta a quien mira siempre tiene su propia pantalla, aunque sea corta.
    const pregunta = /^¿[^?]+\?$/.test(t.frase) && t.hasta - t.desde >= 1.2 && t.frase.length <= 60;
    if (ultimo && !pregunta && (t.hasta - t.desde < 2 || ultimo.hasta - ultimo.desde < 2)) {
      ultimo.frase = `${ultimo.frase} ${t.frase}`;
      ultimo.hasta = t.hasta;
    } else juntos.push({ ...t });
  }
  // Más de siete segundos con el mismo dibujo cansa: se parte en dos.
  return juntos.flatMap((t) => {
    if (t.hasta - t.desde <= 7) return [t];
    const mitad = (t.desde + t.hasta) / 2;
    return [{ ...t, hasta: mitad }, { ...t, desde: mitad }];
  });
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
  for (const [i, t] of tramosDelGuion(input.guion, input.duracion, input.palabras).entries()) {
    const durationSec = Number((t.hasta - t.desde).toFixed(3));
    if (i === 0) {
      usadas.push(principal);
      planos.push({ escena: principal, texto: titular, etiqueta: input.lugar.toUpperCase().slice(0, 34), durationSec });
      continue;
    }
    // Dicho el titular, la foto: quien mira ya sabe qué va a ver. Necesita tiempo para abrirse y leerse.
    if (input.foto && !planos.some((p) => p.foto) && durationSec >= 3) {
      usadas.push('papel');
      planos.push({ escena: 'papel', texto: (input.foto.lugar || input.lugar.split(',')[0]!).trim().slice(0, 34), etiqueta: input.foto.etiqueta || 'FOTO REAL DEL LUGAR', durationSec, foto: input.foto });
      continue;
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
    const escena = esPregunta ? 'vecinos' : escenaParaFrase(texto, usadas);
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
