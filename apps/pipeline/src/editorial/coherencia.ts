import type { LLMProvider } from '../ai/provider.js';
import type { RewrittenArticle } from '../ai/paraphraser.js';
import { raices, type Antecedente } from './redaccion.js';

/**
 * Compara el borrador con lo que Cholofino ya publicó. Nació de una nota sobre operativos a motos que no decía
 * que ir dos está prohibido, aunque el diario lo había contado cinco días antes, y aconsejaba casco al acompañante.
 */
const plano = (t: string): string =>
  t
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9$%]+/g, ' ')
    .trim();

const PROHIBICION = /\b(?:prohib\w*|restring\w*|restric\w*|no (?:se )?(?:puede[n]?|podra[n]?|permite[n]?))\b/;
const DICE_LA_NORMA = /\b(?:prohib\w*|restring\w*|restric\w*|no (?:se )?(?:puede[n]?|podra[n]?|permite[n]?)|no esta permitid[oa]|limita\w*)\b/;

function textoDe(a: RewrittenArticle): string {
  return [
    a.title,
    a.summary,
    ...a.keyPoints,
    ...a.bodyParagraphs,
    ...(a.sections ?? []).flatMap((s) => [s.heading, ...s.paragraphs]),
    a.citizenImpact ?? '',
    a.fbCaption,
    a.videoScript?.narration ?? '',
  ].join(' \n ');
}

/** Una prohibición que ya contamos y que el borrador calla. */
export function normaOmitida(a: RewrittenArticle, antecedentes: Antecedente[]): Antecedente | undefined {
  if (DICE_LA_NORMA.test(plano(textoDe(a)))) return undefined;
  const titulo = raices(a.title);
  return antecedentes.find((x) => {
    const comunes = [...raices(x.title)].filter((w) => titulo.has(w)).length;
    return comunes >= 2 && PROHIBICION.test(plano(`${x.title} ${x.summary}`));
  });
}

// Palabras de institución o de trámite: que coincidan no quiere decir que sea la misma noticia.
const DE_OFICIO = new Set(
  'concej canton munici alcald asambl gobier prefec minist reform nacion polici aprueb proyec inform situac estado solici genera emerge'.split(' ')
);

function claveDeHecho(titulo: string): Set<string> {
  const r = new Set([...raices(titulo)].filter((w) => !DE_OFICIO.has(w)));
  if (/\bvias?\b/.test(plano(titulo))) r.add('via');
  return r;
}

/**
 * Antes de pegar una "Actualización" los dos titulares deben compartir al menos dos palabras propias. El 22 de
 * diciembre el estado de los hospitales terminó pegado en una nota sobre la subrogación de la Alcaldía.
 */
export function mismoHecho(publicado: string, nuevo: string): boolean {
  const a = claveDeHecho(publicado);
  return [...claveDeHecho(nuevo)].filter((w) => a.has(w)).length >= 2;
}

const CAUSA = /\b(?:por|debido a|tras|a causa de|a raiz de|responde a|como consecuencia de)\b/;
const comunes = (texto: string, clave: Set<string>) => [...raices(texto)].filter((w) => clave.has(w)).length;

/**
 * "Cierre de la vía Cuenca-Molleturo y colocación de puente en Ponce Enríquez" eran dos noticias de un mismo video y
 * salió publicado que la vía cerró por el puente. Devuelve el problema si el borrador une dos hechos que la fuente no une.
 */
export function causaSinRespaldo(fuente: { title: string; texto: string }, a: RewrittenArticle): string | null {
  if (CAUSA.test(plano(fuente.title))) return null;
  const corte = fuente.title.search(/\s+y\s+/i);
  if (corte < 0) return null;
  const [uno, dos] = [fuente.title.slice(0, corte), fuente.title.slice(corte).replace(/^\s+y\s+/i, '')];
  const [k1, k2] = [raices(uno), raices(dos)];
  if (k1.size < 2 || k2.size < 2) return null;
  const une = (frase: string): boolean => {
    const f = plano(frase);
    const m = f.match(CAUSA);
    if (!m || m.index === undefined) return false;
    const antes = f.slice(0, m.index);
    const despues = f.slice(m.index + m[0].length);
    return (comunes(antes, k1) >= 1 && comunes(despues, k2) >= 2) || (comunes(antes, k2) >= 1 && comunes(despues, k1) >= 2);
  };
  const frases = (t: string) => t.split(/(?<=[.!?])\s+|\n+/);
  if (frases(fuente.texto).some(une)) return null;
  const culpable = [a.title, ...frases([a.summary, ...a.keyPoints, ...a.bodyParagraphs].join('\n'))].find(une);
  return culpable
    ? `La fuente trae dos noticias distintas ("${uno.trim()}" y "${dos.trim()}") y el borrador dice que una causó la otra: "${culpable.trim().slice(0, 160)}". Escribe solo sobre la primera, sin causa si el dossier no la da.`
    : null;
}

interface Choque {
  borrador: string;
  publicado: string;
  porque: string;
}

/** Pide al modelo los choques con cita textual y descarta los que cite mal: así no retiene notas por algo inventado. */
export async function buscarChoques(a: RewrittenArticle, antecedentes: Antecedente[], llm: LLMProvider): Promise<Choque[]> {
  if (llm.name === 'extractive' || antecedentes.length === 0) return [];
  const previas = antecedentes
    .map((x) => `[${x.fecha}] ${x.title}. ${x.summary} ${x.keyPoints.join(' ')}`)
    .join('\n');
  const texto = textoDe(a);
  try {
    const json = await llm.generateJson([
      {
        role: 'system',
        content: `Eres verificador de datos de un diario. Compara un BORRADOR con NOTAS YA PUBLICADAS por el mismo diario.
Reporta solo estos problemas, y solo si hablan del mismo hecho o la misma norma:
- El borrador afirma algo incompatible con una nota publicada.
- El borrador aconseja o da por normal algo que una nota publicada dice que está prohibido.
- Un dato distinto (monto, plazo, fecha) sin explicar que cambió.
No reportes datos nuevos, omisiones ni diferencias de estilo. Copia las frases exactas.
Responde JSON: {"choques":[{"borrador":"frase exacta del borrador","publicado":"frase exacta de la nota","porque":"una oración"}]}. Si no hay, {"choques":[]}.`,
      },
      { role: 'user', content: `NOTAS YA PUBLICADAS:\n${previas}\n\nBORRADOR:\n${texto}` },
    ]);
    const lista = (JSON.parse(json) as { choques?: unknown }).choques;
    if (!Array.isArray(lista)) return [];
    const enBorrador = plano(texto);
    const enPrevias = plano(previas);
    return lista
      .map((c) => c as Partial<Choque>)
      .filter((c): c is Choque => {
        const b = plano(String(c?.borrador ?? ''));
        const p = plano(String(c?.publicado ?? ''));
        return b.length >= 12 && p.length >= 12 && enBorrador.includes(b) && enPrevias.includes(p);
      })
      .slice(0, 5);
  } catch (err) {
    console.warn(`[Coherencia] Comparación omitida: ${(err as Error).message.slice(0, 140)}`);
    return [];
  }
}

export interface ResultadoCoherencia {
  article: RewrittenArticle;
  publicable: boolean;
  motivos: string[];
}

/** Corrige una vez. La norma que falte se agrega con su enlace; una contradicción que siga en pie detiene la nota. */
export async function asegurarCoherencia(
  article: RewrittenArticle,
  antecedentes: Antecedente[],
  llm: LLMProvider,
  corregir: (a: RewrittenArticle, problemas: string[]) => Promise<RewrittenArticle | null>,
  fuente?: { title: string; texto: string }
): Promise<ResultadoCoherencia> {
  const mezcla = fuente ? causaSinRespaldo(fuente, article) : null;
  if (fuente && mezcla) {
    const corregida = await corregir(article, [mezcla]);
    if (!corregida || causaSinRespaldo(fuente, corregida)) return { article, publicable: false, motivos: [mezcla] };
    article = corregida;
  }
  if (antecedentes.length === 0) return { article, publicable: true, motivos: [] };
  let actual = article;
  let choques = await buscarChoques(actual, antecedentes, llm);
  const falta = normaOmitida(actual, antecedentes);
  if (choques.length > 0 || falta) {
    const problemas = [
      ...choques.map((c) => `Choca con lo publicado: "${c.borrador}" frente a "${c.publicado}". ${c.porque}`),
      ...(falta ? [`Falta decir la norma vigente, ya publicada el ${falta.fecha}: ${falta.title}. ${falta.summary}`] : []),
    ];
    const corregida = await corregir(actual, problemas);
    if (corregida) {
      const quedan = await buscarChoques(corregida, antecedentes, llm);
      if (quedan.length <= choques.length) {
        actual = corregida;
        choques = quedan;
      }
    }
  }
  const sigueFaltando = normaOmitida(actual, antecedentes);
  if (sigueFaltando) {
    actual = {
      ...actual,
      bodyParagraphs: [
        actual.bodyParagraphs[0]!,
        `${sigueFaltando.summary.replace(/\s*$/, '')} [Cholofino lo informó el ${fechaLarga(sigueFaltando.fecha)}](/noticias/${sigueFaltando.slug}/).`,
        ...actual.bodyParagraphs.slice(1),
      ],
    };
  }
  return {
    article: actual,
    publicable: choques.length === 0,
    motivos: choques.map((c) => `Contradice lo publicado: "${c.borrador.slice(0, 120)}".`),
  };
}

function fechaLarga(iso: string): string {
  return new Intl.DateTimeFormat('es-EC', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`));
}
