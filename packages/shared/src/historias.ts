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

/** Lee la lista entrada por entrada: una historia mal escrita no debe tumbar las demás ni el sitio. */
function leerHistorias(config: unknown): { historias: HistoriaConfig[]; problemas: string[] } {
  const lista = z.object({ historias: z.array(z.unknown()) }).safeParse(config);
  if (!lista.success) return { historias: [], problemas: ['falta la lista "historias"'] };
  const historias: HistoriaConfig[] = [];
  const problemas: string[] = [];
  lista.data.historias.forEach((h, i) => {
    const leida = HistoriaSchema.safeParse(h);
    if (leida.success) historias.push(leida.data);
    else for (const e of leida.error.issues) problemas.push(`historia ${i + 1}, ${e.path.join('.') || 'entrada'}: ${e.message}`);
  });
  return { historias, problemas };
}

/** Une la configuración aprobada con las notas publicadas. Una nota que ya no existe se omite. */
export function armarHistorias<T extends NotaDeHistoria>(
  config: unknown,
  articulos: T[],
  opciones: { incluirPropuestas?: boolean } = {}
): HistoriaArmada<T>[] {
  const { historias } = leerHistorias(config);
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

/**
 * Revisa la configuración antes de publicar, en lenguaje claro.
 * `errores` detiene la publicación. `avisos` no: una propuesta sin aprobar no sale en el sitio.
 */
export function revisarHistorias(config: unknown, articulos: NotaDeHistoria[]): { errores: string[]; avisos: string[] } {
  const { historias, problemas } = leerHistorias(config);
  const avisos: string[] = [];
  const porSlug = new Map(articulos.map((a) => [a.slug, a]));
  const ids = new Set<string>();
  const dueno = new Map<string, string>();
  for (const h of historias) {
    if (ids.has(h.id)) problemas.push(`historia repetida "${h.id}"`);
    ids.add(h.id);
    if (h.estado === 'aprobada' && !h.aprobadaPor) problemas.push(`${h.id}: falta quién la aprobó`);
    for (const slug of h.notas) {
      const nota = porSlug.get(slug);
      if (!nota) (h.estado === 'aprobada' ? problemas : avisos).push(`${h.id}: no existe la nota "${slug}"`);
      if (dueno.has(slug)) problemas.push(`${h.id}: la nota "${slug}" ya está en "${dueno.get(slug)}"`);
      dueno.set(slug, h.id);
    }
  }
  return { errores: problemas, avisos };
}
