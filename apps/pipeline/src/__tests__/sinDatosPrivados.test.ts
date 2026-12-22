import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const raiz = resolve(import.meta.dirname, '../../../..');

// El repo es público: ni la dirección del servidor ni correos personales pueden volver a los documentos o a los datos.
test('documentos y datos no llevan la IP del servidor ni correos personales', () => {
  const archivos = execFileSync('git', ['ls-files', '*.md', '*.yml', '*.yaml', 'data/*.json', 'docs/*', 'scripts/*'], { cwd: raiz, encoding: 'utf8' })
    .split('\n')
    .filter((f) => /\.(md|ya?ml|json|sh|ps1|mjs|js|ts|py|txt)$/.test(f) && !f.startsWith('apps/web/src/content/'));
  assert.ok(archivos.length > 10);
  const correo = /[a-z0-9._%+-]+@(?:gmail|hotmail|outlook|yahoo)\.[a-z.]+/gi;
  const ip = /(?<![\d.])(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?![\d.])/g;
  const privada = /^(?:0|10|127|169\.254|172\.(?:1[6-9]|2\d|3[01])|192\.168)\./;
  const hallados: string[] = [];
  for (const f of archivos) {
    const texto = readFileSync(resolve(raiz, f), 'utf8');
    const malos = [...(texto.match(correo) ?? []).filter((c) => c.toLowerCase() !== 'tecnanosolution@gmail.com'), ...(texto.match(ip) ?? []).filter((d) => !privada.test(d))];
    if (malos.length) hallados.push(`${f} (${malos.length})`);
  }
  assert.deepEqual(hallados, []);
});
