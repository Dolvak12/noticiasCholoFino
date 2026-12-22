import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {
  buildEditorialPrompt,
  compactPromptForFastDiffusion,
  resolveEditorialVisualGenre,
} from '../media/aiEditorialImageGenerator.js';
import {
  MINIMO_PAPEL_CREMA,
  construirPromptTinta,
  encargoEscenaTinta,
  escenaSirveParaTinta,
  promptTintaDesdeBanco,
  proporcionPapelCrema,
} from '../media/estiloTinta.js';

const FOTO = /35mm|photojournalis|street-level|storefront|asphalt|overcast|utility pole|yellow curb/i;

test('una nota de tinta de Cuenca no arrastra instrucciones de foto callejera', () => {
  // Estas dos salieron en diciembre como una foto de calle y un bus.
  for (const title of [
    'Azuay se consagra campeón de las XVII Olimpiadas del Arbitraje Ecuatoriano',
    'Alcaldía de Cuenca: análisis jurídico sobre situación legal y desenlaces',
  ]) {
    assert.equal(resolveEditorialVisualGenre({ title, category: 'politica' }), 'ink_watercolor_editorial');
    for (const aspectRatio of ['16:9', '9:16'] as const) {
      const p = buildEditorialPrompt({ title, category: 'politica', zone: 'Cuenca', aspectRatio });
      assert.match(p, /^Minimalist hand-drawn pen-and-ink/);
      assert.doesNotMatch(p, FOTO);
      assert.doesNotMatch(p, /\bbus\b/i);
    }
  }
});

test('el estilo sobrevive al recorte de los modelos rápidos', () => {
  const p = compactPromptForFastDiffusion(
    construirPromptTinta(
      'A small terracotta tram beside a stone bridge with three sage plants and a brass bell resting on the ground line'
    )
  );
  assert.match(p, /pen-and-ink/);
  assert.match(p, /cream paper/);
  assert.match(p, /terracotta tram/);
  assert.match(p, /horizon line/);
  assert.doesNotMatch(p, /photojournalism/);
  assert.ok(p.length <= 480, String(p.length));
});

test('una escena que vuelve a pedir foto se descarta', () => {
  assert.equal(escenaSirveParaTinta('Documentary street-level view of Cuenca with utility poles'), false);
  assert.equal(escenaSirveParaTinta('Closed ledger, brass scale and small potted plant on a stone step'), true);
});

test('la foto del banco se redibuja y su descripción llega al encargo', () => {
  assert.match(promptTintaDesdeBanco(construirPromptTinta('Blue domes of a cathedral')), /^Redraw only the main building/);
  assert.match(encargoEscenaTinta({ title: 'x', banco: 'Catedral Nueva, blue domes' }), /Real place to draw: Catedral Nueva/);
});

test('la medida de papel crema distingue un dibujo de una foto', async () => {
  const dibujo = await sharp({ create: { width: 400, height: 225, channels: 3, background: '#FDF0D5' } })
    .composite([
      { input: { create: { width: 110, height: 120, channels: 3, background: '#C65D3B' } }, left: 145, top: 60 },
    ])
    .webp()
    .toBuffer();
  const calle = await sharp({ create: { width: 400, height: 225, channels: 3, background: '#6f7478' } })
    .composite([
      { input: { create: { width: 400, height: 70, channels: 3, background: '#e9edf0' } }, left: 0, top: 0 },
    ])
    .webp()
    .toBuffer();
  assert.ok((await proporcionPapelCrema(dibujo)) > MINIMO_PAPEL_CREMA);
  assert.ok((await proporcionPapelCrema(calle)) < 0.1);
});

test('de punta a punta: acepta el dibujo, rechaza la foto y usa el banco solo si es del tema', async () => {
  const { generateAiEditorialImage } = await import('../media/aiEditorialImageGenerator.js');
  const { mkdtempSync, rmSync, existsSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'tinta-'));
  const lienzo = (fondo: string, objeto: string) =>
    sharp({ create: { width: 1024, height: 576, channels: 3, background: fondo } })
      .composite([{ input: { create: { width: 260, height: 300, channels: 3, background: objeto } }, left: 380, top: 160 }])
      .png({ compressionLevel: 0 })
      .toBuffer();
  const dibujo = await lienzo('#FDF0D5', '#C65D3B');
  const foto = await lienzo('#6f7478', '#30363a');
  const banco = join(dir, 'banco.jpg');
  writeFileSync(banco, await sharp(foto).jpeg().toBuffer());

  const claves = ['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN', 'HF_TOKEN', 'POLLINATIONS_API_KEY', 'GEMINI_API_KEY', 'GROQ_API_KEY', 'OPENROUTER_API_KEY', 'LLM_API_KEY'];
  const antes = Object.fromEntries(claves.map((k) => [k, process.env[k]]));
  const fetchReal = globalThis.fetch;
  for (const k of claves) delete process.env[k];
  process.env.CLOUDFLARE_ACCOUNT_ID = 'prueba';
  process.env.CLOUDFLARE_API_TOKEN = 'prueba';
  let respuesta = dibujo;
  let pedidos: Array<{ url: string; prompt: string }> = [];
  globalThis.fetch = (async (url: unknown, init?: { body?: unknown }) => {
    const u = String(url);
    const cuerpo = init?.body;
    if (!/flux/.test(u)) return new Response(JSON.stringify({ result: { response: 'SI' } }), { status: 200 });
    const prompt = cuerpo instanceof FormData ? String(cuerpo.get('prompt')) : String(JSON.parse(String(cuerpo)).prompt);
    pedidos.push({ url: u, prompt });
    return new Response(JSON.stringify({ result: { image: respuesta.toString('base64') } }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;

  const base = {
    slug: 'prueba-tinta',
    title: 'Alcaldía de Cuenca: análisis jurídico sobre situación legal y desenlaces',
    category: 'politica',
    zone: 'Cuenca',
    sourceName: 'Prueba',
    repoRoot: dir,
    referenceImagePath: banco,
    referenceVisualCue: 'Catedral Nueva, blue domes',
  };
  try {
    const ok = await generateAiEditorialImage({ ...base, outPath: join(dir, 'a.webp') });
    assert.equal(ok.ok, true);
    assert.equal(ok.provider, 'cloudflare-flux', 'una calle cualquiera del banco no se usa');
    assert.match(pedidos[0]!.prompt, /pen-and-ink/);
    assert.doesNotMatch(pedidos[0]!.prompt, FOTO);

    pedidos = [];
    const conBanco = await generateAiEditorialImage({ ...base, referenceEsDelTema: true, outPath: join(dir, 'b.webp') });
    assert.equal(conBanco.ok, true);
    assert.match(conBanco.provider || '', /flux-2/);
    assert.match(pedidos[0]!.prompt, /^Redraw only the main building/);

    respuesta = foto;
    const mala = await generateAiEditorialImage({ ...base, outPath: join(dir, 'c.webp') });
    assert.equal(mala.ok, false);
    assert.equal(existsSync(join(dir, 'c.webp')), false);
  } finally {
    globalThis.fetch = fetchReal;
    for (const k of claves) {
      if (antes[k] === undefined) delete process.env[k];
      else process.env[k] = antes[k];
    }
    rmSync(dir, { recursive: true, force: true });
  }
});
