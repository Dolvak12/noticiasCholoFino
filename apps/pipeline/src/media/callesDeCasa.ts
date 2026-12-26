import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { CalleDelMapa } from './lugarDelHecho.js';

/**
 * Las calles de Cuenca guardadas en casa. Los servidores del mapa abierto son comunitarios y a menudo responden "ocupado",
 * justo cuando toca armar el video. Se bajan una vez, por cuartos, cuando el motor ya terminó su trabajo; si uno falla,
 * se intenta en la vuelta siguiente y lo ya bajado no se pierde.
 */

/** Sur, oeste, norte y este de la ciudad y sus parroquias cercanas. */
export const CAJA_DE_CUENCA = [-2.985, -79.091, -2.815, -78.921] as const;
const CADA_DIAS = 90;

/** Un tramo: identificador, nombre, clase y puntos (latitud y longitud por cien mil, seguidas). Un metro de precisión. */
export type TramoGuardado = [number, string, CalleDelMapa['clase'], number[]];
export interface ViaDelMapa {
  type: string;
  id?: number;
  tags?: Record<string, string>;
  geometry?: Array<{ lat: number; lon: number } | null>;
}

const carpeta = (repoRoot: string) => resolve(repoRoot, 'apps/pipeline/out/cache/calles');
const archivoDe = (repoRoot: string, cuarto: number) => resolve(carpeta(repoRoot), `cuenca-${cuarto}.json`);

export const claseDeVia = (tags: Record<string, string> | undefined): CalleDelMapa['clase'] =>
  tags?.waterway ? 0 : /^(motorway|trunk|primary)$/.test(tags?.highway ?? '') ? 3 : /^(secondary|tertiary)$/.test(tags?.highway ?? '') ? 2 : 1;

export const compactar = (vias: readonly ViaDelMapa[]): TramoGuardado[] =>
  vias.flatMap((v): TramoGuardado[] => {
    const pts = (v.geometry ?? []).filter((g): g is { lat: number; lon: number } => Boolean(g));
    if (v.type !== 'way' || pts.length < 2 || (!v.tags?.highway && !v.tags?.waterway)) return [];
    return [[v.id ?? 0, v.tags.name ?? '', claseDeVia(v.tags), pts.flatMap((g) => [Math.round(g.lat * 1e5), Math.round(g.lon * 1e5)])]];
  });

export function cuartos(vias: string): string[] {
  const [s, o, n, e] = CAJA_DE_CUENCA;
  const [mLat, mLon] = [(s + n) / 2, (o + e) / 2];
  return [[s, o, mLat, mLon], [s, mLon, mLat, e], [mLat, o, n, mLon], [mLat, mLon, n, e]].map((c) => {
    const caja = c.map((v) => v.toFixed(3)).join(',');
    return `[out:json][timeout:60][maxsize:134217728];(way["highway"~"${vias}"](${caja});way["waterway"~"^(river|stream)$"](${caja}););out tags geom;`;
  });
}

/** Baja los cuartos que faltan o están viejos. Devuelve cuántos quedaron listos de los cuatro. */
export async function guardarCallesDeCuenca(
  repoRoot: string,
  vias: string,
  pedir: (consulta: string) => Promise<ViaDelMapa[] | null>,
  ahora = Date.now()
): Promise<number> {
  let listos = 0;
  for (const [i, consulta] of cuartos(vias).entries()) {
    const archivo = archivoDe(repoRoot, i);
    const hay = existsSync(archivo);
    if (hay && ahora - statSync(archivo).mtimeMs < CADA_DIAS * 86_400_000) {
      listos++;
      continue;
    }
    const tramos = compactar((await pedir(consulta)) ?? []);
    // Un cuarto de ciudad con cuatro calles es una respuesta cortada: vale más lo anterior.
    if (tramos.length >= 60) {
      mkdirSync(carpeta(repoRoot), { recursive: true });
      writeFileSync(archivo, JSON.stringify(tramos));
      listos++;
    } else {
      if (hay) listos++;
      // Si un cuarto no llega, los servidores están llenos: los demás se dejan para la vuelta siguiente.
      for (let j = i + 1; j < 4; j++) if (existsSync(archivoDe(repoRoot, j))) listos++;
      break;
    }
  }
  return listos;
}

/** Toda la ciudad, o nada: con un cuarto de menos no se sabría si dos calles no cruzan o si falta el pedazo. */
export function callesDeCasa(repoRoot: string): TramoGuardado[] | null {
  const vistos = new Set<number>();
  const sale: TramoGuardado[] = [];
  try {
    for (let i = 0; i < 4; i++) {
      for (const t of JSON.parse(readFileSync(archivoDe(repoRoot, i), 'utf-8')) as TramoGuardado[]) {
        if (t[0] && vistos.has(t[0])) continue;
        vistos.add(t[0]);
        sale.push(t);
      }
    }
    return sale;
  } catch {
    return null;
  }
}
