import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { findOutboxDuplicateEvent } from './outboxPolicy.js';

export type OutboxMode = 'video' | 'carousel' | 'photo';
export type OutboxStatus =
  | 'pending'
  | 'posted_needs_comment'
  | 'posted_needs_story'
  | 'done'
  | 'failed';

export interface OutboxReceipt {
  id: string;
  slug: string;
  articleUrl: string;
  sourceUrl?: string;
  mode: OutboxMode;
  title: string;
  caption: string;
  tags: string[];
  categoryLabel: string;
  zone: string;
  sourceName?: string;
  videoPath?: string;
  nativeVideoUrl?: string;
  videoOnly?: boolean;
  brollRealRatio?: number;
  carouselPaths?: string[];
  fbCardPath: string;
  storyCardPath: string;
  storyImageUrl: string;
  priorityScore?: number;
  isBreaking?: boolean;
  breakingOverflowEligible?: boolean;
  telegramSent?: boolean;
  telegramSentAt?: string;
  status: OutboxStatus;
  postId?: string;
  videoUrl?: string;
  commentId?: string;
  storyId?: string;
  igMediaId?: string;
  igPublishedAt?: string;
  tiktokPublishId?: string;
  tiktokPublishedAt?: string;
  ytShortVideoId?: string;
  ytShortPublishedAt?: string;
  attempts: number;
  createdAt: string;
  dispatchedAt?: string;
  updatedAt: string;
  lastError?: string;
}

function getOutboxPath(repoRoot: string): string {
  return resolve(repoRoot, 'data/outbox.json');
}

export const OUTBOX_MAX_ITEMS = 150;

export function loadOutbox(repoRoot: string): OutboxReceipt[] {
  const path = getOutboxPath(repoRoot);
  if (!existsSync(path)) return [];
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf-8'));
    return Array.isArray(parsed) ? (parsed as OutboxReceipt[]) : [];
  } catch (err) {
    try {
      const backupStamp = new Date().toISOString().replace(/[:.]/g, '-');
      const backupPath = resolve(dirname(path), `outbox.corrupt.${backupStamp}.json`);
      copyFileSync(path, backupPath);
      console.warn(`[Outbox] Respaldo de outbox corrupto guardado en ${backupPath}`);
    } catch {
      // Best-effort backup; never crash loader
    }
    console.warn(`[Outbox] outbox.json ilegible (${(err as Error).message}); iniciando vacío.`);
    return [];
  }
}

export function saveOutbox(repoRoot: string, items: OutboxReceipt[]): void {
  const path = getOutboxPath(repoRoot);
  mkdirSync(dirname(path), { recursive: true });
  const trimmed = items.slice(-OUTBOX_MAX_ITEMS);
  const tmpPath = `${path}.tmp.${process.pid}.${Date.now()}`;
  writeFileSync(tmpPath, JSON.stringify(trimmed, null, 2) + '\n', 'utf-8');
  renameSync(tmpPath, path);
}

export function enqueueOutboxItem(
  repoRoot: string,
  item: Omit<OutboxReceipt, 'id' | 'status' | 'attempts' | 'createdAt' | 'updatedAt'>
): OutboxReceipt {
  const items = loadOutbox(repoRoot);
  const existing = items.find((i) => i.slug === item.slug);
  if (existing) {
    return existing;
  }
  const dup = findOutboxDuplicateEvent(
    {
      slug: item.slug,
      articleUrl: item.articleUrl,
      sourceUrl: item.sourceUrl,
      title: item.title,
      caption: item.caption,
    },
    items
  );
  if (dup.duplicate && dup.matchedSlug) {
    const matched = items.find((i) => i.slug === dup.matchedSlug);
    if (matched) {
      console.log(`[Outbox] Duplicado evitado al encolar ${item.slug} => coincide con ${matched.slug} (${dup.reason}).`);
      return matched;
    }
  }

  const now = new Date().toISOString();
  const receipt: OutboxReceipt = {
    ...item,
    id: item.slug,
    status: 'pending',
    attempts: 0,
    createdAt: now,
    updatedAt: now,
  };
  items.push(receipt);
  saveOutbox(repoRoot, items);
  return receipt;
}

/**
 * Espera hasta que la URL de la noticia en producción devuelva HTTP 200 real (no 404 ni página 404).
 */
export async function waitForLiveUrl200(url: string, maxWaitSeconds = 150): Promise<boolean> {
  const deadline = Date.now() + Math.max(8, maxWaitSeconds) * 1000;
  let attempt = 0;

  while (Date.now() <= deadline) {
    attempt++;
    try {
      const res = await fetch(url, {
        method: 'GET',
        redirect: 'follow',
        signal: AbortSignal.timeout(9000),
        headers: {
          'User-Agent': 'CholofinoOutboxVerifier/1.0',
          'Cache-Control': 'no-cache',
        },
      });
      if (res.status === 200) {
        const html = await res.text();
        if (!html.includes('Esa noticia o ruta no está disponible')) {
          return true;
        }
      }
    } catch {
      // Continuar esperando despliegue
    }

    if (Date.now() + 8000 > deadline) break;
    console.log(`[Outbox] Esperando HTTP 200 en Vercel (${attempt}) para ${url}...`);
    await new Promise((r) => setTimeout(r, 8000));
  }

  return false;
}
