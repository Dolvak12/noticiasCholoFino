import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import sharp from 'sharp';
import { FallbackLLMProvider } from '../ai/provider.js';
import { fetchPexelsVideoClip } from '../media/pixabayClient.js';
import { alignAudioWithGroqWhisper } from '../media/videoGenerator.js';
import {
  auditRenderedVideoContactSheet,
  verifyImageRelevanceWithVision,
} from '../media/visionQa.js';

describe('Resilience · Multi-Provider LLM Failover, Cloudflare Vision QA, Groq Whisper & Pexels B-Roll', () => {
  it('fails over from Gemini 429 to Groq qwen/qwen3.8-27b and then openai/gpt-oss-120b', async () => {
    const origFetch = globalThis.fetch;
    const saved = {
      GEMINI_API_KEY: process.env.GEMINI_API_KEY,
      GROQ_API_KEY: process.env.GROQ_API_KEY,
      GROQ_MODEL: process.env.GROQ_MODEL,
      OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY,
      LLM_API_KEY: process.env.LLM_API_KEY,
    };

    process.env.GEMINI_API_KEY = 'test-gem-key';
    process.env.GROQ_API_KEY = 'test-groq-key';
    delete process.env.GROQ_MODEL;
    delete process.env.OPENROUTER_API_KEY;
    delete process.env.LLM_API_KEY;

    const trace: string[] = [];
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('generativelanguage.googleapis.com')) {
        trace.push('gemini');
        return new Response('rate limit', { status: 429 });
      }
      if (url.includes('api.groq.com/openai/v1/chat/completions')) {
        const body = JSON.parse(String(init?.body || '{}')) as { model?: string };
        trace.push(`groq:${body.model}`);
        if (body.model === 'qwen/qwen3.8-27b') {
          return new Response('model busy', { status: 503 });
        }
        if (body.model === 'openai/gpt-oss-120b') {
          return new Response(
            JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
      }
      return new Response('', { status: 404 });
    }) as typeof fetch;

    try {
      const llm = new FallbackLLMProvider();
      const out = await llm.generateJson([{ role: 'user', content: 'Responde JSON' }]);
      assert.equal(out, '{"ok":true}');
      assert.ok(trace.some((t) => t === 'gemini'));
      assert.ok(trace.includes('groq:qwen/qwen3.8-27b'));
      assert.ok(trace.includes('groq:openai/gpt-oss-120b'));
      assert.ok(
        trace.indexOf('groq:qwen/qwen3.8-27b') < trace.indexOf('groq:openai/gpt-oss-120b')
      );
    } finally {
      globalThis.fetch = origFetch;
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  it('falls back to Cloudflare Vision QA for stock images and post-render contact sheets when Gemini hits 429', async () => {
    const origFetch = globalThis.fetch;
    const saved = {
      GEMINI_API_KEY: process.env.GEMINI_API_KEY,
      CLOUDFLARE_ACCOUNT_ID: process.env.CLOUDFLARE_ACCOUNT_ID,
      CLOUDFLARE_API_TOKEN: process.env.CLOUDFLARE_API_TOKEN,
      CLOUDFLARE_VISION_MODEL: process.env.CLOUDFLARE_VISION_MODEL,
    };

    process.env.GEMINI_API_KEY = 'test-gem-key';
    process.env.CLOUDFLARE_ACCOUNT_ID = 'cf-acc-123';
    process.env.CLOUDFLARE_API_TOKEN = 'cf-tok-123';
    delete process.env.CLOUDFLARE_VISION_MODEL;

    const jpgBuf = await sharp({
      create: { width: 256, height: 160, channels: 3, background: { r: 24, g: 72, b: 140 } },
    })
      .jpeg({ quality: 85 })
      .toBuffer();

    const tmpWork = join(tmpdir(), `cholofino-cf-qa-${Date.now()}`);
    mkdirSync(tmpWork, { recursive: true });
    const mp4Path = join(tmpWork, 'sample.mp4');
    execFileSync(
      'ffmpeg',
      ['-y', '-f', 'lavfi', '-i', 'color=c=navy:s=360x640:d=1.6', '-t', '1.6', '-pix_fmt', 'yuv420p', mp4Path],
      { stdio: 'pipe', timeout: 15000 }
    );

    let cfReplyText = 'SI';
    let cfModelUsed = '';
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('generativelanguage.googleapis.com')) {
        return new Response('quota exceeded', { status: 429 });
      }
      if (url.includes('api.cloudflare.com/client/v4/accounts/cf-acc-123/ai/run/')) {
        cfModelUsed = url.split('/ai/run/')[1] || '';
        return new Response(
          JSON.stringify({
            result: {
              choices: [{ message: { content: cfReplyText } }],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('', { status: 404 });
    }) as typeof fetch;

    try {
      const okStock = await verifyImageRelevanceWithVision(jpgBuf, {
        title: 'ETAPA ejecuta mantenimiento en Sayausí',
        category: 'actualidad',
        mode: 'stock',
      });
      assert.equal(okStock.ok, true);
      assert.equal(okStock.model, 'cloudflare:@cf/mistralai/mistral-small-3.1-24b-instruct');
      assert.equal(cfModelUsed, '@cf/mistralai/mistral-small-3.1-24b-instruct');

      cfReplyText = 'NO: camión con letrero extranjero Houston';
      const rejectedStock = await verifyImageRelevanceWithVision(jpgBuf, {
        title: 'Bomberos de Cuenca atienden emergencia',
        category: 'actualidad',
        mode: 'stock',
      });
      assert.equal(rejectedStock.ok, false);
      assert.match(rejectedStock.reason || '', /Houston/);

      cfReplyText = 'FAIL:TEXT_BG:afiche con texto grande';
      const badSheet = await auditRenderedVideoContactSheet({
        mp4Path,
        beats: [{ kind: 'photo-hook', durationSec: 1.6, offsetSec: 1.4, transitionDurSec: 0.16 }],
        title: 'Obras viales en Cuenca',
        category: 'actualidad',
        zone: 'Cuenca',
        workDir: tmpWork,
      });
      assert.equal(badSheet.ok, false);
      assert.equal(badSheet.defect, 'TEXT_BG');
      assert.equal(badSheet.model, 'cloudflare:@cf/mistralai/mistral-small-3.1-24b-instruct');
    } finally {
      globalThis.fetch = origFetch;
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      rmSync(tmpWork, { recursive: true, force: true });
    }
  });

  it('aligns Spanish audio with Groq Whisper word timestamps and falls back safely on error or truncation', async () => {
    const origFetch = globalThis.fetch;
    const tmpDir = join(tmpdir(), `cholofino-whisper-${Date.now()}`);
    mkdirSync(tmpDir, { recursive: true });
    const fakeMp3 = join(tmpDir, 'voice.mp3');
    writeFileSync(fakeMp3, Buffer.alloc(2048, 0x55));

    let mode: 'ok' | 'truncated' | 'rate_limit' = 'ok';
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url === 'https://api.groq.com/openai/v1/audio/transcriptions') {
        if (mode === 'rate_limit') {
          return new Response('rate limit', { status: 429 });
        }
        if (mode === 'truncated') {
          return new Response(
            JSON.stringify({ words: [{ word: 'Cuenca', start: 0.1, end: 0.4 }] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            words: [
              { word: ' Atención', start: 0.05, end: 0.48 },
              { word: 'Cuenca.', start: 0.45, end: 0.92 },
              { word: 'Vía', start: 1.0, end: 1.25 },
              { word: 'habilitada', start: 1.26, end: 1.85 },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('', { status: 404 });
    }) as typeof fetch;

    try {
      const timings = await alignAudioWithGroqWhisper(
        fakeMp3,
        'Atención Cuenca. Vía habilitada hoy.',
        { apiKey: 'test-groq-key' }
      );
      assert.ok(timings);
      assert.equal(timings.length, 4);
      assert.equal(timings[0].word, 'Atención');
      assert.ok(timings[1].start >= timings[0].end);

      mode = 'truncated';
      const truncated = await alignAudioWithGroqWhisper(
        fakeMp3,
        'Atención Cuenca la vía está totalmente habilitada para el tránsito.',
        { apiKey: 'test-groq-key' }
      );
      assert.equal(truncated, undefined);

      mode = 'rate_limit';
      const errored = await alignAudioWithGroqWhisper(
        fakeMp3,
        'Atención Cuenca. Vía habilitada.',
        { apiKey: 'test-groq-key' }
      );
      assert.equal(errored, undefined);
    } finally {
      globalThis.fetch = origFetch;
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('skips Pexels video silently without key and downloads valid portrait MP4 when configured', async () => {
    const origFetch = globalThis.fetch;
    const prevKey = process.env.PEXELS_API_KEY;
    delete process.env.PEXELS_API_KEY;

    const tmpDir = join(tmpdir(), `cholofino-pexels-${Date.now()}`);
    mkdirSync(tmpDir, { recursive: true });
    const outMp4 = join(tmpDir, 'pexels.mp4');

    try {
      const noKey = await fetchPexelsVideoClip({
        query: 'andean highway traffic',
        articleTitle: 'Tránsito en Cuenca',
        outMp4Path: outMp4,
        skipVisionQa: true,
      });
      assert.equal(noKey, null);

      globalThis.fetch = (async (input: string | URL | Request) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (url.includes('api.pexels.com/videos/search')) {
          return new Response(
            JSON.stringify({
              videos: [
                {
                  id: 77,
                  url: 'https://www.pexels.com/video/highway-traffic-rain-77/',
                  duration: 8,
                  video_files: [
                    {
                      file_type: 'video/mp4',
                      quality: 'hd',
                      width: 720,
                      link: 'https://videos.pexels.com/valid-highway-720.mp4',
                    },
                  ],
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url === 'https://videos.pexels.com/valid-highway-720.mp4') {
          return new Response(Buffer.alloc(52_000, 0x42), { status: 200 });
        }
        return new Response('', { status: 404 });
      }) as typeof fetch;

      const clip = await fetchPexelsVideoClip({
        apiKey: 'test-pexels-key',
        query: 'andean highway traffic',
        articleTitle: 'Tránsito en Cuenca',
        outMp4Path: outMp4,
        skipVisionQa: true,
      });
      assert.ok(clip);
      assert.equal(clip.videoUrl, 'https://videos.pexels.com/valid-highway-720.mp4');
      assert.ok(existsSync(outMp4));
      assert.ok(statSync(outMp4).size >= 40_000);
    } finally {
      globalThis.fetch = origFetch;
      if (prevKey === undefined) delete process.env.PEXELS_API_KEY;
      else process.env.PEXELS_API_KEY = prevKey;
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
