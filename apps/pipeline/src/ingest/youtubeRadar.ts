import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { XMLParser } from 'fast-xml-parser';
import { sanitizeText, type Category, type SourceType, type Zone } from '@cholofino/shared';
import { BOT_USER_AGENT } from '../config/sources.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PIPELINE_ROOT = resolve(__dirname, '../..');
const YT_SCRIPT_PATH = resolve(PIPELINE_ROOT, 'scripts/yt_transcript.py');
const PYTHON_BIN = process.platform === 'win32' ? 'python' : 'python3';

export interface YoutubeChannelConfig {
  id: string;
  name: string;
  rssUrl: string;
  sourceType: SourceType;
  defaultCategory: Category;
  defaultZone: Zone;
}

export interface YoutubeVideoEntry {
  videoId: string;
  title: string;
  description: string;
  link: string;
  publishedAt: string;
  channelId: string;
  channelName: string;
  sourceType: SourceType;
  defaultCategory: Category;
  defaultZone: Zone;
}

export interface YoutubeTranscriptResult {
  ok: boolean;
  count: number;
  segments: Array<{ start: number; time: string; text: string }>;
  fullText: string;
  error?: string;
}

export const YOUTUBE_CHANNELS: YoutubeChannelConfig[] = [
  {
    id: 'alcaldia-cuenca',
    name: 'Alcaldía de Cuenca (YouTube)',
    rssUrl: 'https://www.youtube.com/feeds/videos.xml?channel_id=UC570w_aYw9IQBTYD-UOqh0Q',
    sourceType: 'official',
    defaultCategory: 'actualidad',
    defaultZone: 'Cuenca',
  },
  {
    id: 'ecuavisa',
    name: 'Ecuavisa (YouTube)',
    rssUrl: 'https://www.youtube.com/feeds/videos.xml?channel_id=UCRUV3nUNSc-xpBrTwQOCQQg',
    sourceType: 'verified-media',
    defaultCategory: 'actualidad',
    defaultZone: 'Ecuador',
  },
  {
    id: 'teleamazonas',
    name: 'Teleamazonas (YouTube)',
    rssUrl: 'https://www.youtube.com/feeds/videos.xml?user=teleamazonas',
    sourceType: 'verified-media',
    defaultCategory: 'actualidad',
    defaultZone: 'Ecuador',
  },
  {
    id: 'tio-drezz',
    name: 'Tío Drezz (Ecuador / Cuenca)',
    rssUrl: 'https://www.youtube.com/feeds/videos.xml?channel_id=UCmVowdI8HpCEtFwmp1XV8Tg',
    sourceType: 'verified-media',
    defaultCategory: 'actualidad',
    defaultZone: 'Ecuador',
  },
  {
    id: 'vocero593',
    name: 'Vocero593 (Cuenca)',
    rssUrl: 'https://www.youtube.com/feeds/videos.xml?channel_id=UCHerrvuCzNPxwpd0toDBI7A',
    sourceType: 'verified-media',
    defaultCategory: 'actualidad',
    defaultZone: 'Cuenca',
  },
  {
    id: 'cristian-zamora-yt',
    name: 'Alcalde Cristian Zamora (YouTube)',
    rssUrl: 'https://www.youtube.com/feeds/videos.xml?channel_id=UC2Jjtk-xvphKEvCiGZl467w',
    sourceType: 'official',
    defaultCategory: 'politica',
    defaultZone: 'Cuenca',
  },
  {
    id: 'emov-cuenca-yt',
    name: 'EMOV EP Cuenca (YouTube)',
    rssUrl: 'https://www.youtube.com/feeds/videos.xml?channel_id=UCqHnt-W7Atl83C1HiXyJZPw',
    sourceType: 'official',
    defaultCategory: 'actualidad',
    defaultZone: 'Cuenca',
  },
];

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  trimValues: true,
});

function extractStr(val: unknown): string {
  if (!val) return '';
  if (typeof val === 'string') return sanitizeText(val);
  if (typeof val === 'object' && '#text' in val) {
    return sanitizeText(String((val as { '#text'?: unknown })['#text'] || ''));
  }
  return '';
}

export async function fetchRecentYoutubeVideos(
  channelFilter?: string
): Promise<YoutubeVideoEntry[]> {
  const targets = channelFilter
    ? YOUTUBE_CHANNELS.filter((c) => c.id === channelFilter)
    : YOUTUBE_CHANNELS;

  const entries: YoutubeVideoEntry[] = [];

  for (const ch of targets) {
    try {
      const res = await fetch(ch.rssUrl, {
        signal: AbortSignal.timeout(8000),
        headers: { 'User-Agent': BOT_USER_AGENT },
      });
      if (!res.ok) continue;
      const xml = await res.text();
      const parsed = xmlParser.parse(xml) as {
        feed?: { entry?: Array<Record<string, unknown>> | Record<string, unknown> };
      };
      const rawList = parsed.feed?.entry;
      if (!rawList) continue;
      const list = Array.isArray(rawList) ? rawList : [rawList];

      for (const item of list.slice(0, 6)) {
        const videoId = extractStr(item['yt:videoId']);
        const title = extractStr(item.title);
        if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId) || !title) continue;

        const mediaGroup = (item['media:group'] || {}) as Record<string, unknown>;
        const description = extractStr(mediaGroup['media:description']).slice(0, 2200);
        const publishedAt = extractStr(item.published) || new Date().toISOString();

        entries.push({
          videoId,
          title,
          description,
          link: `https://www.youtube.com/watch?v=${videoId}`,
          publishedAt,
          channelId: ch.id,
          channelName: ch.name,
          sourceType: ch.sourceType,
          defaultCategory: ch.defaultCategory,
          defaultZone: ch.defaultZone,
        });
      }
    } catch {
      // Omitir canal si falla temporalmente
    }
  }

  return entries.sort(
    (a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime()
  );
}

export function fetchYoutubeTranscript(videoId: string): YoutubeTranscriptResult {
  try {
    const out = execFileSync(PYTHON_BIN, [YT_SCRIPT_PATH, '--video-id', videoId], {
      encoding: 'utf-8',
      timeout: 20000,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
    });
    return JSON.parse(out.trim()) as YoutubeTranscriptResult;
  } catch (err) {
    return {
      ok: false,
      count: 0,
      segments: [],
      fullText: '',
      error: (err as Error).message,
    };
  }
}
