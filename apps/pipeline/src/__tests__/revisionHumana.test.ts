import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import * as webhookMod from '../../../../api/telegram-webhook.js';
import { enforcePipelinePublicationPolicy } from '../editorial/gate.js';
import { aprobadasPorPublicar, claveRevision, textoAprobado } from '../editorial/revisionHumana.js';

type Manejador = (req: unknown, res: unknown) => Promise<unknown>;
const exportado = webhookMod.default as unknown as Manejador | { default: Manejador };
const webhook = typeof exportado === 'function' ? exportado : exportado.default;
const raw = { link: 'https://medio.ec/robo-en-feria-libre', title: 'Robo en la Feria Libre' };
const rewritten = { title: 'Policía investiga robo en la Feria Libre', bodyParagraphs: ['Texto que leyó la persona.'] };
const nota = (repoRoot: string, title = rewritten.title) =>
  enforcePipelinePublicationPolicy({ repoRoot, slug: 'nota', title, sourceName: 'Medio', rawPayload: raw, rewrittenPayload: rewritten });

describe('Revisión humana de sucesos', () => {
  let dir = '';
  let llamadas: Array<{ url: string; body: any }> = [];
  const envPrevio = { ...process.env };
  const fetchPrevio = globalThis.fetch;
  let github: (metodo: string) => Response = () => new Response('{}', { status: 404 });

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'revision-'));
    mkdirSync(join(dir, 'data'));
    llamadas = [];
    Object.assign(process.env, { TELEGRAM_BOT_TOKEN: 'bot', TELEGRAM_ADMIN_CHAT_ID: '7', TELEGRAM_WEBHOOK_SECRET: 'secreto', GITHUB_TOKEN: 'gh' });
    delete process.env.ALLOW_AUTO_CRIME_PUBLISH;
    delete process.env.MAX_DAILY_ARTICLES;
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      llamadas.push({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) : undefined });
      return String(url).includes('api.github.com') ? github(init?.method ?? 'GET') : new Response('{"ok":true}');
    }) as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = fetchPrevio;
    process.env = { ...envPrevio };
    rmSync(dir, { recursive: true, force: true });
  });

  const decidir = (decision: string) =>
    writeFileSync(join(dir, 'data/aprobaciones.json'), JSON.stringify({ [claveRevision(raw, '')]: { decision } }));

  it('retiene el suceso y avisa una sola vez, con el texto completo', async () => {
    assert.equal((await nota(dir)).reason, 'crime_review_required');
    assert.equal((await nota(dir, 'Otro título: investigan robo')).allowed, false);
    assert.equal(llamadas.length, 1);
    assert.match(llamadas[0]!.body.text, /Texto que leyó la persona/);
  });

  it('una nota común no espera revisión', async () => {
    assert.equal((await nota(dir, 'ETAPA habilita un reservorio en Cuenca')).allowed, true);
  });

  it('aprobada: vuelve a entrar y sale con el texto revisado; descartada: nunca', async () => {
    await nota(dir);
    assert.equal(aprobadasPorPublicar(dir).length, 0);
    decidir('aprobada');
    assert.equal((await nota(dir)).allowed, true);
    assert.equal(aprobadasPorPublicar(dir)[0]!.link, raw.link);
    assert.deepEqual(textoAprobado(dir, claveRevision(raw, '')), rewritten);
    decidir('descartada');
    assert.equal((await nota(dir)).allowed, false);
    assert.equal(aprobadasPorPublicar(dir).length, 0);
  });

  const tocarBoton = async (from: number) => {
    const res = { status: () => res, json: () => undefined } as { status: () => unknown; json: () => undefined };
    await webhook(
      {
        method: 'POST',
        headers: { 'x-telegram-bot-api-secret-token': 'secreto' },
        body: { callback_query: { id: '1', data: `approve:${claveRevision(raw, '')}`, from: { id: from } } },
      },
      res
    );
    return llamadas.filter((l) => l.url.includes('api.github.com') && l.body);
  };

  it('el botón Aprobar guarda la decisión y reintenta si el archivo cambió', async () => {
    let puestos = 0;
    github = (metodo) =>
      metodo === 'PUT'
        ? new Response('{}', { status: puestos++ ? 200 : 409 })
        : new Response(JSON.stringify({ sha: 'x', content: Buffer.from('{"otra":{"decision":"descartada"}}').toString('base64') }));
    const guardados = await tocarBoton(7);
    assert.equal(guardados.length, 2);
    const lista = JSON.parse(Buffer.from(guardados[1]!.body.content, 'base64').toString());
    assert.equal(lista[claveRevision(raw, '')].decision, 'aprobada');
    assert.equal(lista.otra.decision, 'descartada');
    assert.match(llamadas.at(-1)!.body.text, /siguiente vuelta/);
  });

  it('nadie más que el administrador puede aprobar, y un fallo de GitHub se avisa', async () => {
    assert.equal((await tocarBoton(99)).length, 0);
    github = () => new Response('{}', { status: 500 });
    await tocarBoton(7);
    assert.match(llamadas.at(-1)!.body.text, /No se pudo guardar/);
  });
});
