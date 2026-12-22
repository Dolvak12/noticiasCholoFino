import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { RewrittenArticle } from '../ai/paraphraser.js';
import type { RawNewsItem } from '../ingest/rssIngestor.js';
import { hashUrl } from '../store/stateStore.js';

/**
 * Revisión humana de sucesos: la nota queda retenida en el worker y la decisión tomada en Telegram llega por Git
 * en data/aprobaciones.json (la escribe api/telegram-webhook.ts). Se publica el texto que la persona leyó, no otro.
 */
export type Decision = 'aprobada' | 'descartada';

/** Dentro de out/ porque es la única carpeta del worker que sobrevive cuando se reconstruye el contenedor. */
const carpeta = (repoRoot: string) => resolve(repoRoot, 'apps/pipeline/out/revision');
const archivo = (repoRoot: string, clave: string) => resolve(carpeta(repoRoot), `${clave}.json`);

/** Misma clave para la misma noticia aunque la IA cambie el título en cada vuelta. */
export function claveRevision(rawPayload: unknown, slug: string): string {
  const link = (rawPayload as Partial<RawNewsItem> | undefined)?.link;
  return (link ? hashUrl(link) : slug).toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 50);
}

export const estaRetenida = (repoRoot: string, clave: string) => existsSync(archivo(repoRoot, clave));

export function retener(repoRoot: string, clave: string, raw: unknown, rewritten: unknown): string {
  mkdirSync(carpeta(repoRoot), { recursive: true });
  writeFileSync(archivo(repoRoot, clave), JSON.stringify({ retenidaEl: new Date().toISOString(), raw, rewritten }, null, 2), 'utf-8');
  return archivo(repoRoot, clave);
}

export function decisionDe(repoRoot: string, clave: string): Decision | undefined {
  try {
    const lista = JSON.parse(readFileSync(resolve(repoRoot, 'data/aprobaciones.json'), 'utf-8')) as Record<
      string,
      { decision?: string }
    >;
    const d = Object.hasOwn(lista, clave) ? lista[clave]?.decision : undefined;
    return d === 'aprobada' || d === 'descartada' ? d : undefined;
  } catch {
    return undefined;
  }
}

function leer(repoRoot: string, clave: string): { raw?: RawNewsItem; rewritten?: RewrittenArticle } {
  try {
    return JSON.parse(readFileSync(archivo(repoRoot, clave), 'utf-8'));
  } catch {
    return {};
  }
}

/** El texto que se mostró al pedir la revisión, si la nota ya fue aprobada. */
export const textoAprobado = (repoRoot: string, clave: string) =>
  decisionDe(repoRoot, clave) === 'aprobada' ? leer(repoRoot, clave).rewritten : undefined;

/** Notas aprobadas que quizá ya no aparecen en la fuente: vuelven a entrar a la corrida. Los duplicados se filtran después. */
export function aprobadasPorPublicar(repoRoot: string): RawNewsItem[] {
  if (!existsSync(carpeta(repoRoot))) return [];
  return readdirSync(carpeta(repoRoot))
    .filter((f) => f.endsWith('.json') && decisionDe(repoRoot, f.slice(0, -5)) === 'aprobada')
    .map((f) => leer(repoRoot, f.slice(0, -5)).raw)
    .filter((r): r is RawNewsItem => Boolean(r?.link && r.title));
}
