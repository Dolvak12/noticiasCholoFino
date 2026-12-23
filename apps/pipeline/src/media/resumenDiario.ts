import { normalizeForMatch, type ArticleFrontmatter } from '@cholofino/shared';
import { esHechoDuro } from '../editorial/hechosDuros.js';
import { escenasParaResumen } from './escenaTinta.js';
import { classifyIncidentDiagramArchetype } from './incidentDiagramGenerator.js';
import { titularHablado, type PlanoDibujado } from './reelDibujado.js';

/** Resumen del día: qué notas entran, qué se dice de cada una y con qué dibujo se cuenta. */

export type NotaResumen = Pick<ArticleFrontmatter, 'title' | 'summary'> &
  Partial<Pick<ArticleFrontmatter, 'keyPoints' | 'zone' | 'publishedAt' | 'slug'>>;

const LIVIANA =
  /\b(villancico\w*|festival|concurso|reinad\w*|receta\w*|horoscopo|consejos?|recomendaciones|excesos|recital|concierto|feria navidena|gana el|homenaje|aniversario)\b/i;
const AFECTA_A_TODOS =
  /\b(consulta popular|alcald\w+|corte\w* de (?:agua|luz)|cierre|cerrad[oa]|suspend\w+|tarifa\w*|pasaje\w*|horarios?|matricul\w+|emergencia|medicament\w+|sancion\w*|droga|armas|decomis\w+|incaut\w+)\b/i;
const VIDA_O_PELIGRO = /\b(muert\w*|muere\w*|murio|murieron|fallec\w*|herid\w*|incendio\w*|explosion\w*|desaparecid\w*|asesin\w*|homicid\w*)\b/i;

/** Primero lo que más pesa en la vida de la gente; la hora solo desempata. */
export function pesoDeNota(n: NotaResumen): number {
  const t = normalizeForMatch(n.title);
  return (
    (esHechoDuro(n.title, n.summary) ? 100 : 0) +
    (VIDA_O_PELIGRO.test(t) ? 25 : 0) +
    (AFECTA_A_TODOS.test(t) ? 20 : 0) +
    (/cuenca|azuay/i.test(n.zone || '') ? 15 : 0) -
    (LIVIANA.test(t) ? 40 : 0)
  );
}

/** Las tres de más peso, sin repetir tema: dos derrumbes en la misma vía cuentan como uno. */
export function ordenarPorPeso<T extends NotaResumen>(notas: readonly T[]): T[] {
  const tema = (n: T) => classifyIncidentDiagramArchetype(n.title);
  const cola = notas
    .map((n, i) => ({ n, i, peso: pesoDeNota(n) }))
    .sort((a, b) => b.peso - a.peso || a.i - b.i)
    .map((x) => x.n);
  const primeras: T[] = [];
  const repetidas: T[] = [];
  for (const n of cola) {
    const suTema = tema(n);
    (suTema && primeras.some((p) => tema(p) === suTema) ? repetidas : primeras).push(n);
  }
  return [...primeras, ...repetidas];
}

const raices = (s: string) =>
  new Set(
    normalizeForMatch(s)
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((p) => p.length > 3)
      .map((p) => p.slice(0, 6))
  );

/** El dato que más sirve y que el titular no dice. Sale tal cual de la nota; si no hay, no se inventa. */
export function datoUtil(n: NotaResumen, maxLetras = 108): string {
  const delTitular = raices(titularHablado(n.title));
  const frases = [...(n.keyPoints || []), ...n.summary.split(/(?<=[.!?])\s+/)]
    .map((f) => f.replace(/\s+/g, ' ').trim().replace(/[.;:,]+$/, ''))
    // Lo que no cabe entero se queda fuera: cortarlo deja frases a medias.
    .filter((f) => f.split(' ').length >= 5 && f.length <= maxLetras);
  const mejor = frases
    .map((f, i) => {
      const t = normalizeForMatch(f);
      const suyas = [...raices(f)];
      const repetido = suyas.filter((r) => delTitular.has(r)).length / Math.max(1, suyas.length);
      return {
        f,
        p:
          (/\b(ruta|via)s? alternas?\b/i.test(t) ? 8 : 0) +
          (/\b(herid|fallecid|victima|lesionad)/i.test(t) ? 5 : 0) +
          (/\b\d{1,2}[:h]\d{2}\b|\b\d{1,2} de [a-z]+\b|\bhasta\b|\bdesde\b/i.test(t) ? 2 : 0) +
          (/\d/.test(t) ? 1 : 0) -
          // Quién lo contó o en qué red no le sirve al que mira.
          (/\b(redes sociales|dio a conocer|no cuenta con|el informe|la informacion)\b/i.test(t) ? 4 : 0) -
          Math.max(0, f.length - 70) / 20 -
          repetido * 7 -
          i * 0.1,
      };
    })
    .sort((x, y) => y.p - x.p)[0];
  return mejor && mejor.p > -4 ? mejor.f : '';
}

/** "Cuenca-Cañar-Zhud-Cochancay" se oye como una sola palabra larga: en rutas se dice con pausas. */
export function paraVoz(texto: string): string {
  return texto
    .replace(/\p{Lu}[\p{L}]+(?:\s?[-–]\s?\p{Lu}[\p{L}]+){3,}/gu, (r) => {
      const lugares = r.split(/\s?[-–]\s?/);
      return `${lugares.slice(0, -1).join(', ')} y ${lugares.at(-1)}`;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

/** Los dos planos de una nota: lo que pasó con su titular y el dato útil. */
export function planosDeNota(input: { nota: NotaResumen; numero: number; total: number; duracionTitular: number; duracionDato: number }): PlanoDibujado[] {
  const { nota, numero } = input;
  const dato = datoUtil(nota);
  const zona = nota.zone || 'Cuenca';
  const e = escenasParaResumen({
    archetype: classifyIncidentDiagramArchetype(nota.title),
    title: nota.title,
    dato,
    textoCompleto: [nota.title, nota.summary, ...(nota.keyPoints || [])].join('. '),
  });
  return [
    {
      escena: e.hecho,
      // El lugar ya va en la etiqueta: repetirlo solo alarga el titular.
      texto: titularHablado(nota.title).replace(new RegExp(` (?:de|en) ${zona}$`), ''),
      etiqueta: `${numero} DE ${input.total} · ${zona.toUpperCase()}`,
      durationSec: input.duracionTitular + (dato ? 0 : input.duracionDato),
    },
    ...(dato ? [{ escena: e.dato, texto: dato, etiqueta: 'LO QUE DEBES SABER', durationSec: input.duracionDato }] : []),
  ];
}
