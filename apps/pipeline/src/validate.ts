import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { ArticleFrontmatterSchema, leerContratos, leerPromesas, revisarHistorias, SponsorsConfigSchema, type ArticleFrontmatter } from '@cholofino/shared';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../..');
const NEWS_DIR = resolve(REPO_ROOT, 'apps/web/src/content/news');
const WEB_PUBLIC_DIR = resolve(REPO_ROOT, 'apps/web/public');
const SPONSORS_PATH = resolve(REPO_ROOT, 'apps/web/src/content/sponsors.json');

function extractFrontmatterAndBody(raw: string) {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
  if (!match?.[1]) {
    throw new Error('Falta bloque YAML ---');
  }
  return {
    frontmatter: YAML.parse(match[1]) as Record<string, unknown>,
    body: (match[2] || '').trim(),
  };
}

function main() {
  const errors: string[] = [];
  const seenIds = new Set<string>();
  const seenSlugs = new Set<string>();
  const articulos: ArticleFrontmatter[] = [];
  const coverHashToFiles = new Map<string, string[]>();

  const files = readdirSync(NEWS_DIR).filter((f) => f.endsWith('.md'));
  if (files.length === 0) {
    errors.push('No hay artículos .md en apps/web/src/content/news');
  }

  for (const file of files) {
    const fullPath = resolve(NEWS_DIR, file);
    try {
      const raw = readFileSync(fullPath, 'utf-8');
      const { frontmatter, body } = extractFrontmatterAndBody(raw);
      const parsed = ArticleFrontmatterSchema.parse(frontmatter);

      if (body.length < 150) {
        errors.push(`${file}: cuerpo demasiado corto (< 150 caracteres)`);
      }
      if (seenIds.has(parsed.id)) {
        errors.push(`${file}: id duplicado "${parsed.id}"`);
      }
      if (seenSlugs.has(parsed.slug)) {
        errors.push(`${file}: slug duplicado "${parsed.slug}"`);
      }
      seenIds.add(parsed.id);
      seenSlugs.add(parsed.slug);
      articulos.push(parsed);

      if (parsed.coverImage.startsWith('/')) {
        const coverAbs = resolve(WEB_PUBLIC_DIR, parsed.coverImage.slice(1));
        if (!existsSync(coverAbs)) {
          errors.push(`${file}: coverImage no existe en disco (${parsed.coverImage})`);
        } else {
          const hash = createHash('md5').update(readFileSync(coverAbs)).digest('hex');
          const arr = coverHashToFiles.get(hash) || [];
          arr.push(file);
          coverHashToFiles.set(hash, arr);
        }
      }
    } catch (err) {
      errors.push(`${file}: ${(err as Error).message}`);
    }
  }

  try {
    const sponsorsRaw = readFileSync(SPONSORS_PATH, 'utf-8');
    SponsorsConfigSchema.parse(JSON.parse(sponsorsRaw));
  } catch (err) {
    errors.push(`sponsors.json: ${(err as Error).message}`);
  }

  try {
    const historias = JSON.parse(readFileSync(resolve(REPO_ROOT, 'apps/web/src/content/historias.json'), 'utf-8'));
    const { errores, avisos } = revisarHistorias(historias, articulos);
    for (const p of errores) errors.push(`historias.json: ${p}`);
    for (const a of avisos) console.warn(`⚠️ historias.json: ${a}`);
  } catch (err) {
    errors.push(`historias.json: ${(err as Error).message}`);
  }

  try {
    const promesas = JSON.parse(readFileSync(resolve(REPO_ROOT, 'apps/web/src/content/promesas.json'), 'utf-8'));
    for (const p of leerPromesas(promesas).errores) errors.push(`promesas.json: ${p}`);
  } catch (err) {
    errors.push(`promesas.json: ${(err as Error).message}`);
  }

  try {
    const contratos = JSON.parse(readFileSync(resolve(REPO_ROOT, 'apps/web/src/content/contratos.json'), 'utf-8'));
    for (const p of leerContratos(contratos).errores) errors.push(`contratos.json: ${p}`);
  } catch (err) {
    errors.push(`contratos.json: ${(err as Error).message}`);
  }

  if (errors.length > 0) {
    console.error('❌ Validación fallida:');
    for (const e of errors) console.error(' -', e);
    process.exit(1);
  }

  for (const [hash, list] of coverHashToFiles.entries()) {
    if (list.length > 1) {
      console.warn(`⚠️ Portada duplicada (MD5 ${hash.slice(0, 8)}): ${list.join(', ')}`);
    }
  }

  console.log(`✅ Validación OK: ${files.length} noticias, sponsors.json, historias.json, promesas.json y contratos.json cumplen las reglas.`);
}

main();
