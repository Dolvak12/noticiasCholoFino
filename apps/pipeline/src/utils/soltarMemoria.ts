import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

let recoger: (() => void) | null | undefined;

/**
 * Devuelve al sistema lo que Node ya no usa. Se llama antes de una tarea larga de ffmpeg: mientras Node espera, V8 no
 * limpia por su cuenta y retiene memoria que ffmpeg necesita. El servidor tiene 952 MB en total.
 * Idea: el límite de memoria se reparte entre procesos, no se fija en cada uno (Kirisame y otros, OOPSLA 2022).
 */
export function soltarMemoria(): void {
  if (recoger === undefined) {
    try {
      setFlagsFromString('--expose-gc');
      recoger = runInNewContext('gc') as () => void;
    } catch {
      recoger = null;
    }
  }
  recoger?.();
}
