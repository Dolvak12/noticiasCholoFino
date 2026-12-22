import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { splitScenesIntoShots } from '../media/editorialLiteRenderer.js';
import { buildKineticOpeningHook, buildNewsReelProps, extractNumericStatForReel } from '../media/remotionBridge.js';

const base = {
  title: 'Buses ignoran las bahías de parada',
  hook: 'Se detienen en media vía.',
  sourceName: 'Cholofino',
  badge: 'Vialidad',
  zone: 'Cuenca',
  keyPoints: ['Cuatro paradas seguidas en media vía.', 'La EMOV debe controlar.'],
  bodyNarration: 'Texto.',
  outroNarration: 'Más en cholofino.com.',
  bodyDurationSec: 14,
  outroStartSec: 14.2,
  outroDurationSec: 3,
  totalDurationSec: 18,
  mixedAudioPath: '/tmp/a.mp3',
};

describe('Reels que enganchan', () => {
  it('muestra la placa de datos una sola vez, después del segundo 5 y no más de 3 s', () => {
    const { scenes } = buildNewsReelProps({
      ...base,
      photoPaths: ['/tmp/foto.jpg', '/tmp/editorial_facts_card.jpg'],
      brollClips: [{ path: '/tmp/a.mp4' }, { path: '/tmp/b.mp4' }, { path: '/tmp/c.mp4' }],
    });
    const placas = scenes.map((s, i) => ({ s, i })).filter(({ s }) => s.imagePath.includes('facts_card') && !s.videoPath);
    assert.equal(placas.length, 1);
    const inicio = scenes.slice(0, placas[0]!.i).reduce((t, s) => t + s.durationSec, 0);
    assert.ok(inicio >= 5, `empieza en ${inicio}`);
    assert.ok(placas[0]!.s.durationSec <= 3);
    const total = scenes.reduce((t, s) => t + s.durationSec, 0);
    assert.ok(Math.abs(total - 18) < 0.1, `duración total ${total}`);
  });

  it('no toma una dirección ni una fecha como cifra', () => {
    const stat = extractNumericStatForReel({
      title: 'Buses ignoran bahías',
      keyPoints: [],
      factBox: [
        { label: 'Zona exacta', value: 'Avenida 24 de Mayo, Cuenca' },
        { label: 'Fecha', value: '21 de diciembre' },
        { label: 'Incidencias', value: '4 paradas en media vía' },
      ],
    });
    assert.equal(stat?.bigNumber, '4 paradas en media vía');
  });

  it('usa el titular de portada cuando existe', () => {
    const h = buildKineticOpeningHook({ title: 'Título largo de la noticia en Cuenca', hook: 'Bajada.', coverTitle: 'Cierre en Molleturo km 96' });
    assert.equal(h.heroLine, 'CIERRE EN MOLLETURO KM 96');
  });

  it('no deja palabras colgando en el titular', () => {
    assert.equal(buildKineticOpeningHook({ title: 'Choque contra poste en autopista Cuenca-Azogues deja dos heridos' }).heroLine, 'CHOQUE CONTRA POSTE');
  });

  it('intercala los dibujos del suceso con clips reales', () => {
    const { scenes } = buildNewsReelProps({
      ...base,
      photoPaths: ['/tmp/foto.jpg', '/tmp/incident_diagram_step1.jpg', '/tmp/incident_diagram_step2.jpg', '/tmp/incident_diagram_step3.jpg'],
      brollClips: [{ path: '/tmp/a.mp4' }, { path: '/tmp/b.mp4' }, { path: '/tmp/c.mp4' }],
    });
    const esDibujo = scenes.map((s) => s.imagePath.includes('incident_diagram_'));
    assert.deepEqual(esDibujo, [false, false, true, false, true, false]);
    assert.ok(scenes[0]!.videoPath && scenes[1]!.videoPath && scenes[3]!.videoPath);
  });

  it('parte las escenas largas sin cambiar la duración, y deja enteros mapas y placas', () => {
    const planos = splitScenesIntoShots([
      { imagePath: '/f.jpg', videoPath: '/a.mp4', videoStartSec: 0, videoDurationSec: 10, startSec: 0, endSec: 5, durationSec: 5 },
      { imagePath: '/remotion_scene_map_1.jpg', startSec: 5, endSec: 10, durationSec: 5 },
      { imagePath: '/f2.jpg', startSec: 10, endSec: 14, durationSec: 4 },
    ]);
    assert.deepEqual(planos.map((p) => p.durationSec), [2.5, 2.5, 5, 4]);
    assert.ok(planos[1]!.videoStartSec! > 2.5, 'salta a otro momento del clip');
    assert.ok(planos[1]!.videoStartSec! + 2.5 <= 10);
    assert.deepEqual(planos.map((p) => p.continua), [false, true, false, false]);
  });
});
