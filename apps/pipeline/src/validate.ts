import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { ArticleFrontmatterSchema, SponsorsConfigSchema } from '@cholofino/shared';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../..');
const NEWS_DIR = resolve(REPO_ROOT, 'apps/web/src/content/news');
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

  if (errors.length > 0) {
    console.error('❌ Validación fallida:');
    for (const e of errors) console.error(' -', e);
    process.exit(1);
  }

  console.log(`✅ Validación OK: ${files.length} noticias y sponsors.json cumplen Zod.`);
}

main();
