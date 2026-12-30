import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { it } from 'node:test';
import { AUTHOR_PROFILES } from '../../../web/src/lib/authors.js';
import { conMediosPropios } from '../../../web/src/lib/medios.js';

const RAIZ = resolve(import.meta.dirname, '../../../..');

it('las fotos, audios y videos salen con la dirección de Cholofino', () => {
  const almacen = 'https://cholofino-media-cdn.alguien.workers.dev';
  const n = conMediosPropios({ title: 'x', coverImage: `${almacen}/news/a.webp`, nativeVideoUrl: `${almacen}/videos/a.mp4`, sourceUrl: 'https://otro.workers.dev/a', tags: ['a'] });
  assert.equal(n.coverImage, '/medios/news/a.webp');
  assert.equal(n.nativeVideoUrl, 'https://cholofino.com/medios/videos/a.mp4');
  assert.equal(n.sourceUrl, 'https://otro.workers.dev/a');
  assert.deepEqual(n.tags, ['a']);
  const { rewrites } = JSON.parse(readFileSync(resolve(RAIZ, 'vercel.json'), 'utf-8')) as { rewrites: Array<{ source: string }> };
  assert.ok(rewrites.some((r) => r.source === '/medios/:ruta*'));
});

it('firma la mesa de redacción, no una persona', () => {
  assert.ok(AUTHOR_PROFILES.every((p) => p.type === 'Organization'));
  const dir = resolve(RAIZ, 'apps/web/src/content/news');
  const otros = readdirSync(dir).filter((f) => {
    const autor = readFileSync(resolve(dir, f), 'utf-8').match(/^author: *(.+)$/m)?.[1];
    return autor && !/cholofino/i.test(autor);
  });
  assert.deepEqual(otros, []);
});
