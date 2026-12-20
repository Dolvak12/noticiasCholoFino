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
  /** Página del canal para resolver su channel_id si el feed por usuario deja de responder. */
  channelPageUrl?: string;
  /** Variable de entorno que puede fijar el channel_id (UC...) sin tocar código. */
  channelIdEnv?: string;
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
    // Noticiero local clave: "Unsion Noticias Primera/Segunda Emisión" + notas sueltas.
    id: 'unsion-tv',
    name: 'Unsión TV Cuenca (YouTube)',
    rssUrl: 'https://www.youtube.com/feeds/videos.xml?channel_id=UCOw8ehobkl3mW8PE1GqkIrQ',
    channelPageUrl: 'https://www.youtube.com/user/TVUnsion',
    channelIdEnv: 'YT_UNSION_CHANNEL_ID',
    sourceType: 'verified-media',
    defaultCategory: 'actualidad',
    defaultZone: 'Cuenca',
  },
  {
    id: 'telerama',
    name: 'Telerama Digital (YouTube)',
    rssUrl: 'https://www.youtube.com/feeds/videos.xml?channel_id=UCYcQRpM1pj2LK0xN6VQUD2w',
    channelPageUrl: 'https://www.youtube.com/@TeleramaDigital',
    channelIdEnv: 'YT_TELERAMA_CHANNEL_ID',
    sourceType: 'verified-media',
    defaultCategory: 'actualidad',
    defaultZone: 'Cuenca',
  },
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
  {
    id: 'lavoz-tomebamba-yt',
    name: 'La Voz del Tomebamba (YouTube)',
    rssUrl: 'https://www.youtube.com/feeds/videos.xml?channel_id=UCj27MAunzQVry9eJzGp5m_Q',
    channelPageUrl: 'https://www.youtube.com/@LaVozdelTomebambaEc',
    channelIdEnv: 'YT_LAVOZ_CHANNEL_ID',
    sourceType: 'verified-media',
    defaultCategory: 'actualidad',
    defaultZone: 'Cuenca',
  },
  {
    id: 'el-mercurio-yt',
    name: 'Diario El Mercurio Cuenca (YouTube)',
    rssUrl: 'https://www.youtube.com/feeds/videos.xml?channel_id=UCPcemGOxYC6CeQyfMoqv4pw',
    channelPageUrl: 'https://www.youtube.com/@elmercuriocue',
    channelIdEnv: 'YT_MERCURIO_CHANNEL_ID',
    sourceType: 'verified-media',
    defaultCategory: 'actualidad',
    defaultZone: 'Cuenca',
  },
  {
    id: 'wradio-cuenca-yt',
    name: 'W Radio Cuenca (YouTube)',
    rssUrl: 'https://www.youtube.com/feeds/videos.xml?channel_id=UCXFHOQoc5VtPMbzErAGk_-A',
    channelPageUrl: 'https://www.youtube.com/@WRadioEc',
    channelIdEnv: 'YT_WRADIO_CHANNEL_ID',
    sourceType: 'verified-media',
    defaultCategory: 'actualidad',
    defaultZone: 'Cuenca',
  },
  {
    id: 'radio-vision-cuenca-yt',
    name: 'Radio Visión Cuenca (YouTube)',
    rssUrl: 'https://www.youtube.com/feeds/videos.xml?channel_id=UCmdU8z8yj34J0CxE266p6dw',
    channelPageUrl: 'https://www.youtube.com/@RadioVision106.1FMCuenca',
    channelIdEnv: 'YT_RADIOVISION_CHANNEL_ID',
    sourceType: 'verified-media',
    defaultCategory: 'actualidad',
    defaultZone: 'Cuenca',
  },
  {
    id: 'cronica-cuenca-yt',
    name: 'Crónica Cuenca (YouTube)',
    rssUrl: 'https://www.youtube.com/feeds/videos.xml?channel_id=UCz7Yi_6oN4Se9wsNeKhlvxg',
    channelPageUrl: 'https://www.youtube.com/@cronicacuenca9494',
    channelIdEnv: 'YT_CRONICACUENCA_CHANNEL_ID',
    sourceType: 'verified-media',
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

const resolvedChannelFeeds = new Map<string, string>();

/**
 * Devuelve el feed RSS del canal. Prioridad: channel_id fijado por env -> caché -> rssUrl configurado.
 * Si el feed configurado falla y hay channelPageUrl, extrae el channel_id de la página (puenteo).
 */
async function fetchChannelFeed(ch: YoutubeChannelConfig): Promise<string | null> {
  const envId = ch.channelIdEnv ? process.env[ch.channelIdEnv]?.trim() : '';
  const candidates = [
    envId && /^UC[\w-]{22}$/.test(envId)
      ? `https://www.youtube.com/feeds/videos.xml?channel_id=${envId}`
      : '',
    resolvedChannelFeeds.get(ch.id) || '',
    ch.rssUrl,
  ].filter(Boolean);
  for (const url of candidates) {
    try {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(8000),
        headers: { 'User-Agent': BOT_USER_AGENT },
      });
      if (res.ok) return await res.text();
    } catch {
      // probar siguiente
    }
  }
  if (!ch.channelPageUrl) return null;
  try {
    const page = await fetch(ch.channelPageUrl, {
      signal: AbortSignal.timeout(10000),
      headers: { 'User-Agent': 'Mozilla/5.0', 'Accept-Language': 'es-EC,es;q=0.9' },
    });
    const html = page.ok ? await page.text() : '';
    const id =
      html.match(/<link rel="canonical" href="https:\/\/www\.youtube\.com\/channel\/(UC[\w-]{22})"/)?.[1] ||
      html.match(/"(?:externalId|channelId)":"(UC[\w-]{22})"/)?.[1];
    if (!id) return null;
    const feed = `https://www.youtube.com/feeds/videos.xml?channel_id=${id}`;
    resolvedChannelFeeds.set(ch.id, feed);
    console.log(`[YouTube] ${ch.name}: channel_id resuelto ${id} (fíjalo en ${ch.channelIdEnv || 'config'})`);
    const res = await fetch(feed, { signal: AbortSignal.timeout(8000), headers: { 'User-Agent': BOT_USER_AGENT } });
    return res.ok ? await res.text() : null;
  } catch {
    return null;
  }
}

export async function fetchRecentYoutubeVideos(
  channelFilter?: string | string[]
): Promise<YoutubeVideoEntry[]> {
  const wanted = Array.isArray(channelFilter) ? channelFilter : channelFilter ? [channelFilter] : null;
  const targets = wanted ? YOUTUBE_CHANNELS.filter((c) => wanted.includes(c.id)) : YOUTUBE_CHANNELS;

  const entries: YoutubeVideoEntry[] = [];

  for (const ch of targets) {
    try {
      const xml = await fetchChannelFeed(ch);
      if (!xml) continue;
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
