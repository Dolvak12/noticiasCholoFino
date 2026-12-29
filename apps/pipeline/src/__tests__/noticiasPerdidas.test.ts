import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { ChatMessage, LLMProvider } from '../ai/provider.js';
import { efectosNuevos, resolverRepetida, type ConsultaRepetida } from '../editorial/repetidas.js';
import { hashUrl, StateStore } from '../store/stateStore.js';

const RIO = {
  slug: '2026-12-28-rio-tomebamba-sube-de-nivel',
  title: 'Río Tomebamba sube de nivel en Cuenca tras desborde del Culebrillas',
  summary: 'El caudal del río Tomebamba aumentó la noche del lunes tras el desborde del Culebrillas en Sayausí.',
  body: 'El río Culebrillas se desbordó en Sayausí. Las autoridades monitorean las zonas bajas.',
};
const VIA = {
  slug: '2026-12-28-deslizamiento-bloquea-via-pucara',
  title: 'Deslizamiento bloquea vía Tendales-San Rafael en Pucará, Azuay',
  summary: 'Un deslizamiento por las lluvias bloquea la vía Tendales-San Rafael en el cantón Pucará.',
  body: 'La vía está bloqueada.',
};

/** Responde según el encargo: si es el mismo hecho, y qué texto anexar. */
function ia(mismo: boolean | Error, texto = '', encargos: string[] = []): LLMProvider {
  return {
    name: 'prueba',
    async generateJson(m: ChatMessage[]) {
      encargos.push(m[1]!.content);
      if (m[0]!.content.includes('"mismoHecho"')) {
        if (mismo instanceof Error) throw mismo;
        return JSON.stringify({ mismoHecho: mismo });
      }
      return JSON.stringify({ hasNewFacts: Boolean(texto), update: texto });
    },
  };
}

function montar(notas: (typeof RIO)[]) {
  const repoRoot = mkdtempSync(join(tmpdir(), 'perdidas-'));
  const dir = join(repoRoot, 'apps/web/src/content/news');
  mkdirSync(dir, { recursive: true });
  mkdirSync(join(repoRoot, 'data'), { recursive: true });
  const ahora = new Date().toISOString();
  for (const n of notas) writeFileSync(join(dir, `${n.slug}.md`), `---\ntitle: ${n.title}\nsummary: ${n.summary}\n---\n\n${n.body}\n`);
  writeFileSync(
    join(repoRoot, 'data/published-index.json'),
    JSON.stringify(
      notas.map((n) => ({
        urlHash: hashUrl(`https://a.ec/${n.slug}`),
        sourceUrl: `https://a.ec/${n.slug}`,
        slug: n.slug,
        normalizedTitle: n.title,
        summary: n.summary,
        publishedAt: ahora,
        firstPublishedAt: ahora,
      }))
    )
  );
  return { repoRoot, store: new StateStore(repoRoot) };
}

function consulta(m: ReturnType<typeof montar>, llm: LLMProvider, title: string, summary: string, pagina?: string): ConsultaRepetida {
  return {
    ...m,
    llm,
    title,
    summary,
    raw: { title, rawSummary: summary, link: 'https://b.ec/nueva', sourceName: 'Medio B', publishedAt: new Date().toISOString() } as ConsultaRepetida['raw'],
    otras: new Set(),
    puedeAnexar: true,
    leerPagina: async () => pagina,
  };
}

// Titular real de El Mercurio, 29 de diciembre de 2026: se dio por atendido y nadie supo de los sectores sin agua.
const AGUA = 'Crecida del río Tomebamba deja una infraestructura afectada y daños en el sistema de agua cruda';
const AGUA_BAJADA = 'La crecida del río Tomebamba tras el desborde del Culebrillas en Sayausí dejó daños.';
const AGUA_PAGINA = `${AGUA_BAJADA} ETAPA suspendió la producción de agua potable por la turbiedad. Los sectores afectados son San José de Balzay, Buenos Aires y Bellavista.`;
const AGUA_TEXTO = 'ETAPA suspendió la producción de agua potable; están afectados San José de Balzay, Buenos Aires y Bellavista.';

test('la crecida que deja sectores sin agua se anexa aunque no traiga cifras', async () => {
  const encargos: string[] = [];
  const r = await resolverRepetida(consulta(montar([RIO]), ia(true, AGUA_TEXTO, encargos), AGUA, AGUA_BAJADA, AGUA_PAGINA));
  assert.equal(r.estado, 'repetida');
  assert.ok(r.estado === 'repetida' && r.texto === AGUA_TEXTO && r.anotar);
  assert.match(encargos.at(-1)!, /San José de Balzay/, 'el redactor debe recibir la página completa');
});

test('otro hecho en el mismo cantón sigue como nota propia', async () => {
  const c = consulta(
    montar([VIA]),
    ia(false),
    'Escuela se inundó en Pucará, en Azuay, tras desbordamiento de una quebrada',
    'Un deslizamiento por las lluvias bloquea la vía y una escuela se inundó en el cantón Pucará.'
  );
  assert.equal(c.store.isDuplicate(c.raw.link, c.title, new Date(), c.raw.publishedAt, c.summary).duplicate, true);
  assert.equal((await resolverRepetida(c)).estado, 'nueva');
  assert.ok(c.otras.has(VIA.slug));
});

test('si ese otro hecho ya tiene su nota, no sale dos veces', async () => {
  const escuela = {
    slug: '2026-12-28-escuela-inundada-pucara',
    title: 'Escuela se inundó en Pucará tras desbordamiento de una quebrada',
    summary: 'Una escuela se inundó en el cantón Pucará por las lluvias.',
    body: 'La escuela quedó con lodo.',
  };
  const c = consulta(
    montar([VIA, escuela]),
    ia(false),
    'Escuela se inundó en Pucará, en Azuay, tras desbordamiento de una quebrada',
    'Un deslizamiento por las lluvias bloquea la vía y una escuela se inundó en el cantón Pucará.'
  );
  const r = await resolverRepetida(c);
  assert.ok(r.estado === 'repetida' && r.dup.matchSlug === escuela.slug);
});

test('si la IA falla, la noticia no se da por atendida', async () => {
  const r = await resolverRepetida(consulta(montar([RIO]), ia(new Error('429')), AGUA, AGUA_BAJADA, AGUA_PAGINA));
  assert.ok(r.estado === 'repetida' && !r.anotar && !r.texto);
});

test('una actualización no puede nombrar a un particular', async () => {
  const r = await resolverRepetida(
    consulta(montar([RIO]), ia(true, 'Falleció Juan Pérez, de 34 años, arrastrado por el río en Sayausí.'), AGUA, AGUA_BAJADA, `${AGUA_BAJADA} Una persona falleció.`)
  );
  assert.ok(r.estado === 'repetida' && !r.texto);
});

test('sin novedad no se anexa nada y se recuerda el enlace', async () => {
  const r = await resolverRepetida(consulta(montar([RIO]), ia(true, 'No debería pedirse este texto en ningún caso, porque nada cambió.'), RIO.title, RIO.summary));
  assert.ok(r.estado === 'repetida' && r.anotar && !r.texto);
});

test('efectos: solo cuenta lo que la nota publicada no decía', () => {
  assert.deepEqual(efectosNuevos('El río creció.', 'Suspenden las clases en 17 escuelas.'), ['clases']);
  assert.deepEqual(efectosNuevos('Hay sectores sin agua.', 'Varios barrios siguen sin agua.'), []);
  assert.deepEqual(efectosNuevos('Dos policías detenidos.', 'Dictan prisión preventiva para dos policías.'), ['prision']);
});
