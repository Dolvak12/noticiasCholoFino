import dotenv from 'dotenv';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { pingIndexNow, pingWebSubHub } from './publish/webPublisher.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../..');
dotenv.config({ path: resolve(REPO_ROOT, '.env') });
dotenv.config();

interface NewsEntryMeta {
  slug: string;
  publishedTs: number;
}

function loadLatestSlugs(newsDir: string, limit = 3): string[] {
  if (!existsSync(newsDir)) return [];
  const items: NewsEntryMeta[] = [];

  for (const file of readdirSync(newsDir)) {
    if (!file.endsWith('.md')) continue;
    try {
      const raw = readFileSync(resolve(newsDir, file), 'utf-8');
      const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
      if (!m) continue;
      const parsed = YAML.parse(m[1]) as { slug?: unknown; publishedAt?: unknown } | null;
      const slug = typeof parsed?.slug === 'string' ? parsed.slug.trim() : file.replace(/\.md$/, '');
      const ts =
        typeof parsed?.publishedAt === 'string' ? Date.parse(parsed.publishedAt) : 0;
      if (slug) {
        items.push({ slug, publishedTs: Number.isFinite(ts) ? ts : 0 });
      }
    } catch {
      // Ignorar archivos con frontmatter inválido
    }
  }

  return items
    .sort((a, b) => b.publishedTs - a.publishedTs)
    .slice(0, limit)
    .map((i) => i.slug);
}

async function waitForLiveHttp200(url: string, maxAttempts = 9, delayMs = 10_000): Promise<boolean> {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let status = 0;
    try {
      let res = await fetch(url, {
        method: 'HEAD',
        redirect: 'follow',
        signal: AbortSignal.timeout(8000),
      });
      if (res.status === 405) {
        res = await fetch(url, {
          method: 'GET',
          redirect: 'follow',
          signal: AbortSignal.timeout(8000),
        });
      }
      status = res.status;
      if (res.ok) {
        console.log(`[ping-seo] Confirmado HTTP ${status} en ${url} (intento ${attempt})`);
        return true;
      }
    } catch (err) {
      console.warn(`[ping-seo] Error comprobando ${url}:`, (err as Error).message);
    }

    console.log(`[ping-seo] Esperando despliegue Vercel (${attempt}/${maxAttempts}) -> HTTP ${status}`);
    if (attempt < maxAttempts) {
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  return false;
}

async function main() {
  const siteUrl = (process.env.SITE_URL || 'https://cholofino-noticias.vercel.app').replace(/\/$/, '');
  const newsDir = resolve(REPO_ROOT, 'apps/web/src/content/news');
  const latestSlugs = loadLatestSlugs(newsDir, 3);

  if (latestSlugs.length === 0) {
    console.warn('[ping-seo] No se encontraron noticias para notificar.');
    return;
  }

  const latestUrls = latestSlugs.map((slug) => `${siteUrl}/noticias/${slug}/`);
  const ready = await waitForLiveHttp200(latestUrls[0]);
  if (!ready) {
    console.warn('[ping-seo] Tiempo de espera agotado para HTTP 200; enviando pings de respaldo igual.');
  }

  await pingIndexNow(siteUrl, [...latestUrls, `${siteUrl}/`]);
  await pingWebSubHub(siteUrl);
}

main().catch((err) => {
  console.error('[ping-seo] Error fatal:', err);
  process.exit(1);
});
