import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isAustroViolenceBreakingStory, isStrictVideoOnlyCrimeStory } from '../ingest/enricher.js';
import { abrirConLoNuevo } from '../media/resumenDiario.js';
import { classifyEditorialPriorityTier, minutosDeEsperaPorVideos } from '../publish/outboxPolicy.js';

const ROBOT = 'Isaac Álvarez lleva el robot Da Vinci a Cuenca';
const RESUMEN = 'Anunció que el robot quirúrgico operará en el Hospital del Río, ampliando la cirugía robótica a la ciudad.';

describe('un robot no es un robo', () => {
  it('ni "robot" ni "aprobar" cuentan como delito', () => {
    assert.equal(isStrictVideoOnlyCrimeStory(ROBOT, RESUMEN), false);
    assert.equal(isAustroViolenceBreakingStory(ROBOT, RESUMEN, 'Cuenca'), false);
    assert.equal(isAustroViolenceBreakingStory('El Concejo de Cuenca va a aprobar el presupuesto', '', 'Cuenca'), false);
    assert.notEqual(classifyEditorialPriorityTier({ title: ROBOT, categoryLabel: 'Negocios', zone: 'Cuenca' }), 'P0');
  });
  it('los robos de verdad siguen contando', () => {
    for (const t of ['Robo a una tienda en Cuenca', 'Detenido por robos en el Cementerio', 'Roban una moto en Cuenca', 'Le robaron el celular en Cuenca', 'Intentó robarle la cartera en Cuenca', 'Vehículo robado aparece en Cuenca', 'Lo hallan robando cables en Cuenca']) {
      assert.equal(isStrictVideoOnlyCrimeStory(t), true, t);
      assert.equal(isAustroViolenceBreakingStory(t, '', 'Cuenca'), true, t);
    }
  });
});

describe('videos seguidos', () => {
  const ahora = Date.parse('2026-12-30T00:45:00Z');
  const salio = (min: number, mode = 'video', status = 'done') => ({ status, mode, dispatchedAt: new Date(ahora - min * 60_000).toISOString() });
  const tarde = [salio(39), salio(149), salio(268), salio(298)];
  const calma = { mode: 'video', title: ROBOT, zone: 'Cuenca' };

  it('un video que no es suceso espera tres horas desde el último', () => {
    assert.equal(minutosDeEsperaPorVideos(calma, tarde, ahora), 141);
    assert.equal(minutosDeEsperaPorVideos(calma, tarde, ahora + 141 * 60_000), 0);
  });
  it('con pocos videos no espera, y ni las fotos ni lo que falló cuentan', () => {
    assert.equal(minutosDeEsperaPorVideos(calma, [salio(39), salio(149), salio(200, 'photo'), salio(210, 'video', 'failed'), salio(400)], ahora), 0);
  });
  it('sucesos, alertas y fotos no esperan', () => {
    assert.equal(minutosDeEsperaPorVideos({ ...calma, title: 'Policía detiene a un hombre por robo en Cuenca' }, tarde, ahora), 0);
    assert.equal(minutosDeEsperaPorVideos({ ...calma, title: 'Deslizamiento en la vía a Girón' }, tarde, ahora), 0);
    assert.equal(minutosDeEsperaPorVideos({ ...calma, breakingOverflowEligible: true }, tarde, ahora), 0);
    assert.equal(minutosDeEsperaPorVideos({ ...calma, mode: 'photo' }, tarde, ahora), 0);
  });
});

describe('con qué abre el resumen', () => {
  const nota = (title: string, facebookVideoUrl?: string) => ({ title, summary: '', zone: 'Cuenca' as const, facebookVideoUrl });
  const yaSalio = nota('Localizan a un menor de edad desaparecido', 'https://www.facebook.com/reel/1/');
  const nueva = nota('Corte de agua en el norte');
  it('abre con lo que no ha salido en video', () => {
    assert.deepEqual(abrirConLoNuevo([yaSalio, nueva]), [nueva, yaSalio]);
  });
  it('si las tres ya salieron, entra otra de hoy', () => {
    assert.deepEqual(abrirConLoNuevo([yaSalio, yaSalio, yaSalio], [yaSalio, nueva]), [nueva, yaSalio, yaSalio]);
  });
  it('si todo salió, o lo nuevo es liviano, no cambia', () => {
    const liviana = nota('Festival de villancicos');
    assert.deepEqual(abrirConLoNuevo([yaSalio, liviana]), [yaSalio, liviana]);
  });
});
