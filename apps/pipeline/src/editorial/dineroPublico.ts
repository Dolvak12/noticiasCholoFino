/**
 * Cómo se cuenta una noticia de contratos y dinero público: firme con los datos y sin acusar a nadie por cuenta propia.
 * Pedido del dueño (29 dic 2026): investigar el gasto público sin exponer al medio a una demanda.
 */

const plano = (t: string): string => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

const DINERO_PUBLICO =
  /\b(?:contratacion(?:es)? publicas?|compras? publicas?|contratos? (?:publicos?|municipal(?:es)?|de (?:la )?(?:obra|consultoria|emergencia))|licitacion(?:es)?|sercop|subasta inversa|infimas? cuantias?|regimen especial|adjudic(?:o|a|ado|ada|aron|acion|aciones)|contraloria|sobreprecios?|peculado|fondos publicos|recursos publicos|dinero publico|presupuesto referencial)\b/;

export const hablaDeDineroPublico = (texto: string): boolean => DINERO_PUBLICO.test(plano(texto));

export const REGLAS_DINERO_PUBLICO = `ESTA NOTICIA TRATA DE DINERO PÚBLICO. Además de lo anterior:
- Responde, solo con lo que diga el dossier: qué se compró o contrató, qué entidad, cuánto, a quién, cómo se eligió, cuántos participaron y en qué plazo. Lo que no conste se omite.
- Pon la cifra en una medida que se entienda, solo si sale de dividir datos del dossier (por mes, por unidad, por kilómetro). Muestra la cuenta.
- Presupuesto referencial, monto adjudicado y monto pagado son tres cosas distintas. Usa el nombre que use el dossier.
- Una contratación directa, un solo participante, un precio alto o un plazo vencido son datos, no pruebas de una falta. Cuéntalos sin insinuar un delito.
- "Sobreprecio", "corrupción", "peculado", "a dedo", "direccionado" o "irregular" van solo si lo dice alguien identificado (Contraloría, Fiscalía, un juez, un concejal, un denunciante), en la misma oración que lo nombra. También en el titular, en fbCaption y en videoScript.
- Si alguien es señalado, incluye su respuesta. Si el dossier no la trae, dilo una sola vez: "La información consultada no incluye la respuesta de…".
- Señala a la entidad y a su decisión, no a la persona. No nombres a empleados sin cargo directivo ni a proveedores que sean personas naturales.
- La pregunta final pide una explicación o una opinión sobre la obra o el servicio, nunca si alguien robó.`;

const ACUSACION =
  /\b(?:sobreprecios?|corrupt[oa]s?|corrupcion|peculado|coimas?|sobornos?|desfalcos?|malversa\w*|testaferros?|empresas? fantasmas?|contratos? (?:amarrad|direccionad|fantasma)\w*|direccionad[oa]s?|a dedo|se robaron|robaron (?:los )?(?:fondos|recursos|dinero)|irregularidades|saque[oa]\w*)\b/;

/** Quién lo dice o en qué trámite está: con esto la oración informa; sin esto, acusa Cholofino. */
const RESPALDO =
  /\b(?:contraloria|fiscalia|fiscal|juez|jueza|jueces|juzgado|tribunal|corte|sentencia\w*|sercop|policia|asamblea|asambleista|concejal\w*|veedur\w+|denunci\w+|acus[ao]\w*|imput\w+|investig\w+|proces(?:o|os|ad[oa]s?) (?:penal|judicial)\w*|juicios?|audiencia|presunt\w+|supuest\w+|segun|señal\w+|senal\w+|advirt\w+|asegur\w+|afirm\w+|inform\w+|cuestion\w+|critic\w+|nieg\w+|nego|neg[ao]\w*|descart\w+|desminti\w+|rechaz\w+|informe|auditoria|examen especial)\b/;

/** Habla del problema en general, de la ley o de cómo prevenirlo, sin señalar a nadie. */
const GENERAL =
  /\b(?:(?:constitucion|codigo|marco juridico|alcance legal)\b[^.]*\b(?:peculado|corrupcion|sobornos?|coimas?)|(?:contra|combat\w+|prevenir|prevencion|evitar|erradicar|alertas? de|delitos? de|actos? de|lucha\w*|casos? de|reportar|transparencia) (?:\w+ ){0,3}(?:la )?(?:corrupcion|peculado|sobornos?|coimas?|irregularidades|sobreprecios?))\b/;

interface Nota {
  title: string;
  summary: string;
  fbCaption?: string;
  keyPoints?: string[];
  bodyParagraphs: string[];
  sections?: Array<{ heading: string; paragraphs: string[] }>;
  videoScript?: { hook?: string; coverTitle?: string; narration?: string; closingQuestion?: string };
}

const oraciones = (t: string): string[] => t.split(/(?<=[.!?])\s+|\n+/).filter(Boolean);

/** Oraciones que acusan sin decir quién lo afirma. Solo mira notas de dinero público. */
export function acusacionesSinRespaldo(nota: Nota): string[] {
  const guion = nota.videoScript;
  const partes = [
    nota.title,
    nota.summary,
    nota.fbCaption,
    ...(nota.keyPoints ?? []),
    ...nota.bodyParagraphs,
    ...(nota.sections ?? []).flatMap((s) => [s.heading, ...s.paragraphs]),
    guion?.hook,
    guion?.coverTitle,
    guion?.narration,
    guion?.closingQuestion,
  ].filter((p): p is string => Boolean(p));
  if (!hablaDeDineroPublico(partes.join(' '))) return [];
  return partes.flatMap(oraciones).filter((o) => {
    const p = plano(o);
    return ACUSACION.test(p) && !RESPALDO.test(p) && !GENERAL.test(p);
  });
}
