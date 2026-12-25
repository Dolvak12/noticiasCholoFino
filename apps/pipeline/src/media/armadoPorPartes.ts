/**
 * Arma el video final por tramos, uno a la vez, y los une sin volver a comprimir.
 *
 * Abrir todos los planos juntos ocupaba 600 MB y el servidor tiene 952. Cada tramo solo abre los planos que aparecen en
 * él (dos, el que sale y el que entra), así que la memoria ya no crece con la duración del video.
 *
 * De dónde sale: ExCamera parte la compresión en trozos independientes (Fouladi y otros, NSDI 2017) y Halide muestra que
 * se puede cambiar el orden del trabajo sin cambiar la imagen (Ragan-Kelley y otros, PLDI 2013).
 */
import { execFileSync } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { soltarMemoria } from '../utils/soltarMemoria.js';

export interface PlanoParaArmar {
  /** Segundo en que empieza y termina dentro del video. */
  inicioSec: number;
  finSec: number;
  /** Entrada de ffmpeg y filtros que lo dejan en 1080x1920, sin la etiqueta de entrada ni la de salida. */
  entrada: string[];
  filtro: string;
  /** Cómo pasa al plano siguiente. */
  transicion?: { nombre: string; duracionSec: number };
}

/** Una imagen que va encima. `filtro` recibe la etiqueta del video y la de la imagen, y devuelve la cadena sin salida. */
export interface CapaParaArmar {
  entrada: string[];
  filtro: (video: string, capa: string) => string;
}

export interface Tramo {
  /** Primer cuadro y cuadro siguiente al último. */
  desde: number;
  hasta: number;
  primerPlano: number;
  ultimoPlano: number;
}

const MIN_TRAMO_SEC = 1.5;

/** Corta a la mitad de cada plano, lejos de las transiciones: cada transición queda entera dentro de un tramo. */
export function planearTramos(planos: readonly PlanoParaArmar[], totalSec: number, fps: number): Tramo[] {
  const total = Math.round(totalSec * fps);
  const cortes: Array<{ cuadro: number; plano: number }> = [];
  for (let i = 1; i < planos.length - 1; i++) {
    const p = planos[i]!;
    const libre = p.inicioSec + (planos[i - 1]!.transicion?.duracionSec ?? 0);
    if (p.finSec - libre < 4 / fps) continue;
    const cuadro = Math.round(((libre + p.finSec) / 2) * fps);
    const anterior = cortes.at(-1)?.cuadro ?? 0;
    if (cuadro - anterior < MIN_TRAMO_SEC * fps || total - cuadro < MIN_TRAMO_SEC * fps) continue;
    cortes.push({ cuadro, plano: i });
  }
  const tramos: Tramo[] = [];
  let desde = 0;
  let primerPlano = 0;
  for (const c of cortes) {
    tramos.push({ desde, hasta: c.cuadro, primerPlano, ultimoPlano: c.plano });
    desde = c.cuadro;
    primerPlano = c.plano;
  }
  tramos.push({ desde, hasta: total, primerPlano, ultimoPlano: planos.length - 1 });
  return tramos;
}

/**
 * ¿La capa llega a verse entre esos segundos? Se lee de su propio `enable`. Ante cualquier forma que no se reconozca, se queda.
 * Sirve para no abrir el logo del cierre en cada tramo: ffmpeg guarda en memoria toda imagen que recibe, salga o no.
 */
export function seVe(filtro: string, desdeSec: number, hastaSec: number): boolean {
  const enable = filtro.match(/enable='((?:[^'\\]|\\.)*)'/)?.[1]?.replace(/\\/g, '');
  const partes = enable?.match(/^(not\()?((?:\+?between\(t,[\d.]+,[\d.]+\))+)\)?$/);
  if (!partes) return true;
  const ventanas = [...partes[2]!.matchAll(/between\(t,([\d.]+),([\d.]+)\)/g)].map((m) => [Number(m[1]), Number(m[2])] as const).sort((a, b) => a[0] - b[0]);
  if (!partes[1]) return ventanas.some(([a, b]) => a <= hastaSec && b >= desdeSec);
  // Con `not`, se ve en los huecos: hay que comprobar que las ventanas cubren el tramo entero.
  let cubierto = desdeSec;
  for (const [a, b] of ventanas) if (a <= cubierto) cubierto = Math.max(cubierto, b);
  return cubierto < hastaSec;
}

/** Entradas y grafo de un tramo. Las capas usan el segundo real del video (`t`), igual que si se armara de una vez. */
export function grafoDelTramo(planos: readonly PlanoParaArmar[], capas: readonly CapaParaArmar[], tramo: Tramo, fps: number): { entradas: string[]; grafo: string } {
  const usados = planos.slice(tramo.primerPlano, tramo.ultimoPlano + 1);
  // xfade empieza en el primer cuadro que alcanza la marca y sigue en esa cuadrícula: el plano arranca en ese cuadro.
  const cuadroInicial = Math.ceil(usados[0]!.inicioSec * fps - 1e-6);
  const inicio = cuadroInicial / fps;
  const entradas: string[] = [];
  const cadenas: string[] = [];
  usados.forEach((p, i) => {
    entradas.push(...p.entrada);
    cadenas.push(`[${i}:v]${p.filtro}[s${i}]`);
  });
  let actual = 's0';
  for (let i = 0; i < usados.length - 1; i++) {
    const t = usados[i]!.transicion!;
    cadenas.push(`[${actual}][s${i + 1}]xfade=transition=${t.nombre}:duration=${t.duracionSec.toFixed(3)}:offset=${(usados[i]!.finSec - inicio).toFixed(6)}[x${i}]`);
    actual = `x${i}`;
  }
  cadenas.push(`[${actual}]setpts=PTS-STARTPTS+${cuadroInicial}/${fps}/TB,fps=${fps},trim=start_pts=${tramo.desde}:end_pts=${tramo.hasta}[base]`);
  actual = 'base';
  const visibles = capas.filter((c) => seVe(c.filtro('v', 'c'), tramo.desde / fps, tramo.hasta / fps));
  visibles.forEach((c, i) => {
    entradas.push(...c.entrada);
    cadenas.push(`${c.filtro(actual, `${usados.length + i}:v`)}[c${i}]`);
    actual = `c${i}`;
  });
  cadenas.push(`[${actual}]setpts=PTS-STARTPTS,format=yuv420p[vout]`);
  return { entradas, grafo: cadenas.join(';') };
}

export function armarPorPartes(input: {
  planos: readonly PlanoParaArmar[];
  capas: readonly CapaParaArmar[];
  totalSec: number;
  fps: number;
  /** Opciones de compresión de video (sin `-c:v`). */
  compresion: string[];
  /** Entradas de sonido, sus filtros (numerados desde la entrada 1) y qué se usa al final. */
  sonido: { entradas: string[]; filtros: string[]; salida: string; opciones: string[] };
  workDir: string;
  outPath: string;
}): void {
  const { planos, capas, totalSec, fps, workDir } = input;
  const ff = (args: string[]) => {
    soltarMemoria();
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], { cwd: workDir, stdio: 'pipe' });
  };
  const partes: string[] = [];
  const lista = 'ed_partes.txt';
  try {
    for (const tramo of planearTramos(planos, totalSec, fps)) {
      const { entradas, grafo } = grafoDelTramo(planos, capas, tramo, fps);
      const parte = `ed_parte_${partes.length}.mp4`;
      partes.push(parte);
      ff([
        ...entradas,
        '-filter_complex', grafo,
        '-map', '[vout]', '-an',
        '-frames:v', String(tramo.hasta - tramo.desde),
        '-c:v', 'libx264', ...input.compresion,
        parte,
      ]);
    }
    writeFileSync(resolve(workDir, lista), `ffconcat version 1.0\n${partes.map((p) => `file '${p}'`).join('\n')}\n`, 'utf-8');
    ff([
      '-f', 'concat', '-safe', '0', '-i', lista,
      ...input.sonido.entradas,
      ...(input.sonido.filtros.length > 0 ? ['-filter_complex', input.sonido.filtros.join(';')] : []),
      '-map', '0:v', '-map', input.sonido.salida,
      '-c:v', 'copy', ...input.sonido.opciones,
      '-movflags', '+faststart', '-t', totalSec.toFixed(3),
      input.outPath,
    ]);
  } finally {
    for (const p of [...partes, lista]) rmSync(resolve(workDir, p), { force: true });
  }
}
