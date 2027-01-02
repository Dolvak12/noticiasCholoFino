import { z } from 'zod';

/**
 * «¿En qué se gasta?»: contratos públicos del cantón Cuenca (decisión del dueño, 29 dic 2026), con los datos que publica el SERCOP.
 *
 * Un contrato grande o con un solo participante no es un delito. Aquí se muestran datos y preguntas, nunca una
 * acusación: por eso las preguntas salen de reglas fijas y no las escribe la IA.
 */
const Dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'La fecha va como 2026-05-14');

export const ContratoSchema = z.object({
  ocid: z.string().regex(/^ocds-[a-z0-9]+-[A-Za-z0-9._-]+$/),
  codigo: z.string().min(4).max(80),
  /** Lo que se compra, como lo escribió la entidad. */
  objeto: z.string().min(10).max(600),
  entidad: z.string().min(4).max(200),
  canton: z.literal('Cuenca'),
  tipo: z.string().min(3).max(120),
  /** «directa» cuando el SERCOP dice que no hubo concurso abierto. */
  modalidad: z.enum(['abierta', 'directa', 'otra']),
  referencial: z.number().positive().optional(),
  adjudicado: z.number().positive(),
  fechaAdjudicacion: Dia,
  /** Solo empresas y entidades. De una persona natural no se publica el nombre. */
  proveedor: z.string().min(2).max(160).optional(),
  participantes: z.number().int().min(1).optional(),
  firmado: Dia.optional(),
  terminaPlazo: Dia.optional(),
  /** Parroquia rural o sector urbano detectado dentro del cantón Cuenca (si aplica). */
  parroquia: z.string().min(2).max(80).optional(),
  /** Enlace oficial directo al registro OCDS del SERCOP para trazabilidad. */
  fuenteOficialUrl: z.string().url().max(350).optional(),
  /** Cantidad de PDFs oficiales detectados en el expediente OCDS (si existen). */
  documentosOficiales: z.number().int().min(0).optional(),
});
export type Contrato = z.infer<typeof ContratoSchema>;

export interface ConfigContratos {
  actualizado: string;
  desde: string;
  /** Procesos de entidades con sede en Cuenca leídos en el SERCOP para sacar esta lista. */
  revisados: number;
  contratos: Contrato[];
}

const BaseSchema = z.object({
  actualizado: Dia,
  desde: Dia,
  revisados: z.number().int().min(0),
  contratos: z.array(z.unknown()),
});

/** Un contrato mal escrito se deja fuera; no debe tumbar el sitio. */
export function leerContratos(config: unknown): { datos: ConfigContratos | null; errores: string[] } {
  const base = BaseSchema.safeParse(config);
  if (!base.success) return { datos: null, errores: base.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) };
  const errores: string[] = [];
  const contratos: Contrato[] = [];
  const vistos = new Set<string>();
  base.data.contratos.forEach((c, i) => {
    const leido = ContratoSchema.safeParse(c);
    if (!leido.success) {
      for (const e of leido.error.issues) errores.push(`contrato ${i + 1}, ${e.path.join('.') || 'entrada'}: ${e.message}`);
    } else if (vistos.has(leido.data.ocid)) {
      errores.push(`contrato repetido "${leido.data.ocid}"`);
    } else {
      vistos.add(leido.data.ocid);
      contratos.push(leido.data);
    }
  });
  return { datos: { ...base.data, contratos }, errores };
}

/** Dónde comprobarlo: el registro del SERCOP, no una copia nuestra. */
export const enlaceOficial = (c: Pick<Contrato, 'ocid'>): string =>
  `https://datosabiertos.compraspublicas.gob.ec/PLATAFORMA/api/record?ocid=${encodeURIComponent(c.ocid)}`;

export interface Pregunta {
  dato: string;
  pregunta: string;
}

/** Qué conviene preguntar. Cada una parte de un dato del registro y no supone una falta. */
export function preguntasDe(c: Contrato, hoy: string): Pregunta[] {
  const salida: Pregunta[] = [];
  if (c.modalidad === 'directa') {
    salida.push({ dato: 'Se contrató sin concurso abierto. La ley lo permite en algunos casos.', pregunta: '¿Qué motivo dio la entidad?' });
  } else if (c.participantes === 1) {
    salida.push({ dato: 'En el registro consta un solo participante.', pregunta: '¿Por qué no se presentaron más?' });
  }
  if (c.terminaPlazo && c.terminaPlazo < hoy) {
    salida.push({ dato: 'El plazo del contrato ya terminó. El registro no dice si se entregó.', pregunta: '¿Se entregó completo?' });
  }
  return salida;
}
