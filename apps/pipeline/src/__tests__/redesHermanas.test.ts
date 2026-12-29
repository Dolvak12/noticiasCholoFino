import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { OutboxReceipt } from '../publish/outbox.js';
import { ajustesDe, elegirParaRed, llevarARedesHermanas, publicarEnInstagram, publicarEnTikTok, textoParaRed } from '../publish/redesHermanas.js';

const AHORA = Date.parse('2026-12-28T20:00:00Z'); // 15:00 en Ecuador
const env = {
  INSTAGRAM_PUBLISH_ENABLED: 'true',
  INSTAGRAM_USER_ID: '178',
  FB_PAGE_TOKEN: 'secreto-meta',
  TIKTOK_PUBLISH_ENABLED: 'true',
  BUFFER_API_KEY: 'secreto-buffer',
  BUFFER_ORGANIZATION_ID: 'org',
  BUFFER_TIKTOK_CHANNEL_ID: 'canal',
} as NodeJS.ProcessEnv;

const reel = (extra: Partial<OutboxReceipt> = {}): OutboxReceipt => ({
  id: 'a', slug: 'a', articleUrl: 'https://cholofino.com/noticias/a/', mode: 'video',
  title: 'Cierre en la vía a Molleturo', caption: 'La vía Cuenca-Molleturo está cerrada en el km 95.',
  tags: ['molleturo'], categoryLabel: 'Actualidad', zone: 'Cuenca', sourceName: 'Prefectura del Azuay',
  nativeVideoUrl: 'https://cdn.example/a.mp4', fbCardPath: '', storyCardPath: '', storyImageUrl: '',
  status: 'done', attempts: 1, createdAt: '2026-12-28T19:00:00Z', updatedAt: '2026-12-28T19:00:00Z',
  dispatchedAt: '2026-12-28T19:00:00Z', ...extra,
});

function red(respuestas: Array<{ status?: number; json: unknown } | Error>) {
  const llamadas: Array<{ url: string; init: RequestInit }> = [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    llamadas.push({ url: String(url), init });
    const r = respuestas.shift();
    if (!r) throw new Error('llamada de más');
    if (r instanceof Error) throw r;
    return new Response(JSON.stringify(r.json), { status: r.status ?? 200 });
  }) as unknown as typeof fetch;
  return { fetchFn, llamadas, env, ahora: () => AHORA, dormir: async () => {} };
}

describe('Instagram y TikTok', () => {
  it('vienen apagadas y no llaman a nadie', async () => {
    const m = red([]);
    assert.equal(await llevarARedesHermanas([reel()], { ...m, env: {} as NodeJS.ProcessEnv }), false);
    assert.equal(ajustesDe('tiktok', { TIKTOK_PUBLISH_ENABLED: 'true' } as NodeJS.ProcessEnv).activa, false);
    assert.equal(m.llamadas.length, 0);
  });

  it('elige solo reels ya publicados, recientes, y respeta cupo, espera y madrugada', () => {
    const a = ajustesDe('instagram', env);
    assert.equal(elegirParaRed([reel({ status: 'pending' }), reel({ mode: 'photo' }), reel({ nativeVideoUrl: undefined })], 'instagram', a, AHORA), undefined);
    assert.equal(elegirParaRed([reel({ dispatchedAt: '2026-12-28T10:00:00Z' })], 'instagram', a, AHORA), undefined);
    assert.equal(elegirParaRed([reel({ slug: 'baja', priorityScore: 2 }), reel({ slug: 'alta', priorityScore: 19 })], 'instagram', a, AHORA)?.slug, 'alta');
    const hecho = (en: string) => reel({ slug: en, instagram: { estado: 'publicado', intentos: 1, en } });
    assert.equal(elegirParaRed([hecho('2026-12-28T19:30:00Z'), reel()], 'instagram', a, AHORA), undefined);
    assert.equal(elegirParaRed([hecho('2026-12-28T12:00:00Z'), reel()], 'instagram', { ...a, maximoDiario: 1 }, AHORA), undefined);
    const madrugada = Date.parse('2026-12-29T08:00:00Z');
    assert.equal(elegirParaRed([reel({ dispatchedAt: '2026-12-29T07:00:00Z' })], 'instagram', a, madrugada), undefined);
  });

  it('el texto cita la fuente y no pone un enlace que no se puede tocar', () => {
    const t = textoParaRed(reel());
    assert.match(t, /Fuente: Prefectura del Azuay/);
    assert.doesNotMatch(t, /https?:\/\//);
  });

  it('publica en Instagram y guarda antes de pedir la publicación', async () => {
    const m = red([{ json: { id: 'c1' } }, { json: { status_code: 'IN_PROGRESS' } }, { json: { status_code: 'FINISHED' } }, { json: { id: 'ig9' } }]);
    const item = reel();
    const guardados: string[] = [];
    const r = await publicarEnInstagram(item, { ...m, guardar: () => guardados.push(item.instagram!.estado) });
    assert.equal(r.estado, 'publicado');
    assert.equal(r.id, 'ig9');
    assert.deepEqual(guardados, ['preparando', 'enviando']);
    assert.ok(m.llamadas.every((l) => !l.url.includes('secreto')));
  });

  it('si Instagram se cortó al publicar, pregunta y nunca publica dos veces', async () => {
    const salio = reel({ instagram: { estado: 'enviando', contenedor: 'c1', intentos: 1, en: '2026-12-28T19:50:00Z' } });
    assert.equal((await publicarEnInstagram(salio, red([{ json: { status_code: 'PUBLISHED' } }]))).estado, 'publicado');
    const duda = reel({ instagram: { estado: 'enviando', contenedor: 'c1', intentos: 1, en: '2026-12-28T19:50:00Z' } });
    const m = red([{ json: { status_code: 'FINISHED' } }]);
    assert.equal((await publicarEnInstagram(duda, m)).estado, 'dudoso');
    assert.equal(m.llamadas.length, 1);
  });

  it('sube el video a Buffer, espera a que esté listo y lo manda a TikTok', async () => {
    const m = red([
      { status: 202, json: { id: 'v1', status: 'processing' } },
      { json: { data: { assets: { edges: [{ node: { id: 'v1', status: 'ready' } }] } } } },
      { json: { data: { createPost: { post: { id: 'b1' } } } } },
    ]);
    assert.equal((await publicarEnTikTok(reel(), m)).id, 'b1');
    assert.equal(JSON.parse(String(m.llamadas[0].init.body)).url, 'https://cdn.example/a.mp4');
    const { input } = JSON.parse(String(m.llamadas[2].init.body)).variables;
    assert.deepEqual(input.assets, [{ video: { id: 'v1' } }]);
    assert.equal(input.channelId, 'canal');
  });

  it('un rechazo de Buffer se reintenta; un corte al publicar queda dudoso y no se repite', async () => {
    const listo = { json: { id: 'v1', status: 'ready' } };
    const item = reel();
    await publicarEnTikTok(item, red([listo, { json: { data: { createPost: { message: 'token secreto-buffer inválido' } } } }]));
    assert.equal(item.tiktok?.estado, 'preparando');
    assert.doesNotMatch(item.tiktok?.error || '', /secreto-buffer/);
    const sinSubir = reel();
    await publicarEnTikTok(sinSubir, red([new Error('timeout')]));
    assert.equal(sinSubir.tiktok?.estado, 'preparando');
    const corte = reel();
    await publicarEnTikTok(corte, red([listo, new Error('timeout')]));
    assert.equal(corte.tiktok?.estado, 'dudoso');
    assert.equal(elegirParaRed([corte], 'tiktok', ajustesDe('tiktok', env), AHORA + 3 * 3600_000), undefined);
  });
});
