import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fechaDeLaGuia, filterArticlesForGuide, GUIAS_REVISADAS } from '../../../web/src/lib/guides.js';
import { HACIA_PARQUE_INDUSTRIAL, HACIA_RIO_TARQUI, TOTAL_DE_PARADAS } from '../../../web/src/lib/tranvia.js';
import { enlaceTel, HOSPITALES_CUENCA, UPC_CUENCA } from '../../../web/src/lib/telefonosCuenca.js';

const PAGINAS = resolve(dirname(fileURLToPath(import.meta.url)), '../../../web/src/pages');

const nota = (title: string, publishedAt: string, extra: Record<string, unknown> = {}) => ({ title, summary: '', tags: [], publishedAt, ...extra });

describe('guías que responden lo que la gente busca en Google', () => {
  it('la guía de cortes de agua solo lista notas de agua, la más nueva primero', () => {
    const notas = [
      nota('La encrucijada hídrica de Cuenca al 2030', '2026-12-16T10:00:00.000Z', { sourceType: 'original' }),
      nota('ETAPA programa mantenimiento en la red de agua potable para sectores del norte de Cuenca', '2026-12-02T10:00:00.000Z'),
      nota('18.700 conexiones sin agua en Cuenca por acumulación de sedimentos en la planta de Sústag', '2026-12-08T10:00:00.000Z'),
      nota('Jorge Sampaoli anuncia acciones legales por su etapa en el Marsella', '2026-12-19T10:00:00.000Z'),
      nota('Molleturo bajo el agua: 47 familias afectadas por inundaciones', '2026-12-06T10:00:00.000Z', { summary: 'Piden agua potable y mantenimiento de la vía.' }),
      nota('Gestión de ETAPA y cobros de mejoras sanitarias en Cuenca', '2026-12-15T10:00:00.000Z'),
    ];
    assert.deepEqual(
      filterArticlesForGuide(notas, 'cortes-de-agua-cuenca').map((n) => n.title.slice(0, 6)),
      ['18.700', 'ETAPA ']
    );
  });

  it('la fecha de una guía nunca es anterior a su revisión y sigue a su nota más nueva', () => {
    assert.equal(fechaDeLaGuia([], 'cortes-de-agua-cuenca'), GUIAS_REVISADAS);
    const nueva = '2027-02-01T10:00:00.000Z';
    assert.equal(fechaDeLaGuia([nota('Cierre en la vía Cuenca-Molleturo', nueva)], 'rutas-cuenca-guayaquil'), nueva);
  });

  it('el horario del tranvía está completo y las horas avanzan de parada en parada', () => {
    assert.equal(TOTAL_DE_PARADAS, 27);
    for (const sentido of [HACIA_PARQUE_INDUSTRIAL, HACIA_RIO_TARQUI]) {
      for (const campo of ['primera', 'ultima'] as const) {
        const horas = sentido.map((s) => s[campo]);
        assert.ok(horas.every((h) => /^\d{2}:\d{2}$/.test(h)));
        assert.deepEqual([...horas].sort(), horas);
      }
    }
  });

  it('los teléfonos fijos tienen siete cifras y no se repiten', () => {
    const numeros = [...UPC_CUENCA, ...HOSPITALES_CUENCA].map(([, n]) => n);
    assert.ok(numeros.every((n) => /^\d{3} \d{4}$/.test(n)));
    assert.equal(new Set(numeros).size, numeros.length);
    assert.equal(enlaceTel('289 3228'), 'tel:+59372893228');
  });

  it('ninguna página vuelve a dar el 100 como teléfono de ETAPA', () => {
    const archivos = readdirSync(PAGINAS, { recursive: true, encoding: 'utf-8' }).filter((f) => /\.(astro|ts)$/.test(f));
    for (const archivo of archivos) {
      const texto = readFileSync(join(PAGINAS, archivo), 'utf-8');
      assert.doesNotMatch(texto, /ETAPA(?: EP)? (?:al |\()?100\b|[Ll]ínea(?: gratuita)? 100\b|\b100 · etapa/, archivo);
    }
  });
});
