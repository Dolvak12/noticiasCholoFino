import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import sharp from 'sharp';
import {
  CUENCA_PULSE_BANK,
  renderPulseCard,
  selectPulseBackdropFile,
  selectPulseCardVariant,
} from '../publishCommunityPulse.js';
import type { EditorialCardVariant } from '../media/cardGenerator.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PIPELINE_ROOT = resolve(__dirname, '../..');
const REPO_ROOT = resolve(PIPELINE_ROOT, '../..');
const WEB_PUBLIC_DIR = resolve(REPO_ROOT, 'apps/web/public');

describe('Pulso Ciudadano / Azuay Opina (3 estilos editoriales Cholofino)', () => {
  it('cubre las 3 variantes editoriales a lo largo del banco diario de Cuenca y Azuay', () => {
    const seen = new Set<EditorialCardVariant>();
    for (let i = 0; i < CUENCA_PULSE_BANK.length; i += 1) {
      seen.add(selectPulseCardVariant(i, CUENCA_PULSE_BANK[i]!.topic));
    }
    assert.equal(seen.has('impact-bicolor'), true);
    assert.equal(seen.has('editorial-dark'), true);
    assert.equal(seen.has('editorial-light'), true);
  });

  it('mapea cada tema de Pulso Ciudadano a un fondo real existente de Cuenca o Azuay', () => {
    for (const item of CUENCA_PULSE_BANK) {
      const file = selectPulseBackdropFile(item.topic);
      const abs = resolve(WEB_PUBLIC_DIR, 'images/fallbacks', file);
      assert.equal(existsSync(abs), true, `Falta fondo local ${file} para ${item.topic}`);
    }
  });

  it('renderiza las 3 variantes 1080x1350 JPEG válidas incluyendo preguntas largas (>95 chars)', async () => {
    const tmpDir = join(tmpdir(), `cholofino-pulse-${Date.now()}`);
    mkdirSync(tmpDir, { recursive: true });

    try {
      const longPrompt = CUENCA_PULSE_BANK.find((p) => p.question.length > 95) || CUENCA_PULSE_BANK[13]!;
      const variants: Array<{ variant: EditorialCardVariant; promptIndex: number }> = [
        { variant: 'impact-bicolor', promptIndex: 0 },
        { variant: 'editorial-dark', promptIndex: 1 },
        { variant: 'editorial-light', promptIndex: 13 },
      ];

      for (const { variant, promptIndex } of variants) {
        const outPath = resolve(tmpDir, `pulse-${variant}.jpg`);
        const prompt = variant === 'editorial-light' ? longPrompt : CUENCA_PULSE_BANK[promptIndex]!;
        const res = await renderPulseCard(prompt, outPath, {
          variant,
          promptIndex,
          webPublicDir: WEB_PUBLIC_DIR,
          dateLabel: '12 DIC 2026',
        });

        assert.equal(res.variant, variant);
        const buf = readFileSync(outPath);
        const meta = await sharp(buf).metadata();
        assert.equal(meta.format, 'jpeg');
        assert.equal(meta.width, 1080);
        assert.equal(meta.height, 1350);
        assert.ok(buf.byteLength >= 20_000, `Archivo muy pequeño (${buf.byteLength} bytes) para ${variant}`);
        assert.ok(buf.byteLength <= 450_000, `Archivo muy pesado (${buf.byteLength} bytes) para ${variant}`);
      }
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
