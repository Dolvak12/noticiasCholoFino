import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';

const require = createRequire(import.meta.url);
const astroPkgPath = require.resolve('astro/package.json');
const astroPkgDir = dirname(astroPkgPath);
const astroPkg = JSON.parse(readFileSync(astroPkgPath, 'utf-8'));
const binRel = typeof astroPkg.bin === 'string' ? astroPkg.bin : astroPkg.bin?.astro || 'astro.js';
const astroBin = resolve(astroPkgDir, binRel);

const args = process.argv.slice(2);
const child = spawn(process.execPath, [astroBin, ...args], {
  stdio: 'inherit',
  env: {
    ...process.env,
    ASTRO_TELEMETRY_DISABLED: '1',
  },
});

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 0);
});
