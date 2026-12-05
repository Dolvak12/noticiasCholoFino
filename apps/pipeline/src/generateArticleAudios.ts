import dotenv from 'dotenv';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { ArticleFrontmatterSchema, type ArticleFrontmatter } from '@cholofino/shared';
import { generateArticleAudioMp3, synthesizeSpeechClip } from './media/videoGenerator.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../..');
dotenv.config({ path: resolve(REPO_ROOT, '.env') });
dotenv.config();

const NEWS_DIR = resolve(REPO_ROOT, 'apps/web/src/content/news');
const WEB_PUBLIC_DIR = resolve(REPO_ROOT, 'apps/web/public');
const MAX_BACKFILL = 8;

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function main() {
  const files = readdirSync(NEWS_DIR).filter((f) => f.endsWith('.md'));
  const items: Array<{ file: string; path: string; frontmatter: ArticleFrontmatter; body: string }> = [];

  for (const f of files) {
    const fullPath = resolve(NEWS_DIR, f);
    const raw = readFileSync(fullPath, 'utf-8');
    const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
    if (!match?.[1]) continue;
    const fm = ArticleFrontmatterSchema.parse(YAML.parse(match[1]));
    items.push({ file: f, path: fullPath, frontmatter: fm, body: (match[2] || '').trim() });
  }

  items.sort(
    (a, b) => new Date(b.frontmatter.publishedAt).getTime() - new Date(a.frontmatter.publishedAt).getTime()
  );

  // 1. Audio para las 8 noticias más recientes
  const targets = items.slice(0, MAX_BACKFILL);
  for (const item of targets) {
    const expectedRel = `/audio/news/${item.frontmatter.slug}.mp3`;
    const expectedAbs = resolve(WEB_PUBLIC_DIR, 'audio/news', `${item.frontmatter.slug}.mp3`);
    if (item.frontmatter.audioUrl && existsSync(expectedAbs)) {
      continue;
    }

    console.log(`[Audio] Generando voz editorial para ${item.frontmatter.slug}...`);
    const bodyPlain = item.body.replace(/^##\s+/gm, '').replace(/\s+/g, ' ').trim();
    const res = await generateArticleAudioMp3({
      repoRoot: REPO_ROOT,
      webPublicDir: WEB_PUBLIC_DIR,
      slug: item.frontmatter.slug,
      title: item.frontmatter.title,
      summary: item.frontmatter.summary,
      bodyText: bodyPlain,
    });

    const updatedFm = { ...item.frontmatter, audioUrl: expectedRel };
    const yamlText = YAML.stringify(updatedFm, { lineWidth: 0 }).trim();
    writeFileSync(item.path, `---\n${yamlText}\n---\n\n${item.body}\n`, 'utf-8');
    console.log(`  OK (${res.voiceUsed}) -> ${res.audioRelativePath}`);
    await sleep(1600);
  }

  // 2. Audio del Resumen Diario (/resumen-diario/) con las 5 claves más recientes
  const digestOut = resolve(WEB_PUBLIC_DIR, 'audio/resumen-diario.mp3');
  const digestDir = dirname(digestOut);
  if (!existsSync(digestDir)) mkdirSync(digestDir, { recursive: true });

  const top5 = items.slice(0, 5);
  if (top5.length > 0) {
    const workDir = resolve(REPO_ROOT, 'apps/pipeline/out/tmp-audio/resumen-diario');
    if (existsSync(workDir)) rmSync(workDir, { recursive: true, force: true });
    mkdirSync(workDir, { recursive: true });
    try {
      const spokenLines = top5.map(
        (it, idx) => `Noticia ${idx + 1}: ${it.frontmatter.title}. ${it.frontmatter.summary}`
      );
      const script = `Resumen diario de Cholofino Noticias Cuenca. ${spokenLines.join(' ')} Esto fue el resumen del día.`
        .slice(0, 1450)
        .replace(/\s+\S*$/, '')
        .trim();
      const voice = process.env.TTS_VOICE?.trim() || 'es-EC-LuisNeural';
      const used = await synthesizeSpeechClip(script, voice, workDir, 'digest', digestOut);
      console.log(`[Audio Digest] OK (${used}) -> /audio/resumen-diario.mp3`);
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  }
}

main().catch((err) => {
  console.error('Error generando audios:', err);
  process.exit(1);
});
