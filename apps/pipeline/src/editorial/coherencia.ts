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
  corregir: (a: RewrittenArticle, problemas: string[]) => Promise<RewrittenArticle | null>
): Promise<ResultadoCoherencia> {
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
