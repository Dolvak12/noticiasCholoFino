import { z } from 'zod';

/**
 * «¿Cumplieron?»: lo que ofrecieron las autoridades del Austro, con la fuente de cada promesa y su avance.
 *
 * Se llena a mano en `apps/web/src/content/promesas.json`. Decir que alguien cumplió o incumplió es una acusación o un
 * elogio: por eso ningún estado distinto de «pendiente» pasa la revisión sin una prueba con fecha y enlace.
 */
const Dia = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'La fecha va como 2027-05-14')
  .refine((d) => {
    const f = new Date(`${d}T00:00:00Z`);
    return !Number.isNaN(f.getTime()) && f.toISOString().slice(0, 10) === d;
  }, 'Esa fecha no existe');
const Enlace = z.string().url().startsWith('https://', 'El enlace debe empezar con https://');

const FuenteSchema = z.object({ nombre: z.string().min(3).max(80), url: Enlace, fecha: Dia });

export const EstadoPromesaSchema = z.enum(['pendiente', 'en-marcha', 'cumplida', 'incumplida']);

export const PromesaSchema = z
  .object({
    id: z.string().min(4).max(80).regex(/^[a-z0-9-]+$/, 'El id solo lleva minúsculas, números y guiones'),
    titulo: z.string().min(12).max(110),
    detalle: z.string().min(20).max(320),
    /** Cómo dijo la autoridad el plazo. Sin plazo, se muestra «Sin plazo». */
    plazo: z.string().min(4).max(60).optional(),
    /** Último día del plazo, solo si se puede calcular a partir de lo que dijo. */
    fechaLimite: Dia.optional(),
    fuente: FuenteSchema,
    estado: EstadoPromesaSchema.default('pendiente'),
    /** Lo que se ha comprobado, de lo más antiguo a lo más nuevo. */
    pruebas: z.array(FuenteSchema.extend({ queMuestra: z.string().min(15).max(240) })).default([]),
  })
  .superRefine((p, ctx) => {
    if (p.estado !== 'pendiente' && p.pruebas.length === 0) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `"${p.id}" dice «${p.estado}» sin ninguna prueba` });
    }
    if (p.fechaLimite && !p.plazo) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `"${p.id}" tiene fecha límite pero no dice el plazo` });
    }
  });

export const AutoridadSchema = z.object({
  id: z.string().min(3).max(60).regex(/^[a-z0-9-]+$/),
  nombre: z.string().min(5).max(80),
  cargo: z.string().min(5).max(80),
  lugar: z.string().min(3).max(40),
  provincia: z.enum(['Azuay', 'Cañar']),
  promesas: z.array(PromesaSchema).default([]),
});

export type Promesa = z.infer<typeof PromesaSchema>;
export type Autoridad = z.infer<typeof AutoridadSchema>;
export type EstadoVisible = 'sin-asumir' | 'pendiente' | 'en-marcha' | 'plazo-vencido' | 'cumplida' | 'incumplida';

export interface ConfigPromesas {
  asumen: string;
  actualizado: string;
  autoridades: Autoridad[];
}

const BaseSchema = z.object({ asumen: Dia, actualizado: Dia, autoridades: z.array(z.unknown()) });

/** Una autoridad mal escrita se deja fuera; no debe tumbar el sitio ni detener las noticias. */
export function leerPromesas(config: unknown): { datos: ConfigPromesas | null; errores: string[] } {
  const base = BaseSchema.safeParse(config);
  if (!base.success) return { datos: null, errores: base.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) };
  const errores: string[] = [];
  const autoridades: Autoridad[] = [];
  const vistos = new Set<string>();
  base.data.autoridades.forEach((a, i) => {
    const leida = AutoridadSchema.safeParse(a);
    if (!leida.success) {
      for (const e of leida.error.issues) errores.push(`autoridad ${i + 1}, ${e.path.join('.') || 'entrada'}: ${e.message}`);
      return;
    }
    const ids = [leida.data.id, ...leida.data.promesas.map((p) => p.id)];
    const repetido = ids.find((id, n) => vistos.has(id) || ids.indexOf(id) !== n);
    if (repetido) {
      errores.push(`id repetido "${repetido}"`);
      return;
    }
    ids.forEach((id) => vistos.add(id));
    autoridades.push(leida.data);
  });
  return { datos: { asumen: base.data.asumen, actualizado: base.data.actualizado, autoridades }, errores };
}

/** `hoy` es el día de Ecuador. El último día del plazo todavía cuenta como a tiempo. */
export function estadoVisible(p: Promesa, asumen: string, hoy: string): EstadoVisible {
  if (p.estado === 'cumplida' || p.estado === 'incumplida') return p.estado;
  if (p.fechaLimite && hoy > p.fechaLimite) return 'plazo-vencido';
  if (p.estado === 'en-marcha') return 'en-marcha';
  return hoy < asumen ? 'sin-asumir' : 'pendiente';
}
