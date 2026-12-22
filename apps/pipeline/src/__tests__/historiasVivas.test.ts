import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import { armarHistorias, revisarHistorias } from '@cholofino/shared';
import { proponerHistorias } from '../editorial/proponerHistorias.js';
import { leerNotas } from '../historias.js';

const RAIZ = resolve(import.meta.dirname, '../../../..');
const CONFIG = JSON.parse(readFileSync(resolve(RAIZ, 'apps/web/src/content/historias.json'), 'utf-8'));

const nota = (slug: string, title: string, dia: string, summary = 'Bajada de prueba.') => ({
  slug, title, summary, tags: ['cuenca'], zone: 'Cuenca', sourceName: `Fuente ${slug}`, publishedAt: `2026-12-${dia}T12:00:00.000Z`,
});
const historia = (extra: object) => ({
  historias: [{ id: 'prueba-1', titulo: 'Historia de prueba', resumen: 'Resumen de prueba suficientemente largo.', estado: 'aprobada', aprobadaPor: 'Diego', notas: ['nota-b', 'nota-a'], ...extra }],
});
const A = nota('nota-a', 'Cierran el puente de Todos Santos', '01');
const B = nota('nota-b', 'Reabren el puente de Todos Santos', '03');

describe('Noticias vivas', () => {
  it('ordena la cronología por fecha aunque la lista venga desordenada', () => {
    const [h] = armarHistorias(historia({}), [B, A]);
    assert.deepEqual(h!.notas.map((n) => n.slug), ['nota-a', 'nota-b']);
    assert.equal(h!.ultima.slug, 'nota-b');
  });

  it('una propuesta sin aprobar nunca sale en el sitio', () => {
    const propuesta = historia({ estado: 'propuesta', aprobadaPor: undefined });
    assert.equal(armarHistorias(propuesta, [A, B]).length, 0);
    assert.equal(armarHistorias(propuesta, [A, B], { incluirPropuestas: true }).length, 1);
    assert.equal(armarHistorias(historia({ aprobadaPor: undefined }), [A, B]).length, 0);
  });

  it('detecta notas inexistentes, repetidas y aprobaciones sin responsable', () => {
    assert.match(revisarHistorias(historia({ notas: ['nota-a', 'no-existe'] }), [A, B]).errores.join(), /no existe la nota/);
    assert.match(revisarHistorias(historia({ aprobadaPor: undefined }), [A, B]).errores.join(), /falta quién la aprobó/);
    const dos = { historias: [historia({}).historias[0], { ...historia({}).historias[0], id: 'prueba-2' }] };
    assert.match(revisarHistorias(dos, [A, B]).errores.join(), /ya está en/);
  });

  it('una entrada mal escrita se descarta sola y una propuesta incompleta solo avisa', () => {
    const buena = historia({}).historias[0]!;
    const mixta = { historias: [buena, { id: 'X' }] };
    assert.equal(armarHistorias(mixta, [A, B]).length, 1);
    assert.match(revisarHistorias(mixta, [A, B]).errores.join(), /historia 2/);
    const r = revisarHistorias(historia({ estado: 'propuesta', notas: ['nota-a', 'no-existe'] }), [A, B]);
    assert.deepEqual(r.errores, []);
    assert.match(r.avisos.join(), /no existe la nota/);
  });

  it('las historias del sitio apuntan a notas reales', () => {
    assert.deepEqual(revisarHistorias(CONFIG, leerNotas()).errores, []);
  });

  it('no propone unir cierres en kilómetros distintos', () => {
    const p = proponerHistorias([
      nota('km-90', 'Vía Cuenca-Molleturo cerrada por deslizamiento en el kilómetro 90', '06'),
      nota('km-96', 'Vía Cuenca-Molleturo cerrada por deslizamiento en el km 96', '06'),
      ...Array.from({ length: 20 }, (_, i) => nota(`otra-${i}`, `Asunto ${i} distinto sobre tema${i} y lugar${i}`, '05')),
    ]);
    assert.equal(p.some((g) => g.notas.some((n) => n.slug.startsWith('km-'))), false);
  });

  it('marca como sensibles los sucesos para que se revisen con cuidado', () => {
    const p = proponerHistorias([
      nota('asalto-1', 'Asaltan joyería Orquídea en la calle Tarqui', '05'),
      nota('asalto-2', 'Detenido por asalto a joyería Orquídea de calle Tarqui', '06'),
      ...Array.from({ length: 20 }, (_, i) => nota(`otra-${i}`, `Asunto ${i} distinto sobre tema${i} y lugar${i}`, '05')),
    ]);
    assert.equal(p.length, 1);
    assert.equal(p[0]!.sensible, true);
  });
});
