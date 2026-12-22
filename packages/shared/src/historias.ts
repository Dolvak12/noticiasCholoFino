import { z } from 'zod';

/**
 * Noticias vivas: notas que siguen el MISMO acontecimiento, ordenadas en una cronología.
 *
 * El motor propone uniones (`npm run pipeline:historias`), pero solo se publica lo que una persona aprobó en
 * `apps/web/src/content/historias.json`. Unir mal dos sucesos parecidos es desinformar, y con el parecido entre
 * palabras no alcanza para distinguirlos.
 */
export const HistoriaSchema = z.object({
  id: z
    .string()
    .min(4)
    .max(80)
    .regex(/^[a-z0-9-]+$/, 'El id solo lleva minúsculas, números y guiones'),
  titulo: z.string().min(12).max(120),
  resumen: z.string().min(30).max(320),
  /** Solo las aprobadas salen en el sitio. */
  estado: z.enum(['propuesta', 'aprobada']),
  /** Quién revisó que todas las notas son del mismo hecho. Obligatorio para aprobar. */
  aprobadaPor: z.string().min(3).max(60).optional(),
  /** Lo que todavía no está confirmado. Se muestra aparte, nunca mezclado con los hechos. */
  porConfirmar: z.array(z.string().min(10).max(200)).max(5).default([]),
  notas: z.array(z.string().min(4)).min(2),
});

export const HistoriasConfigSchema = z.object({ historias: z.array(HistoriaSchema) });

export type HistoriaConfig = z.infer<typeof HistoriaSchema>;

export interface NotaDeHistoria {
  slug: string;
  title: string;
  summary: string;
  publishedAt: string;
}

export interface HistoriaArmada<T extends NotaDeHistoria> extends Omit<HistoriaConfig, 'notas'> {
  /** De la más antigua a la más reciente. */
  notas: T[];
  ultima: T;
}

const cuando = (n: NotaDeHistoria) => new Date(n.publishedAt).getTime();

/** Une la configuración aprobada con las notas publicadas. Una nota que ya no existe se omite. */
export function armarHistorias<T extends NotaDeHistoria>(
  config: unknown,
  articulos: T[],
  opciones: { incluirPropuestas?: boolean } = {}
): HistoriaArmada<T>[] {
  const { historias } = HistoriasConfigSchema.parse(config);
  const porSlug = new Map(articulos.map((a) => [a.slug, a]));
  return historias
    .filter((h) => (h.estado === 'aprobada' && h.aprobadaPor) || opciones.incluirPropuestas)
    .map((h) => {
      const notas = h.notas
        .map((s) => porSlug.get(s))
        .filter((n): n is T => Boolean(n))
        .sort((a, b) => cuando(a) - cuando(b));
      return { ...h, notas, ultima: notas[notas.length - 1]! };
    })
    .filter((h) => h.notas.length >= 2)
    .sort((a, b) => cuando(b.ultima) - cuando(a.ultima));
}

/** Revisa la configuración antes de publicar. Devuelve los problemas en lenguaje claro. */
export function revisarHistorias(config: unknown, articulos: NotaDeHistoria[]): string[] {
  const leido = HistoriasConfigSchema.safeParse(config);
  if (!leido.success) return leido.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
  const porSlug = new Map(articulos.map((a) => [a.slug, a]));
  const problemas: string[] = [];
  const ids = new Set<string>();
  const dueno = new Map<string, string>();
  for (const h of leido.data.historias) {
    if (ids.has(h.id)) problemas.push(`historia repetida "${h.id}"`);
    ids.add(h.id);
    if (h.estado === 'aprobada' && !h.aprobadaPor) problemas.push(`${h.id}: falta quién la aprobó`);
    for (const slug of h.notas) {
      const nota = porSlug.get(slug);
      if (!nota) problemas.push(`${h.id}: no existe la nota "${slug}"`);
      if (dueno.has(slug)) problemas.push(`${h.id}: la nota "${slug}" ya está en "${dueno.get(slug)}"`);
      dueno.set(slug, h.id);
    }
  }
  return problemas;
}
