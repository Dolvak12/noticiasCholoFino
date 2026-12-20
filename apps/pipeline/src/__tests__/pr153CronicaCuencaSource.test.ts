import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { OFFICIAL_SOURCES } from '../config/sources.js';
import { YOUTUBE_CHANNELS } from '../ingest/youtubeRadar.js';
import { DEFAULT_WATCH_CHANNELS } from '../runYoutubeWatch.js';
import {
  COMPETITOR_SOCIAL_HANDLES_RE,
  CUENCA_BREAKING_DOMAINS,
  CUENCA_DISCOVERY_DOMAINS,
  CUENCA_RESEARCH_DOMAINS,
} from '../ingest/tavilyClient.js';

describe('PR #153 — Integración de Crónica Cuenca (web, YouTube, Bing crónica roja y Tavily)', () => {
  it('registra cronicacuenca.com (wp-json + rss) y radar Bing crónica roja en OFFICIAL_SOURCES', () => {
    const byId = new Map(OFFICIAL_SOURCES.map((s) => [s.id, s]));

    const wp = byId.get('cronica-cuenca-wp');
    assert.ok(wp, 'Debe existir cronica-cuenca-wp');
    assert.equal(wp.type, 'wp-json');
    assert.equal(wp.defaultZone, 'Cuenca');
    assert.ok(wp.url.startsWith('https://cronicacuenca.com/wp-json/wp/v2/posts'));

    const rss = byId.get('cronica-cuenca-rss');
    assert.ok(rss, 'Debe existir cronica-cuenca-rss');
    assert.equal(rss.type, 'rss');
    assert.equal(rss.url, 'https://cronicacuenca.com/feed/');

    const bingRed = byId.get('bing-news-cuenca-cronica-roja');
    assert.ok(bingRed, 'Debe existir bing-news-cuenca-cronica-roja');
    assert.equal(bingRed.defaultZone, 'Cuenca');
    assert.ok(bingRed.url.includes('Cronica+Cuenca'));
    assert.ok(bingRed.url.includes('sicariato'));
  });

  it('incluye @cronicacuenca9494 en YOUTUBE_CHANNELS y en DEFAULT_WATCH_CHANNELS', () => {
    const ch = YOUTUBE_CHANNELS.find((c) => c.id === 'cronica-cuenca-yt');
    assert.ok(ch, 'Debe existir cronica-cuenca-yt en YOUTUBE_CHANNELS');
    assert.equal(
      ch.rssUrl,
      'https://www.youtube.com/feeds/videos.xml?channel_id=UCz7Yi_6oN4Se9wsNeKhlvxg'
    );
    assert.equal(ch.channelPageUrl, 'https://www.youtube.com/@cronicacuenca9494');
    assert.ok(
      DEFAULT_WATCH_CHANNELS.split(',').includes('cronica-cuenca-yt'),
      'DEFAULT_WATCH_CHANNELS debe incluir cronica-cuenca-yt'
    );
  });

  it('incluye cronicacuenca.com y @cronica_cuenca_ en los dominios y handles locales de Tavily', () => {
    assert.ok((CUENCA_RESEARCH_DOMAINS as readonly string[]).includes('cronicacuenca.com'));
    assert.ok((CUENCA_BREAKING_DOMAINS as readonly string[]).includes('cronicacuenca.com'));
    assert.ok((CUENCA_DISCOVERY_DOMAINS as readonly string[]).includes('cronicacuenca.com'));
    assert.equal(
      COMPETITOR_SOCIAL_HANDLES_RE.test('https://www.tiktok.com/@cronica_cuenca_/video/123'),
      true
    );
    assert.equal(
      COMPETITOR_SOCIAL_HANDLES_RE.test('https://www.facebook.com/cronicacuenca/posts/123'),
      true
    );
  });
});
