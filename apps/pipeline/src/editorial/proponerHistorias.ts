import { isCrimeOrPoliceNews } from '@cholofino/shared';

/**
 * Propone qué notas podrían ser del mismo acontecimiento, para que una persona lo confirme.
 * No publica nada: ver packages/shared/src/historias.ts.
 */

export interface NotaHistoria {
  slug: string;
  title: string;
  summary: string;
  tags: string[];
  zone: string;
  publishedAt: string;
  sourceName: string;
}

export interface Propuesta<T extends NotaHistoria = NotaHistoria> {
  /** Trata de violencia, justicia o víctimas: se revisa con más cuidado. */
  sensible: boolean;
  /** Parecido más bajo dentro del grupo (0 a 1). */
  parecido: number;
  /** De la más antigua a la más reciente. */
  notas: T[];
  fuentes: string[];
}

const DIA = 86_400_000;
/** Pasado este tiempo sin novedades, la historia se considera cerrada. */
export const MAX_DIAS_SIN_NOVEDAD = 10;
const UMBRAL = 0.26;
const MIN_PALABRAS_RARAS = 2;

const VACIAS = new Set(
  ('de la el los las un una unos unas y e o u en por para con sin del al que se su sus es son fue ser ha han hay como mas ' +
    'este esta estos estas ese esa entre desde hasta sobre tras ante bajo segun durante contra hacia donde cuando quien ' +
    'lo le les ya no si muy tambien solo cada todo toda todos todas otro otra otros otras dos tres cuatro cinco ' +
    'anio ano anos mes dia dias semana hoy ayer lunes martes miercoles jueves viernes sabado domingo ' +
    'enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre').split(' ')
);

function palabras(texto: string): string[] {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((p) => p.length > 2 && !VACIAS.has(p) && !/^20\d\d$/.test(p))
    // Raíz corta: une "motocicleta/motocicletas", "clausura/clausuró", "deslizamiento/deslizamientos".
    .map((p) => (/^\d+$/.test(p) ? p : p.replace(/(?:es|s)$/, '').slice(0, 7)));
}

/** Kilómetros nombrados: dos cierres en kilómetros distintos son dos hechos distintos. */
function kilometros(texto: string): Set<string> {
  return new Set([...texto.toLowerCase().matchAll(/\bk(?:m|il[oó]metros?)\.?\s*(\d{1,3})\b/g)].map((m) => m[1]!));
}

interface Perfil {
  pesos: Map<string, number>;
  norma: number;
  titulo: Set<string>;
  km: Set<string>;
  t: number;
}

function perfilar(notas: NotaHistoria[]): { perfiles: Perfil[]; rara: (p: string) => boolean } {
  const bolsas = notas.map((n) => {
    const m = new Map<string, number>();
    // El titular pesa más que la bajada; las etiquetas ayudan con nombres propios.
    for (const [texto, peso] of [[n.title, 2], [n.summary, 1], [n.tags.join(' '), 1]] as const) {
      for (const p of new Set(palabras(texto))) m.set(p, (m.get(p) ?? 0) + peso);
    }
    return m;
  });
  const df = new Map<string, number>();
  for (const b of bolsas) for (const p of b.keys()) df.set(p, (df.get(p) ?? 0) + 1);
  const total = notas.length;
  const tope = Math.max(3, total * 0.04);
  const perfiles = bolsas.map((b, i) => {
    const pesos = new Map<string, number>();
    let suma = 0;
    for (const [p, tf] of b) {
      const w = Math.sqrt(tf) * Math.log((total + 1) / (df.get(p)! + 0.5));
      pesos.set(p, w);
      suma += w * w;
    }
    const n = notas[i]!;
    return {
      pesos,
      norma: Math.sqrt(suma) || 1,
      titulo: new Set(palabras(n.title)),
      km: kilometros(`${n.title} ${n.summary}`),
      t: new Date(n.publishedAt).getTime(),
    };
  });
  return { perfiles, rara: (p) => (df.get(p) ?? 0) <= tope };
}

function parecido(a: Perfil, b: Perfil): number {
  const [chico, grande] = a.pesos.size < b.pesos.size ? [a, b] : [b, a];
  let punto = 0;
  for (const [p, w] of chico.pesos) punto += w * (grande.pesos.get(p) ?? 0);
  return punto / (a.norma * b.norma);
}

function rarasEnComun(a: Perfil, b: Perfil, rara: (p: string) => boolean): number {
  let n = 0;
  for (const p of a.titulo) if (rara(p) && b.pesos.has(p)) n++;
  return n;
}

function chocan(a: Set<string>, b: Set<string>): boolean {
  if (a.size === 0 || b.size === 0) return false;
  return ![...a].some((k) => b.has(k));
}

/** Grupos de dos notas o más, del más al menos parecido. El resultado no depende del orden de entrada. */
export function proponerHistorias<T extends NotaHistoria>(entrada: T[]): Propuesta<T>[] {
  const notas = [...entrada].sort(
    (a, b) => new Date(a.publishedAt).getTime() - new Date(b.publishedAt).getTime() || (a.slug < b.slug ? -1 : 1)
  );
  const { perfiles, rara } = perfilar(notas);
  const grupos: Array<{ indices: number[]; parecido: number }> = [];

  notas.forEach((_, i) => {
    const p = perfiles[i]!;
    let mejor: { grupo: (typeof grupos)[number]; valor: number } | null = null;
    for (const grupo of grupos) {
      const miembros = grupo.indices.map((j) => perfiles[j]!);
      if (p.t - miembros[miembros.length - 1]!.t > MAX_DIAS_SIN_NOVEDAD * DIA) continue;
      if (miembros.some((m) => chocan(p.km, m.km))) continue;
      const valores = miembros.map((m) => parecido(p, m));
      const promedio = valores.reduce((a, b) => a + b, 0) / valores.length;
      const valor = (promedio + Math.max(...valores)) / 2;
      if (promedio < UMBRAL * 0.7 || valor < UMBRAL) continue;
      const compartenRaras = miembros.some(
        (m) => Math.min(rarasEnComun(p, m, rara), rarasEnComun(m, p, rara)) >= MIN_PALABRAS_RARAS
      );
      if (compartenRaras && (!mejor || valor > mejor.valor)) mejor = { grupo, valor };
    }
    if (mejor) {
      mejor.grupo.indices.push(i);
      mejor.grupo.parecido = Math.min(mejor.grupo.parecido, mejor.valor);
    } else grupos.push({ indices: [i], parecido: 1 });
  });

  return grupos
    .filter((g) => g.indices.length > 1)
    .map((g) => {
      const suyas = g.indices.map((i) => notas[i]!);
      return {
        sensible: suyas.some((n) => isCrimeOrPoliceNews(n.title, n.summary)),
        parecido: g.parecido,
        notas: suyas,
        fuentes: [...new Set(suyas.map((n) => n.sourceName))],
      };
    })
    .sort((a, b) => b.parecido - a.parecido);
}
