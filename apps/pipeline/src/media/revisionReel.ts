import { spawnSync } from 'node:child_process';

/**
 * Revisión automática del reel terminado. Mira un cuadro por segundo, sin créditos ni servicios externos, y
 * señala los segundos que una persona rechazaría: pantalla oscura y vacía, o imagen congelada.
 */

const ANCHO = 54;
const ALTO = 96;
/** Segundos seguidos sin ningún cambio visible (los subtítulos quedan fuera de la medida). */
const MAX_CONGELADO = 4;

export interface FallaReel {
  tipo: 'fondo-vacio' | 'congelado';
  segundo: number;
}

function medir(cuadro: Uint8Array): { media: number; desvio: number } {
  let suma = 0;
  let cuadrados = 0;
  for (const v of cuadro) {
    suma += v;
    cuadrados += v * v;
  }
  const media = suma / cuadro.length;
  return { media, desvio: Math.sqrt(Math.max(0, cuadrados / cuadro.length - media * media)) };
}

/** `cuadros`: grises de 54x96, uno por segundo. */
export function analizarCuadros(cuadros: readonly Uint8Array[], finCuerpoSec = cuadros.length): FallaReel[] {
  const fallas: FallaReel[] = [];
  // Solo la parte de la imagen que queda por encima de los subtítulos.
  const util = cuadros.map((c) => c.subarray(0, ANCHO * 50));
  let quietos = 0;
  for (let i = 0; i < util.length && i < finCuerpoSec; i++) {
    const { media, desvio } = medir(util[i]!);
    if (media < 46 && desvio < 21) fallas.push({ tipo: 'fondo-vacio', segundo: i });
    if (i > 0) {
      let dif = 0;
      for (let k = 0; k < util[i]!.length; k++) dif += Math.abs(util[i]![k]! - util[i - 1]![k]!);
      quietos = dif / util[i]!.length < 0.35 ? quietos + 1 : 0;
      if (quietos === MAX_CONGELADO) fallas.push({ tipo: 'congelado', segundo: i });
    }
  }
  return fallas;
}

export function revisarReel(videoPath: string, finCuerpoSec?: number): FallaReel[] {
  const r = spawnSync(
    'ffmpeg',
    ['-v', 'error', '-i', videoPath, '-vf', `fps=1,scale=${ANCHO}:${ALTO}`, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'],
    { maxBuffer: 64 * 1024 * 1024, timeout: 120_000 }
  );
  const total = ANCHO * ALTO;
  if (r.status !== 0 || !r.stdout || r.stdout.length < total) throw new Error('No se pudo leer el video terminado');
  const cuadros = Array.from({ length: Math.floor(r.stdout.length / total) }, (_, i) => new Uint8Array(r.stdout.subarray(i * total, (i + 1) * total)));
  return analizarCuadros(cuadros, finCuerpoSec);
}
