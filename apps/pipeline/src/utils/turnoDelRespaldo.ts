/**
 * GitLab es el respaldo: solo trabaja si el servidor principal (Oracle) está callado.
 * El 23 de diciembre publicó la misma noticia que Oracle con media hora de diferencia y los dos se bloquearon.
 * La regla vive aquí, y no solo en .gitlab-ci.yml, porque GitLab siempre baja este código fresco de GitHub.
 */
import { execFileSync } from 'node:child_process';

const HORAS_DE_SILENCIO = 3.5;

type Entorno = Record<string, string | undefined>;

/** Devuelve por qué el respaldo no debe trabajar, o null si le toca. `ultimaSenal` va en milisegundos. */
export function motivoParaEsperar(env: Entorno, ultimaSenal: number | null, ahora = Date.now()): string | null {
  // Una corrida pedida a mano desde la página de GitLab sí se respeta.
  if (env.GITLAB_CI !== 'true' || env.CI_PIPELINE_SOURCE === 'web' || ultimaSenal === null) return null;
  const horas = Math.max(0, (ahora - ultimaSenal) / 3_600_000);
  return horas < HORAS_DE_SILENCIO ? `el servidor principal dio señales hace ${horas.toFixed(1)} h` : null;
}

const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

/** Se llama al empezar cada tarea que publica. Fuera de GitLab no hace nada. */
export function respetarTurnoDelRespaldo(tarea: string): void {
  if (process.env.GITLAB_CI !== 'true') return;
  let ultimaSenal: number | null = null;
  try {
    ultimaSenal = Number(git('log', '-1', '--grep=^chore(worker-l1):', '--format=%ct')) * 1000 || null;
    git('config', 'merge.cholofino.driver', `node ${git('rev-parse', '--show-toplevel')}/scripts/fusionar-estado.mjs %O %A %B %P`);
  } catch (err) {
    console.warn(`[Respaldo] No pude leer el historial: ${(err as Error).message}`);
  }
  const motivo = motivoParaEsperar(process.env, ultimaSenal);
  if (!motivo) return;
  console.log(`[Respaldo] ${tarea}: no publico, ${motivo}.`);
  process.exit(0);
}
