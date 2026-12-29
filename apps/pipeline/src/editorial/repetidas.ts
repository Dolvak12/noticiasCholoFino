import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { LLMProvider } from '../ai/provider.js';
import { esElMismoHecho, writeUpdateParagraph } from '../ai/updateWriter.js';
import type { RawNewsItem } from '../ingest/rssIngestor.js';
import { extractNumbers, type DuplicateCheck, type StateStore } from '../store/stateStore.js';
import { mismoHecho } from './coherencia.js';
import { exponeAUnParticular } from './revisionAutomatica.js';

/**
 * Qué hacer con un despacho que se parece a una nota ya publicada. Hasta el 29 de diciembre de 2026 solo se anexaba si
 * traía una cifra nueva y dos palabras del titular; lo demás se anotaba como atendido y no volvía. Así Cholofino contó
 * la crecida del Tomebamba y nunca que había sectores sin agua, y la escuela inundada de Pucará quedó dentro de la nota
 * de una vía.
 */

const sinTildes = (t: string): string => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/** Lo que le cambia el día a la gente. Si la nota publicada no lo dice, hay novedad aunque no haya cifras. */
const EFECTOS: Record<string, RegExp> = {
  agua: /\bsin (?:servicio de )?agua\b|\b(?:suspen\w+|corte\w*|racion\w+|interru\w+)\b[^.]{0,50}\bagua\b|\bagua (?:potable|cruda)\b[^.]{0,40}\b(?:suspen\w+|interru\w+|afectad\w+|dan\w+)|\btanqueros?\b/,
  luz: /\bsin (?:luz|energia|electricidad)\b|\b(?:cortes?|suspen\w+)\b[^.]{0,30}\b(?:luz|energia|electric\w+)\b|\bapagon/,
  clases: /\b(?:sin|suspen\w+)\b[^.]{0,20}\bclases\b|\bclases\b[^.]{0,25}\b(?:suspend\w+|virtual\w*|no presencial\w*)/,
  cierre: /\b(?:cerrad[ao]s?|cierre (?:total|vial|parcial)|bloquead[ao]s?|aislad[ao]s?)\b/,
  reapertura: /\b(?:reabr\w+|reabiert\w+|habilit\w+|restablec\w+|reanud\w+)\b/,
  muertes: /\b(?:fallec\w+|muert[oea]s?|murio|murieron)\b/,
  heridos: /\bherid[oa]s?\b/,
  detencion: /\b(?:detenid\w+|aprehend\w+|captur\w+)\b/,
  prision: /\bprision preventiva\b/,
  sentencia: /\b(?:sentenci\w+|condenad\w+|absuelt\w+)\b/,
  libertad: /\b(?:recupero la libertad|liberad[oa]s?|medidas (?:sustitutivas|alternativas))\b/,
  albergue: /\b(?:albergues?|evacu\w+|damnificad\w+)\b/,
  renuncia: /\brenunci\w+\b/,
  prohibicion: /\bprohib\w+\b/,
};

export function efectosNuevos(publicado: string, nuevo: string): string[] {
  const [antes, ahora] = [sinTildes(publicado), sinTildes(nuevo)];
  return Object.entries(EFECTOS)
    .filter(([, re]) => re.test(ahora) && !re.test(antes))
    .map(([nombre]) => nombre);
}

export type Resolucion =
  /** No es repetida: sigue su camino como nota propia. */
  | { estado: 'nueva' }
  /** Ya la contamos. `anotar` dice si se recuerda el enlace o se vuelve a mirar en la próxima vuelta. */
  | { estado: 'repetida'; dup: DuplicateCheck; anotar: boolean; texto?: string };

export interface ConsultaRepetida {
  repoRoot: string;
  store: Pick<StateStore, 'isDuplicate'>;
  llm: LLMProvider;
  raw: RawNewsItem;
  /** Titular y bajada con los que se compara: los de la fuente, o los ya redactados. */
  title: string;
  summary: string;
  /** Notas que ya se comprobó que cuentan otro hecho. Se completa aquí y sirve para la segunda revisión. */
  otras: Set<string>;
  puedeAnexar: boolean;
  /** Texto completo de la página; undefined si no se pudo leer o si es de otro día. */
  leerPagina: () => Promise<string | undefined>;
}

function leerNota(repoRoot: string, slug: string): { md: string; title: string; summary: string; body: string } | undefined {
  const mdPath = resolve(repoRoot, 'apps/web/src/content/news', `${slug}.md`);
  if (!existsSync(mdPath)) return undefined;
  const md = readFileSync(mdPath, 'utf-8');
  return {
    md,
    title: md.match(/^title:\s*(.+)$/m)?.[1] || slug,
    summary: md.match(/^summary:\s*(.+)$/m)?.[1] || '',
    body: md.split(/^---\s*$/m).slice(2).join('---'),
  };
}

export async function resolverRepetida(c: ConsultaRepetida): Promise<Resolucion> {
  const conIA = c.llm.name !== 'extractive';
  // Si el titular ya redactado sí coincide con una nota descartada, manda la coincidencia: mejor no repetir.
  for (const slug of [...c.otras]) {
    if (mismoHecho(leerNota(c.repoRoot, slug)?.title ?? '', c.title)) c.otras.delete(slug);
  }
  for (let vuelta = 0; ; vuelta++) {
    const dup = c.store.isDuplicate(c.raw.link, c.title, new Date(), c.raw.publishedAt, c.summary, c.otras);
    if (!dup.duplicate) return { estado: 'nueva' };
    if (dup.kind === 'url' || !dup.matchSlug) return { estado: 'repetida', dup, anotar: false };
    const nota = leerNota(c.repoRoot, dup.matchSlug);
    if (!nota) return { estado: 'repetida', dup, anotar: true };
    try {
      if (!mismoHecho(nota.title, c.title)) {
        // El parecido de palabras no alcanza para saberlo: sin IA que lo confirme no se pega ni se da por perdida.
        if (!conIA) return { estado: 'repetida', dup, anotar: false };
        if (!(await esElMismoHecho(c.llm, nota, c.raw))) {
          c.otras.add(dup.matchSlug);
          console.log(`[Repetidas] "${c.raw.title.slice(0, 70)}" es otro hecho que ${dup.matchSlug}`);
          if (vuelta < 3) continue;
          return { estado: 'repetida', dup, anotar: false };
        }
      }
      // Con el cupo de anexos lleno, espera la próxima vuelta.
      if (!c.puedeAnexar || !conIA) return { estado: 'repetida', dup, anotar: false };

      const pagina = await c.leerPagina();
      const cifras = extractNumbers(nota.md);
      const corto = `${c.raw.title} ${c.raw.rawSummary}`;
      const completo = pagina && pagina.length > c.raw.rawSummary.length ? pagina : c.raw.rawSummary;
      const hayNovedad =
        [...extractNumbers(corto)].some((n) => !cifras.has(n)) ||
        efectosNuevos(nota.md, `${c.raw.title}. ${completo}`).length > 0;
      if (!hayNovedad) return { estado: 'repetida', dup, anotar: true };

      const texto = await writeUpdateParagraph(c.llm, nota, { ...c.raw, rawSummary: completo });
      if (texto && exponeAUnParticular(texto)) {
        console.warn(`[Actualización] Descartada: nombra a un particular (${dup.matchSlug}).`);
        return { estado: 'repetida', dup, anotar: true };
      }
      return { estado: 'repetida', dup, anotar: true, ...(texto ? { texto } : {}) };
    } catch (err) {
      // Si falló la IA, no se sabe si había novedad: se vuelve a mirar en la próxima vuelta.
      console.warn(`[Repetidas] Sin resolver "${c.raw.title.slice(0, 70)}": ${(err as Error).message}`);
      return { estado: 'repetida', dup, anotar: false };
    }
  }
}
