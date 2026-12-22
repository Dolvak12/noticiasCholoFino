import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import sharp from 'sharp';
import { renderCleanEditorialBackdropBuffer } from '../media/editorialFallbackCover.js';
import { conSignosDePregunta, splitScenesIntoShots } from '../media/editorialLiteRenderer.js';
import { datoParaRotulo, dibujarEscenaTinta, elegirEscenaTinta } from '../media/escenaTinta.js';
import { classifyIncidentDiagramArchetype } from '../media/incidentDiagramGenerator.js';
import { buildNewsReelProps } from '../media/remotionBridge.js';
import { analizarCuadros } from '../media/revisionReel.js';
import { esFondoOscuroVacio, esLugarPreciso, esNotaDolorosa, pickClosingQuestion } from '../media/videoGenerator.js';

const CHOQUE = {
  archetype: 'traffic_crash' as const,
  title: 'Choque contra poste en autopista Cuenca-Azogues deja dos heridos',
  keyPoints: [
    'El accidente ocurrió en sentido Azogues-Cuenca, a la altura de la urbanización Los Ingenieros.',
    'Dos personas fueron reportadas como heridas tras el impacto.',
    'El vehículo involucrado es un Chevrolet Trooper verde que perdió el control de la pista.',
  ],
};

describe('Escenas en tinta: dibujan lo que dice la nota', () => {
  it('un choque contra un poste no se dibuja como choque entre vehículos y respeta el color del carro', () => {
    const e = elegirEscenaTinta({ ...CHOQUE, paso: 1 });
    assert.equal(e.escena, 'choque-poste');
    assert.equal(e.colorVehiculo, '#6F8A5E');
    assert.equal(e.dato, CHOQUE.keyPoints[0]);
    assert.equal(elegirEscenaTinta({ ...CHOQUE, paso: 2 }).escena, 'ambulancia');
    assert.equal(elegirEscenaTinta({ ...CHOQUE, paso: 3 }).escena, 'vehiculo');
  });

  it('sin detalle en el texto usa la versión que no afirma nada de más', () => {
    const de = (archetype: Parameters<typeof elegirEscenaTinta>[0]['archetype'], title: string) => elegirEscenaTinta({ archetype, title, paso: 1 }).escena;
    assert.equal(de('traffic_crash', 'Accidente de tránsito en la vía a Girón'), 'vehiculo');
    assert.equal(de('fire_rescue', 'Incendio en Mollobamba moviliza a bomberos'), 'incendio');
    assert.equal(de('fire_rescue', 'Incendio en árbol de Navidad de la Plaza San Francisco'), 'incendio-arbol');
    assert.equal(de('fire_rescue', 'Incendio consume una vivienda en Baños'), 'incendio-casa');
    assert.equal(de('moto_robbery', 'Robo de vehículo cerca de una UPC'), 'patrulla');
  });

  it('sin puntos clave muestra el titular, nunca una frase inventada', () => {
    assert.equal(elegirEscenaTinta({ archetype: 'police_operation', title: 'Operativo en Totoracocha', paso: 3 }).dato, 'Operativo en Totoracocha');
  });

  it('la escena se mueve y no contiene texto propio', () => {
    const a = dibujarEscenaTinta({ escena: 'choque-poste', t: 0.2 });
    const b = dibujarEscenaTinta({ escena: 'choque-poste', t: 1.4 });
    assert.notEqual(a, b);
    assert.equal(a.includes('<text'), false);
  });

  it('el rótulo corta en palabra completa y sin conectores colgando', () => {
    const r = datoParaRotulo('La ruta Cuenca-Girón-Pasaje opera de forma parcial entre los kilómetros 32 y 119 por trabajos de mantenimiento según el reporte oficial.');
    assert.equal(r, 'La ruta Cuenca-Girón-Pasaje opera de forma parcial entre los kilómetros 32 y 119');
    assert.equal(
      datoParaRotulo('Agentes de la Dinased y de Criminalística realizaron el levantamiento del cuerpo y trasladaron los restos al centro forense.'),
      'Agentes de la Dinased y de Criminalística realizaron el levantamiento del cuerpo'
    );
    assert.equal(/(\s(de|por|según|el|y)|…)$/.test(r), false);
  });

  it('un hallazgo sin vida entra en la escena de investigación', () => {
    assert.equal(classifyIncidentDiagramArchetype('Centro Histórico: investigan muerte de un hombre por posible intoxicación'), 'homicide_investigation');
  });
});

describe('Fondos prohibidos', () => {
  it('ningún fondo de reserva es una pantalla oscura', async () => {
    for (const variant of ['studio', 'radar', 'grid'] as const) {
      const buf = await renderCleanEditorialBackdropBuffer({ category: 'actualidad', width: 1080, height: 1920, variant, format: 'png' });
      const alto = await sharp(await sharp(buf).extract({ left: 0, top: 300, width: 1080, height: 400 }).greyscale().png().toBuffer()).stats();
      assert.ok(alto.channels[0]!.mean > 150, `${variant}: la mitad de arriba debe ser papel claro`);
    }
  });

  it('detecta la pantalla oscura y vacía, no una imagen con contenido', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cholofino-fondo-'));
    try {
      const oscuro = join(dir, 'oscuro.png');
      await sharp({ create: { width: 1080, height: 1920, channels: 3, background: '#1c1210' } }).png().toFile(oscuro);
      assert.equal(await esFondoOscuroVacio(oscuro), true);
      const papel = join(dir, 'papel.png');
      await sharp(await renderCleanEditorialBackdropBuffer({ category: 'x', width: 1080, height: 1920, format: 'png' })).toFile(papel);
      assert.equal(await esFondoOscuroVacio(papel), false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Revisión automática del reel', () => {
  const cuadro = (f: (i: number) => number) => Uint8Array.from({ length: 54 * 96 }, (_, i) => f(i));
  const foto = (s: number) => cuadro((i) => (i * 37 + s * 61) % 256);

  it('aprueba un video con imágenes que cambian', () => {
    assert.deepEqual(analizarCuadros([0, 1, 2, 3, 4, 5, 6].map(foto)), []);
  });
  it('señala el segundo con fondo vacío y la imagen congelada', () => {
    assert.deepEqual(analizarCuadros([foto(0), cuadro(() => 20), foto(2)]), [{ tipo: 'fondo-vacio', segundo: 1 }]);
    assert.deepEqual(analizarCuadros([foto(1), foto(1), foto(1), foto(1), foto(1), foto(1)]), [{ tipo: 'congelado', segundo: 4 }]);
  });
  it('no juzga el cierre de marca', () => {
    assert.deepEqual(analizarCuadros([foto(0), foto(1), cuadro(() => 20)], 2), []);
  });
});

describe('Preguntas y cierre', () => {
  it('siempre lleva los dos signos', () => {
    assert.equal(conSignosDePregunta('Has utilizado los servicios de este centro de salud'), '¿Has utilizado los servicios de este centro de salud?');
    assert.equal(conSignosDePregunta('¿Pasas por esa vía? Comenta abajo'), '¿Pasas por esa vía?');
  });
  it('un incendio navideño no pregunta "¿Vas a ir?"', () => {
    assert.equal(pickClosingQuestion('Incendio en árbol de Navidad de la Plaza San Francisco', 'actualidad', 'Cuenca'), '¿Vives cerca de la zona?');
    assert.notEqual(pickClosingQuestion('UPS presenta obra navideña con robótica para niños', 'cultura', 'Cuenca'), '¿Te sientes seguro en tu sector?');
    assert.equal(pickClosingQuestion('Festival de Navidad en Cuenca', 'cultura', 'Cuenca'), '¿Vas a ir?');
  });
  it('con muertes o violencia sexual no se pide opinión', () => {
    assert.equal(esNotaDolorosa('Investigan muerte de un hombre en el Centro Histórico'), true);
    assert.equal(esNotaDolorosa('Hallan sin vida a un ciudadano'), true);
    assert.equal(esNotaDolorosa(CHOQUE.title), false);
  });
});

describe('Montaje de sucesos', () => {
  const armar = (placeMapPath?: string) =>
    buildNewsReelProps({
      title: CHOQUE.title,
      hook: 'x',
      sourceName: 'x',
      badge: 'Tránsito',
      zone: 'Cuenca',
      keyPoints: CHOQUE.keyPoints,
      photoPaths: ['/tmp/foto.jpg', '/tmp/incident_diagram_step1.jpg', '/tmp/incident_diagram_step2.jpg', '/tmp/incident_diagram_step3.jpg'],
      brollClips: [1, 2, 3, 4].map((n) => ({ path: `/tmp/c${n}.mp4`, startSec: 0, durationSec: 12 })),
      totalDurationSec: 20,
      bodyNarration: 'uno dos tres cuatro',
      outroNarration: 'cierre',
      bodyDurationSec: 15,
      outroStartSec: 15.5,
      outroDurationSec: 3,
      mixedAudioPath: '/tmp/a.mp3',
      ...(placeMapPath ? { placeMapPath } : {}),
    });

  it('con lugar preciso el mapa entra en la escena 4 y ningún clip lo tapa', () => {
    const { scenes } = armar('/tmp/remotion_scene_map_lugar.jpg');
    assert.equal(scenes[3]!.imagePath, '/tmp/remotion_scene_map_lugar.jpg');
    assert.equal(scenes[3]!.videoPath, undefined);
    assert.ok(scenes[0]!.videoPath);
    assert.equal(armar().scenes.some((s) => s.imagePath.includes('map')), false);
  });
  it('el centro de la ciudad no cuenta como lugar preciso', () => {
    assert.equal(esLugarPreciso('Cuenca, Azuay'), false);
    assert.equal(esLugarPreciso(undefined), false);
    assert.equal(esLugarPreciso('Chiquintad, Cuenca'), true);
  });
  it('un dibujo animado no se parte en dos planos', () => {
    const planos = splitScenesIntoShots([
      { imagePath: '/tmp/incident_diagram_step1.jpg', videoPath: '/tmp/incident_diagram_step1.mp4', startSec: 0, endSec: 5, durationSec: 5 },
      { imagePath: '/tmp/foto.jpg', startSec: 5, endSec: 7, durationSec: 2 },
    ]);
    assert.equal(planos.length, 2);
  });
});
