import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { motivoParaEsperar } from '../utils/turnoDelRespaldo.js';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const PROGRAMA = resolve(RAIZ, 'scripts/fusionar-estado.mjs');
const { fusionar } = (await import(pathToFileURL(PROGRAMA).href)) as { fusionar: (base: unknown, a: unknown, b: unknown) => any };

it('lo publicado gana: una noticia no vuelve a la cola de Facebook', () => {
  const pendiente = { id: 'x', status: 'pending', updatedAt: '2026-12-23T20:00:00Z' };
  const hecha = { id: 'x', status: 'done', videoUrl: 'https://facebook.com/reel/1', updatedAt: '2026-12-23T19:00:00Z' };
  for (const [a, b] of [[pendiente, hecha], [hecha, pendiente]]) {
    const [r] = fusionar([], [a], [b]);
    assert.equal(r.status, 'done');
    assert.equal(r.videoUrl, 'https://facebook.com/reel/1');
  }
});

it('suma lo nuevo de los dos lados y respeta lo que uno quitó', () => {
  const [v, w, n1, n2] = ['v', 'w', 'n1', 'n2'].map((id) => ({ id, status: 'done' }));
  assert.deepEqual(fusionar([v, w], [w, n1], [v, w, n2]).map((x: { id: string }) => x.id), ['w', 'n1', 'n2']);
});

it('repite el choque del 23 de diciembre: todo sube, sin perder ni duplicar nada', () => {
  const dir = mkdtempSync(resolve(tmpdir(), 'choque-'));
  const git = (en: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Prueba', '-c', 'user.email=prueba@example.com', ...args], { cwd: resolve(dir, en), encoding: 'utf-8', stdio: 'pipe' });
  const NOTAS = 'apps/web/src/content/news';
  const poner = (en: string, ruta: string, dato: unknown) => {
    const f = resolve(dir, en, ruta);
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, typeof dato === 'string' ? dato : `${JSON.stringify(dato, null, 2)}\n`);
  };
  const guardar = (en: string, mensaje: string) => (git(en, 'add', '-A'), git(en, 'commit', '-qm', mensaje));
  const leer = (ruta: string) => JSON.parse(readFileSync(resolve(dir, 'oracle', ruta), 'utf-8'));
  const nota = (titulo: string, mas: string, cuerpo: string) => `---\ntitle: ${titulo}\n${mas}---\n\n${cuerpo}\n`;
  const vieja = { id: 'vieja', slug: 'vieja', status: 'done', updatedAt: '2026-12-23T10:00:00Z' };
  try {
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', resolve(dir, 'github')]);
    execFileSync('git', ['clone', '-q', resolve(dir, 'github'), resolve(dir, 'gitlab')], { stdio: 'pipe' });
    git('gitlab', 'checkout', '-qb', 'main');
    poner('gitlab', 'data/outbox.json', [vieja]);
    poner('gitlab', 'data/published-index.json', [{ urlHash: 'h0', slug: 'vieja' }]);
    poner('gitlab', 'data/digest-state.json', { lastDate: '2026-12-22', updatedAt: '2026-12-23T00:25:52Z' });
    poner('gitlab', `${NOTAS}/minglanilla.md`, nota('Accidente en la N-3', 'zone: Cuenca\n', 'Texto viejo.'));
    guardar('gitlab', 'inicio');
    git('gitlab', 'push', '-q', 'origin', 'main');
    execFileSync('git', ['clone', '-q', resolve(dir, 'github'), resolve(dir, 'oracle')], { stdio: 'pipe' });

    // El respaldo publica la noticia, y después entran la corrección de Diego y esta mejora.
    poner('gitlab', `${NOTAS}/conductores.md`, nota('1.752 conductores', 'badge: Tránsito\n', 'Versión de GitLab.'));
    poner('gitlab', 'apps/web/public/images/news/conductores.webp', 'imagen-gitlab');
    poner('gitlab', 'data/outbox.json', [vieja, { id: 'conductores', slug: 'conductores', status: 'done', updatedAt: '2026-12-23T23:29:46Z' }]);
    poner('gitlab', 'data/published-index.json', [{ urlHash: 'h0', slug: 'vieja' }, { urlHash: 'h1', slug: 'conductores' }]);
    guardar('gitlab', 'respaldo');
    poner('gitlab', `${NOTAS}/minglanilla.md`, nota('"España: un choque en la N-3"', 'zone: Ecuador\n', 'Corregida con nota al pie.'));
    cpSync(resolve(RAIZ, '.gitattributes'), resolve(dir, 'gitlab/.gitattributes'));
    guardar('gitlab', 'correccion');
    git('gitlab', 'push', '-q', 'origin', 'main');

    // Mientras tanto, Oracle guarda la misma noticia, otra distinta y el resumen del día, sin haber visto nada de eso.
    poner('oracle', `${NOTAS}/conductores.md`, nota('1.752 conductores', 'facebookVideoUrl: https://facebook.com/reel/9\n', 'Versión de Oracle.'));
    poner('oracle', 'apps/web/public/images/news/conductores.webp', 'imagen-oracle');
    poner('oracle', 'data/outbox.json', [vieja, { id: 'conductores', slug: 'conductores', status: 'pending', updatedAt: '2026-12-23T23:34:40Z' }]);
    poner('oracle', 'data/published-index.json', [{ urlHash: 'h0', slug: 'vieja' }, { urlHash: 'h1', slug: 'conductores' }]);
    guardar('oracle', 'publicacion');
    poner('oracle', 'data/digest-state.json', { lastDate: '2026-12-23', videoUrl: 'https://facebook.com/reel/18', updatedAt: '2026-12-24T01:30:47Z' });
    poner('oracle', `${NOTAS}/minglanilla.md`, nota('Accidente en la N-3', 'zone: Cuenca\nfbPostId: "77"\n', 'Texto viejo.'));
    guardar('oracle', 'resumen');
    poner('oracle', `${NOTAS}/otra.md`, nota('Otra', '', 'Nueva.'));
    poner('oracle', 'data/published-index.json', [{ urlHash: 'h0', slug: 'vieja' }, { urlHash: 'h1', slug: 'conductores' }, { urlHash: 'h2', slug: 'otra' }]);
    guardar('oracle', 'otra');

    // Sin el programa se atasca, como pasó. Con él, sube todo.
    assert.throws(() => git('oracle', 'pull', '-q', '--rebase', 'origin', 'main'));
    git('oracle', 'rebase', '--abort');
    git('oracle', 'config', 'merge.cholofino.driver', `node "${PROGRAMA.replace(/\\/g, '/')}" %O %A %B %P`);
    git('oracle', 'pull', '-q', '--rebase', '--autostash', 'origin', 'main');
    git('oracle', 'push', '-q', 'origin', 'main');

    assert.deepEqual(leer('data/outbox.json').map((x: { id: string; status: string }) => `${x.id}:${x.status}`), ['vieja:done', 'conductores:done']);
    assert.deepEqual(leer('data/published-index.json').map((x: { slug: string }) => x.slug), ['vieja', 'conductores', 'otra']);
    assert.equal(leer('data/digest-state.json').lastDate, '2026-12-23');
    const conductores = readFileSync(resolve(dir, 'oracle', NOTAS, 'conductores.md'), 'utf-8');
    assert.match(conductores, /Versión de GitLab/);
    assert.match(conductores, /facebookVideoUrl: https:\/\/facebook\.com\/reel\/9/);
    const corregida = readFileSync(resolve(dir, 'oracle', NOTAS, 'minglanilla.md'), 'utf-8');
    assert.match(corregida, /España: un choque/);
    assert.match(corregida, /Corregida con nota al pie/);
    assert.match(corregida, /fbPostId: "77"/);
    assert.equal(git('oracle', 'rev-list', '--count', 'origin/main..HEAD').trim(), '0');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it('el worker configura la unión, pone límite a cada tarea y avisa si no puede subir', () => {
  const loop = readFileSync(resolve(RAIZ, 'scripts/worker-loop.sh'), 'utf-8');
  assert.match(loop, /merge\.cholofino\.driver "node \/app\/scripts\/fusionar-estado\.mjs %O %A %B %P"/);
  const sueltas = loop.split('\n').filter((l) => /npm run (pipeline:|validate)/.test(l) && !/con_limite \d+m npm run/.test(l));
  assert.deepEqual(sueltas, []);
  assert.match(loop, /alert_espaciada subida/);
  execFileSync('bash', ['-n', resolve(RAIZ, 'scripts/worker-loop.sh')]);
});

it('el respaldo de GitLab espera si Oracle trabajó hace poco', () => {
  const ahora = Date.parse('2026-12-23T23:28:00Z');
  const hace31min = Date.parse('2026-12-23T22:57:33Z');
  const programada = { GITLAB_CI: 'true', CI_PIPELINE_SOURCE: 'schedule', FORCE_RUN: 'true' };
  assert.match(motivoParaEsperar(programada, hace31min, ahora) ?? '', /hace 0\.5 h/);
  assert.equal(motivoParaEsperar(programada, ahora - 4 * 3_600_000, ahora), null);
  assert.equal(motivoParaEsperar({ ...programada, CI_PIPELINE_SOURCE: 'web' }, hace31min, ahora), null);
  assert.equal(motivoParaEsperar({}, hace31min, ahora), null);
  for (const f of ['run', 'flushOutbox', 'generateDigestVideo']) {
    assert.match(readFileSync(resolve(RAIZ, `apps/pipeline/src/${f}.ts`), 'utf-8'), /if \(isDirectEntry\) \{\n  respetarTurnoDelRespaldo\(/);
  }
});
