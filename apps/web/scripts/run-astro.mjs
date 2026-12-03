import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';

const require = createRequire(import.meta.url);
const astroPkgDir = dirname(require.resolve('astro/package.json'));
const astroBin = resolve(astroPkgDir, 'astro.js');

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
