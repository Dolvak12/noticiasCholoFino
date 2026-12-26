import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { NewsSource } from '@cholofino/shared';
import { OFFICIAL_SOURCES } from '../config/sources.js';
import { esHechoDuro } from '../editorial/hechosDuros.js';
import { hashUrl, type StateStore } from '../store/stateStore.js';
import { loadEditorialTips } from './editorialTipInbox.js';
import { ingestSource, type RawNewsItem } from './rssIngestor.js';

/** Entre ciclo y ciclo pasan hasta dos horas. Este vigía mira pocas fuentes y despierta al motor si hay un hecho duro nuevo. */
const FUENTES = new Set([
  'el-mercurio-sucesos-wp',
  'el-mercurio-cuenca',
  'el-universo',
  'el-universo-seguridad-azuay',
  'unsion-tv',
  'lavoz-tomebamba-rss',
  'el-nuevo-tiempo',
  'wradio-cuenca-wp',
  'telerama-noticias-austro',
  'ecu911',
  'policia-noticias',
  'noticias-del-canar',
  'radar-sucesos-azogues',
  'radar-sucesos-troncal',
  'bing-news-cuenca-cronica-roja',
  'bing-news-cuenca-sucesos',
]);
const CADA_MS = 10 * 60_000;
const VIGENCIA_MS = 8 * 3600_000;

interface Estado {
  ultima: string;
  vistos: string[];
}

export async function vigilarSucesos(
  repoRoot: string,
  store: Pick<StateStore, 'isDuplicate'>,
  opciones: {
    ahora?: number;
    leer?: (f: NewsSource) => Promise<RawNewsItem[]>;
    alertas?: () => Promise<RawNewsItem[]>;
  } = {}
): Promise<RawNewsItem[]> {
  const ahora = opciones.ahora ?? Date.now();
  const out = resolve(repoRoot, 'apps/pipeline/out');
  const archivo = resolve(out, 'vigia-sucesos.json');
  let estado: Estado = { ultima: '', vistos: [] };
  if (existsSync(archivo)) {
    try {
      estado = { ...estado, ...(JSON.parse(readFileSync(archivo, 'utf-8')) as Partial<Estado>) };
    } catch {
      // Estado ilegible: se empieza de nuevo.
    }
  }
  const ultima = Date.parse(estado.ultima);
  if (Number.isFinite(ultima) && ahora - ultima < CADA_MS) return [];

  const leer = opciones.leer ?? ingestSource;
  const vistos = new Set(estado.vistos);
  const nuevos: RawNewsItem[] = [];
  for (const fuente of OFFICIAL_SOURCES.filter((f) => f.active && FUENTES.has(f.id))) {
    try {
      for (const item of await leer(fuente)) {
        const edad = ahora - Date.parse(item.publishedAt);
        if (!Number.isFinite(edad) || edad > VIGENCIA_MS || !esHechoDuro(item.title, item.rawSummary)) continue;
        const clave = hashUrl(item.link);
        if (vistos.has(clave)) continue;
        vistos.add(clave);
        if (!store.isDuplicate(item.link, item.title, new Date(ahora), item.publishedAt, item.rawSummary).duplicate) {
          nuevos.push(item);
        }
      }
    } catch (err) {
      console.warn(`[Vigía sucesos] ${fuente.id} omitida: ${(err as Error).message.slice(0, 120)}`);
    }
  }

  // Lo que la redacción manda con /alerta no espera las dos horas del ciclo.
  const alertas = opciones.alertas ?? (() => loadEditorialTips(repoRoot, { nowMs: ahora }));
  try {
    for (const alerta of await alertas()) {
      const clave = hashUrl(alerta.link);
      if (vistos.has(clave)) continue;
      vistos.add(clave);
      nuevos.push(alerta);
    }
  } catch (err) {
    console.warn(`[Vigía sucesos] Alertas omitidas: ${(err as Error).message.slice(0, 120)}`);
  }

  mkdirSync(out, { recursive: true });
  const iso = new Date(ahora).toISOString();
  writeFileSync(archivo, JSON.stringify({ ultima: iso, vistos: [...vistos].slice(-400) } satisfies Estado), 'utf-8');
  if (nuevos.length > 0) {
    writeFileSync(resolve(out, 'wake-urgent'), iso, 'utf-8');
    console.log(`[Vigía sucesos] ${nuevos.length} nuevo(s): ${nuevos.map((n) => n.title).join(' | ').slice(0, 400)}`);
  }
  return nuevos;
}
