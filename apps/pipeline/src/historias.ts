import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { ArticleFrontmatterSchema, formatDateEc, HistoriasConfigSchema, type ArticleFrontmatter } from '@cholofino/shared';
import { proponerHistorias } from './editorial/proponerHistorias.js';

/**
 * npm run pipeline:historias
 * Muestra las notas que podrían seguir el mismo hecho y todavía no están en una cronología.
 * Para publicar una, revísala y cópiala a apps/web/src/content/historias.json.
 */
const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const NOTAS = resolve(RAIZ, 'apps/web/src/content/news');
const CONFIG = resolve(RAIZ, 'apps/web/src/content/historias.json');

export function leerNotas(dir = NOTAS): ArticleFrontmatter[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith('.md'))
    .map((f) => {
      const yaml = readFileSync(resolve(dir, f), 'utf-8').match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? '';
      return ArticleFrontmatterSchema.parse(YAML.parse(yaml));
    });
}

function main() {
  const usadas = new Set(
    HistoriasConfigSchema.parse(JSON.parse(readFileSync(CONFIG, 'utf-8'))).historias.flatMap((h) => h.notas)
  );
  const propuestas = proponerHistorias(leerNotas()).filter((p) => p.notas.some((n) => !usadas.has(n.slug)));
  console.log(`${propuestas.length} propuestas por revisar. Ninguna se publica sola.\n`);
  for (const p of propuestas) {
    console.log(`${p.sensible ? '⚠ SENSIBLE · ' : ''}parecido ${p.parecido.toFixed(2)} · ${p.fuentes.length} fuente(s)`);
    for (const n of p.notas) console.log(`  ${usadas.has(n.slug) ? '✓' : ' '} ${formatDateEc(n.publishedAt)}  ${n.title}\n      ${n.slug}`);
    console.log('');
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
