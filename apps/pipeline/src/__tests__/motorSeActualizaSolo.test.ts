import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'node:test';

it('el worker detecta un motor nuevo en main y no confunde sus propias publicaciones', { skip: process.platform === 'win32' }, () => {
  const loop = readFileSync(new URL('../../../../scripts/worker-loop.sh', import.meta.url), 'utf8');
  const funcion = loop.match(/^motor_actualizado\(\) \{[\s\S]*?^\}/m)?.[0];
  assert.ok(funcion);
  const raiz = mkdtempSync(join(tmpdir(), 'cholofino-motor-'));
  const git = (dir: string, ...a: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { cwd: dir, stdio: 'pipe' });
  const escribir = (dir: string, ruta: string, texto: string) => {
    mkdirSync(join(dir, ruta, '..'), { recursive: true });
    writeFileSync(join(dir, ruta), texto);
    git(dir, 'add', '-A');
    git(dir, 'commit', '-qm', ruta);
    git(dir, 'push', '-q', 'origin', 'HEAD:main');
  };
  try {
    const [remoto, autor, worker] = ['remoto', 'autor', 'worker'].map((d) => join(raiz, d)) as [string, string, string];
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remoto]);
    execFileSync('git', ['clone', '-q', remoto, autor], { stdio: 'pipe' });
    escribir(autor, 'apps/pipeline/src/run.ts', '1');
    execFileSync('git', ['clone', '-q', '-b', 'main', remoto, worker], { stdio: 'pipe' });
    const hayMotor = () => {
      const r = execFileSync('bash', ['-c', `set -euo pipefail\n${funcion}\nif motor_actualizado; then echo si; else echo no; fi`], {
        cwd: worker,
        env: { ...process.env, GITHUB_TOKEN: 'prueba' },
      });
      return r.toString().trim() === 'si';
    };
    assert.equal(hayMotor(), false);
    escribir(autor, 'apps/web/src/content/news/nota.md', 'x');
    assert.equal(hayMotor(), false);
    escribir(autor, 'apps/pipeline/src/run.ts', '2');
    assert.equal(hayMotor(), true);
    git(worker, 'reset', '-q', '--hard', 'origin/main');
    assert.equal(hayMotor(), false);
  } finally {
    rmSync(raiz, { recursive: true, force: true });
  }
});

it('una nota cuyo despliegue falló sale con el siguiente aunque ese cambio no toque la web', { skip: process.platform === 'win32' }, () => {
  const { ignoreCommand } = JSON.parse(readFileSync(new URL('../../../../vercel.json', import.meta.url), 'utf8')) as { ignoreCommand: string };
  assert.ok(ignoreCommand.length <= 256);
  const dir = mkdtempSync(join(tmpdir(), 'cholofino-ignore-'));
  const git = (...a: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { cwd: dir, stdio: 'pipe' }).toString().trim();
  const cambio = (ruta: string, texto: string) => {
    mkdirSync(join(dir, ruta, '..'), { recursive: true });
    writeFileSync(join(dir, ruta), texto);
    git('add', '-A');
    git('commit', '-qm', ruta);
    return git('rev-parse', 'HEAD');
  };
  // Vercel solo entiende 0 (omitir) y 1 (construir); cualquier otro código lo marca como despliegue fallido.
  const codigo = (previo: string) =>
    spawnSync('sh', ['-c', ignoreCommand], { cwd: dir, env: { ...process.env, VERCEL_GIT_PREVIOUS_SHA: previo } }).status;
  try {
    git('init', '-q');
    const publicado = cambio('apps/web/a.md', '1');
    const frenado = cambio('apps/web/b.md', '1');
    cambio('apps/pipeline/src/run.ts', '1');
    assert.equal(codigo(publicado), 1);
    assert.equal(codigo(frenado), 0);
    // Vercel clona con poco historial: si no tiene el commit anterior, construye.
    assert.equal(codigo('533dcc1e8852feec01fded0b69ecd2365387ea5f'), 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
