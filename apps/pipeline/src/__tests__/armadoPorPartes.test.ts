import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { armarPorPartes, grafoDelTramo, planearTramos, type CapaParaArmar, type PlanoParaArmar } from '../media/armadoPorPartes.js';

const FPS = 24;
// Duraciones reales: no caen justo en un cuadro.
const FINES = [4.301, 9.032, 14.193, 16.02, 21.568, 25.162];

function planosDePrueba(dir: string): PlanoParaArmar[] {
  return FINES.map((finSec, i) => {
    const inicioSec = i === 0 ? 0 : FINES[i - 1]!;
    const xf = i < FINES.length - 1 ? 0.24 : 0;
    const clip = resolve(dir, `p${i}.mkv`);
    const dura = finSec - inicioSec + xf;
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', `testsrc2=s=108x192:r=${FPS}:d=${(dura + 0.3).toFixed(3)},hue=h=${i * 55}`, '-c:v', 'ffv1', clip]);
    return {
      inicioSec,
      finSec,
      entrada: ['-i', clip],
      filtro: `trim=duration=${dura.toFixed(3)},setpts=PTS-STARTPTS,fps=${FPS},format=yuv420p,settb=AVTB`,
      ...(xf ? { transicion: { nombre: i % 2 ? 'smoothleft' : 'slideleft', duracionSec: xf } } : {}),
    };
  });
}

it('cada tramo abre dos planos como mucho y no parte ninguna transición', () => {
  const planos = FINES.map((finSec, i): PlanoParaArmar => ({ inicioSec: i ? FINES[i - 1]! : 0, finSec, entrada: [], filtro: '', ...(i < 5 ? { transicion: { nombre: 'fade', duracionSec: 0.24 } } : {}) }));
  const tramos = planearTramos(planos, 25.162, FPS);
  assert.equal(tramos[0]!.desde, 0);
  assert.equal(tramos.at(-1)!.hasta, Math.round(25.162 * FPS));
  tramos.forEach((t, i) => {
    assert.ok(t.ultimoPlano - t.primerPlano <= 2, JSON.stringify(t));
    if (i > 0) assert.equal(t.desde, tramos[i - 1]!.hasta);
    for (const p of planos.slice(0, -1)) assert.ok(!(t.desde / FPS > p.finSec && t.desde / FPS < p.finSec + 0.24));
  });
  assert.equal(planearTramos(planos.slice(0, 1), 4.301, FPS).length, 1);
  assert.equal(planearTramos(planos.slice(0, 2), 9.032, FPS).length, 1);
});

it('por partes salen exactamente los mismos cuadros que de una sola vez', () => {
  const dir = mkdtempSync(resolve(tmpdir(), 'armado-'));
  try {
    const planos = planosDePrueba(dir);
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=red@0.5:s=40x30,format=rgba', '-frames:v', '1', resolve(dir, 'marca.png')]);
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=60x20:r=1:d=3', resolve(dir, 'cap%d.png')]);
    writeFileSync(resolve(dir, 'cap.txt'), `ffconcat version 1.0\n${Array.from({ length: 24 }, (_, i) => `file 'cap${(i % 3) + 1}.png'\nduration 1.037`).join('\n')}\nfile 'cap1.png'\n`);
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=r=48000:d=25.162', resolve(dir, 'voz.wav')]);
    const capas: CapaParaArmar[] = [
      { entrada: ['-i', 'marca.png'], filtro: (v, c) => `[${v}][${c}]overlay=x='-108+(108*t/25.162)':y=150:eof_action=repeat` },
      { entrada: ['-i', 'marca.png'], filtro: (v, c) => `[${v}][${c}]overlay=x='if(lt(t-21.57\\,0.5)\\,108*(1-(t-21.57)/0.5)\\,20)':y=40:eof_action=repeat:enable='between(t\\,21.57\\,25.162)'` },
      { entrada: ['-f', 'concat', '-safe', '0', '-i', 'cap.txt'], filtro: (v, c) => `[${c}]fps=${FPS},format=rgba,settb=AVTB,setpts=PTS-STARTPTS[capv];[${v}][capv]overlay=20:100:eof_action=pass` },
    ];
    const cuadros = (f: string) =>
      execFileSync('ffmpeg', ['-v', 'error', '-i', f, '-map', '0:v', '-f', 'framemd5', '-'], { cwd: dir, encoding: 'utf-8' })
        .split('\n')
        .filter((l) => l && !l.startsWith('#'))
        .map((l) => l.split(',').at(-1)!.trim());

    const total = Math.round(25.162 * FPS);
    const { entradas, grafo } = grafoDelTramo(planos, capas, { desde: 0, hasta: total, primerPlano: 0, ultimoPlano: 5 }, FPS);
    execFileSync('ffmpeg', ['-y', '-v', 'error', ...entradas, '-filter_complex', grafo, '-map', '[vout]', '-frames:v', String(total), '-c:v', 'libx264', '-qp', '0', 'entero.mp4'], { cwd: dir });
    armarPorPartes({
      planos,
      capas,
      totalSec: 25.162,
      fps: FPS,
      compresion: ['-qp', '0', '-threads', '1'],
      sonido: { entradas: ['-i', 'voz.wav'], filtros: [], salida: '1:a', opciones: ['-c:a', 'aac'] },
      workDir: dir,
      outPath: resolve(dir, 'partes.mp4'),
    });
    const [entero, partes] = [cuadros('entero.mp4'), cuadros('partes.mp4')];
    assert.equal(partes.length, total);
    assert.deepEqual(partes, entero);

    // Un cuadro cada 1/24 de segundo, sin saltos en las uniones, y el sonido de punta a punta.
    const tiempos = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v', '-show_entries', 'frame=pts_time', '-of', 'csv=p=0', 'partes.mp4'], { cwd: dir, encoding: 'utf-8' }).trim().split('\n').map(parseFloat);
    tiempos.forEach((t, i) => assert.ok(Math.abs(t - i / FPS) < 0.002, `cuadro ${i}: ${t}`));
    const audio = Number(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=duration', '-of', 'csv=p=0', 'partes.mp4'], { cwd: dir, encoding: 'utf-8' }));
    assert.ok(Math.abs(audio - 25.162) < 0.05, String(audio));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it('las imágenes fijas se leen una vez y cada compresión usa un solo hilo', () => {
  const editorial = readFileSync(new URL('../media/editorialLiteRenderer.ts', import.meta.url), 'utf-8');
  assert.doesNotMatch(editorial, /'-loop', '1'/);
  assert.match(editorial, /'-threads', '1'/);
  assert.match(readFileSync(new URL('../media/escenaTinta.ts', import.meta.url), 'utf-8'), /'-threads', '1'/);
});

it('las tareas del servidor corren sin npm en memoria y conservan sus opciones', () => {
  const raiz = resolve(fileURLToPath(new URL('../../../..', import.meta.url)));
  const toBash = (p: string) =>
    process.platform === 'win32'
      ? p.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_m, d: string) => `/${d.toLowerCase()}`)
      : p;
  const dir = mkdtempSync(resolve(tmpdir(), 'tarea-'));
  try {
    // Un "node" de mentira que solo cuenta cómo lo llamaron.
    const nodeExec = toBash(process.execPath);
    writeFileSync(resolve(dir, 'node'), `#!/bin/bash\nif [ "$1" = "-p" ]; then exec "${nodeExec}" "$@"; fi\necho "$PWD|$*"\n`, { mode: 0o755 });
    const normOut = (s: string) => s.replace(/\\/g, '/').replace(/^\/([a-z])\//i, (_m, d: string) => `${d.toUpperCase()}:/`);
    const raizPosix = normOut(toBash(raiz));
    const pathSep = process.platform === 'win32' ? ';' : ':';
    const correr = (...args: string[]) =>
      normOut(
        execFileSync('bash', [toBash(resolve(raiz, 'scripts/tarea.sh')), ...args], {
          encoding: 'utf-8',
          env: { ...process.env, PATH: `${toBash(dir)}${pathSep}${process.env.PATH}` },
        }).trim()
      );
    assert.equal(correr('npm', 'run', 'pipeline:run', '--', '--limit=1', '--with-video'), `${raizPosix}/apps/pipeline|--import tsx src/run.ts --limit=1 --with-video`);
    assert.equal(correr('npm', 'run', '--silent', 'pipeline:yt-watch'), `${raizPosix}/apps/pipeline|--import tsx src/runYoutubeWatch.ts`);
    assert.equal(correr('echo', 'npm run', 'a b'), 'npm run a b');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const loop = readFileSync(resolve(raiz, 'scripts/worker-loop.sh'), 'utf-8');
  assert.match(loop, /con_limite\(\) \{ timeout -k 60 "\$1" bash \/app\/scripts\/tarea\.sh "\$\{@:2\}"; \}/);
  assert.match(loop, /export MALLOC_ARENA_MAX=/);
});
